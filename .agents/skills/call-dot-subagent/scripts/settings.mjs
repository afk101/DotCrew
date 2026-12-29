import {mkdirSync, renameSync, writeFileSync} from "node:fs";
import {dirname} from "node:path";
import {configFile, pageSize} from "./config.mjs";
import {api, checkStrategy, routes, routingConfig, snapshot} from "./github.mjs";

function writable(repo) {
    return !repo.archived && repo.permissions?.push;
}

async function candidates() {
    const known = new Set(routes().map(d => d.repo.toLowerCase()));
    const recent = await api("user/repos?sort=updated&per_page=" + pageSize);
    return recent.filter(r => writable(r) && !known.has(r.full_name.toLowerCase()))
        .map(r => r.full_name);
}

async function verify(repo) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("请填写 owner/repo 格式的仓库全名");
    const info = await api("repos/" + repo).catch(() => {
        throw new Error("无法访问仓库。请检查仓库名、网络和 gh 登录权限。");
    });
    if (!writable(info)) throw new Error("仓库已归档或当前 gh 账号没有写权限");
    if (repo !== info.full_name) throw new Error("请使用 GitHub 返回的仓库全名 " + info.full_name);
    await api("repos/" + repo + "/branches/main").catch(() => {
        throw new Error("无法读取 main 分支，请先初始化仓库或检查网络");
    });
}

async function inspect(repo) {
    await verify(repo);
    const {login} = await api("user");
    const result = await snapshot({repo}, login);
    return {login, activity:result.tracked > result.pending + result.waiting + result.queued};
}

async function save(action, repo, displayName, flag) {
    const name = displayName?.trim();
    if (!name) throw new Error("请输入账号名称");
    if (flag !== "true" && flag !== "false") throw new Error("请选择是否参与派单");
    const enabled = flag === "true";
    // 断网时也要能暂停已有仓库。新增或启用前重新检查 GitHub。
    if (action === "add" || enabled) await verify(repo);
    const config = routingConfig();
    const all = config.dots;
    const match = all.find(d => d.repo.toLowerCase() === repo.toLowerCase());
    if (action === "add" && match) throw new Error("仓库已添加，请从账号设置中选择");
    if (action === "edit" && match?.repo !== repo) throw new Error("仓库配置已变化，请重新选择");
    if (all.some(d => d !== match && d.name === name)) throw new Error("这个账号名称已使用");
    if (match) Object.assign(match, {name, enabled});
    else {
        all.push({name, repo, enabled});
        config.priority.push(repo);
    }
    return writeConfig(config);
}

function writeConfig(config) {
    checkStrategy(config);
    mkdirSync(dirname(configFile), {recursive:true});
    const temp = configFile + "." + process.pid;
    writeFileSync(temp, JSON.stringify(config, null, 2) + "\n");
    renameSync(temp, configFile);
    return {saved:true};
}

async function main([action, ...args]) {
    if (action === "sshCheck" || action === "sshPrepare") {
        const {inspectSSH} = await import("./ssh-setup.mjs");
        return inspectSSH(action === "sshPrepare");
    }
    if (action === "receipt") {
        const [receiptMode] = args;
        if (receiptMode === "queue") return writeConfig({...routingConfig(), receiptMode});
        if (receiptMode !== "steer") throw new Error("请选择 Queue 或 Steer");
        const {verifySteer} = await import("./ssh-setup.mjs");
        const receiptHostId = await verifySteer();
        return writeConfig({...routingConfig(), receiptMode, receiptHostId});
    }
    if (action === "timeout") {
        const acceptanceMinutes = Number(args[0]);
        if (!Number.isSafeInteger(acceptanceMinutes) || acceptanceMinutes < 1) throw new Error("分钟数必须是正整数");
        return writeConfig({...routingConfig(), acceptanceMinutes});
    }
    if (action === "strategy") {
        const [strategy,order] = args;
        return writeConfig({...routingConfig(), strategy, priority:JSON.parse(order)});
    }
    const [repo, name, flag] = args;
    if (action === "identity") {
        const {login} = await api("user");
        if (!login) throw new Error("无法确认 GitHub 发单账号，请检查 gh 登录状态。");
        return {login};
    }
    if (action === "list") return {repos:await candidates()};
    if (action === "check") return inspect(repo);
    if (action === "add" || action === "edit") return save(action, repo, name, flag);
    throw new Error("未知设置操作");
}

main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
    const action = process.argv[2] ?? "";
    const fallback = action.startsWith("ssh") ? "请检查本机 SSH 权限和 ChatGPT 的连接设置。" :
        ["receipt","timeout"].includes(action) ? "请检查本机配置目录的权限和 dots.json。" :
        "操作失败，请检查 gh 登录、网络及 dots.json 配置。";
    const message = error.code || error instanceof SyntaxError ? fallback : error.message;
    console.log(JSON.stringify({error: message}));
    process.exitCode = 1;
});
