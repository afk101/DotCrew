import {execFileSync, spawnSync} from "node:child_process";
import {appendFileSync, copyFileSync, chmodSync, constants, existsSync, mkdirSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {controlSocket, loopback, sshDir, sshIdentity, timeoutMs, wsPackage} from "./config.mjs";
import {hasDesktopProxy, loopbackHosts} from "./origin.mjs";
import {checkSharedServer} from "./thread.mjs";

const sshHome = join(homedir(), ".ssh");
const options = {stdio:"pipe", encoding:"utf8", timeout:timeoutMs};

function appendLine(file, line) {
    const previous = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (previous.split("\n").includes(line)) return;
    const newline = previous && !previous.endsWith("\n") ? "\n" : "";
    appendFileSync(file, newline + line + "\n", {mode:0o600});
}

function trustLocalHost() {
    const file = join(sshHome, "known_hosts");
    const key = readFileSync("/etc/ssh/ssh_host_ed25519_key.pub", "utf8").trim().split(/\s+/).slice(0,2).join(" ");
    if (existsSync(file)) {
        const match = spawnSync("/usr/bin/ssh-keygen", ["-F", loopback, "-f", file], options);
        if (match.status === 0) {
            if (!match.stdout.includes(" " + key)) throw new Error("本机 SSH 主机指纹与已有记录不符，请先核实 known_hosts");
            return;
        }
        if (match.status !== 1) throw new Error("无法读取 ~/.ssh/known_hosts");
    }
    appendLine(file, loopback + " " + key);
}

function prepareKey() {
    if (spawnSync("/usr/bin/nc", ["-z", "-G", "2", loopback, "22"], options).status !== 0) {
        throw new Error("无法连接 127.0.0.1 的 22 端口。请先在共享设置里打开「远程登录」。");
    }
    mkdirSync(sshDir, {recursive:true, mode:0o700});
    mkdirSync(sshHome, {recursive:true, mode:0o700});
    trustLocalHost();
    if (!existsSync(sshIdentity) && !existsSync(sshIdentity + ".pub")) {
        execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "chatgpt-loopback", "-f", sshIdentity], options);
    }
    if (!existsSync(sshIdentity) || !existsSync(sshIdentity + ".pub")) {
        throw new Error("专用密钥文件不完整，请检查 " + sshDir);
    }
    const key = readFileSync(sshIdentity + ".pub", "utf8").trim();
    const derived = execFileSync("/usr/bin/ssh-keygen", ["-y", "-P", "", "-f", sshIdentity], options);
    if (derived.trim().split(" ")[1] !== key.split(" ")[1]) throw new Error("专用密钥不匹配，请核实原有文件");
    const session = join(sshDir, "desktop-session");
    if (!existsSync(session)) {
        copyFileSync(new URL("./desktop-session", import.meta.url), session, constants.COPYFILE_EXCL);
        chmodSync(session, 0o700);
    }
    appendLine(join(sshHome, "authorized_keys"), `from="${loopback}",command="${session}" ${key}`);
}

function canLogin(identity) {
    return existsSync(identity) && spawnSync("/usr/bin/ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=4",
        "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no",
        "-i", identity, loopback, "/usr/bin/true"], options).status === 0;
}

export function inspectSSH(prepare = false) {
    if (prepare) prepareKey();
    const hosts = loopbackHosts();
    const host = hosts.find(item => item.identity === sshIdentity) ?? hosts[0];
    const identity = host?.identity || sshIdentity;
    if (!canLogin(identity)) {
        if (identity !== sshIdentity && canLogin(sshIdentity)) {
            return {identity:sshIdentity, stage:"connect", hint:"请更新 ChatGPT 本机连接的身份文件，再重新连接。"};
        }
        return {identity, stage:"login", hint:existsSync(identity)
            ? "本机登录失败。请检查远程登录权限、主机指纹和身份文件。" : undefined};
    }
    if (!host || !hasDesktopProxy() || !existsSync(controlSocket)) {
        return {identity, stage:"connect", hint:host ? "请在 ChatGPT 重新连接本机 SSH，等待共享服务启动。" : "请在 ChatGPT 添加本机 SSH 连接。"};
    }
    return {identity, stage:"ready", hostId:host.hostId};
}

export async function verifySteer() {
    const status = inspectSSH();
    if (status.stage !== "ready") throw new Error(status.hint);
    const pkg = join(sshDir, "node_modules/ws/package.json");
    if (!existsSync(pkg) || "ws@" + JSON.parse(readFileSync(pkg)).version !== wsPackage) {
        try {
            execFileSync("npm", ["install", "--prefix", sshDir, "--prefer-offline", "--no-save",
                "--ignore-scripts", "--no-audit", "--no-fund", wsPackage], options);
        } catch {
            throw new Error("安装本机连接组件失败，请检查 npm 和网络后再保存。");
        }
    }
    try { await checkSharedServer(); }
    catch { throw new Error("无法验证 Codex 共享服务，请在 ChatGPT 重新连接本机 SSH。"); }
    return status.hostId;
}
