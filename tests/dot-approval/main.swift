import ApplicationServices
import AppKit
import Foundation

// 使用不存在的进程 ID 表示不同的原生控件。状态全部来自测试快照，测试不会发送点击。
func card(_ control: pid_t, _ row: pid_t, _ key: String, _ status: CardStatus) -> ApprovalCard {
    ApprovalCard(button: AXUIElementCreateApplication(control), row: AXUIElementCreateApplication(row),
                 key: key, status: status)
}

func snapshot(_ cards: [ApprovalCard]) -> ApprovalCards {
    var result = ApprovalCards()
    result.all = cards
    return result
}

// 用户看到选中效果、弹窗消失或控件被卸载时，请求可能仍在等待提交。
precondition(CardStatus(enabled: true, busy: false, selection: 1) == .ready)
precondition(CardStatus(enabled: false, busy: true, selection: 1) == .busy)
precondition(CardStatus(enabled: nil, busy: false, selection: 1) == .unavailable)
precondition(CardStatus(enabled: false, busy: false, selection: nil) == .unavailable)
precondition(CardStatus(enabled: false, busy: false, selection: 0) == .closed)
precondition(CardStatus(enabled: false, busy: false, selection: 1) == .approved)

let a = card(900001, 910001, "a", .ready)
let b = card(900002, 910002, "b", .ready)
let before = snapshot([a, b])
let old = card(900003, 910003, "old", .approved)
let freshA = card(900004, 910004, "a", .ready)
let freshB = card(900005, 910005, "b", .approved)
let c = card(900006, 910006, "c", .ready)
let after = snapshot([old, freshA, freshB, c])

// 顶部补历史、两张卡全部重绘、底部同时新增一张卡。只有 B 应当获得回执。
var page = WindowState(AXUIElementCreateApplication(990001))
page.isDot = true
page.cards = after
precondition(approvalStep(for: a, from: before, in: page) == nil)
guard case .confirmed = approvalStep(for: b, from: before, in: page) else { fatalError("B 的回执丢失") }
page.cards = snapshot([freshB])
precondition(approvalStep(for: a, from: before, in: page) == nil)

// 两个请求的定位文字重复时不能串单。同一个原生消息行仍在时，可以识别它的新按钮。
let duplicate = card(900007, 910007, "a", .approved)
precondition(snapshot([freshA, duplicate]).resolve(a, from: before) == nil)
precondition(after.resolve(a, from: snapshot([a, duplicate])) == nil)
let sameRow = card(900008, 910001, "a", .approved)
precondition(snapshot([duplicate, sameRow]).resolve(a, from: before)?.button == sameRow.button)
precondition(snapshot([a, duplicate]).trackingID(a) != snapshot([a, duplicate]).trackingID(duplicate))

// A 失败时，当前轮仍包含 B。下轮的 C 优先，仍可操作的 A 也会再次出现。
precondition(before.pending(after: [:]).map(\.key) == ["a", "b"])
precondition(after.pending(after: ["a": 1]).map(\.key) == ["c", "a"])
print("通过：提交状态、卡片重绘、前后插入消息、重复标识、单卡失败后的跳过与重试。")

// 可选的界面回归只连接脚本启动的测试 App。每次点击都走正式监听器的 approve。
if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--ui" {
    guard AXIsProcessTrusted(), let pid = pid_t(CommandLine.arguments[2]),
          let app = waitFor({ NSRunningApplication(processIdentifier: pid) }),
          app.bundleIdentifier == "local.call-dot-subagent.approval-fixture" else {
        fatalError("需要已获辅助功能权限的测试终端和独立测试 App")
    }
    let client = Client(application: app)
    guard let window = waitFor({ client.windows.first }), let history = waitFor({
        let page = WindowState(window)
        return page.isDot && page.cards.all.map(\.status) == [.approved] ? page : nil
    }) else { fatalError("测试窗口未进入只有历史卡的初始状态") }
    Watcher().scanDotPage(history, client: client)
    let end = WindowState(window)
    guard end.cards.all.map(\.status) == [.approved, .ready, .approved, .approved], !end.hasConfirmation else {
        print("失败：历史页未滚到最新，或最新审批没有处理完成。实际状态", end.cards.all.map(\.status))
        exit(1)
    }
    print("通过：从零张待审批的历史页滚到最新，处理延迟挂载的三张卡，逐张核对结果。")
}
