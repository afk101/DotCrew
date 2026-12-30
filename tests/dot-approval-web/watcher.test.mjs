import assert from "node:assert/strict";
import test from "node:test";
import {dotLandingPage, dotTabKey, dotURLKey, linkKey, logKey, pollAlarm, pollSlotKey, retryAlarm} from "../../scripts/dot-approval-web/config.js";

const roomURL = `${dotLandingPage}/example~room`;
const loginURL = "https://chatgpt.com/auth/login?next=/dots";
const regularTab = {id: 1, windowId: 1, url: "https://chatgpt.com/c/example", active: true, status: "complete"};
const regularWindow = {id: 1, focused: true, state: "normal"};
const ready = {ready: true, pending: 0, submitting: false, dialog: false, hasDraft: false};

async function launchWatcher({tabs, windows, stored = {}, pending = ready, alarms = new Map()}, instance) {
    const listeners = {};
    const event = name => ({addListener: callback => { listeners[name] = callback; }});
    const history = {opened: [], newWindows: [], updated: [], windowUpdates: [], reloaded: [], reads: []};
    const browser = {tabs, windows, history, local: stored, session: {}, allowed: true, pending, badge: "", title: ""};
    const storage = area => ({
        get: async key => typeof key === "string" ? {[key]: browser[area][key]} : {...key,...browser[area]},
        set: async entries => Object.assign(browser[area], entries)
    });
    let nextTabId = 10;
    const settle = () => new Promise(resolve => setImmediate(resolve));

    // 通过扩展实际注册的 Chrome 事件触发检查，记录所有会改变页面或焦点的调用。
    globalThis.chrome = {
        runtime: {onMessage: event("message"), onInstalled: event("installed"), onStartup: event("startup")},
        alarms: {
            onAlarm: event("alarm"),
            get: async name => alarms.get(name),
            create: async (name, info) => { alarms.set(name, {name, ...info}); }
        },
        permissions: {contains: async () => browser.allowed, onAdded: event("granted"), onRemoved: event("revoked")},
        storage: {session: storage("session"), local: storage("local")},
        action: {
            onClicked: event("click"),
            setBadgeText: async ({text}) => { browser.badge = text; },
            setTitle: async ({title}) => { browser.title = title; }
        },
        tabs: {
            onUpdated: event("updated"), onRemoved: event("closed"),
            query: async () => browser.tabs,
            get: async id => browser.tabs.find(tab => tab.id === id),
            create: async options => {
                history.opened.push(options);
                const tab = {id: nextTabId++, status: "loading", ...options};
                browser.tabs.push(tab);
                return tab;
            },
            update: async (id, options) => {
                history.updated.push({id, ...options});
                const tab = browser.tabs.find(tab => tab.id === id);
                Object.assign(tab, options);
                if (options.url) tab.status = "loading";
                return tab;
            },
            reload: async id => { history.reloaded.push(id); }
        },
        windows: {
            onCreated: event("windowOpened"),
            getAll: async () => browser.windows,
            get: async id => browser.windows.find(window => window.id === id),
            create: async options => {
                history.newWindows.push(options);
                const {url, ...settings} = options;
                const id = 2;
                const tab = {id: nextTabId++, url, windowId: id, active: true, status: "loading"};
                // 本机 Chrome 创建后台窗时返回 normal，扩展需要再次设置最小化。
                const window = {id, ...settings, state: "normal", tabs: [tab]};
                browser.windows.push(window);
                browser.tabs.push(tab);
                listeners.windowOpened(window);
                return window;
            },
            update: async (id, options) => {
                history.windowUpdates.push({id, ...options});
                Object.assign(browser.windows.find(window => window.id === id), options);
            }
        },
        scripting: {executeScript: async ({target, args}) => {
            browser.lastCommand = args[1].command;
            history.reads.push({id: target.tabId, url: args[0], approvals: args[1].readApprovals});
            return [{result: browser.pending}];
        }}
    };
    await import(`../../scripts/dot-approval-web/watcher.js?instance=${instance}`);
    return {browser, history, listeners, settle};
}

async function recoveryFixture(tabs, instance) {
    const alarms = new Map(), reports = [];
    const stored = {[linkKey]:{token:"A"},[dotURLKey]:roomURL,[pollSlotKey]:"1/2",autoAllow:false};
    const watcher = await launchWatcher({tabs, windows:[{...regularWindow}], stored, alarms},instance);
    chrome.runtime.getURL = path => "chrome-extension://test/"+path;
    chrome.runtime.sendNativeMessage = async (_, report) => {
        reports.push(report);
        return {name:"团队",profile:"工作",slot:"1/2"};
    };
    const ensure = (token="A") => new Promise(resolve => watcher.listeners.message(
        {command:{action:"ensure", token, room:""}}, {url:chrome.runtime.getURL("command.html?1#ensure")}, resolve));
    return {...watcher,alarms,reports,ensure};
}

test("补开核对关联，恢复错开的定时器，只读检查当前主会话，下一轮继续自动检查", async () => {
    const {browser,history,alarms,reports,ensure,listeners,settle} =
        await recoveryFixture([{...regularTab,url:roomURL}],"ensure");
    assert.equal(await ensure("other"),"changed");
    assert.equal(alarms.has(pollAlarm),false);
    assert.deepEqual(history.reads,[]);
    browser.pending = {...ready,hasDraft:true};
    assert.equal(await ensure(),"checked");
    await settle();
    assert.deepEqual(browser.lastCommand,{action:"inspect"});
    assert.equal(reports.at(-1).monitoring,true);
    assert.equal(reports.at(-1).autoAllow,false);
    assert.equal(reports.at(-1).kind,"ready");
    assert.equal(reports.at(-1).room,roomURL);
    const alarm = alarms.get(pollAlarm);
    assert.equal(alarm.periodInMinutes,10);
    assert.equal(alarm.when % 600000,300000);
    listeners.alarm(alarm);
    await settle();
    assert.equal(reports.length,2);
    assert.equal(browser.lastCommand,null);
    assert.deepEqual([history.opened,history.updated,history.reloaded],[[],[],[]]);
});

test("插件重载后的第一轮检查只读，不按自动审批开关点击网页", async () => {
    const {browser,history,listeners,settle,reports} = await recoveryFixture([{...regularTab,url:roomURL}],"upgrade");
    browser.local.autoAllow = true;
    listeners.installed({reason:"update"});
    await settle();
    assert.deepEqual(browser.lastCommand,{action:"inspect"});
    assert.deepEqual(history.opened,[]);
    assert.equal(reports.at(-1).monitoring,true);
    assert.equal(reports.at(-1).autoAllow,true);
});

test("连续补开只恢复一个后台标签，缺权限和登录失效分别上报", async () => {
    const {browser,history,ensure,settle,reports} = await recoveryFixture([{...regularTab}],"ensure-tab");
    await Promise.all([ensure(),ensure()]);
    await settle();
    assert.deepEqual(history.opened,[{windowId:1,active:false,url:roomURL}]);
    assert.equal(reports.at(-1).kind,"loading");
    Object.assign(browser.tabs[1],{url:loginURL,status:"complete"});
    await ensure();
    await settle();
    assert.equal(reports.at(-1).kind,"login");
    browser.allowed = false;
    await ensure();
    await settle();
    assert.equal(reports.at(-1).kind,"permission");
    assert.deepEqual(history.reads,[]);
    assert.equal(history.opened.length,1);
});

test("Chrome 无法读取错误页时仍报告插件已回应，不能沿用旧的正常结果", async () => {
    const {ensure,reports,settle} = await recoveryFixture([{...regularTab,url:roomURL}],"ensure-error-page");
    await ensure();
    await settle();
    assert.equal(reports.at(-1).kind,"ready");
    chrome.scripting.executeScript=async()=>{throw Error("Cannot access a chrome-error page")};
    assert.equal(await ensure(),"checked");
    await settle();
    assert.equal(reports.at(-1).kind,"waiting");
    assert.equal(reports.at(-1).monitoring,true);
});

test("定时器未恢复时不能误报检查成功，多个原会话候选不能任选一页", async () => {
    const {ensure,reports,history,settle,alarms} = await recoveryFixture(
        [1,2].map(id=>({...regularTab,id,url:roomURL})),"ensure-ambiguous");
    await ensure();
    await settle();
    assert.equal(reports.at(-1).kind,"waiting");
    assert.deepEqual([history.opened,history.reads],[[],[]]);
    alarms.clear();
    chrome.alarms.create=async()=>{};
    assert.equal(await ensure(),"timer");
    assert.equal(reports.length,1);
});

test("返回 Dot 原会话时复用已保存的地址，不覆盖正在编辑的其他聊天", async () => {
    const chat = {...regularTab};
    const dot = {...regularTab, id:2, url:roomURL, active:false};
    const {browser, history, listeners, settle} = await launchWatcher({
        tabs:[chat,dot], windows:[{...regularWindow}], stored:{[dotURLKey]:roomURL}
    }, "original");
    browser.session[dotTabKey] = chat.id;
    await listeners.click();
    await settle();
    assert.equal(chat.url, regularTab.url);
    assert.deepEqual(history.updated,[{id:dot.id,active:true}]);
    assert.deepEqual(history.opened,[]);
    assert.equal(browser.session[dotTabKey],dot.id);
});

test("启动和关页后自动补开 Dot，保留普通 ChatGPT 标签与焦点", async () => {
    const chat = {...regularTab};
    const alarms = new Map();
    const {browser, history, listeners, settle} = await launchWatcher({tabs: [chat], windows: [regularWindow], alarms}, 1);
    listeners.startup();
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.equal(alarms.get(pollAlarm)?.periodInMinutes, 10);
    assert.deepEqual(history.opened, [{url: dotLandingPage, active: false, windowId: 1}]);
    assert.deepEqual(history.reads, []);
    const dot = browser.tabs.find(tab => tab.id === browser.session[dotTabKey]);
    assert.ok(dot);

    // Dot 入口提供主对话地址后，在同一个后台标签进入会话。
    Object.assign(dot, {url: `${dotLandingPage}/home`, status: "complete"});
    browser.pending = {roomURL};
    listeners.updated(dot.id, {status: "complete"}, dot);
    await settle();
    assert.equal(dot.url, roomURL);
    assert.deepEqual(history.reads, [{id: dot.id, url: `${dotLandingPage}/home`, approvals: false}]);

    dot.status = "complete";
    browser.pending = {...ready, pending: 2};
    listeners.updated(dot.id, {status: "complete"}, dot);
    await settle();
    assert.equal(browser.local[dotURLKey], roomURL);
    assert.equal(browser.badge, "2");
    assert.match(browser.title, /有 2 项待处理/);

    browser.pending = {...ready, confirmed: 2};
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.equal(browser.badge, "");
    assert.match(browser.title, /本轮已确认 2 项$/);
    assert.deepEqual(history.reloaded, []);

    browser.tabs = [chat];
    listeners.closed(dot.id);
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.deepEqual(history.opened, [
        {url: dotLandingPage, active: false, windowId: 1},
        {url: roomURL, active: false, windowId: 1}
    ]);
    assert.deepEqual(history.updated, [{id: dot.id, url: roomURL}]);
    assert.deepEqual(history.windowUpdates, []);
    assert.equal(chat.active, true);
    assert.equal(chat.url, regularTab.url);

    const added = browser.tabs.find(tab => tab.id === browser.session[dotTabKey]);
    // 受管标签跳到首页后仍然存在。地址更新、加载完成和轮询都应保留它，避免不断补开。
    Object.assign(added, {url: "https://chatgpt.com/", status: "complete"});
    listeners.updated(added.id, {url: added.url}, added);
    listeners.updated(added.id, {status: "complete"}, added);
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.equal(history.opened.length, 2);
    assert.equal(browser.session[dotTabKey], added.id);
    assert.match(browser.title, /请在该标签打开 Dot/);
    assert.ok(history.reads.every(read => read.id !== added.id));

    // 用户在同一个标签回到 Dot 后继续扫描。真正关闭该标签后才自动补开。
    added.url = roomURL;
    listeners.updated(added.id, {url: added.url}, added);
    await settle();
    assert.deepEqual(history.reads.at(-1), {id: added.id, url: roomURL, approvals: true});

    browser.tabs = [chat];
    listeners.closed(added.id);
    await settle();
    assert.equal(history.opened.length, 3);
    assert.equal(history.opened.at(-1).url, roomURL);
});

test("已读过的 Dot 标签改看本地预览后，后台只补一页并继续检查审批", async () => {
    const preview = {...regularTab, url:roomURL};
    const {browser, history, listeners, settle} = await launchWatcher({
        tabs: [preview], windows: [regularWindow]
    }, 6);
    listeners.startup();
    await settle();
    assert.equal(browser.local[dotURLKey], roomURL);
    // 插件只有 ChatGPT 站点权限，切到 file:// 后 Chrome 不再返回地址。
    preview.url = undefined;
    listeners.updated(preview.id, {status:"complete"}, preview);
    listeners.alarm({name:pollAlarm});
    await settle();
    assert.deepEqual(history.opened, [{url:roomURL, active:false, windowId:1}], browser.title);
    assert.deepEqual(history.updated, []);
    assert.equal(preview.active, true);
    const replacement = browser.tabs[1];
    // 补开的页面若重定向到站外，不能每轮再补一页。
    Object.assign(replacement, {url:undefined, status:"complete"});
    for (let i = 0; i < 3; i++) listeners.alarm({name:pollAlarm});
    await settle();
    assert.equal(history.opened.length, 1);
    replacement.url = roomURL;
    browser.pending = {...ready, confirmed:1};
    listeners.updated(replacement.id, {status:"complete"}, replacement);
    await settle();
    assert.deepEqual(history.reads.at(-1), {id:replacement.id, url:roomURL, approvals:true});
    assert.match(browser.title, /本轮已确认 1 项/);
});

test("原标签离站后优先接回同一主对话，不覆盖前台标签，不认领其他 Dot", async () => {
    const original = {...regularTab, url:roomURL};
    const {browser, history, listeners, settle} = await launchWatcher({
        tabs:[original], windows:[regularWindow]
    }, 7);
    listeners.startup();
    await settle();
    original.url = undefined;
    const second = {...regularTab, id:3, active:false, url:roomURL};
    browser.tabs.push({...second,id:2,url:roomURL+"other"}, second);
    listeners.updated(second.id, {status:"complete"}, second);
    await settle();
    assert.equal(browser.session[dotTabKey], second.id);
    assert.deepEqual(history.opened, []);
    assert.deepEqual(history.updated, []);
    assert.equal(history.reads.at(-1).id, second.id);
    second.url = loginURL;
    listeners.updated(second.id, {url:loginURL}, second);
    await settle();
    second.url = undefined;
    listeners.alarm({name:pollAlarm});
    await settle();
    assert.deepEqual(history.opened, []);
    assert.match(browser.title, /登录或网页跳转/);
});

test("Chrome 恢复后没有窗口，定时器继续扫描最小化的 Dot 窗口", async () => {
    const {browser, history, listeners, settle} = await launchWatcher({
        tabs: [], windows: [], stored: {[dotURLKey]: roomURL}
    }, 2);
    listeners.startup();
    await settle();
    assert.deepEqual(history.newWindows, [{url: roomURL, focused: false, state: "minimized", type: "normal"}]);
    const [dot] = browser.tabs;
    assert.equal(browser.session[dotTabKey], dot.id);
    dot.status = "complete";
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.deepEqual(history.reloaded, [dot.id]);
    assert.deepEqual(history.updated, []);
    assert.deepEqual(history.windowUpdates, [{id: dot.windowId, state: "minimized"}]);
    assert.deepEqual(history.opened, []);

    browser.pending = {...ready, hasDraft: true};
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.match(browser.title, /编辑内容/);
    assert.deepEqual(history.reloaded, [dot.id]);

    browser.pending = ready;
    browser.windows[0].state = "normal";
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.deepEqual(history.reloaded, [dot.id]);
});

test("更新扩展后替换旧周期，定时检查和后台重载使用同一个定时器", async () => {
    const alarms = new Map([[pollAlarm, {name: pollAlarm, periodInMinutes: 1}]]);
    const dot = {id: 2, windowId: 1, url: roomURL, active: false, status: "complete"};
    const {history, listeners, settle} = await launchWatcher({
        tabs: [{...regularTab}, dot], windows: [regularWindow], alarms
    }, 4);

    listeners.installed();
    await settle();
    assert.deepEqual([...alarms.keys()].sort(), [pollAlarm, logKey].sort());
    const alarm = alarms.get(pollAlarm);
    assert.equal(alarm.periodInMinutes, 10);
    assert.equal(history.reads.length, 1);
    assert.deepEqual(history.reloaded, []);

    listeners.startup();
    await settle();
    assert.equal(alarms.get(pollAlarm), alarm);

    listeners.alarm(alarm);
    await settle();
    assert.deepEqual(history.reads.at(-1), {id: dot.id, url: roomURL, approvals: true});
    assert.equal(history.reads.length, 3);
    assert.deepEqual(history.reloaded, [dot.id]);

    listeners.updated(dot.id, {status: "complete"}, dot);
    await settle();
    assert.equal(history.reads.length, 4);
    assert.deepEqual(history.reloaded, [dot.id]);
});

test("登录在 Dot 标签内等待，完成后恢复检查且不抢占焦点", async () => {
    const chat = {...regularTab};
    const {browser, history, listeners, settle} = await launchWatcher({tabs: [chat], windows: [regularWindow]}, 3);
    listeners.installed();
    await settle();
    const dot = browser.tabs.find(tab => tab.id === browser.session[dotTabKey]);
    Object.assign(dot, {url: loginURL, status: "complete"});
    listeners.updated(dot.id, {url: loginURL}, dot);
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.match(browser.title, /完成 ChatGPT 登录/);
    assert.equal(history.opened.length, 1);
    assert.deepEqual(history.reloaded, []);
    assert.deepEqual(history.windowUpdates, []);

    // 第三方登录跳转会暂时隐藏标签地址，保留原标签等待登录回调。
    dot.url = undefined;
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.equal(history.opened.length, 1);
    assert.match(browser.title, /登录或网页跳转/);

    dot.url = roomURL;
    browser.pending = {...ready, pending: 1};
    listeners.updated(dot.id, {url: roomURL}, dot);
    await settle();
    assert.equal(browser.badge, "1");
    assert.deepEqual(history.reads, [{id: dot.id, url: roomURL, approvals: true}]);

    browser.pending = {offline: true};
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.match(browser.title, /离线/);
    assert.deepEqual(history.reloaded, []);

    browser.allowed = false;
    listeners.revoked();
    await settle();
    assert.match(browser.title, /站点权限/);
    await listeners.click();
    assert.deepEqual(history.updated, []);
    assert.equal(history.opened.length, 1);

    browser.allowed = true;
    dot.discarded = true;
    listeners.alarm({name: pollAlarm});
    await settle();
    assert.deepEqual(history.reloaded, [dot.id]);
    assert.equal(chat.active, true);
    assert.deepEqual(history.windowUpdates, []);
});

test("主会话加载时自动复查一次，恢复后不重载，持续空白才提示用户", async () => {
    const dot = {...regularTab, url:roomURL};
    const alarms = new Map();
    const blank = {...ready, ready:false};
    const {browser, history, listeners, settle} = await launchWatcher({
        tabs:[dot], windows:[regularWindow], pending:blank, alarms
    }, "loading");
    listeners.startup();
    await settle();
    const status = () => browser.session.dotStatus.kind;
    assert.equal(status(),"loading");
    const retry = alarms.get(retryAlarm);
    assert.ok(retry && !retry.periodInMinutes);
    browser.pending = ready;
    listeners.alarm(retry);
    await settle();
    assert.equal(status(),"ready");
    assert.deepEqual(history.reloaded,[]);
    browser.pending = blank;
    listeners.updated(dot.id, {status:"complete"}, dot);
    await settle();
    listeners.alarm(retry);
    await settle();
    assert.equal(status(),"waiting");
    assert.match(browser.title,/消息/);
});

test("插件面板区分待审批和待回答，登录失效后隐藏旧计数，手动复查恢复", async () => {
    const dot = {id: 2, windowId: 1, url: roomURL, active: false, status: "complete"};
    const {browser, listeners, settle} = await launchWatcher({
        tabs: [dot], windows: [regularWindow], pending: {...ready, pending: 3, approvals: 1, questions: 2}
    }, 5);
    listeners.startup();
    await settle();
    const first = browser.session.dotStatus;
    assert.equal(first.approvals, 1);
    assert.equal(first.questions, 2);
    dot.url = loginURL;
    listeners.updated(dot.id, {url: loginURL}, dot);
    await settle();
    assert.equal(browser.session.dotStatus.kind, "login");
    assert.equal(browser.session.dotStatus.approvals, undefined);
    assert.equal(browser.session.dotStatus.success, first.success);
    dot.url = roomURL;
    await new Promise(resolve => listeners.message("inspect", {}, resolve));
    assert.equal(browser.session.dotStatus.kind, "ready");
});
