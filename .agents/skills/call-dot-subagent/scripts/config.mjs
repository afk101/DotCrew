import {homedir} from "node:os";
import {join} from "node:path";

export const configDir = join(homedir(), ".config/call-dot-subagent");
export const configFile = join(configDir, "dots.json");
export const strategies = ["roundRobin", "manual"];
export const defaultCodexHome = join(homedir(), ".codex");
export const capacity = 6;
export const recentLimit = 12;
export const pageSize = 100;
export const timeoutMs = 30000;
export const historyLimit = 10;
export const threadPageSize = 32;
export const receiptLock = "/usr/bin/lockf";
export const sshDir = join(configDir, "ssh");
export const sshIdentity = join(sshDir, "chatgpt-loopback");
export const loopback = "127.0.0.1";
export const desktopDatabase = join(defaultCodexHome, ".codex-global-state.sqlite");
export const controlSocket = join(defaultCodexHome, "app-server-control/app-server-control.sock");
export const wsPackage = "ws@8.23.4";
export const receiptCheckIntervalMs = 200;
export const receiptCheckTimeoutMs = 5000;
// 只需回溯新协议上线以后的状态，旧单仍可出现在最近列表中。
export const protocolStart = "2026-12-23T04:18:00Z";
export const states = ["queued", "running", "exited", "received"];
export const reactions = {running: "rocket", exited: "-1", received: "eyes"};
export const reactionNames = {ROCKET: "rocket", THUMBS_DOWN: "-1", EYES: "eyes"};
export const stopCommand = "/stop-dot-subagent";
export const reactionTimeLimit = 20;
export const sessionIndex = join(defaultCodexHome, "session_index.jsonl");

export const cacheFile = join(configDir, "cache", "dispatches.sqlite");
export const reconcileMs = 6 * 60 * 60 * 1000;
export const overlapMs = 60 * 1000;
export const githubHost = process.env.GH_HOST || "github.com";
