import {actionDefaults, chatgptTabPattern, linkKey, logKey, nativeAccess, statusKey, staleMs} from "./config.js";
import {syncMenu} from "./menu.js";
import {currentAccount} from "./account.js";

const ui = id => document.getElementById(id);
const record = logEvent => chrome.runtime.sendMessage({logEvent}).catch(() => {});
function displayLog(log) {
    const lines = log?.day === new Date().toDateString() ? log.lines : [];
    ui("entries").textContent = lines.join("\n") || "今天还没有记录";
}
ui("logs").ontoggle = async () => {
    if (ui("logs").open) displayLog((await chrome.storage.local.get(logKey))[logKey]);
};
let view;
function displayAccount(account) {
    const login = view?.kind === "login";
    const name = login ? "请登录 ChatGPT" : account?.name || "ChatGPT 账号";
    const info = [account?.email, account?.workspace, account?.plan].filter(Boolean).join("  ·  ");
    ui("avatar").textContent = login || !account?.name ? "D" : [...name][0].toUpperCase();
    ui("name").textContent = name;
    ui("meta").textContent = login ? "登录后将继续检查" : info || (account?.name ? "账号信息来自当前页面" : "当前页面未显示账号信息");
    ui("meta").title = ui("meta").textContent;
}

function displayStatus(status) {
    view = status && Date.now() - status.checked <= staleMs ? status : null;
    const ready = view?.kind === "ready";
    const login = view?.kind === "login";
    const permission = view?.kind === "permission";
    ui("state").textContent = ready ? "已连接" : login ? "需要登录" : permission ? "缺少权限" : "待检查";
    ui("state").classList.toggle("ok", ready);
    ui("show").textContent = permission ? "允许站点访问" : login ? "去登录 ↗" : "打开 Dot ↗";
    for (const key of ["approvals","questions"]) ui(key).textContent = ready ? view[key] : "—";
    ui("time").textContent = status?.success ? new Date(status.success).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"}) : "—";
    ui("notice").textContent = view?.title || "还没有最新结果，请点「立即检查」";
    ui("notice").hidden = ready && !view.attention;
    if (login) displayAccount();
}

async function readAccount() {
    displayAccount(await currentAccount().catch(() => null));
}

async function inspect() {
    ui("inspect").disabled = true;
    ui("inspect").textContent = "检查中…";
    try {
        if (!await chrome.runtime.sendMessage("inspect")) throw Error();
        void readAccount();
    } catch {
        ui("feedback").textContent = "无法联系插件，请重新加载扩展";
    } finally {
        ui("inspect").disabled = false;
        ui("inspect").textContent = "立即检查";
    }
}

async function save(input) {
    input.disabled = true;
    try {
        await chrome.storage.local.set({[input.id]: input.checked});
        ui("feedback").textContent = input.checked ? "已开启，将处理当前待办" : "已关闭，这类卡片将留给你处理";
        void inspect();
    } catch {
        input.checked = !input.checked;
        ui("feedback").textContent = "设置未能保存，请重试";
    } finally {
        input.disabled = false;
    }
}

ui("inspect").onclick = inspect;
ui("show").onclick = async () => {
    if (view?.kind === "permission") {
        if (await chrome.permissions.request({origins:[chatgptTabPattern]})) void inspect();
        return;
    }
    await chrome.runtime.sendMessage("show");
    window.close();
};

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && changes[statusKey]) {
        displayStatus(changes[statusKey].newValue);
        if (view?.kind === "ready") void readAccount();
    }
    if (area === "local") {
        if (changes[logKey] && ui("logs").open) displayLog(changes[logKey].newValue);
        if (changes[linkKey]) displayLink(changes[linkKey].newValue);
        for (const key of Object.keys(actionDefaults)) {
            if (changes[key]) ui(key).checked = changes[key].newValue ?? actionDefaults[key];
        }
    }
});
displayStatus((await chrome.storage.session.get(statusKey))[statusKey]);
void readAccount();
try {
    const settings = await chrome.storage.local.get(actionDefaults);
    for (const key of Object.keys(actionDefaults)) {
        const input = ui(key);
        input.checked = settings[key];
        input.disabled = false;
        input.onchange = () => save(input);
    }
} catch {
    ui("feedback").textContent = "设置读取失败，请重新打开插件";
}

function displayLink(link) {
    ui("binding").hidden = !link;
    ui("binding").textContent = link ? link.name + " · " + link.profile : "";
}
displayLink((await chrome.storage.local.get(linkKey))[linkKey]);
const params = new URLSearchParams(location.search);
if (params.has("connect")) {
    document.body.classList.add("pairing");
    ui("connect").hidden = false;
    ui("pair").onclick = async () => {
        ui("pair").disabled = true;
        try {
            if (!await chrome.permissions.request(nativeAccess)) {
                void record("denied");
                ui("pairInfo").textContent = "未授权。插件仍可独立使用，允许连接后菜单栏才能显示状态。";
                return;
            }
            const link = await syncMenu(params.get("connect"));
            void record("connected");
            displayLink(link);
            ui("pairTitle").textContent = "已连接 " + link.name;
            ui("pairInfo").textContent = "点菜单栏的小幽灵查看结果。关闭此页不会中断自动处理。";
            ui("pair").hidden = true;
            void inspect();
        } catch {
            void record("pairFailed");
            ui("pairInfo").textContent = "连接没有完成。请打开 DotCrew，在「继续设置」中重新连接。";
        } finally {
            ui("pair").disabled = false;
        }
    };
}
if (params.has("show") && view?.kind !== "permission") ui("show").click();
if (params.has("settings")) {
    document.body.classList.add("pairing");
    void inspect();
}
