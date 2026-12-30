import {linkKey, nativeHost} from "./config.js";

const command = location.search.slice(1);
const link = (await chrome.storage.local.get(linkKey))[linkKey];
const request = {command, token:link?.token};
try {
    const action = await chrome.runtime.sendNativeMessage(nativeHost, request);
    // 未打包扩展新打开的页面能读到新脚本，旧后台无需预先实现升级命令。
    // 重载会销毁当前页面。先确认领到了命令，新版后台另行报告实际版本。
    if (action.action === "ensure" && action.value && chrome.runtime.getManifest().version !== action.value) {
        await chrome.runtime.sendNativeMessage(nativeHost, {...request, result:"reloading"});
        chrome.runtime.reload();
    } else {
        const result = await chrome.runtime.sendMessage({command:action});
        await chrome.runtime.sendNativeMessage(nativeHost, {...request, result:result || "unknown"});
    }
    window.close();
} catch {
    void chrome.runtime.sendMessage({logEvent:"commandFailed"}).catch(() => {});
    if (location.hash === "#ensure") window.close();
    document.querySelector("p").textContent = "未能核实操作结果。请回 DotCrew 打开原会话，确认后再试。";
}
