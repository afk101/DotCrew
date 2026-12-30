import AppKit
import WebKit

@MainActor final class Menu: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let popover = NSPopover()
    private let web = WKWebView()
    private var state = LiveState()
    private var pendingRefresh: [String]?
    private var positionSave: Timer?
    private var placement = StatusItemPlacement()
    private var accountChecks: Task<Void, Never>?
    private var clientOperation: Task<Void, Never>?
    private var loginProcess: Process?

    func applicationDidFinishLaunching(_ notification: Notification) {
        DailyLog.write("start")
        NotificationCenter.default.addObserver(self, selector: #selector(dayChanged), name: .NSCalendarDayChanged, object: nil)
        guard let button = item.button else { return }
        let icon = Bundle.main.url(forResource: "GhostTemplate", withExtension: "svg")!
        state.ghostSVG = (try? String(contentsOf: icon, encoding: .utf8)) ?? ""
        button.image = NSImage(contentsOf: icon)
        button.image?.isTemplate = true
        button.image?.accessibilityDescription = "DotCrew"
        button.imagePosition = .imageOnly
        button.toolTip = "DotCrew"
        button.target = self
        button.action = #selector(toggle)
        web.configuration.userContentController.add(self, name: MenuConfig.channel)
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        let glass = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: MenuConfig.width, height: MenuConfig.defaultHeight))
        glass.material = .popover
        glass.blendingMode = .behindWindow
        glass.state = .active
        web.frame = glass.bounds
        web.autoresizingMask = [.width, .height]
        glass.addSubview(web)
        let controller = NSViewController()
        controller.view = glass
        popover.contentViewController = controller
        popover.behavior = .transient
        popover.animates = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        resize(MenuConfig.defaultHeight)
        let file = Bundle.main.url(forResource: "index", withExtension: "html")!
        web.loadFileURL(file, allowingReadAccessTo: file.deletingLastPathComponent())
        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification] {
            center.addObserver(self, selector: #selector(updateClients), name: name, object: nil)
        }
        installEditMenu()
        checkBrowser()
        updatePlugins()
        discoverProfiles()
        loadAccounts(preview: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + MenuConfig.statusLayoutDelay) {
            self.recoverStatusItem()
        }
        Timer.scheduledTimer(timeInterval: MenuConfig.guideInterval, target: self,
                             selector: #selector(pollMenu), userInfo: nil, repeats: true)
        Timer.scheduledTimer(timeInterval: MenuConfig.refreshInterval, target: self,
                             selector: #selector(refresh), userInfo: nil, repeats: true)
        Timer.scheduledTimer(timeInterval: MenuConfig.waitingRefreshInterval, target: self,
                             selector: #selector(refreshWaiting), userInfo: nil, repeats: true)
    }

    // 菜单栏应用没有默认编辑菜单，为网页输入框保留系统快捷键。
    private func installEditMenu() {
        let menu = NSMenu()
        let edit = NSMenu(title: "编辑")
        menu.addItem(NSMenuItem())
        menu.addItem(withTitle: edit.title, action: nil, keyEquivalent: "").submenu = edit
        for (title, action, key) in [("剪切", "cut:", "x"), ("复制", "copy:", "c"),
                                     ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }
        NSApp.mainMenu = menu
    }

    @objc private func updateClients() {
        _ = state.desktop.inspect()
        state.clients = NSRunningApplication.runningApplications(withBundleIdentifier: Config.appBundleID).count
        if popover.isShown { publish() }
    }

    private func resize(_ height: Double) {
        popover.contentSize = NSSize(width: MenuConfig.width, height: height)
    }

    @objc private func toggle() {
        guard let button = item.button else { return }
        if popover.isShown { popover.performClose(nil); return }
        updateClients()
        checkBrowser()
        web.evaluateJavaScript("window.openPanel?.()")
        NSApp.activate()
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        web.window?.makeKey()
        web.window?.makeFirstResponder(web)
        refresh()
    }

    private func recoverStatusItem() {
        guard item.isVisible, !popover.isShown, NSEvent.pressedMouseButtons == 0, NSMenu.menuBarVisible(),
              let window = item.button?.window, let screen = window.screen,
              let name = item.autosaveName,
              let offset = placement.recoveryOffset(frame: window.frame, screen: screen.frame,
                  topRight: screen.auxiliaryTopRightArea, visible: window.occlusionState.contains(.visible)) else { return }

        // AppKit 重新显示时才读取偏好位置。只改 DotCrew 自己的菜单栏项。
        item.isVisible = false
        UserDefaults.standard.set(offset, forKey: MenuConfig.preferredPositionKey + name)
        item.isVisible = true
    }

    @objc private func pollMenu() {
        recoverStatusItem()
        if popover.isShown || state.browser.draft?.step == "connect" { checkBrowser() }
    }

    @objc private func dayChanged() { DailyLog.write("new day") }

    private func checkBrowser(_ request: [String: String]? = nil) {
        let previous = state.browser
        // 等待 Chrome 启动时主线程仍会处理定时器。先操作副本，避免刷新重入时同时写入 state。
        var next = previous
        do {
            if let request {
                DailyLog.write("browser \(request["action"] ?? "-") start")
                try next.apply(request)
            }
            try next.refresh()
            next.error = nil
            if request != nil {
                let profile = next.profiles.first { $0.id == next.draft?.profile }
                let status = profile?.issue?.rawValue ?? (profile == nil ? "-" : "enabled")
                DailyLog.write("browser step=\(next.draft?.step ?? "done") extension=\(status)")
            } else if previous.draft?.step == "connect" && next.draft == nil {
                DailyLog.write("browser connected")
            }
        } catch {
            if previous.error == nil || request != nil { DailyLog.write("browser failed code=\((error as NSError).code)") }
            next.error = "操作未完成，请检查账号配置和 Chrome 资料后重试。"
        }
        state.browser = next
        if previous.acceptanceMinutes != next.acceptanceMinutes { state.refreshOverdue() }
        if previous != state.browser || request != nil { publish() }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { publish() }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard action.navigationType == .linkActivated, let url = action.request.url else {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if NSWorkspace.shared.open(url) {
            popover.performClose(nil)
        } else {
            webView.evaluateJavaScript("window.ticketNotice('无法打开链接，请用更多菜单复制链接')")
        }
    }

    private func publish() {
        guard let data = try? JSONEncoder().encode(state) else { return }
        web.evaluateJavaScript("window.setLive?.(\(String(decoding: data, as: UTF8.self)))")
    }

    // 滚动只更新内存中的最后一个位置，停下或退出时再落盘，不触发界面重绘。
    private func rememberPosition(_ value: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: value),
              let position = try? JSONDecoder().decode(QueuePosition.self, from: data),
              position != state.display.position else { return }
        state.display.position = position
        positionSave?.invalidate()
        positionSave = Timer.scheduledTimer(timeInterval: MenuConfig.positionSaveDelay, target: self,
                                           selector: #selector(savePosition), userInfo: nil, repeats: false)
    }

    @objc private func savePosition() {
        positionSave = nil
        do {
            try state.display.save()
        } catch {
            web.evaluateJavaScript("window.ticketNotice('无法保存浏览位置，请检查配置目录的写入权限')")
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        cancelClientLogin()
        DailyLog.write("quit")
        positionSave?.fire()
    }

    private func saveDisplay(_ value: [String: Any]) {
        do {
            var display = value.isEmpty ? MenuDisplay() : try JSONDecoder().decode(
                MenuDisplay.self, from: JSONSerialization.data(withJSONObject: value))
            display.position = state.display.position
            try display.save()
            state.display = display
            state.displayError = nil
        } catch {
            state.displayError = "未保存，请检查配置目录的写入权限。"
        }
        publish()
    }

    // 模板图会抹掉幽灵颜色。根据菜单栏本身的背景选图，独立于弹窗内的预览。
    private func showUsage(_ value: [String: Any]) {
        guard let button = item.button, let width = value["width"] as? CGFloat,
              let lightPNG = value["light"] as? String, let lightData = Data(base64Encoded: lightPNG),
              let darkPNG = value["dark"] as? String, let darkData = Data(base64Encoded: darkPNG),
              let light = NSImage(data: lightData), let dark = NSImage(data: darkData) else { return }
        let size = NSSize(width: width, height: 22)
        light.size = size
        dark.size = size
        button.image = NSImage(size: size, flipped: false) { rect in
            let appearance = NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua])
            (appearance == .darkAqua ? dark : light).draw(in: rect)
            return true
        }
        item.length = width + 12
        button.toolTip = value["tip"] as? String
        button.setAccessibilityLabel(button.toolTip)
    }

    @objc private func refreshWaiting() {
        guard popover.isShown, !state.loading, state.needsWaitingRefresh else { return }
        refresh()
    }

    @objc private func refresh() { loadAccounts() }

    private func loadAccounts(_ options: [String] = [], preview: Bool = false) {
        updateClients()
        guard !state.loading else {
            if !options.isEmpty { pendingRefresh = options }
            return
        }
        state.loading = true
        publish()
        Task {
            if preview, let cached = try? await Task.detached(operation: { try readAccounts(["--cached"]) }).value {
                state.preview(cached)
                publish()
            }
            do {
                let fresh = try await Task.detached { try readAccounts(options) }.value
                state.update(fresh)
            } catch {
                state.markUnavailable()
            }
            state.loading = false
            if let pending = pendingRefresh {
                pendingRefresh = nil
                loadAccounts(pending)
            } else {
                publish()
            }
        }
    }

    // 这些页面函数返回 undefined。旧版 Swift 的 async 重载会把空结果强制解包为 Any。
    private func notifyPage(_ script: String) {
        web.evaluateJavaScript(script) { _, error in
            if let error { DailyLog.write("page callback failed code=\((error as NSError).code)") }
        }
    }

    private func changeSettings(_ request: [String: String]) {
        guard let id = Int(request["id"] ?? ""), let action = request["action"] else { return }
        let strategy = action == "strategy"
        let arguments: [String]
        switch action {
        case "strategy": arguments = [action, request["strategy"] ?? "", request["priority"] ?? ""]
        case "add", "edit", "check": arguments = [action, request["repo"] ?? "", request["name"] ?? "", request["enabled"] ?? ""]
        default: arguments = [action, request["value"] ?? ""]
        }
        DailyLog.write("settings \(action) start")
        Task {
            let result = (try? await Task.detached { try SettingsResult.run(arguments) }.value)
                ?? SettingsResult(error: "无法读取派单设置，请检查 Node.js 和 gh。")
            let outcome = result.error != nil ? "failed" : result.stage ?? (result.saved == true ? "saved" : "done")
            DailyLog.write("settings \(action) \(outcome)")
            if result.saved == true {
                checkBrowser()
                if action == "add" || action == "edit" { refreshAfterChange() }
            }
            guard let data = try? JSONEncoder().encode(result) else { return }
            let callback = strategy ? "strategyResult" : "settingsResult"
            notifyPage("window.\(callback)(\(id),\(String(decoding: data, as: UTF8.self)))")
        }
    }

    private func refreshAfterChange() {
        if state.loading { pendingRefresh = pendingRefresh ?? [] } else { refresh() }
    }

    // 点击时只传原评论链接。会话和派单 ID 取自 GitHub 快照，不接受网页传入回执正文。
    private func diagnose(_ url: String) {
        let job = state.accounts.lazy.compactMap { account in
            account.tickets.first { $0.url == url }
        }.first
        Task {
            var result: [String: Any] = [:]
            if let task = job?.task, let id = job?.threadID {
                let args = ["diagnose", url, id, task]
                if let data = try? await Task.detached(operation: { try runScript("dot.mjs", arguments: args) }).value,
                   let evidence = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    result = evidence
                }
            }
            web.callAsyncJavaScript("window.diagnosisResult(url,result)",
                arguments: ["url": url, "result": result], in: nil, in: .page)
        }
    }

    private func updateTicket(_ action: TicketAction, _ request: [String: String]) {
        guard let url = request["url"], let task = request["task"], let repo = request["repo"],
              let account = state.accounts.first(where: { $0.repo == repo && $0.error != true }),
              let job = account.tickets.first(where: { $0.url == url && $0.task == task }),
              action.allows(job), let thread = job.threadID,
              state.updatingTickets.insert(url).inserted else {
            web.evaluateJavaScript("window.ticketNotice('派单状态已变化或正在更新，请核对记录')")
            return
        }
        publish()
        Task {
            let result = try? await Task.detached {
                try TicketUpdate.run(action, url: url, thread: thread, task: task)
            }.value
            state.updatingTickets.remove(url)
            let message = action.message(result)
            if let data = try? JSONEncoder().encode(message) {
                notifyPage("window.ticketNotice(\(String(decoding: data, as: UTF8.self)))")
            }
            refreshAfterChange()
        }
    }

    private func changeReminders(_ request: [String: Any]) {
        guard let repo = request["repo"] as? String, let urls = request["urls"] as? [String],
              let value = request["value"] as? Bool else { return }
        do {
            let changed = try state.acknowledge(repo: repo, urls: urls, value: value,
                                                longRun: request["longRun"] as? Bool == true)
            publish()
            var reply = request
            reply["urls"] = changed
            let data = try JSONSerialization.data(withJSONObject: reply)
            web.evaluateJavaScript("window.remindersSaved(\(String(decoding: data, as: UTF8.self)))")
        } catch {
            web.evaluateJavaScript("window.ticketNotice('未保存，请检查配置目录的写入权限')")
        }
    }

    private func copyTicket(_ text: String) {
        let clipboard = NSPasteboard.general
        clipboard.clearContents()
        let success = clipboard.setString(text, forType: .string)
        web.evaluateJavaScript(success ? "window.ticketNotice('已复制')" : "window.ticketNotice('复制失败，请重试')")
    }

    private func copySetup(_ request: [String: String]) {
        guard let repo = request["repo"], let kind = Setup.Kind(rawValue: request["kind"] ?? "") else { return }
        let clipboard = NSPasteboard.general
        let change = clipboard.changeCount
        Task {
            let result = try? await Task.detached { try SettingsResult.run(["identity"]) }.value
            guard let login = result?.login, !login.isEmpty else {
                copyFeedback(repo, error: "未复制。无法确认 GitHub 账号，请检查 gh 登录和网络。")
                return
            }
            let setup = Setup(repo: repo, login: login, directory: Bundle.main.resourceURL!)
            guard state.browser.targets.contains(where: { $0.repo == repo }),
                  let text = try? setup.render(kind) else {
                copyFeedback(repo, error: "未复制。请检查仓库设置和应用内的规则模板。")
                return
            }
            guard clipboard.changeCount == change else {
                copyFeedback(repo, error: "剪贴板内容已更改，请重新复制。")
                return
            }
            clipboard.clearContents()
            if clipboard.setString(text, forType: .string) {
                copyFeedback(repo, login: login)
            } else {
                copyFeedback(repo, error: "写入剪贴板失败，请重试。")
            }
        }
    }

    private func copyFeedback(_ repo: String, login: String = "", error: String = "") {
        let details = ["repo": repo, "login": login, "error": error]
        guard let data = try? JSONEncoder().encode(details) else { return }
        web.evaluateJavaScript("window.setupCopied(\(String(decoding: data, as: UTF8.self)))")
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        switch body["type"] as? String {
        case "usage": if let value = body["value"] as? [String: Any] { showUsage(value) }
        case "position": if let value = body["value"] as? [String: Any] { rememberPosition(value) }
        case "display": if let value = body["value"] as? [String: Any] { saveDisplay(value) }
        case "resize": if let height = body["value"] as? Double { resize(height) }
        case "refresh": loadAccounts(["--full"])
        case "settings": if let request = body["value"] as? [String: String] { changeSettings(request) }
        case "reminders": if let request = body["value"] as? [String: Any] { changeReminders(request) }
        case "withdraw": if let request = body["value"] as? [String: String] { updateTicket(.withdraw, request) }
        case "mark-received": if let request = body["value"] as? [String: String] { updateTicket(.markReceived, request) }
        case "diagnose": if let url = body["value"] as? String { diagnose(url) }
        case "copyTicket": if let text = body["value"] as? String { copyTicket(text) }
        case "copySetup": if let request = body["value"] as? [String: String] { copySetup(request) }
        case "previewRules": if let repos = body["value"] as? [String] { prepareRules(repos) }
        case "webAction":
            guard let request = body["value"] as? [String: String], let key = request["key"] else { return }
            Task {
                let result = await webAction(request)
                checkBrowser()
                web.callAsyncJavaScript("window.actionFinished(key,result)",
                    arguments: ["key":key, "result":result], in: nil, in: .page)
            }
        case "desktop": if let request = body["value"] as? [String: String] { desktopRequest(request) }
        case "browser": checkBrowser(body["value"] as? [String: String])
        case "logs":
            DailyLog.write("open log")
            NSWorkspace.shared.activateFileViewerSelecting([MenuConfig.logFile])
        case "close": popover.performClose(nil)
        case "quit": NSApp.terminate(nil)
        default: break
        }
    }
}

@main
enum DotCrew {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = Menu()
        app.delegate = delegate
        app.setActivationPolicy(.accessory)
        withExtendedLifetime(delegate) { app.run() }
    }
}

extension Menu {
    func discoverProfiles() {
        do {
            try state.desktop.reload()
        } catch {
            state.desktop.error = "无法读取客户端设置，请检查 fleet.json。"
        }
        updateClients()
        publish()
    }

    func desktopRequest(_ request: [String: String]) {
        let action = request["action"]
        if action == "refresh" {
            discoverProfiles()
            return checkAccounts()
        }
        if action == "cancelLogin" { return cancelClientLogin() }
        if let id = request["id"], let action {
            guard clientOperation == nil else { return }
            clientOperation = Task {
                let issue = await changeClient(action, request)
                DailyLog.write("client \(action) \(issue == nil ? "done" : "failed")")
                state.desktop.issue = issue
                state.desktop.completed = id
                clientOperation = nil
                loginProcess = nil
                publish()
                checkAccounts(missingOnly:true)
            }
            return
        }
        if action == "memory" {
            let apps = state.desktop.inspect()
            let roots = apps.mapValues(\.processIdentifier)
            guard let bundle = apps.values.first?.bundleURL?.path else {
                state.desktop.memory = [:]
                return publish()
            }
            Task {
                let usage = try? await Task.detached { try Desktop.memoryUsage(roots, bundle: bundle) }.value
                state.desktop.memory = usage ?? [:]
                publish()
            }
            return
        }
        checkBrowser()
        if action == "start" || action == "checkWeb" {
            return recoverClients(requested:request["repo"], includeDesktop:action == "start")
        }
        guard state.browser.error == nil, state.desktop.starting.isEmpty else { return }
        do {
            var settings = try FleetSettings.load()
            settings.homes = settings.registeredHomes
            let value = request["value"] == "true"
            switch action {
            case "serial": settings.serial = value
            case "stagger": settings.stagger = value
            case "hidden": settings.hidden = value
            default: return
            }
            try settings.save()
            try state.desktop.reload()
            if action == "hidden", value {
                let apps = state.desktop.inspect()
                for target in state.browser.targets where target.enabled != false {
                    if let name = settings.bindings[target.repo], name != MenuConfig.defaultProfile,
                       let app = apps[name], !app.isActive { app.hide() }
                }
            }
            updateClients()
        } catch {
            state.desktop.error = "无法保存客户端设置，请检查 fleet.json。"
        }
        publish()
    }

    private func updatePlugins() {
        guard !state.browser.recoveryLinks(requested:nil).isEmpty else { return }
        Task {
            let paused = await Task.detached { Desktop.webLauncherPaused() }.value
            state.browser.launcherPaused = paused
            guard !paused else { return publish() }
            for link in state.browser.beginChecks(requested:nil, updatesOnly:true) {
                Task { await checkPlugin(link) }
            }
            publish()
        }
    }

    private func recoverClients(requested: String?, includeDesktop: Bool) {
        guard state.browser.dispatchLoaded else { return }
        // 两路只共用派单名单。一边缺少绑定或读取失败时，另一边仍可恢复。
        let links = state.browser.beginChecks(requested:requested)
        if !links.isEmpty {
            Task {
                state.browser.launcherPaused = await Task.detached { Desktop.webLauncherPaused() }.value
                publish()
            }
            for link in links { Task { await checkPlugin(link) } }
        }
        defer { publish() }
        guard includeDesktop, state.desktop.starting.isEmpty else { return }
        do { try state.desktop.reload() } catch {
            state.desktop.error = "无法读取客户端设置，请检查 fleet.json。"
            return
        }
        _ = state.desktop.inspect()
        let names = state.desktop.missing(state.browser.targets, requested:requested)
        state.desktop.starting = names
        DailyLog.write("recover desktop=\(names.count) web=\(links.count)")
        if state.desktop.settings.serial {
            Task { for name in names { await startClient(name, requested:requested) } }
        } else {
            for name in names { Task { await startClient(name, requested:requested) } }
        }
    }

    private func checkPlugin(_ link: ChromeLink) async {
        let key = link.token.uuidString
        guard let check = state.browser.checks[key] else { return }
        DailyLog.write("check \(link.profile) start")
        let command = WebCommand(id:UUID(), token:link.token, room:"", action:"ensure", item:nil,
                                 value:state.browser.extensionVersion)
        let result = await sendWebCommand(command, link:link)
        checkBrowser()
        guard state.browser.checks[key] == check else { return }
        // 失败后不再使用本轮之前的成功记录。后续定时检查可自动恢复状态。
        let outcome = ["checked", "changed", "timer", "failed", "reloadFailed"].contains(result) ? result : "unknown"
        state.browser.checks[key] = outcome == "checked" ? nil : WebCheck(outcome:outcome)
        DailyLog.write("check \(link.profile) \(outcome)")
        publish()
    }

    // 只在打开配置库或手动刷新时逐份读取，避免随菜单轮询启动多个 Codex。
    private func checkAccounts(missingOnly: Bool = false) {
        guard clientOperation == nil else { return }
        accountChecks?.cancel()
        let profiles = state.desktop.profiles
        accountChecks = Task {
            for name in profiles.keys.sorted() {
                guard !Task.isCancelled, let path = profiles[name] else { return }
                if missingOnly && state.desktop.accounts[name] != nil { continue }
                let account = Desktop.isDirectory(path) ? await ClientAccount.read(home:path) : ClientAccount()
                guard !Task.isCancelled, state.desktop.profiles[name] == path else { return }
                state.desktop.accounts[name] = account
                publish()
            }
        }
    }

    private func cancelClientLogin() {
        clientOperation?.cancel()
        if let loginProcess, loginProcess.isRunning { loginProcess.terminate() }
    }

    private func changeClient(_ action: String, _ request: [String:String]) async -> String? {
        guard let name = request["value"] else { return "请选择配置。" }
        accountChecks?.cancel()
        do {
            if action == "login" {
                guard !Task.isCancelled, let home = state.desktop.profiles[name],
                      try FleetSettings.load().profilePath(name) == home else { throw FleetSettings.HomeError.changed }
                if name == MenuConfig.defaultProfile && !Desktop.isDirectory(home) {
                    try FileManager.default.createDirectory(atPath:home, withIntermediateDirectories:false,
                                                            attributes:[.posixPermissions:0o700])
                }
                guard Desktop.isDirectory(home) else { throw FleetSettings.HomeError.missing }
                let account = await ClientAccount.read(home:home, login:true) { loginProcess = $0 }
                if Task.isCancelled { return "已取消登录。" }
                if let error = account.error { return error }
                guard account.identity != nil else { return "尚未登录，请重试。" }
                state.desktop.accounts[name] = account
                return nil
            }
            if action == "bind" {
                try await bindClient(name, request)
            } else if action == "trash" || action == "forget" {
                // 等待正在读取账号的进程结束，避免移动目录时 Codex 仍在写入。
                await accountChecks?.value
                guard let path = request["path"], state.desktop.profiles[name] == path else {
                    throw FleetSettings.HomeError.changed
                }
                _ = state.desktop.inspect()
                guard !state.desktop.running.contains(name), !state.desktop.starting.contains(name) else {
                    throw FleetSettings.HomeError.used
                }
                try FleetSettings.load().removeHome(name:name, path:path, trash:action == "trash")
                try state.desktop.reload()
                state.desktop.failures[name] = nil
                state.desktop.memory[name] = nil
            } else if action == "create" || action == "attach" {
                var settings = try FleetSettings.load()
                try settings.addHome(name:name, existingPath:action == "attach" ? request["path"] ?? "" : nil,
                                     sharing:request["source"])
                try settings.save()
                try state.desktop.reload()
                if action == "create" { state.desktop.accounts[name] = ClientAccount() }
            } else { return "未知的客户端操作。" }
            updateClients()
            return nil
        } catch let issue as FleetSettings.HomeError {
            return issue.rawValue
        } catch {
            return "无法保存客户端设置，请检查 fleet.json。"
        }
    }

    private func bindClient(_ name: String, _ request: [String:String]) async throws {
        let path = state.desktop.profiles[name]
        if !name.isEmpty {
            guard let path, let identity = request["identity"] else { throw FleetSettings.HomeError.changed }
            let account = await ClientAccount.read(home:path)
            state.desktop.accounts[name] = account
            guard account.identity == identity else { throw FleetSettings.HomeError.account }
        }
        checkBrowser()
        guard let repo = request["repo"], let previous = request["previous"],
              state.browser.error == nil, state.browser.targets.contains(where: { $0.repo == repo }),
              state.desktop.starting.isEmpty else { throw FleetSettings.HomeError.changed }
        var settings = try FleetSettings.load()
        settings.homes = settings.registeredHomes
        try settings.bind(repo:repo, previous:previous, name:name, verifiedPath:path)
        try settings.save()
        try state.desktop.reload()
    }

    private func startClient(_ name: String, requested: String?) async {
        defer {
            state.desktop.starting.removeAll { $0 == name }
            updateClients()
            publish()
        }
        state.desktop.failures[name] = nil
        let apps = state.desktop.inspect()
        guard apps[name] == nil, !state.desktop.uncertain, let home = state.desktop.profiles[name] else { return }
        do {
            // 逐个启动期间，排在后面的账号可能已暂停派单或更换配置。
            let dispatch = try ExtensionInfo.load().readDispatch()
            let settings = try FleetSettings.load()
            guard settings.profilePath(name) == home, dispatch.dots.contains(where: {
                $0.enabled != false && (requested == nil || requested == $0.repo) && settings.bindings[$0.repo] == name
            }) else { return }
            try await Task.detached { try Desktop.launch(home:home) }.value
            for _ in 0..<MenuConfig.launchChecks {
                try await Task.sleep(nanoseconds: MenuConfig.launchDelay)
                if let app = state.desktop.inspect()[name], app.isFinishedLaunching {
                    if state.desktop.settings.hidden && name != MenuConfig.defaultProfile { app.hide() }
                    return
                }
            }
            state.desktop.failures[name] = "启动超时"
        } catch {
            state.desktop.failures[name] = "启动失败"
        }
    }
}

extension Menu {
    // 预览与发送共用同一份渲染结果，选择账号后不会再切换发单身份。
    private func prepareRules(_ repos: [String]) {
        Task {
            let result = try? await Task.detached { try SettingsResult.run(["identity"]) }.value
            var previews: [String: [String: String]] = [:]
            if let login = result?.login, !login.isEmpty {
                for repo in repos where state.browser.targets.contains(where: { $0.repo == repo }) {
                    guard let link = state.browser.links.first(where: { $0.repo == repo }),
                          let room = link.report()?.room else { continue }
                    let id = UUID()
                    let setup = Setup(repo: repo, login: login, directory: Bundle.main.resourceURL!)
                    guard let text = try? setup.update() else { continue }
                    previews[repo] = ["id":id.uuidString, "value":text, "room":room, "token":link.token.uuidString, "login":login]
                }
            }
            web.callAsyncJavaScript("window.rulesPrepared(previews)", arguments: ["previews":previews], in: nil, in: .page)
        }
    }

    private func webAction(_ request: [String: String]) async -> String {
        guard let repo = request["repo"], let action = request["action"],
              let link = try? ChromeSettings.load().links.first(where: { $0.repo == repo }),
              link.token.uuidString == request["token"], let report = link.report(),
              let room = report.room, room == request["room"] else { return "changed" }
        let id = UUID(uuidString: request["id"] ?? "") ?? UUID()
        let item = report.items?.first { $0.id == request["item"] }
        let value = request["value"] ?? ""
        switch action {
        case "reply", "choose":
            guard let item, item.text == request["context"], !value.isEmpty,
                  action == "reply" ? item.kind == "alert" : item.choices.contains(value) else { return "changed" }
        case "rules":
            guard let login = request["login"], state.browser.targets.contains(where: { $0.repo == repo }),
                  let rendered = try? Setup(repo: repo, login: login, directory: Bundle.main.resourceURL!).update(),
                  rendered == value else { return "changed" }
        case "inspect": break
        default: return "changed"
        }
        guard action == "inspect" || (report.current && report.kind == "ready") else { return "changed" }
        let command = WebCommand(id: id, token: link.token, room: room, action: action, item: item, value: value)
        return await sendWebCommand(command, link:link)
    }

    private func sendWebCommand(_ command: WebCommand, link: ChromeLink) async -> String {
        let id = command.id
        let file = WebCommand.file(id)
        let result = WebCommand.result(id)
        defer {
            for url in [file, file.appendingPathExtension("claimed"), result] { try? FileManager.default.removeItem(at: url) }
            if command.action == "ensure" { try? FileManager.default.removeItem(at:link.checkingFile) }
        }
        do {
            let browser = state.browser
            try await Task.detached { try browser.runCommand(command, link:link) }.value
            var reloading = false
            while -command.created.timeIntervalSinceNow < MenuConfig.commandLifetime {
                try await Task.sleep(nanoseconds: MenuConfig.resultPoll)
                guard let outcome = try? String(contentsOf: result, encoding: .utf8) else { continue }
                // 命令回执和网页报告由两个短进程写入，到达顺序不固定。
                if command.action == "ensure", outcome == "checked" || outcome == "reloading" {
                    if outcome == "reloading", !reloading {
                        DailyLog.write("reload \(link.profile) version=\(command.value)")
                        reloading = true
                    }
                    guard command.confirmsCheck(link.report()) else { continue }
                    return "checked"
                }
                return outcome
            }
            return reloading ? "reloadFailed" : "unknown"
        } catch { return "failed" }
    }
}
