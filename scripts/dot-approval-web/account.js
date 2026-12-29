import {accountSelectors, chatgptTabPattern, dotTabKey} from "./config.js";

// 仅在用户打开面板时读取账号区域。不要从消息、页面脚本或 Cookie 推断身份。
export function visibleAccount(selectors) {
    const visible = node => node?.getClientRects().length && !node.closest('.message-row,article,[data-message-id],[hidden],[aria-hidden="true"]');
    const find = selector => [...document.querySelectorAll(selector)].find(visible);
    const button = find(selectors.profile);
    if (!button) return null;
    const menu = document.getElementById(button.getAttribute("aria-controls"));
    // Dot 侧栏的空按钮覆盖整行。只读相邻容器中头像后的文字，避免把头像缩写当成昵称。
    const details = button.nextElementSibling?.querySelector(selectors.sidebarDetails);
    const profile = !button.innerText.trim() && visible(details) ? details : button;
    const sources = [profile, menu].filter(visible);
    const lines = sources.flatMap(node => node.innerText.split("\n")).map(line => line.trim()).filter(Boolean);
    const email = lines.find(line => /^[^\s@]+@[^\s@]+$/.test(line));
    const plan = find(selectors.plan)?.innerText || lines.find(line => /^(Free|Plus|Pro|Go|Business|Enterprise|Edu)$/i.test(line));
    const label = find(selectors.name)?.innerText || profile.innerText.split("\n").filter(Boolean).find(line =>
        line !== plan && !line.includes("@") && !/^[A-Z]{1,2}$/.test(line));
    return {
        name: label?.trim().split("\n")[0]?.replace(/\S+@/g,"•••@"),
        email: email?.replace(/^(.).*@/u,"$1•••@"),
        plan, workspace: find(selectors.workspace)?.innerText
    };
}

export async function currentAccount() {
    const {[dotTabKey]: id} = await chrome.storage.session.get(dotTabKey);
    const tabs = await chrome.tabs.query({url: chatgptTabPattern});
    // 优先用 Dot 页面，折叠侧栏时再查看该资料里的其他 ChatGPT 账号按钮。
    const readable = tabs.filter(t => !t.discarded && !t.frozen && t.status === "complete" && !t.incognito);
    readable.sort((a,b) => Number(b.id === id) - Number(a.id === id));
    for (const tab of readable) {
        const [row] = await chrome.scripting.executeScript({
            target: {tabId: tab.id}, func: visibleAccount, args: [accountSelectors]
        }).catch(() => []);
        if (row?.result?.name || row?.result?.email) return row.result;
    }
}
