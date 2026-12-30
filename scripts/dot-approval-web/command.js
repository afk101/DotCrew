import {linkKey, nativeHost} from "./config.js";

const command = location.search.slice(1);
const link = (await chrome.storage.local.get(linkKey))[linkKey];
const request = {command, token:link?.token};
try {
    const action = await chrome.runtime.sendNativeMessage(nativeHost, request);
    const result = await chrome.runtime.sendMessage({command:action});
    await chrome.runtime.sendNativeMessage(nativeHost, {...request, result:result || "unknown"});
    window.close();
} catch {
    void chrome.runtime.sendMessage({logEvent:"commandFailed"}).catch(() => {});
    if (location.hash === "#ensure") window.close();
    document.querySelector("p").textContent = "未能核实操作结果。请回 DotCrew 打开原会话，确认后再试。";
}
