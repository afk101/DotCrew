import AppKit
import WebKit

// 用独立的后台窗口复现三张卡。这个测试 App 不访问网络，也不与真实客户端通信。
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let panel = NSPanel(contentRect: NSRect(x: 120, y: 140, width: 620, height: 360),
                    styleMask: [.nonactivatingPanel, .titled], backing: .buffered, defer: false)
panel.hidesOnDeactivate = false
panel.level = NSWindow.Level(rawValue: NSWindow.Level.normal.rawValue - 1)
panel.title = "Dot 审批回归测试"
let content = NSView(frame: NSRect(x: 0, y: 0, width: 620, height: 360))
let profile = NSPopUpButton(frame: NSRect(x: 4, y: 332, width: 180, height: 28))
profile.addItem(withTitle: "Your Dot's profile")
profile.setAccessibilityLabel("Your Dot's profile")
content.addSubview(profile)
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 620, height: 330))
content.addSubview(web)
panel.contentView = content
panel.orderBack(nil)

// 第一张保持待处理，第二张在第一次确认后重绘弹窗，第三张直接成功。
// 第二次确认会重建所有控件并在顶部插入历史，用来复现真实客户端中的卡片错位。
web.loadHTMLString(#"""
<html lang="en"><body><main></main><script>
const root = document.querySelector("main");
const approved = new Set(["history"]);
let atLatest = false;
let confirmations = 0;
function user(text) {
    return `<article role="group" class="message-row self"><p>${text}</p></article>`;
}
function row(id) {
    const done = approved.has(id);
    return `<article role="group" class="message-row"><p>${id}</p>
      <div role="group" aria-label="Action approval">
        <button aria-pressed="${done}" ${done ? "disabled" : ""} data-id="${id}">Always allow</button>
      </div></article>`;
}
function draw() {
    // 停在历史位置时只挂载已批准的卡。滚动按钮先消失，最新请求稍后才进入控件树。
    if (!atLatest) {
        root.innerHTML = `<div role="list">${user("previous batch")}${row("history")}</div>
          <button class="group/scroll-to-bottom" aria-label="滚动到底部" data-id="latest">↓</button>`;
        return;
    }
    const earlier = approved.has("older") ? user("earlier batch") + row("older") : "";
    root.innerHTML = `<div role="list">${earlier}${user("current batch")}
      ${["stuck", "dialog", "direct"].map(row).join("")}</div>`;
}
function showDialog() {
    root.innerHTML = '<div role="dialog" aria-modal="true" aria-label="Fixture confirmation" class="codex-dialog">'
        + '<h2>Fixture confirmation</h2><button data-id="confirm">Always allow</button></div>';
}
root.addEventListener("click", event => {
    switch (event.target.dataset.id) {
    case "latest":
        event.target.remove();
        setTimeout(() => { atLatest = true; draw(); }, 450);
        break;
    case "dialog": showDialog(); break;
    case "confirm":
        if (++confirmations === 1) { showDialog(); break; }
        approved.add("older");
        approved.add("dialog");
        draw();
        break;
    case "direct": approved.add("direct"); draw(); break;
    }
});
draw();
</script></body></html>
"""#, baseURL: nil)
app.run()
