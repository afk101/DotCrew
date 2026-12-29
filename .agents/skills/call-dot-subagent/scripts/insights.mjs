import {readFileSync} from "node:fs";
import {sessionIndex} from "./config.mjs";
import {inspectDispatch} from "./github.mjs";
import {threadMessages} from "./thread.mjs";
import {savedHost} from "./origin.mjs";

// 只为本次快照中的会话取名。索引缺失或正在追加时，仍按原会话链接分组。
export function addSessionNames(accounts) {
    let index;
    try {
        index = readFileSync(sessionIndex, "utf8");
    } catch {
        index = "";
    }
    const names = new Map();
    for (const line of index.split("\n")) {
        if (!line) continue;
        try {
            const {id, thread_name} = JSON.parse(line);
            if (id && typeof thread_name === "string") names.set("codex://threads/" + id, thread_name);
        } catch { continue; }
    }
    for (const account of accounts) {
        for (const job of account.items.concat(account.olderItems ?? [])) {
            if (!job.session) continue;
            job.sessionName = names.get(job.session);
            const host = savedHost(new URL(job.session).pathname.slice(1));
            if (host && host !== "local") job.session += "?hostId=" + encodeURIComponent(host);
        }
    }
}

// 仅返回本轮的证据，不把消息正文带进菜单栏，也不补发或写表情。
export function receiptEvidence(url, {pending, history}) {
    const matches = [...pending, ...history];
    const linked = matches.length === 1 && matches[0].text.split(/\s+/).some(part => part.endsWith(url));
    return {pending: pending.length, history: history.length, linked};
}

export async function diagnose(url, thread, task, login) {
    const github = await inspectDispatch(url, thread, task, login);
    try {
        return {github, ...receiptEvidence(url, await threadMessages(thread, task))};
    } catch {
        return {github};
    }
}
