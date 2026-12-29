import {spawn} from "node:child_process";
import {once} from "node:events";
import {existsSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {createInterface} from "node:readline";
import {setTimeout as wait} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {routingConfig} from "./github.mjs";
import {useSteer} from "./origin.mjs";
import {defaultCodexHome, historyLimit, receiptCheckIntervalMs, receiptCheckTimeoutMs,
    receiptLock, threadPageSize, timeoutMs} from "./config.mjs";

async function openServer(messageId, direct) {
    // Codex 不按消息 ID 去重。让同一条消息的查重和投递共用一把进程锁。
    const args = direct ? [process.execPath, fileURLToPath(new URL("./ssh-rpc.mjs", import.meta.url))]
        : ["codex", "app-server", "--stdio"];
    if (messageId) {
        const lock = join(defaultCodexHome, ".dot-receipt-" + encodeURIComponent(messageId) + ".lock");
        args.unshift(receiptLock, lock);
    }
    const [command, ...params] = args;
    const server = spawn(command, params, {
        env: {...process.env, CODEX_HOME: defaultCodexHome},
        stdio: ["pipe", "pipe", "inherit"], timeout: timeoutMs
    });
    await once(server, "spawn");
    const lines = createInterface({input: server.stdout})[Symbol.asyncIterator]();
    let sequence = 0;
    function send(message) {
        server.stdin.write(JSON.stringify(message) + "\n");
    }
    async function call(method, params) {
        const id = ++sequence;
        send({id, method, params});
        while (true) {
            const {value, done} = await lines.next();
            if (done) throw new Error(`读取 ${method} 超时或服务已退出`);
            const response = JSON.parse(value);
            if (response.id !== id || response.method) continue;
            if (response.error) {
                const {code, message} = response.error;
                throw Object.assign(new Error(`${method} (${code}) ${message}`), {code});
            }
            return response.result;
        }
    }
    return {direct, send, call, close: () => server.stdin.end()};
}

async function* pages(call, method, threadId, turnId) {
    let cursor;
    do {
        const params = {threadId, turnId, cursor, limit: threadPageSize};
        if (method === "thread/items/list") params.sortDirection = "desc";
        const page = await call(method, params);
        yield* page.data;
        cursor = page.nextCursor;
    } while (cursor);
}

function inputText(input) {
    return input.filter(part => part.type === "text").map(part => part.text).join("\n");
}

async function readQueue(call, threadId, clientId) {
    const pending = [];
    for await (const entry of pages(call, "thread/queue/list", threadId)) {
        if (clientId && entry.clientUserMessageId !== clientId) continue;
        pending.push({queueId: entry.id, clientId: entry.clientUserMessageId, text: inputText(entry.input)});
    }
    return pending;
}

async function readHistory(call, threadId, clientId, targetTurn) {
    const history = [];
    for await (const {turnId, item} of pages(call, "thread/items/list", threadId, targetTurn)) {
        if (item.type !== "userMessage" && item.type !== "agentMessage") continue;
        if (clientId && (item.type !== "userMessage" || item.clientId !== clientId)) continue;
        const text = item.type === "userMessage" ? inputText(item.content) : item.text;
        history.push({turnId, type: item.type, clientId: item.clientId, text});
        if (!clientId && history.length === historyLimit) break;
    }
    return history;
}

async function withServer(messageId, direct, run) {
    const server = await openServer(messageId, direct);
    try {
        const init = await server.call("initialize", {
            clientInfo: {name: "dot_receipt_reader", version: "1"},
            capabilities: {experimentalApi: true}
        });
        server.send({method: "initialized"});
        if (server.direct && realpathSync(init.codexHome) !== realpathSync(defaultCodexHome)) {
            throw new Error("直送服务不属于原 Codex 客户端");
        }
        return await run(server.call, server.direct);
    } finally {
        server.close();
    }
}

export function checkSharedServer() {
    return withServer(undefined, true, call => call("thread/loaded/list", {limit:1}));
}

function withThread(threadId, messageId, run) {
    if (!threadId) throw new Error("需要原会话的 threadId");
    const direct = messageId && useSteer(threadId, routingConfig());
    return withServer(messageId, direct, async call => {
        if (!direct) await call("thread/read", {threadId});
        return run(call, direct);
    });
}

export function threadQueue(threadId) {
    return withThread(threadId, undefined, call => readQueue(call, threadId));
}

async function lastTurn(call, threadId) {
    const {data} = await call("thread/turns/list", {threadId, limit: 1, itemsView: "notLoaded"});
    return data[0];
}

async function activeTurn(call, threadId) {
    let {thread} = await call("thread/read", {threadId});
    if (thread.status.type === "notLoaded") {
        if ((await lastTurn(call, threadId))?.status !== "completed") {
            throw new Error("原会话未加载，无法确认上轮已完成，请在本机 SSH 项目中打开原会话");
        }
        const resumed = await call("thread/resume", {threadId});
        if (resumed.thread?.id !== threadId) throw new Error("无法确认已恢复原会话");
        ({thread} = await call("thread/read", {threadId}));
    }
    if (thread.status.type === "idle") return;
    if (thread.status.type !== "active") throw new Error("原会话未加载或不可用，未发送回执");
    const turn = await lastTurn(call, threadId);
    if (turn?.status !== "inProgress" || !turn.id) throw new Error("无法确认当前回合，未发送回执");
    return turn.id;
}

function checkReceipt(matches, receipt) {
    if (matches.length > 1 || matches.some(message => message.text !== receipt)) {
        throw new Error("同一派单 ID 的回执不一致或重复，请核实原会话");
    }
}

async function sendDirect(call, params, marker) {
    const expectedTurnId = await activeTurn(call, params.threadId);
    // 工具运行时，已受理的引导可能暂时不在历史中。断线或超时也保留标记，避免补发两次。
    writeFileSync(marker, "", {flag: "wx"});
    let turnId;
    try {
        turnId = expectedTurnId
            ? (await call("turn/steer", {...params, expectedTurnId})).turnId
            : (await call("turn/start", params)).turn.id;
    } catch (error) {
        if (error.code === -32600 || error.code === -32602) rmSync(marker);
        throw error;
    }
    if (!turnId || (expectedTurnId && expectedTurnId !== turnId)) throw new Error("回执回合不符，送达待核实");
    return turnId;
}

async function confirmDirect(call, params, turnId, marker) {
    const deadline = Date.now() + receiptCheckTimeoutMs;
    do {
        const history = await readHistory(call, params.threadId, params.clientUserMessageId, turnId);
        if (history.length) {
            checkReceipt(history, params.input[0].text);
            if (history[0].turnId !== turnId) throw new Error("历史中的回合不符，送达待核实");
            rmSync(marker);
            return "delivered";
        }
        await wait(receiptCheckIntervalMs);
    } while (Date.now() < deadline);
    throw new Error("Codex 已受理回执，历史尚未确认，送达待核实");
}

export async function threadMessages(threadId, clientId, receipt) {
    if (receipt !== undefined && (!clientId || !receipt.trim())) throw new Error("需要消息 ID 和回执全文");
    return withThread(threadId, receipt === undefined ? undefined : clientId, async (call, direct) => {
        const pending = await readQueue(call, threadId, clientId);
        const history = await readHistory(call, threadId, clientId);
        if (receipt === undefined) return {threadId, pending, history};
        checkReceipt([...pending, ...history], receipt);
        const marker = join(defaultCodexHome, `.dot-receipt-${encodeURIComponent(threadId)}-${encodeURIComponent(clientId)}.sending`);
        if (history.length) {
            rmSync(marker, {force: true});
            return "delivered";
        }
        if (existsSync(marker)) throw new Error("上次直送结果待核实，请只读查询原会话，不要重发");
        if (pending.length) return "already_queued";
        const params = {threadId, clientUserMessageId: clientId, input: [{type: "text", text: receipt}]};
        if (direct) {
            const turnId = await sendDirect(call, params, marker);
            return confirmDirect(call, params, turnId, marker);
        }
        await call("thread/queue/add", params);
        return "queued";
    });
}
