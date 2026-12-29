import {actionDefaults, linkKey, nativeHost, statusKey} from "./config.js";

// 菜单栏只接收检查状态、待办数量和两个开关。账号和网页正文只留在插件中。
export async function syncMenu(token) {
    const stored = (await chrome.storage.local.get(linkKey))[linkKey];
    if (!stored && !token) return;
    const {autoAllow, autoAnswer} = await chrome.storage.local.get(actionDefaults);
    const state = (await chrome.storage.session.get(statusKey))[statusKey];
    const result = await chrome.runtime.sendNativeMessage(nativeHost, {
        token: token ?? stored.token,
        kind: state?.kind ?? "waiting", checked: state?.checked ?? Date.now(),
        ...(state?.kind === "ready" ? {approvals: state.approvals, questions: state.questions,
            attention: Boolean(state.attention)} : {}),
        autoAllow, autoAnswer
    });
    // 较慢的旧检查不能覆盖用户刚刚建立的新关联。
    if (!token && (await chrome.storage.local.get(linkKey))[linkKey]?.token !== stored.token) return;
    if (!result?.name) {
        if (!token && result?.removed) await chrome.storage.local.remove(linkKey);
        if (token) throw Error("连接已失效。请从菜单栏重新打开连接页。");
        return;
    }
    const link = {token: token ?? stored.token, name: result.name, profile: result.profile};
    if (stored?.token !== link.token || stored.name !== link.name || stored.profile !== link.profile) {
        await chrome.storage.local.set({[linkKey]: link});
    }
    return link;
}
