import AppKit
import ApplicationServices
import Foundation

extension AXUIElement {
    // 读取原生控件属性。后台窗口也用自己的控件树，不通过坐标或当前鼠标位置定位。
    func attribute(_ key: String) -> CFTypeRef? {
        var value: CFTypeRef?
        return AXUIElementCopyAttributeValue(self, key as CFString, &value) == .success ? value : nil
    }

    func element(_ key: String) -> AXUIElement? {
        guard let value = attribute(key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }

    var children: [AXUIElement] { attribute(kAXChildrenAttribute) as? [AXUIElement] ?? [] }
    var role: String? { attribute(kAXRoleAttribute) as? String }
    var enabled: Bool { attribute(kAXEnabledAttribute) as? Bool == true }
    var busy: Bool { attribute(kAXElementBusyAttribute) as? Bool == true }

    var labels: [String] {
        [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute].compactMap { attribute($0) as? String }
    }

    func press() -> Bool { AXUIElementPerformAction(self, kAXPressAction as CFString) == .success }
}

// 记录窗口自己的控件。卡片按钮属于 Action approval，二次按钮属于弹窗。
struct WindowState {
    let window: AXUIElement
    var isDot = false
    var sidebar: [AXUIElement] = []
    var scrollToBottomButtons: [AXUIElement] = []
    var cards = ApprovalCards()
    private var knownDialogTitle = false
    private var dialogButtons: [(element: AXUIElement, inDialog: Bool)] = []

    init(_ window: AXUIElement) {
        self.window = window
        var stack: [(AXUIElement, [AXUIElement], Bool)] = [(window, [], false)]
        var seen: Set<AXUIElement> = []
        var controls: [CardControls] = []
        while let (node, parents, wasInCard) = stack.popLast() {
            guard seen.insert(node).inserted else { continue }
            let role = node.role
            let card = wasInCard || (role == "AXGroup" && node.labels.contains(Config.approvalGroup))
            if role == "AXPopUpButton", node.labels.contains(where: { label in
                Config.dotProfileNames.contains { label.localizedCaseInsensitiveContains($0) }
            }) {
                isDot = true
            }
            if role == "AXButton", node.labels.contains(where: { label in
                Config.dotSidebarNames.contains(label) || Config.dotUnreadPrefixes.contains(where: label.hasPrefix)
            }) {
                sidebar.append(node)
            }
            // 聊天页的底部导航有独立的控件标记，与界面语言及审批应用的名字无关。
            if role == "AXButton", !card, let classes = node.attribute("AXDOMClassList") as? [String],
               classes.contains(Config.scrollToBottomClass), Config.inactiveScrollClasses.isDisjoint(with: classes),
               node.enabled {
                scrollToBottomButtons.append(node)
            }
            if (role == "AXCheckBox" || role == "AXButton"), node.labels.contains(Config.alwaysAllow) {
                if card {
                    let row = parents.reversed().first {
                        ($0.attribute("AXDOMClassList") as? [String])?.contains(Config.messageRowClass) == true
                    }
                    controls.append(CardControls(button: node, row: row))
                } else if role == "AXButton" && node.enabled {
                    // 不同工具的弹窗标题可能不同。网页和原生弹窗都可按控件容器识别。
                    let inDialog = parents.reversed().contains { parent in
                        parent.role == "AXSheet" ||
                            Config.dialogSubroles.contains(parent.attribute(kAXSubroleAttribute) as? String ?? "") ||
                            (parent.attribute("AXDOMClassList") as? [String])?.contains(Config.dialogClass) == true
                    }
                    dialogButtons.append((node, inDialog))
                }
            }
            if (role == "AXHeading" || role == "AXStaticText"), node.labels.contains(where: Config.confirmationTitles.contains) {
                knownDialogTitle = true
            }
            for child in node.children.reversed() { stack.append((child, parents + [node], card)) }
        }
        cards = ApprovalCards(controls)
    }

    var confirmationButtons: [AXUIElement] {
        // 部分客户端只导出整个弹窗，缺少原生弹窗角色。聊天页被遮住且确认标题匹配时仍能识别。
        dialogButtons.filter { $0.inDialog || modalOnlyWithKnownTitle }.map(\.element)
    }

    private var modalOnlyWithKnownTitle: Bool { knownDialogTitle && !isDot && sidebar.isEmpty }
    var hasConfirmation: Bool { modalOnlyWithKnownTitle || !confirmationButtons.isEmpty }
}

struct Client {
    let application: NSRunningApplication
    var root: AXUIElement { AXUIElementCreateApplication(application.processIdentifier) }

    var windows: [AXUIElement] {
        var windows = root.attribute(kAXWindowsAttribute) as? [AXUIElement] ?? []
        if let focused = root.element(kAXFocusedWindowAttribute), !windows.contains(focused) { windows.append(focused) }
        return windows
    }

    var standardWindows: [AXUIElement] {
        windows.filter { $0.attribute(kAXSubroleAttribute) as? String == "AXStandardWindow" }
    }

    // 用户切到专用窗后，本轮余下的自动点击也暂停。
    func canPress(in window: AXUIElement) -> Bool {
        guard windows.contains(window) else { return false }
        if application != NSWorkspace.shared.frontmostApplication { return true }
        guard let focused = root.element(kAXFocusedWindowAttribute) else { return false }
        return focused != window
    }

    var newWindowItems: [AXUIElement] {
        var stack = root.element(kAXMenuBarAttribute)?.children ?? []
        var items: [AXUIElement] = []
        while let node = stack.popLast() {
            if node.role == "AXMenuItem", node.enabled, node.labels.contains(where: Config.newWindowNames.contains) {
                items.append(node)
            }
            stack.append(contentsOf: node.children)
        }
        return items
    }
}

// 等待客户端完成渲染。使用单调时钟，避免系统时间调整改变超时长度。
func waitFor<T>(_ condition: () -> T?) -> T? {
    let end = ProcessInfo.processInfo.systemUptime + Config.renderTimeout
    repeat {
        if let result = condition() { return result }
        Thread.sleep(forTimeInterval: Config.renderInterval)
    } while ProcessInfo.processInfo.systemUptime < end
    return nil
}

func openDotWindow(in client: Client, existing: Set<AXUIElement>, menuItem: AXUIElement) -> AXUIElement? {
    let front = NSWorkspace.shared.frontmostApplication
    let original = client.root.element(kAXFocusedWindowAttribute)
    let originalControl = client.root.element(kAXFocusedUIElementAttribute)
    var created: AXUIElement?
    guard menuItem.press() else { return nil }

    // 只有新窗口仍占着焦点时才恢复原位置，用户主动换窗后不再干预。
    defer {
        if let created, NSWorkspace.shared.frontmostApplication == client.application,
           client.root.element(kAXFocusedWindowAttribute) == created {
            if let front, front != client.application {
                front.activate(options: [])
            } else if let original {
                AXUIElementPerformAction(original, kAXRaiseAction as CFString)
                if let originalControl {
                    AXUIElementSetAttributeValue(originalControl, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                }
            }
        }
    }
    guard let window = waitFor({
        let added = client.standardWindows.filter { !existing.contains($0) }
        return added.count == 1 ? added.first : nil
    }) else { return nil }
    created = window
    // 打开 Dot 失败时仍返回这扇新窗，后续检查不会再创建一扇。
    if let sidebar = waitFor({
        let controls = WindowState(window).sidebar
        return controls.count == 1 && controls[0].enabled ? controls.first : nil
    }), sidebar.press() {
        _ = waitFor { WindowState(window).isDot ? true : nil }
    }
    return window
}

// 每次点击都回读界面。弹窗仍在时才重新定位二次按钮，后台页面恢复后交回新控件树。
func pageAfterConfirmation(_ snapshot: WindowState, client: Client) -> WindowState? {
    var state = snapshot
    for _ in 0..<Config.confirmationAttempts {
        guard state.hasConfirmation else { return state }
        let buttons = state.confirmationButtons
        guard buttons.count == 1, let button = buttons.first, client.canPress(in: state.window) else { return nil }
        _ = button.press()
        if let page = waitFor({
            let current = WindowState(snapshot.window)
            return current.isDot && !current.hasConfirmation ? current : nil
        }) { return page }
        state = WindowState(snapshot.window)
    }
    return state.isDot && !state.hasConfirmation ? state : nil
}

enum ApprovalStep {
    case confirmed, closed
    case confirmation(WindowState)
}

enum ApprovalResult {
    case confirmed, dialogBlocked
    case unconfirmed(String)
}

// 确认对应请求的最终状态。旧卡的控件可能已失效，弹窗消失本身也不是回执。
func approvalStep(for card: ApprovalCard, from batch: ApprovalCards, in state: WindowState) -> ApprovalStep? {
    if state.hasConfirmation { return .confirmation(state) }
    guard state.isDot, let fresh = state.cards.resolve(card, from: batch) else { return nil }
    switch fresh.status {
    case .approved: return .confirmed
    case .closed: return .closed
    default: return nil
    }
}

func approve(_ original: ApprovalCard, from batch: ApprovalCards, in window: AXUIElement, client: Client) -> ApprovalResult {
    guard client.canPress(in: window) else { return .unconfirmed("专用窗口已切换") }
    // 上一张的弹窗可在本张开始时到达。先清掉遮挡，再只查找原定的这张卡。
    guard let page = pageAfterConfirmation(WindowState(window), client: client) else { return .dialogBlocked }
    guard page.isDot, let first = page.cards.resolve(original, from: batch) else { return .unconfirmed("等待卡片重新显示") }
    if first.status == .approved { return .confirmed }
    guard first.status == .ready else { return .unconfirmed("卡片暂不可点击") }
    guard client.canPress(in: window) else { return .unconfirmed("专用窗口已切换") }
    AXUIElementPerformAction(first.button, Config.scrollToVisible as CFString)

    // 滚动可能加载历史、重建卡片或出现延迟的确认窗。重新定位目标，不使用旧按钮。
    guard let visible = pageAfterConfirmation(WindowState(window), client: client) else { return .dialogBlocked }
    guard visible.isDot, let current = visible.cards.resolve(original, from: batch) else { return .unconfirmed("滚动后卡片正在重绘") }
    if current.status == .approved { return .confirmed }
    guard current.status == .ready, client.canPress(in: window) else { return .unconfirmed("卡片暂不可点击") }
    _ = current.button.press()
    let next = waitFor { approvalStep(for: original, from: batch, in: WindowState(window)) }
    switch next {
    case .confirmed: return .confirmed
    case .closed: return .unconfirmed("客户端已结束该请求")
    case .confirmation(let dialog):
        guard let restored = pageAfterConfirmation(dialog, client: client) else { return .dialogBlocked }
        let result = approvalStep(for: original, from: batch, in: restored) ?? waitFor {
            approvalStep(for: original, from: batch, in: WindowState(window))
        }
        if case .confirmed = result { return .confirmed }
        return .unconfirmed("弹窗已关闭，尚未读到该请求获准")
    case nil: return .unconfirmed("点击卡片后未读到二次确认或批准结果")
    }
}

final class Watcher {
    private var notice = ""
    private var nextLaunch: TimeInterval = 0
    private var stableWindows: Set<AXUIElement> = []
    private var creationFailed = false
    private var managedWindow: AXUIElement?
    private var record = OwnedWindow.load()
    private var lastAttempt: [String: TimeInterval] = [:]

    private func log(_ message: String) {
        print("\(Date().formatted(.iso8601)) \(message)")
        fflush(stdout)
    }

    private func report(_ message: String) {
        guard notice != message else { return }
        notice = message
        log(message)
    }

    private func launchClient() {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: Config.appBundleID) else {
            report("等待安装 ChatGPT 桌面客户端。")
            return
        }
        let now = ProcessInfo.processInfo.systemUptime
        guard now >= nextLaunch else { return }
        nextLaunch = now + Config.launchInterval
        let command = Process()
        command.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        // 设备上另有命名实例时，也启动默认资料目录，避免把启动请求交给命名实例。
        command.arguments = ["-n", "-g", "--env", Config.backgroundLaunchVariable,
                             "--env", "\(Config.codexHomeKey)=\(Config.mainCodexHome.path)",
                             "--env", "\(Config.userDataKey)=", "-a", url.path]
        do {
            try command.run()
            report("已请求从后台启动现有 ChatGPT 桌面客户端。")
        } catch {
            report("无法启动 ChatGPT 桌面客户端，等待下次检查。")
        }
    }

    // 同一轮可能读取历史页与最新页。同一张卡只尝试一次，失败卡留到下一轮重试。
    private func processLoadedCards(_ state: WindowState, client: Client, attempted: inout Set<String>) -> Bool {
        let window = state.window
        let batch = state.cards
        for card in batch.all where card.status == .approved || card.status == .closed {
            let id = batch.trackingID(card)
            if lastAttempt.removeValue(forKey: id) != nil {
                log(card.status == .approved ? "审批 \(id) 在后续扫描中已确认。" : "请求 \(id) 已结束，未选中 Always allow。")
            }
        }
        for card in batch.pending(after: lastAttempt) {
            guard client.canPress(in: window) else { return false }
            let id = batch.trackingID(card)
            guard attempted.insert(id).inserted else { continue }
            lastAttempt[id] = ProcessInfo.processInfo.systemUptime
            switch approve(card, from: batch, in: window, client: client) {
            case .confirmed:
                lastAttempt.removeValue(forKey: id)
                log("审批 \(id) 已读回 Always allow。")
            case .dialogBlocked:
                log("审批 \(id) 遇到二次确认，尚未读回专用窗。下轮先检查弹窗。")
                return false
            case .unconfirmed(let reason):
                log("审批 \(id) 未确认（\(reason)）。仍可操作时会重试。")
            }
        }
        return true
    }

    // 先处理已加载的卡，以免滚动后旧卡移出控件树。即使历史页没有待办，也要跟到最新位置。
    func scanDotPage(_ initial: WindowState, client: Client) {
        let window = initial.window
        guard initial.isDot, !initial.hasConfirmation, client.canPress(in: window) else { return }
        var attempted = Set<String>()
        guard processLoadedCards(initial, client: client, attempted: &attempted) else { return }
        var page = attempted.isEmpty ? initial : WindowState(window)
        guard page.isDot, !page.hasConfirmation, client.canPress(in: window) else { return }
        if page.scrollToBottomButtons.count == 1, let button = page.scrollToBottomButtons.first {
            let pressed = button.press()
            // 按钮会先消失，随后新卡才挂载。按实际卡片状态等待，每轮只发起一次导航。
            _ = waitFor {
                page = WindowState(window)
                if !client.canPress(in: window) || page.hasConfirmation { return true }
                let cards = page.cards
                return cards.all.contains { $0.status == .ready && !attempted.contains(cards.trackingID($0)) } ? true : nil
            }
            guard client.canPress(in: window) else { return }
            guard let restored = pageAfterConfirmation(page, client: client), restored.isDot else {
                report("滚动后尚未读回 Dot 页面，下轮继续检查。")
                return
            }
            page = restored
            let pending = page.cards.all.filter { $0.status == .ready }.count
            log("滚动到底部\(pressed ? "已发起" : "未收到系统确认")，重新读取到 \(pending) 张可操作卡。")
            guard processLoadedCards(page, client: client, attempted: &attempted) else { return }
        }
        if attempted.isEmpty {
            report(page.cards.all.contains { $0.status == .busy } ? "等待客户端提交审批结果。" : "正在监听专用 Dot 窗口。")
        }
    }

    func tick(checkOnly: Bool) {
        guard AXIsProcessTrusted() else { report("等待当前进程的 macOS 辅助功能权限。"); return }
        let applications = NSRunningApplication.runningApplications(withBundleIdentifier: Config.appBundleID)
        let profiles = applications.map { ($0, Profile.of($0.processIdentifier)) }
        let main = profiles.filter { $0.1 == .main }
        guard main.count <= 1 else { report("发现多个主 profile 进程，等待主客户端唯一。"); return }
        guard let application = main.first?.0 else {
            stableWindows = []
            managedWindow = nil
            lastAttempt.removeAll()
            creationFailed = false
            if profiles.contains(where: { $0.1 == .unknown }) {
                report("暂时无法识别客户端的 profile，等待主客户端可核实。")
            } else if checkOnly {
                report("主 ~/.codex 客户端未运行。")
            } else {
                launchClient()
            }
            return
        }
        let client = Client(application: application)
        let windows = client.standardWindows
        let current = managedWindow.flatMap { windows.contains($0) ? $0 : nil }
            ?? record?.locate(in: windows, application: application)
        if checkOnly {
            let prefix = "客户端实例数 \(profiles.count)，主 profile 窗口数 \(windows.count)"
            guard let current else { report("\(prefix)，尚未绑定专用窗，待审批状态未知。"); return }
            let state = WindowState(current)
            if state.hasConfirmation {
                report("\(prefix)，专用窗有二次确认待处理，弹窗后的卡片数暂不可读。")
            } else if state.isDot {
                let pending = state.cards.all.filter { $0.status == .ready || $0.status == .busy }.count
                let position = state.scrollToBottomButtons.isEmpty ? "" : "，仍有「滚动到底部」入口，最新消息可能尚未加载"
                report("\(prefix)，专用 Dot 窗口数 1，当前控件树内待审批卡数 \(pending)\(position)，二次确认待处理 否。")
            } else {
                report("\(prefix)，专用窗未显示「你的 Dot」，待审批状态未知。")
            }
            return
        }
        if let window = current {
            if managedWindow == nil {
                log("已复用主 profile 的专用窗口。")
            }
            managedWindow = window
            guard client.canPress(in: window) else { report("专用窗在前台或已关闭，暂停自动审批。"); return }
            var state = WindowState(window)
            // 侧栏导航也可能延迟。只在已登记的后台专用窗内恢复 Dot，一轮最多发起一次。
            if !state.isDot, !state.hasConfirmation, state.sidebar.count == 1, let button = state.sidebar.first,
               button.enabled, client.canPress(in: window) {
                _ = button.press()
                if let loaded = waitFor({
                    let current = WindowState(window)
                    return current.isDot || current.hasConfirmation ? current : nil
                }) { state = loaded }
            }
            // 弹窗打开时，专用窗的控件树可能只剩弹窗。先完成二次确认，再检查 Dot 页面。
            if state.hasConfirmation {
                guard let restored = pageAfterConfirmation(state, client: client) else {
                    report("尚未读回二次确认后的 Dot 页面，下轮重新检查。")
                    return
                }
                log("已点击专用窗的二次 Always allow 并确认弹窗已关闭。")
                state = restored
            }
            guard state.isDot else { report("专用窗尚未返回「你的 Dot」，下轮继续检查。"); return }
            scanDotPage(state, client: client)
            return
        }
        managedWindow = nil
        lastAttempt.removeAll()
        let inventory = Set(windows)
        if stableWindows != inventory {
            // 连续两次看到相同窗口，再创建专用窗。等候客户端恢复登录时的窗口列表。
            stableWindows = inventory
            creationFailed = false
            return
        }
        guard !creationFailed, windows.contains(where: { !WindowState($0).sidebar.isEmpty }) else {
            report("等待主客户端可用的窗口。")
            return
        }
        let menu = client.newWindowItems
        guard menu.count == 1 else { report("等待主客户端的「新建窗口」菜单可用。"); return }
        guard let window = openDotWindow(in: client, existing: inventory, menuItem: menu[0]) else {
            creationFailed = true
            stableWindows = Set(client.standardWindows)
            report("无法自动创建专用窗，等待主客户端窗口列表变化。")
            return
        }
        managedWindow = window
        record = OwnedWindow(window, application: application)
        if let record {
            do { try record.save() } catch { log("未能保存专用窗标识，当前运行仍可使用。") }
        } else {
            log("系统未提供窗口标识，当前运行仍可使用专用窗。")
        }
        report("已创建主 profile 的专用窗口。")
    }
}
