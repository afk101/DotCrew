import Foundation

@main
enum Links {
    @MainActor static func main() throws {
        precondition(MenuConfig.support.path.hasPrefix(CommandLine.arguments[1] + "/"))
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
