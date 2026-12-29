import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {readFileSync, existsSync} from "node:fs";
import {configFile, strategies, capacity, pageSize, timeoutMs, recentLimit, protocolStart,
        reactionNames, states, reactions, stopCommand, reactionTimeLimit} from "./config.mjs";

const exec = promisify(execFile);

export function checkStrategy({strategy, priority, dots}) {
    if (!strategies.includes(strategy) || !Array.isArray(priority) || priority.length !== dots.length ||
        !dots.every(dot => priority.includes(dot.repo))) {
        throw new Error("派单策略或仓库顺序无效，请检查 dots.json 后刷新。");
    }
}

export function routingConfig() {
    const saved = existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8")) : [];
    const dots = Array.isArray(saved) ? saved : saved?.dots;
    if (!Array.isArray(dots) || dots.some(d => !d?.name || (d.enabled !== undefined && typeof d.enabled !== "boolean") || !/^[\w.-]+\/[\w.-]+$/.test(d.repo)) ||
        new Set(dots.map(d => d.repo.toLowerCase())).size !== dots.length) {
        throw new Error("请检查 " + configFile + " 中的名称和仓库，不能重复配置同一仓库");
    }
    // 原来的账号数组按轮流派单读取。首次保存时再写入策略，手动排序不改账号原有顺序。
    if (Array.isArray(saved)) return {strategy:"roundRobin", priority:dots.map(d => d.repo), dots};
    checkStrategy(saved);
    return saved;
}

export function routes() {
    return routingConfig().dots;
}

export async function api(path, method = "GET", data) {
    const args = ["api", path, "-X", method];
    for (const [key, value] of Object.entries(data ?? {})) args.push("-f", key + "=" + value);
    const {stdout} = await exec("gh", args, {timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024});
    return stdout.trim() ? JSON.parse(stdout) : null;
}

export async function* pages(path) {
    for (let page = 1; ; page++) {
        const rows = await api(path + (path.includes("?") ? "&" : "?") + "per_page=" + pageSize + "&page=" + page);
        yield* rows;
        if (rows.length < pageSize) return;
    }
}

export function controlThread(pr, repo) {
    if (pr.state === "open" && pr.head.repo?.full_name === repo && pr.title.startsWith("[call-dot] ")) {
        return pr.head.ref.match(/^call-dot\/(.+)$/)?.[1];
    }
}

function dispatch(comment, thread) {
    if (!thread || !/^\/call-dot-subagent\r?\n/.test(comment.body)) return;
    const body = comment.body;
    if (body.match(/^原 Codex 会话：[ \t]*codex:\/\/threads\/([^\s]+)[ \t]*$/m)?.[1] !== thread) return;
    return {
        session: /^[\w-]+$/.test(thread) ? "codex://threads/" + thread : undefined,
        id: comment.id, url: comment.html_url, pr: Number(comment.issue_url.split("/").pop()),
        title: body.match(/^标题：[ \t]*(.+)$/m)?.[1]?.trim() ||
               body.match(/^\*\*目标\*\*[：:]?[ \t]*(.+)$/m)?.[1]?.trim() || "查看原派单",
        created: comment.created_at, task: body.match(/^派单 ID：[ \t]*([\w-]+)$/m)?.[1]
    };
}

function stopBody(url, thread) {
    return [stopCommand, "任务：" + url, "threadId：" + thread].join("\n");
}

// 只关联同仓、同 PR、同会话且在原单之后创建的三行停止指令。
function stopTarget(row, thread, repo, pr) {
    const body = row.body.replaceAll("\r\n", "\n").trimEnd();
    const prefix = `https://github.com/${repo}/pull/${pr}#issuecomment-`;
    const url = body.match(/^任务：(\S+)$/m)?.[1];
    if (row.html_url === prefix + row.id && url?.startsWith(prefix) &&
        Number(url.slice(prefix.length)) < row.id && body === stopBody(url, thread)) return url;
}

// 只看当前 gh 身份的表情，其他读者的点赞或反对不影响派单。
export async function readReactions(nodes, timingLogin, controls = new Map()) {
    const ids = [...nodes.keys(), ...controls.keys()];
    const verified = new Set();
    const times = timingLogin ? `reactions(first:${reactionTimeLimit}){nodes{content createdAt user{login}}}` : "";
    for (let i = 0; i < ids.length; i += pageSize) {
        const batch = JSON.stringify(ids.slice(i, i + pageSize));
        const check = controls.size ? "... on PullRequest{id state title headRefName headRepository{nameWithOwner}}" : "";
        const query = "{nodes(ids:" + batch + "){" + check + "... on IssueComment{id reactionGroups{content viewerHasReacted}" + times + "}}}";
        const {data,errors} = await api("graphql", "POST", {query});
        if (errors?.length) throw new Error("GitHub 未能完整返回派单状态");
        for (const row of data.nodes) {
            const control = controls.get(row?.id);
            if (control) {
                if (row.state === "OPEN" && row.title.startsWith("[call-dot] ") &&
                    row.headRepository?.nameWithOwner === control.repo &&
                    row.headRefName === "call-dot/" + control.thread) verified.add(row.id);
                continue;
            }
            if (!row?.reactionGroups) continue;
            const job = nodes.get(row.id);
            job.marks = row.reactionGroups.filter(group => group.viewerHasReacted)
                .map(group => reactionNames[group.content]);
            // 批量查询只补时间。表情多时可能缺少该账号的时间，状态始终以 viewerHasReacted 为准。
            for (const mark of row.reactions?.nodes ?? []) {
                if (mark?.user?.login !== timingLogin || !job.marks.includes(reactionNames[mark.content])) continue;
                if (mark.content === "ROCKET") job.startedAt = mark.createdAt;
                if (mark.content === "EYES") job.receivedAt = mark.createdAt;
                if (mark.content === "THUMBS_DOWN") job.exitedAt = mark.createdAt;
            }
        }
    }
    return verified;
}

function currentState(marks) {
    if (!marks) return "unknown";
    if (marks.includes(reactions.received)) return "received";
    if (marks.includes(reactions.exited)) return "exited";
    if (marks.includes(reactions.running)) return "running";
    return "waiting";
}

export function summarize(route, jobs) {
    let running = 0, pending = 0, tracked = 0;
    const items = [], olderItems = [], unmarked = [];
    for (const job of jobs) {
        const status = job.task ? currentState(job.marks) : "unknown";
        const item = {...job, status};
        if (job.task) {
            tracked++;
            if (status === "unknown") pending++;
            if (status === "running") running++;
            if (status === "waiting") unmarked.push(item);
        }
        if (items.length < recentLimit) items.push(item);
        else if (job.task) olderItems.push(item);
    }

    // 先按全部派单分配预计空位，只调整状态，保留最近列表原有的顺序。
    unmarked.sort((a,b) => (a.created ?? "").localeCompare(b.created ?? "") || a.id - b.id);
    const free = Math.max(0, capacity - running);
    const waitingURLs = [], queuedURLs = [];
    for (const item of unmarked) {
        if (pending) {
            // 表情不全时连运行数都无法确认，同仓库无标记的派单一起待核实。
            item.status = "unknown";
            pending++;
        } else if (waitingURLs.length < free) {
            waitingURLs.push(item.url);
        } else {
            item.status = "queued";
            queuedURLs.push(item.url);
        }
    }
    return {name: route.name, repo: route.repo, capacity, running, waiting: waitingURLs.length, waitingURLs,
            olderItems, queued: queuedURLs.length, queuedURLs, pending, tracked, items};
}

// 评论编辑可能使原派单或停止指令失效。按评论 ID 替换，只保留界面和核对所需字段。
export function applyComment(history, row, login, repo) {
    const {controls,jobs,stops} = history;
    jobs.delete(row.id);
    stops.delete(row.id);
    const pr = Number(row.issue_url.split("/").pop());
    const thread = controls.get(pr)?.thread;
    if (!thread || row.user.login !== login) return;
    if (row.body.startsWith(stopCommand)) {
        const target = stopTarget(row, thread, repo, pr);
        if (target) stops.set(row.id, {target,pr,url:row.html_url});
        return;
    }
    const job = dispatch(row, thread);
    if (job) jobs.set(row.id, {...job,node:row.node_id});
}

export async function fullHistory(route, login) {
    const base = "repos/" + route.repo;
    const history = {controls:new Map(), jobs:new Map(), stops:new Map()};
    for await (const pr of pages(base + "/pulls?state=open")) {
        const thread = controlThread(pr, route.repo);
        if (thread) history.controls.set(pr.number, {thread,node:pr.node_id});
    }
    for await (const row of pages(base + "/issues/comments?sort=created&direction=desc")) {
        if (row.created_at < protocolStart && history.jobs.size >= recentLimit) break;
        applyComment(history, row, login, route.repo);
    }
    return history;
}

export function summarizeHistory(route, history, withTimes) {
    const stops = new Map();
    for (const [,stop] of [...history.stops].sort(([a],[b])=>b-a)) stops.set(stop.target,stop.url);
    const jobs = [...history.jobs.values()].sort((a,b)=>b.created.localeCompare(a.created)||b.id-a.id);
    return summarize(route, jobs.map(({node,startedAt,receivedAt,exitedAt,...job}) => ({
        ...job, stopURL:stops.get(job.url), ...(withTimes ? {startedAt,receivedAt,exitedAt} : {})
    })));
}

export async function snapshot(route, login, withTimes = false) {
    const history = await fullHistory(route, login);
    const nodes = new Map();
    for (const job of history.jobs.values()) if (job.task && job.node) nodes.set(job.node,job);
    await readReactions(nodes, withTimes ? login : undefined);
    return summarizeHistory(route,history,withTimes);
}

// 待接单和排队中的任务也要先占用预计空位。真正的并发上限由各 Dot 自己执行。
function allocate(ordered, count, rotate) {
    if (ordered.some(d => d.pending)) throw new Error("有派单状态待核实，请刷新后重试。");
    const slots = ordered.map(d => ({repo: d.repo, free: d.capacity - d.running - d.waiting - d.queued}));
    const planned = [];
    while (planned.length < count) {
        const index = slots.findIndex(slot => slot.free > 0);
        if (index < 0) break;
        const slot = slots[index];
        planned.push(slot.repo);
        slot.free--;
        // 刚拿到一单的账号移到末尾，跳过的满员账号保留排队次序。
        if (rotate) slots.push(...slots.splice(index, 1));
    }
    for (let i = 0; planned.length < count; i++) planned.push(slots[i % slots.length].repo);
    return planned;
}

// 同一批次只取一次历史。没有派过单的仓库优先，其余按最近一次派单从早到晚轮转。
export function plan(loads, count) {
    const last = dot => dot.items[0]?.id ?? 0;
    return allocate([...loads].sort((a, b) => last(a) - last(b)), count, true);
}

export function planManual(ordered, count) {
    return allocate(ordered, count, false);
}

export async function resolve(url, thread, login) {
    const match = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)#issuecomment-(\d+)$/);
    const route = routes().find(d => d.repo === match?.[1]);
    if (!route || !thread) throw new Error("需要已配置仓库中的完整原派单链接和原会话 ID");
    const base = "repos/" + route.repo;
    const pr = await api(base + "/pulls/" + match[2]);
    const row = await api(base + "/issues/comments/" + match[3]);
    const job = dispatch(row, controlThread(pr, route.repo));
    if (!job || job.url !== url || controlThread(pr, route.repo) !== thread || row.user.login !== login) {
        throw new Error("原派单、发单账号或会话不匹配");
    }
    return {route, job};
}

async function ownedReactions(reactionsPath, login) {
    const owned = new Map();
    for await (const mark of pages(reactionsPath)) {
        if (mark.user.login === login) owned.set(mark.content, mark.id);
    }
    return owned;
}

async function dispatchReactions(url, thread, task, login) {
    const {route, job} = await resolve(url, thread, login);
    if (!job.task || job.task !== task) throw new Error("派单 ID 不匹配");
    const path = `repos/${route.repo}/issues/comments/${job.id}/reactions`;
    const owned = await ownedReactions(path, login);
    return {path, status:currentState([...owned.keys()])};
}

export async function inspectDispatch(url, thread, task, login) {
    return (await dispatchReactions(url, thread, task, login)).status;
}

export async function markReceived(url, thread, task, login) {
    const {path, status} = await dispatchReactions(url, thread, task, login);
    if (status === "received") return {received:true};
    if (status !== "running") throw new Error("派单已不在运行中，未修改标记。");

    // 人工纠正只添加 👀。即使写入超时也只回查，不补发消息或清除其他表情。
    await api(path, "POST", {content:reactions.received}).catch(() => null);
    const marks = await ownedReactions(path, login).catch(() => null);
    if (!marks?.has(reactions.received)) throw new Error("标记结果待核实，请查看原派单。");
    return {received:true};
}

export async function withdraw(url, thread, task, login) {
    const {route, job} = await resolve(url, thread, login);
    if (!job.task || job.task !== task) throw new Error("派单 ID 已变化，未撤回。请刷新后核对。");
    const path = `repos/${route.repo}/issues/${job.pr}/comments`;
    const matches = row => row.user.login === login && stopTarget(row, thread, route.repo, job.pr) === url;
    async function existing() {
        for await (const row of pages(path)) {
            if (matches(row)) return row.html_url;
        }
    }
    const prior = await existing();
    if (prior) return {stopURL: prior};
    const marks = await ownedReactions(`repos/${route.repo}/issues/comments/${job.id}/reactions`, login);
    if (currentState([...marks.keys()]) !== "waiting") throw new Error("任务已启动或结束，未发送撤回请求。");

    // 网络超时可能发生在 GitHub 已收到请求之后，只回查，不重发。
    const posted = await api(path, "POST", {body: stopBody(url, thread)}).catch(() => null);
    if (posted && matches(posted)) return {stopURL: posted.html_url};
    const stopURL = await existing().catch(() => null);
    if (!stopURL) throw new Error("撤回结果待核实，请查看原 PR，勿重复发送。");
    return {stopURL};
}

export async function report(route, job, login, status) {
    if (!states.includes(status) || !job.task) throw new Error("需要新协议派单和有效状态");
    // 兼容仍会上报排队的旧规则。排队不写 GitHub。
    if (status === "queued") return;
    const reactionsPath = "repos/" + route.repo + "/issues/comments/" + job.id + "/reactions";
    const owned = await ownedReactions(reactionsPath, login);
    // 迟到的启动或退出事件不能覆盖已经核实的进度。
    for (const later of states.slice(states.indexOf(status) + 1)) {
        if (owned.has(reactions[later])) return;
    }
    const content = reactions[status];
    if (!owned.has(content)) await api(reactionsPath, "POST", {content});
    if (status === "received" && owned.has(reactions.exited)) {
        await api(reactionsPath + "/" + owned.get(reactions.exited), "DELETE");
    }
}
