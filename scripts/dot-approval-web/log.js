import {logEvents, logKey, logLimit} from "./config.js";

// 由后台统一写入，避免连接页和扫描同时覆盖。只接受预定义事件，不保存网页、请求或异常原文。
let pending = Promise.resolve();
export function record(event) {
    pending = pending.then(() => update(event)).catch(() => {});
    return pending;
}

async function update(event) {
    const now = new Date();
    const day = now.toDateString();
    const previous = (await chrome.storage.local.get(logKey))[logKey];
    const lines = previous?.day === day ? previous.lines : [];
    if (Object.hasOwn(logEvents, event)) {
        const line = now.toTimeString().slice(0,8) + "  " + logEvents[event];
        if (lines[0] === line) return;
        lines.unshift(line);
        await chrome.storage.local.set({[logKey]: {day, lines:lines.slice(0, logLimit)}});
    } else if (previous && previous.day !== day) {
        await chrome.storage.local.remove(logKey);
    }
    if (lines.length) {
        const midnight = now.setHours(24,0,0,0);
        if ((await chrome.alarms.get(logKey))?.scheduledTime !== midnight) {
            await chrome.alarms.create(logKey, {when:midnight});
        }
    }
}
