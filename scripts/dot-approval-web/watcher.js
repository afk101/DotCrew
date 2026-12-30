import {
    statusKey, actionDefaults, approvalChoiceSelector, approvalControls, approvalGroupLabels, chatgptTabPattern, dotEntryPath, dotLandingPage, dotRoomPath,
    dotSite, dotTabKey, dotURLKey, draftSelector, pollAlarm, pollIntervalMinutes, retryAlarm, retryDelayMinutes,
    signInPath, signInSelector, verifiedDotTabKey, linkKey, logKey, pollSlotKey
} from "./config.js";
import {scanChatGPTPage} from "./scan.js";
import {schedulePolling, syncMenu} from "./menu.js";
import {record} from "./log.js";

function isChatGPTPage(url) {
    return url?.startsWith(`${dotSite}/`) === true;
}

function isDotRoom(url) {
    if (!isChatGPTPage(url)) return false;
    const route = new URL(url);
    return route.origin === dotSite && dotRoomPath.test(route.pathname) && !route.search && !route.hash;
}

function isSignInPage(url) {
    return isChatGPTPage(url) && signInPath.test(new URL(url).pathname);
}

function isDotEntry(url) {
    return isChatGPTPage(url) && dotEntryPath.test(new URL(url).pathname);
}

async function findDotTab() {
    const [tabs, session, saved] = await Promise.all([
        chrome.tabs.query({}), chrome.storage.session.get(dotTabKey), chrome.storage.local.get(dotURLKey)
    ]);
    const trackedId = session[dotTabKey];
    const savedURL = isDotRoom(saved[dotURLKey]) ? saved[dotURLKey] : undefined;
    // 站内跳转和加载中仍跟踪原标签。已离站的标签可能已被用来预览本地文件。
    const tracked = tabs.find(({id, incognito}) => id === trackedId && id != null && !incognito);
    if (tracked && (!savedURL || isChatGPTPage(tracked.url) || !isReadable(tracked))) {
        return {tab: tracked, trackedId, savedURL};
    }

    // 只从已有标签中认领明确的 Dot 主对话。Chrome 恢复标签时，地址可能还在等待提交。
    const rooms = tabs.filter(({id, incognito, pendingUrl, url}) => id != null && !incognito &&
        isDotRoom(pendingUrl ?? url) && (!savedURL || (pendingUrl ?? url) === savedURL));
    // 只替换曾经读到过主对话的标签。补开的新标签未读到消息前，跨站登录或重定向不再开页。
    if (tracked && !rooms.length && (await chrome.storage.session.get(verifiedDotTabKey))[verifiedDotTabKey] !== trackedId) {
        return {tab: tracked, trackedId, savedURL};
    }
    return {tab: rooms.length === 1 ? rooms[0] : undefined, ambiguous: rooms.length > 1, trackedId, savedURL};
}

async function openDotTab(url) {
    const windows = (await chrome.windows.getAll({windowTypes: ["normal"]}))
        .filter(window => !window.incognito && window.id != null);
    const window = windows.find(window => window.focused) ?? windows[0];
    if (!window) {
        // 静默启动后可能没有窗口。macOS Chrome 有时忽略创建时的最小化参数，按返回状态补做最小化。
        const created = await chrome.windows.create({url, focused: false, state: "minimized", type: "normal"});
        if (created?.id != null && created.state !== "minimized") {
            await chrome.windows.update(created.id, {state: "minimized"});
        }
        return created?.tabs?.[0];
    }
    // 只在已有窗口里追加后台标签，保留原选中标签和窗口焦点。
    return chrome.tabs.create({windowId: window.id, active: false, url});
}

async function report(badge, title, kind = "waiting", state) {
    const previous = (await chrome.storage.session.get(statusKey))[statusKey];
    const status = {
        kind, title, checked: Date.now(), version:chrome.runtime.getManifest?.().version,
        monitoring: (await chrome.alarms.get(pollAlarm))?.periodInMinutes === pollIntervalMinutes,
        success: state?.ready ? Date.now() : previous?.success,
        room: state?.room, items: state?.items,
        approvals: state?.approvals, questions: state?.questions, attention: Boolean(state?.dialog || state?.submitting)
    };
    await chrome.storage.session.set({[statusKey]: status});
    // 未连接或菜单栏暂时不可用时，不阻塞扫描。
    const event = status.attention ? "dialog" : state?.pending ? "pending" :
        state?.confirmed ? "confirmed" : state?.hasDraft ? "draft" : kind;
    void record(event);
    void syncMenu().catch(() => record("syncFailed"));
    await Promise.all([chrome.action.setBadgeText({text: badge}), chrome.action.setTitle({title})]);
}

async function hasSiteAccess() {
    if (await chrome.permissions.contains({origins: [chatgptTabPattern]})) return true;
    await report("?", "Chrome 尚未授予扩展访问 ChatGPT 的站点权限", "permission");
    return false;
}

function isReadable(tab) {
    return tab.status === "complete" && !tab.pendingUrl && !tab.discarded && !tab.frozen;
}

async function isInBackground(tab) {
    // Chrome 把最小化窗口的唯一标签也标为选中。此时仍可在后台加载。
    return !tab.active || (await chrome.windows.get(tab.windowId)).state === "minimized";
}

async function inspectDotPage(tab, readApprovals, command) {
    const [injection] = await chrome.scripting.executeScript({
        target: {tabId: tab.id}, func: scanChatGPTPage, args: [tab.url, {
            readApprovals, actionDefaults, roomPath: dotRoomPath.source, groupLabels: approvalGroupLabels, choiceSelector: approvalChoiceSelector,
            controls: approvalControls, signInSelector, draftSelector, command:command ?? null
        }]
    });
    return injection?.result;
}

async function reportSessionProblem(state) {
    if (state?.signInRequired) {
        await chrome.storage.session.set({[verifiedDotTabKey]: null});
        await report("?", "请在 Dot 标签完成 ChatGPT 登录", "login");
        return true;
    }
    if (state?.offline) {
        await report("?", "网络已离线，恢复连接后继续检查", "offline");
        return true;
    }
    return false;
}

async function readDotEntry(tab) {
    if (!isChatGPTPage(tab.url)) {
        await report("?", "等待 Dot 标签完成登录或网页跳转");
        return;
    }
    // 首页和普通对话可能由重定向或用户导航打开。等待原标签回到 Dot，不扫描或改写这些页面。
    if (!isDotEntry(tab.url)) {
        await report("?", "Dot 标签未进入主对话，请在该标签打开 Dot");
        return;
    }
    const state = await inspectDotPage(tab, false);
    if (await reportSessionProblem(state)) return;
    if (isDotRoom(state?.roomURL) && await isInBackground(tab)) {
        const current = await chrome.tabs.get(tab.id);
        if (current.url === tab.url && isReadable(current) && await isInBackground(current)) {
            await chrome.tabs.update(tab.id, {url: state.roomURL});
            return;
        }
    }
    await report("…", "等待 Dot 网页进入主对话");
}

// 加载中不作为待办。重试用一次性闹钟，扩展后台休眠后也能继续。
async function waitForMessages(retry) {
    if (retry) return report("?", "两次检查都没有读到消息，请打开 Dot 原会话核对页面。");
    if (!await chrome.alarms.get(retryAlarm)) {
        await chrome.alarms.create(retryAlarm, {delayInMinutes:retryDelayMinutes});
    }
    await report("…", "正在加载 Dot 消息，稍后自动复查", "loading");
}

let observedTabId;
async function scan(refresh, retry, inspectOnly = false) {
    if (retry && (await chrome.storage.session.get(statusKey))[statusKey]?.kind !== "loading") return;
    if (!(await hasSiteAccess())) return;
    const target = await findDotTab();
    if (target.ambiguous) {
        await report("?", "发现多个待绑定的 Dot 标签，请保留一个");
        return;
    }
    const tab = target.tab ?? await openDotTab(target.savedURL ?? dotLandingPage);
    observedTabId = tab?.id;
    if (observedTabId == null) return;
    if (observedTabId !== target.trackedId) await chrome.storage.session.set({[dotTabKey]: observedTabId});

    if (isSignInPage(tab.url)) return reportSessionProblem({signInRequired: true});
    if (tab.discarded || tab.frozen) {
        // 回收的网页没有可读取的 DOM，后台重载原标签后由加载事件重新检查。
        await report("…", "等待后台 Dot 标签恢复");
        if ((refresh || inspectOnly) && (isDotRoom(tab.url) || isDotEntry(tab.url)) && await isInBackground(tab)) {
            const current = await chrome.tabs.get(tab.id);
            if (current.url === tab.url && !current.pendingUrl && await isInBackground(current)) {
                await chrome.tabs.reload(tab.id);
            }
        }
        return;
    }
    if (!isReadable(tab)) {
        if (isDotRoom(tab.url)) return waitForMessages(retry);
        await report("…", "等待 Dot 页面加载");
        return;
    }

    if (!isDotRoom(tab.url)) return readDotEntry(tab);

    if (target.savedURL && target.savedURL !== tab.url) {
        return report("?", "当前标签与原 Dot 不同，请打开原会话核实", "changed");
    }

    // 补开只恢复监测，不执行卡片操作。
    const state = await inspectDotPage(tab, true, inspectOnly ? {action:"inspect"} : undefined);
    if (await reportSessionProblem(state)) return;
    // 仅记录已确认可读的主对话地址，浏览器重启后可从原地址继续。
    if (state?.ready) {
        state.room = tab.url;
        if (tab.url !== target.savedURL) await chrome.storage.local.set({[dotURLKey]: tab.url});
        await chrome.storage.session.set({[verifiedDotTabKey]: tab.id});
    }
    const result = (badge, title) => report(badge, title, state?.ready ? "ready" : "waiting", state);
    if (state?.submitting || state?.dialog) {
        await result("!", "Dot 正在提交或等待确认，请打开 Dot 查看");
        return;
    }
    if (state?.pending) {
        await result(state.pending > 99 ? "99+" : String(state.pending), `Dot 有 ${state.pending} 项待处理，点击查看网页`);
        return;
    }
    if (!state?.ready) return waitForMessages(retry);
    if (state.confirmed) {
        await result("", `Dot 本轮已确认 ${state.confirmed} 项`);
        return;
    }
    if (state.hasDraft) {
        await result("", "Dot 页面有未发送的编辑内容，暂缓重载");
        return;
    }
    await result("", "当前已加载的 Dot 消息未检测到待处理的卡片");

    // 刷新前回读标签地址和窗口状态，避免打断用户刚切到的页面。
    if (!refresh || state.items?.length || !(await isInBackground(tab))) return;
    const current = await chrome.tabs.get(tab.id);
    if (current.url !== tab.url || !isReadable(current) || !(await isInBackground(current))) return;
    await waitForMessages(false);
    await chrome.tabs.reload(tab.id);
}

// 分钟轮询与重载读回串行完成，避免前一轮请求尚未读回时再次重载。
let queued = Promise.resolve();
function enqueueScan(refresh, retry = false, inspectOnly = false) {
    queued = queued.catch(() => {}).then(() => scan(refresh, retry, inspectOnly)).catch(() => report("?", "本轮 Dot 状态未确认"));
    return queued;
}

async function ensurePolling() {
    const alarm = await chrome.alarms.get(pollAlarm);
    if (alarm?.periodInMinutes !== pollIntervalMinutes) {
        await schedulePolling((await chrome.storage.local.get(pollSlotKey))[pollSlotKey] ?? "");
    }
}

async function start(updating = false) {
    void record();
    await ensurePolling();
    // 升级后的首次读回只核对页面，不因更新插件而执行审批或回答。
    enqueueScan(false, false, updating);
}

chrome.runtime.onInstalled.addListener(details => void start(details?.reason === "update").catch(() => report("?", "Dot 定时器启动未确认")));
chrome.runtime.onStartup.addListener(() => void start().catch(() => report("?", "Dot 定时器启动未确认")));
chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === logKey) void record();
    if (alarm.name === pollAlarm) enqueueScan(true);
    if (alarm.name === retryAlarm) enqueueScan(false,true);
});
chrome.tabs.onRemoved.addListener(id => {
    if (observedTabId == null || id === observedTabId) enqueueScan(false);
});
chrome.windows.onCreated.addListener(() => enqueueScan(false));
chrome.tabs.onUpdated.addListener((id, change, tab) => {
    // 页面内路由切换、登录完成和标签回收都会触发读回，无需等待下一轮定时器。
    if ((id === observedTabId || isChatGPTPage(tab.url)) &&
        (change.url || change.status === "complete" || change.discarded != null || change.frozen != null)) enqueueScan(false);
});
chrome.permissions.onAdded.addListener(() => enqueueScan(false));
chrome.permissions.onRemoved.addListener(() => enqueueScan(false));
async function showDot() {
    // 图标只作为查看当前 Dot 或继续登录的快捷入口，标签的创建和恢复由后台处理。
    try {
        if (!(await hasSiteAccess())) return;
        const target = await findDotTab();
        let tab = target.tab;
        // 受管标签可能已被拿去聊天。优先聚焦原地址，不覆盖用户的其他对话或草稿。
        if (target.savedURL && tab?.url !== target.savedURL && !isSignInPage(tab?.url)) {
            const tabs = await chrome.tabs.query({});
            tab = tabs.find(t => !t.incognito && (t.pendingUrl ?? t.url) === target.savedURL)
                ?? await openDotTab(target.savedURL);
            if (tab) await chrome.storage.session.set({[dotTabKey]:tab.id});
        } else if (!tab && !target.ambiguous) {
            await enqueueScan(false);
            tab = (await findDotTab()).tab;
        }
        if (!tab) return;
        // 仅用户主动点击时返回主对话，定时检查不会改写普通聊天页。
        if (isChatGPTPage(tab.url) && !isDotRoom(tab.url) && !isSignInPage(tab.url) && !isDotEntry(tab.url)) {
            tab = await openDotTab(target.savedURL ?? dotLandingPage);
            if (!tab) return;
            await chrome.storage.session.set({[dotTabKey]:tab.id});
        }
        await chrome.tabs.update(tab.id, {active: true});
        const window = await chrome.windows.get(tab.windowId);
        await chrome.windows.update(tab.windowId, window.state === "minimized"
            ? {state: "normal", focused: true} : {focused: true});
        enqueueScan(false);
    } catch {
        await report("?", "Dot 标签已关闭或不可用");
    }
}

// 有弹窗时 Chrome 不触发 onClicked，弹窗内的“打开 Dot”仍沿用原入口。
chrome.action.onClicked.addListener(showDot);

async function runCommand(command) {
    const link = (await chrome.storage.local.get(linkKey))[linkKey];
    if (!link?.token || link.token !== command.token) return "changed";
    // 第一次检查及 Chrome 刚重启时，菜单栏可能还没有主会话地址。
    if (command.action === "ensure") {
        try { await ensurePolling(); } catch { return "timer"; }
        if ((await chrome.alarms.get(pollAlarm))?.periodInMinutes !== pollIntervalMinutes) return "timer";
        try {
            await scan(false, false, true);
        } catch {
            // Chrome 的网络错误页也可能保留原地址，但不允许注入脚本。插件仍可回应。
            if (globalThis.navigator?.onLine === false) await reportSessionProblem({offline:true});
            else await report("?", "网页不可读，请核对原会话");
        }
        return "checked";
    }
    const {tab, savedURL} = await findDotTab();
    if (!tab || !isReadable(tab) || !isDotRoom(command.room) || command.room !== savedURL ||
        tab.url !== savedURL) return "changed";
    observedTabId = tab.id;
    const result = await inspectDotPage(tab, true, command);
    // 只读复查不运行自动审批，避免一次手动操作顺带处理其他消息。
    const state = command.action === "inspect" ? result : await inspectDotPage(tab, true, {action:"inspect"});
    if (state?.ready) {
        state.room = savedURL;
        await report(state.pending ? String(state.pending) : "", "已检查 Dot 主对话", "ready", state);
    }
    return result?.outcome ?? (result?.ready ? "checked" : "changed");
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.logEvent) {
        record(message.logEvent).then(respond);
        return true;
    }
    if (message?.command && sender.url?.startsWith(chrome.runtime.getURL("command.html?"))) {
        queued = queued.catch(() => {}).then(() => runCommand(message.command))
            .then(respond, () => respond("unknown"));
        return true;
    }
    if (message !== "inspect" && message !== "show") return;
    const work = message === "show" ? showDot() : enqueueScan(false);
    work.then(() => respond(true), () => respond(false));
    return true;
});
