import {actionDefaults, linkKey, nativeHost, statusKey, pollAlarm, pollIntervalMinutes, pollSlotKey} from "./config.js";

export async function schedulePolling(slot) {
    const period = pollIntervalMinutes * 60000;
    const [index, count] = slot.split("/").map(Number);
    const next = Math.ceil(Date.now()/period)*period;
    const when = slot ? next + Math.round(index*period/count) : Date.now()+period;
    await chrome.alarms.create(pollAlarm,{when:when-period>Date.now()?when-period:when,periodInMinutes:pollIntervalMinutes});
}

// 除检查状态、待办数量和两个开关，仅传递待办、规则回读及主会话定位信息。
export async function syncMenu(token) {
    const stored = (await chrome.storage.local.get(linkKey))[linkKey];
    if (!stored && !token) return;
    const {autoAllow, autoAnswer} = await chrome.storage.local.get(actionDefaults);
    const state = (await chrome.storage.session.get(statusKey))[statusKey];
    const result = await chrome.runtime.sendNativeMessage(nativeHost, {
        token: token ?? stored.token,
        kind: state?.kind ?? "waiting", checked: state?.checked ?? Date.now(),
        ...(state?.monitoring != null ? {monitoring:state.monitoring} : {}),
        ...(state?.version ? {version:state.version, ...(state.kind !== "ready" ? {reason:state.title} : {})} : {}),
        ...(state?.kind === "ready" ? {approvals: state.approvals, questions: state.questions,
            attention: Boolean(state.attention)} : {}),
        ...(state?.room ? {room:state.room, items:state.items, updates:state.updates} : {}),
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
    const slot = result.slot ?? "";
    if (((await chrome.storage.local.get(pollSlotKey))[pollSlotKey] ?? "") !== slot) {
        await schedulePolling(slot);
        await chrome.storage.local.set({[pollSlotKey]:slot});
    }
    return link;
}
