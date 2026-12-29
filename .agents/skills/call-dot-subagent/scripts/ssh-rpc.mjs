import {createRequire} from "node:module";
import {join} from "node:path";
import {createInterface} from "node:readline";
import {controlSocket, sshDir, receiptCheckTimeoutMs} from "./config.mjs";

// 只连已有的共享服务。结束时只关闭本次回执的连接，不停止桌面端。
const WebSocket = createRequire(import.meta.url)(join(sshDir, "node_modules/ws"));
const socket = new WebSocket("ws+unix://" + controlSocket + ":/rpc", {handshakeTimeout: receiptCheckTimeoutMs});
socket.on("open", () => {
    const lines = createInterface({input:process.stdin});
    lines.on("line", line => socket.send(line));
    lines.on("close", () => socket.close());
});
socket.on("message", data => {
    const message = JSON.parse(data);
    if (message.id != null && !message.method) process.stdout.write(JSON.stringify(message) + "\n");
});
socket.on("error", () => {
    console.error("无法连接本机 SSH 的 Codex 共享服务，请在 ChatGPT 重新连接");
    process.exitCode = 1;
});
socket.on("close", () => process.stdin.destroy());
