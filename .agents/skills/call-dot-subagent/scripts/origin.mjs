import {execFileSync, spawnSync} from "node:child_process";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {desktopDatabase, loopback, sshDir} from "./config.mjs";

function desktopValues(key) {
    if (!existsSync(desktopDatabase)) return [];
    const rows = execFileSync("/usr/bin/sqlite3", ["-readonly", "-json", "-cmd", ".timeout 1500",
        desktopDatabase, `SELECT value FROM settings WHERE key='${key}'`], {encoding:"utf8", stdio:"pipe"});
    return JSON.parse(rows || "[]").map(row => JSON.parse(row.value));
}

export function loopbackHosts() {
    return desktopValues("codex-managed-remote-connections").flat().filter(host =>
        host.hostId && host.hostname === loopback && (host.sshPort ?? 22) === 22);
}

// 共享服务在桌面端断开后仍可能运行，另查当前用户的本机 SSH 转发进程。
export function hasDesktopProxy() {
    return spawnSync("pgrep", ["-u", String(process.getuid()), "-f",
        "^(/usr/bin/)?ssh .* 127[.]0[.]0[.]1 .*app-server proxy"], {stdio:"ignore"}).status === 0;
}

function recentHost(threadId) {
    let latest = 0;
    let host;
    for (const times of desktopValues("thread-user-activity-times-v1")) {
        for (const [key, time] of Object.entries(times)) {
            if (!key.includes(threadId)) continue;
            const [hostId, id] = JSON.parse(key);
            if (id === threadId && time > latest) {
                latest = time;
                host = hostId;
            }
        }
    }
    return host;
}

function originFile(threadId) {
    return join(sshDir, "threads", encodeURIComponent(threadId) + ".txt");
}

export function savedHost(threadId) {
    const file = originFile(threadId);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

// 桌面端只保留最近的活动记录。派单时留存连接 ID，避免长任务完成时找不到来源。
export function rememberOrigin(link) {
    const url = new URL(link);
    if (url.protocol !== "codex:" || url.host !== "threads" || !/^\/[\w-]+$/.test(url.pathname)) {
        throw new Error("请提供当前会话的 codex://threads/<会话 ID> 链接");
    }
    const id = url.pathname.slice(1);
    let host = url.searchParams.get("hostId");
    if (!host) {
        try { host = recentHost(id); } catch { return; }
    }
    if (!host || host === "local" && !existsSync(originFile(id))) return;
    mkdirSync(join(sshDir, "threads"), {recursive:true, mode:0o700});
    writeFileSync(originFile(id), host, {mode:0o600});
}

export function useSteer(threadId, {receiptMode, receiptHostId}) {
    if (receiptMode !== "steer") return false;
    if (!receiptHostId) throw new Error("请在「回执方式」重新检查本机 SSH 连接");
    const host = savedHost(threadId) ?? recentHost(threadId);
    if (!host || host === "local") return false;
    if (host !== receiptHostId || !loopbackHosts().some(entry => entry.hostId === host) || !hasDesktopProxy()) {
        throw new Error("原会话的本机 SSH 未连接，请在 ChatGPT 重新连接，回执未入队");
    }
    return true;
}
