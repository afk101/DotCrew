import {execFileSync} from "node:child_process";
import {githubHost, overlapMs, protocolStart, reactions, reconcileMs} from "./config.mjs";
import {api, applyComment, controlThread, fullHistory, pages, readReactions, summarizeHistory} from "./github.mjs";
import {readCache, saveCache} from "./cache.mjs";

function dropPR(history, number) {
    history.controls.delete(number);
    for (const rows of [history.jobs,history.stops]) {
        for (const [id,row] of rows) if (row.pr === number) rows.delete(id);
    }
}

async function updatePR(history, repo, login, number) {
    const pr = await api(`repos/${repo}/pulls/${number}`);
    const thread = controlThread(pr,repo);
    if (thread && history.controls.get(number)?.thread === thread) return;
    dropPR(history,number);
    if (!thread) return;
    history.controls.set(number,{thread,node:pr.node_id});
    // 新增或重新开放的 PR 可能有早于增量窗口的派单。
    for await (const row of pages(`repos/${repo}/issues/${number}/comments`)) {
        applyComment(history,row,login,repo);
    }
}

async function changes(path, since) {
    const rows = [];
    const query = "sort=updated&direction=asc&since=" + since;
    for await (const row of pages(path + (path.includes("?") ? "&" : "?") + query)) rows.push(row);
    return rows;
}

async function updateHistory(history, repo, login) {
    // since 是排他边界。按上次请求开始时间回看一小段，重复评论由 ID 合并。
    const since = encodeURIComponent(new Date(history.synced - overlapMs).toISOString().slice(0,19)+"Z");
    const base = "repos/"+repo+"/issues";
    const [issues,comments] = await Promise.all([
        changes(base+"?state=all",since), changes(base+"/comments",since)
    ]);
    const changed = new Set();
    for (const issue of issues) {
        if (!issue.pull_request) continue;
        if (issue.state !== "open" || !issue.title.startsWith("[call-dot] ")) dropPR(history,issue.number);
        else changed.add(issue.number);
    }
    for (const row of comments) {
        const pr = Number(row.issue_url.split("/").pop());
        if (!history.controls.has(pr) && row.html_url?.endsWith(`/pull/${pr}#issuecomment-${row.id}`) && row.user.login === login &&
            row.body.startsWith("/call-dot-subagent")) changed.add(pr);
    }
    for (const number of changed) await updatePR(history,repo,login,number);
    for (const row of comments) {
        if (row.created_at >= protocolStart || history.jobs.has(row.id) || history.stops.has(row.id)) {
            applyComment(history,row,login,repo);
        }
    }
}

async function prepare(route, login, start, force) {
    const cached = !force && readCache(login,route.repo);
    if (cached && cached.synced <= start && start - cached.reconciled < reconcileMs) {
        await updateHistory(cached,route.repo,login);
        return {route,history:cached};
    }
    return {route,history:await fullHistory(route,login)};
}

// GitHub 的评论更新时间不跟随表情。每轮重查所有未回执的原单，包括已确认超时的原单。
async function verify(entries,login) {
    const nodes = new Map(), controls = new Map();
    for (const {route,history} of entries) {
        for (const job of history.jobs.values()) {
            if (!job.task || !job.node || job.marks?.includes(reactions.received)) continue;
            delete job.marks;
            delete job.startedAt;
            delete job.exitedAt;
            delete job.receivedAt;
            nodes.set(job.node,job);
            if (history.synced) {
                const control = history.controls.get(job.pr);
                controls.set(control.node,{repo:route.repo,thread:control.thread});
            }
        }
    }
    const verified = await readReactions(nodes,login,controls);
    for (const [id,control] of controls) {
        if (!verified.has(id)) throw new Error("无法核实开放控制 PR "+control.repo);
    }
}

function unavailable(route,login) {
    return {repo:route.repo,name:route.name,login,error:true,items:[]};
}

async function verifyBatch(entries,login) {
    try {
        await verify(entries,login);
    } catch (error) {
        // 跨仓批量读取失败时隔离重查，单仓异常不影响其他账号。
        if (entries.length > 1) {
            await Promise.all(entries.map(entry=>verifyBatch([entry],login)));
            return;
        }
        const entry = entries[0];
        entry.error = error;
    }
}

export async function syncAccounts(routes,login,{force=false,menu=false,routeOnly=false}={}) {
    const start = Date.now();
    const entries = await Promise.all(routes.map(route=>prepare(route,login,start,force)
        .catch(error=>({route,error}))));
    await verifyBatch(entries.filter(entry=>!entry.error),login);
    return entries.map(({route,history,error})=>{
        if (error) {
            if (routeOnly) throw error;
            console.error(route.repo,error.message);
            return unavailable(route,login);
        }
        const result = summarizeHistory(route,history,menu);
        if (!result.pending && [...history.controls.values()].every(pr=>pr.node)) {
            saveCache(login,route.repo,history,start,history.reconciled??start);
        }
        if (menu) result.login = login;
        return result;
    });
}

// 预览不访问网络，也不参与选仓。环境变量指定的身份不能由 gh 本地配置推断。
export function cachedAccounts(routes) {
    if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_ENTERPRISE_TOKEN ||
        process.env.GITHUB_ENTERPRISE_TOKEN) return [];
    let login;
    try {
        login = execFileSync("gh",["config","get","user","-h",githubHost],{encoding:"utf8",stdio:"pipe"}).trim();
    } catch { return []; }
    return routes.map(route=>{
        const history = readCache(login,route.repo);
        if (!history) return unavailable(route,login);
        return {...summarizeHistory(route,history,true),login,cachedAt:history.synced};
    });
}
