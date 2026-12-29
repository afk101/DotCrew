import Foundation

@main
enum Links {
    @MainActor static func main() throws {
        precondition(MenuConfig.support.path.hasPrefix(CommandLine.arguments[1] + "/"))
        let log = MenuConfig.logFile
        precondition(log.path.hasPrefix(CommandLine.arguments[1] + "/"))
        DailyLog.write("yesterday")
        let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: Date())!
        try FileManager.default.setAttributes([.modificationDate: yesterday], ofItemAtPath: log.path)
        DailyLog.write("today")
        DailyLog.write("again")
        let lines = try String(contentsOf: log, encoding: .utf8)
        precondition(!lines.contains("yesterday") && lines.contains("today") && lines.contains("again"))
        try Data(count: MenuConfig.logLimit).write(to: log)
        DailyLog.write("bounded")
        let bounded = try Data(contentsOf: log)
        precondition(bounded.count < 200 && String(decoding: bounded, as: UTF8.self).contains("bounded"))
        let info = try ExtensionInfo.load()
        let profile = MenuConfig.chrome.appendingPathComponent("Profile 1")
        try FileManager.default.createDirectory(at: profile, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: MenuConfig.chrome.appendingPathComponent("Default"), withIntermediateDirectories: true)
        let state = #"{"profile":{"info_cache":{"Profile 1":{"name":"测试"},"Default":{"name":"测试"},"Missing":{"name":"已删除"}}}}"#
        try Data(state.utf8).write(to: MenuConfig.chrome.appendingPathComponent("Local State"))
        let ext = #"{"extensions":{"settings":{"\#(info.id)":{}}}}"#
        try Data(ext.utf8).write(to: profile.appendingPathComponent("Secure Preferences"))
        var ui = BrowserState()
        try ui.refresh()
        precondition(ui.targets.isEmpty)
        let first = DotTarget(repo: "example-org/main", name: "团队", enabled: true)
        let second = DotTarget(repo: "other/dev", name: "开发", enabled: false)
        let file = URL(fileURLWithPath: info.configFile)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode([first, second]).write(to: file)
        try ui.refresh()
        precondition(ui.targets == [first, second])
        precondition(ui.strategy == .roundRobin && ui.priority == [first.repo,second.repo])
        precondition(ui.acceptanceMinutes == 10 && ui.receiptMode == "queue")
        let manual = #"{"strategy":"manual","priority":["other/dev","example-org/main"],"receiptMode":"steer","acceptanceMinutes":17,"dots":[{"name":"团队","repo":"example-org/main","enabled":true},{"name":"开发","repo":"other/dev","enabled":false}]}"#
        try Data(manual.utf8).write(to:file)
        try ui.refresh()
        precondition(ui.strategy == .manual && ui.priority == [second.repo,first.repo])
        precondition(ui.acceptanceMinutes == 17 && ui.receiptMode == "steer")
        precondition(ui.targets == [first, second])
        precondition(ui.profiles.map(\.installed) == [false,true])
        try ui.apply(["action":"choose","repo":first.repo])
        try ui.apply(["action":"select","profile":"Profile 1"])
        try ui.refresh()
        precondition(ui.draft?.profile == "Profile 1" && ui.draft?.step == "login")
        let preferences = profile.appendingPathComponent("Secure Preferences")
        let disabled = #"{"extensions":{"settings":{"\#(info.id)":{"disable_reasons":[1]}}}}"#
        try Data(disabled.utf8).write(to: preferences)
        try ui.refresh()
        precondition(!ui.profiles[1].installed, "已停用的插件不能打开连接页")
        let legacy = #"{"extensions":{"settings":{"other":{"path":"/old/scripts/dot-approval-web"}}}}"#
        try Data(legacy.utf8).write(to: preferences)
        try ui.refresh()
        precondition(ui.profiles[1].issue == .wrongDirectory)
        try Data(ext.utf8).write(to: preferences)
        try ui.refresh()
        precondition(ui.profiles[1].installed)
        // 加载页面后再停用扩展，点击时必须重新检查，不能打开无效的连接页。
        try Data(disabled.utf8).write(to: preferences)
        try ui.apply(["action":"pair"])
        let stopped = try ChromeSettings.load()
        precondition(stopped.draft?.step == "install")
        try Data(ext.utf8).write(to: preferences)
        var saved = try ChromeSettings.load()
        saved.draft?.step = "connect"
        try saved.save()
        let now = Date().timeIntervalSince1970 * 1000
        let firstToken = saved.draft!.token
        func report(_ token: UUID, _ kind: String, _ time: Double) -> WebReport {
            WebReport(token: token, kind: kind, checked: time, autoAllow: true, autoAnswer: false)
        }
        let pending = try saved.finishConnection()
        precondition(!pending)
        var ready = report(firstToken, "ready", now)
        ready.approvals = 2
        ready.questions = 1
        ready.attention = true
        ready.room = "https://chatgpt.com/dots/test~one"
        ready.items = [InboxItem(id:"msg", kind:"alert", text:"需要核对", choices:[])]
        _ = try saved.accept(ready)
        _ = try saved.accept(report(firstToken, "login", now - 1))
        let finished = try saved.finishConnection()
        precondition(finished && saved.draft == nil && saved.managed)
        saved.draft = ChromeLink(repo:"other/dev", name:"开发", profile:"Default", profileName:"测试", step:"connect")
        try saved.save()
        _ = try saved.accept(report(saved.draft!.token, "login", now))
        _ = try saved.finishConnection()
        try ui.refresh()
        precondition(ui.links.count == 2 && ui.reports["other/dev"]?.kind == "login")
        precondition(ui.reports[first.repo]?.kind == "ready")
        precondition(ui.reports[first.repo] == ready && ui.reports["other/dev"]?.approvals == nil)
        let command = WebCommand(id:UUID(), token:firstToken, room:ready.room!, action:"reply", item:ready.items!.first, value:"答复")
        try JSONEncoder().encode(command).write(to: WebCommand.file(command.id))
        var request = ["command":command.id.uuidString,"token":ui.links[1].token.uuidString]
        precondition((try? WebCommand.exchange(request)) == nil)
        request["token"] = firstToken.uuidString
        let claimed = try JSONDecoder().decode(WebCommand.self, from: WebCommand.exchange(request))
        precondition(claimed.item == command.item && claimed.value == command.value)
        precondition((try? WebCommand.exchange(request)) == nil)
        _ = try WebCommand.exchange(request.merging(["result":"sent"]) { _,v in v })
        let outcome = try String(contentsOf: WebCommand.result(command.id), encoding:.utf8)
        precondition(outcome == "sent" && (try? WebCommand.exchange(request)) == nil)
        precondition(!report(firstToken,"ready",now - 1_800_000).current)
        saved.draft = ChromeLink(repo:"other/dev", name:"开发", profile:"Profile 1", profileName:"测试", step:"connect")
        try saved.save()
        _ = try saved.accept(report(saved.draft!.token, "offline", now))
        _ = try saved.finishConnection()
        let old = try saved.accept(report(firstToken,"ready",now + 1))
        precondition(saved.links.count == 1 && old["removed"] != nil)
        try ui.apply(["action":"remove", "repo":"other/dev"])
        let after = try ChromeSettings.load()
        precondition(after.links.isEmpty && after.managed)
        print("资料同名、继续设置、回信、过期、独立登录、更换及解除关联均通过")
    }
}
