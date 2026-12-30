import {spawn, execFileSync} from "node:child_process";
import {readdirSync, realpathSync} from "node:fs";
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";

// 只把账号标识交给菜单。授权链接、原始错误和凭据都不进入网页或日志。
function identity(account) {
    if (!account) return {};
    if (account.type === "chatgpt") return {identity: account.email || "ChatGPT"};
    if (account.type === "apiKey") return {identity: "API Key"};
    return {identity: account.type};
}

export async function clientAccount(home, login, timeout, open = url => execFileSync("/usr/bin/open", [url], {stdio:"ignore"})) {
    // 首次启动 app-server 会创建数据库。只浏览空目录时保留它的初始状态。
    if (!login && !readdirSync(home).length) return {};
    const env = {...process.env, CODEX_HOME: home};
    for (const key of ["CODEX_API_KEY", "OPENAI_API_KEY", "CODEX_ACCESS_TOKEN", "CODEX_ELECTRON_USER_DATA_PATH"]) delete env[key];
    const server = spawn("codex", ["app-server", "--stdio"], {env, cwd:home, stdio:["pipe","pipe","ignore"]});
    const lines = createInterface({input:server.stdout});
    let loginId, issue;
    function stop(reason) {
        issue = reason;
        server.kill("SIGKILL");
        lines.close();
    }
    const cancel = () => stop("已取消登录。");
    const timer = setTimeout(() => stop(login ? "登录超时，请重新登录。" : "检查超时，请刷新。"), timeout);
    process.once("SIGTERM", cancel);
    server.on("error", () => stop("无法启动 Codex，请检查 Codex CLI。"));
    server.stdin.on("error", () => lines.close());
    const send = message => server.stdin.write(JSON.stringify(message) + "\n");
    const read = () => send({id:3, method:"account/read", params:{refreshToken:false}});
    try {
        send({id:1, method:"initialize", params:{clientInfo:{name:"dotcrew",version:"1"}}});
        for await (const line of lines) {
            const {id,method,params,result,error} = JSON.parse(line);
            if (method === "account/login/completed" && loginId && params.loginId === loginId) {
                if (!params.success) return {error:"登录未完成，请重试。"};
                read();
            }
            if (method || !id) continue;
            if (error) break;
            if (id === 1) {
                if (realpathSync(result.codexHome) !== realpathSync(home)) return {error:"Codex 使用的目录不一致，请检查配置。"};
                send({method:"initialized"});
                if (login) send({id:2, method:"account/login/start", params:{type:"chatgpt"}});
                else read();
            } else if (id === 2) {
                loginId = result.loginId;
                if (!loginId || !result.authUrl) break;
                try { open(result.authUrl); }
                catch { return {error:"无法打开浏览器，请检查默认浏览器后重试。"}; }
            } else if (id === 3) {
                if (login && result.account?.type !== "chatgpt") return {error:"未能确认登录，请重新检查。"};
                return identity(result.account);
            }
        }
    } finally {
        clearTimeout(timer);
        process.off("SIGTERM", cancel);
        lines.close();
        server.stdin.end();
        server.kill();
    }
    return {error:issue || (login ? "无法完成登录，请检查 Codex 配置后重试。" : "无法读取账号，请检查 Codex CLI 和配置。")};
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [action, home, timeout] = process.argv.slice(2);
    const result = await clientAccount(home, action === "login", Number(timeout))
        .catch(() => ({error:"无法读取 Codex 账号，请检查配置。"}));
    console.log(JSON.stringify(result));
}
