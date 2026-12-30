import Foundation

@main
enum SnapshotTest {
    static func checkHomes() throws {
        precondition(MenuConfig.fleetFile.path.hasPrefix(Config.userHome.path + "/.config/"))
        let files = FileManager.default
        let old = Config.userHome.appendingPathComponent(".codex-api")
        try files.createDirectory(at:old, withIntermediateDirectories:true)
        try files.createDirectory(at:Config.userHome.appendingPathComponent(".codex-unused"), withIntermediateDirectories:true)
        var settings = try JSONDecoder().decode(FleetSettings.self, from:Data(
            #"{"bindings":{"a":"default","b":"api"},"serial":true,"hidden":false,"stagger":false}"#.utf8))
        precondition(settings.registeredHomes == ["api":old.resolvingSymlinksInPath().path])
        do {
            try settings.addHome(name:"unused", existingPath:nil)
            preconditionFailure("不能接管已存在的同名目录")
        } catch FleetSettings.HomeError.occupied {}
        try settings.addHome(name:"studio-3", existingPath:nil)
        let path = Config.userHome.appendingPathComponent(".codex-studio-3").resolvingSymlinksInPath().path
        precondition(settings.registeredHomes["studio-3"] == path)
        precondition(!files.fileExists(atPath:MenuConfig.homesDirectory.path))
        let contents = try files.contentsOfDirectory(atPath:path)
        precondition(contents.isEmpty)
        precondition((try? settings.addHome(name:"duplicate", existingPath:path)) == nil)
        precondition((try? settings.addHome(name:"../outside", existingPath:nil)) == nil)
        precondition((try? settings.addHome(name:"default", existingPath:nil)) == nil)
        precondition((try? settings.addHome(name:"missing", existingPath:path+"/unknown")) == nil)
        for entry in ["config.toml","AGENTS.md","auth.json","history.jsonl"] {
            try Data("test".utf8).write(to:old.appendingPathComponent(entry))
        }
        for entry in ["rules","plugins","sessions","electron-user-data"] {
            try files.createDirectory(at:old.appendingPathComponent(entry),withIntermediateDirectories:true)
        }
        precondition((try? settings.addHome(name:"shared", existingPath:nil, sharing:"missing")) == nil)
        try settings.addHome(name:"shared", existingPath:nil, sharing:"api")
        let shared = settings.registeredHomes["shared"]!
        let links = try files.contentsOfDirectory(atPath:shared).sorted()
        precondition(links == ["AGENTS.md","config.toml","plugins","rules"])
        for link in links {
            let target = try files.destinationOfSymbolicLink(atPath:shared+"/"+link)
            precondition(target == settings.registeredHomes["api"]!+"/"+link)
        }
        let directory = Config.userHome.appendingPathComponent("other")
        try files.createDirectory(at:directory, withIntermediateDirectories:true)
        try settings.addHome(name:"existing", existingPath:directory.path)
        try settings.save()
        var desktop = Desktop()
        try desktop.reload()
        precondition(desktop.homePrefix == ".codex-")
        precondition(Set(desktop.managedHomes) == ["studio-3","shared"])
        precondition(desktop.profiles["shared"] == Config.userHome.resolvingSymlinksInPath().path + "/.codex-shared")
        precondition(desktop.settings.bindings == ["a":"default","b":"api"])
        precondition(desktop.profiles.count == 5 && desktop.profiles["studio-3"] == path)
        precondition((try? settings.bind(repo:"b",previous:"",name:"studio-3",verifiedPath:path)) == nil)
        precondition((try? settings.bind(repo:"b",previous:"api",name:"studio-3",verifiedPath:shared)) == nil)
        try settings.bind(repo:"b",previous:"api",name:"studio-3",verifiedPath:path)
        try settings.save()
        try desktop.reload()
        precondition(desktop.settings.bindings == ["a":"default","b":"studio-3"])
        precondition(desktop.profiles["api"] != nil)
        try settings.bind(repo:"b",previous:"studio-3",name:"",verifiedPath:nil)
        precondition(settings.bindings["b"] == nil && settings.registeredHomes["studio-3"] == path)
        let named = try Desktop.launchArguments(home:path)
        let data = path+"/electron-user-data"
        precondition(Desktop.isDirectory(data) && named.contains("CODEX_HOME="+path))
        precondition(named.contains("CODEX_ELECTRON_USER_DATA_PATH="+data) && named.last == "--user-data-dir="+data)
        let main = try Desktop.launchArguments(home:desktop.profiles["default"]!)
        precondition(main.contains("CODEX_ELECTRON_USER_DATA_PATH=") && !main.contains("--args"))
        print("独立创建、按需共享、旧绑定兼容、指定已有目录、确认绑定、重新读取和桌面启动参数通过")
    }

    static func checkRemoval() throws {
        let files = FileManager.default
        let base = MenuConfig.homesDirectory
        let legacy = base.appendingPathComponent("legacy")
        try files.createDirectory(at:legacy, withIntermediateDirectories:true)
        var settings = FleetSettings(homes:["legacy":legacy.resolvingSymlinksInPath().path])
        try settings.addHome(name:"source", existingPath:nil)
        let path = settings.registeredHomes["source"]!
        try Data("source".utf8).write(to:URL(fileURLWithPath:path + "/config.toml"))
        try settings.addHome(name:"child", existingPath:nil, sharing:"source")
        let child = settings.registeredHomes["child"]!
        let imported = base.appendingPathComponent("imported")
        try files.createDirectory(at:imported, withIntermediateDirectories:false)
        try settings.addHome(name:"imported", existingPath:imported.path)
        let external = settings.registeredHomes["imported"]!
        settings.bindings["paused"] = "child"
        try settings.save()
        var desktop = Desktop()
        try desktop.reload()
        precondition(Set(desktop.managedHomes) == Set(["child","source","legacy"]))
        precondition(desktop.shareable["source"] == ["config.toml"])
        precondition(desktop.shareable["child"] == ["config.toml"])
        func rejected(_ name:String, _ path:String, _ trash:Bool) -> Bool {
            do {
                try settings.removeHome(name:name, path:path, trash:trash) { _ in preconditionFailure() }
                return false
            } catch { return true }
        }
        precondition(rejected("default", desktop.profiles["default"]!, false))
        precondition(rejected("child",child,true))
        precondition(rejected("source",path,true))
        precondition(rejected("imported",external,true))
        settings.bindings = [:]
        try settings.save()
        precondition(rejected("child",path,true))
        do {
            try settings.removeHome(name:"child",path:child,trash:true) { _ in throw CocoaError(.fileWriteNoPermission) }
            preconditionFailure()
        } catch FleetSettings.HomeError.trash {}
        try desktop.reload()
        precondition(desktop.settings == settings && Desktop.isDirectory(child))
        try settings.removeHome(name:"imported",path:external,trash:false) { _ in preconditionFailure() }
        try desktop.reload()
        precondition(desktop.settings.registeredHomes["imported"] == nil && Desktop.isDirectory(external))
        try desktop.settings.removeHome(name:"child",path:child,trash:true) {
            try files.moveItem(at:$0, to:Config.userHome.appendingPathComponent("test-trash"))
        }
        try desktop.reload()
        precondition(!Desktop.isDirectory(child) && desktop.settings.registeredHomes["child"] == nil)
        precondition(files.fileExists(atPath:path + "/config.toml"))
        precondition(desktop.settings.createdHomes?.contains("child") == false)
        try files.createDirectory(atPath:child, withIntermediateDirectories:false)
        try desktop.settings.addHome(name:"child",existingPath:child)
        precondition(!desktop.settings.managesHome("child"))
        try desktop.settings.removeHome(name:"child",path:child,trash:false)
        try desktop.reload()
        precondition(Desktop.isDirectory(child))
        try files.moveItem(atPath:child, toPath:child + "-external")
        try desktop.settings.addHome(name:"child",existingPath:nil)
        precondition(desktop.settings.managesHome("child"))
        print("默认配置、绑定、共享源和接入目录保护，移动失败回滚、删除回读和同名重建通过")
    }

    static func main() throws {
        try checkHomes()
        try checkRemoval()
        var desktop = Desktop()
        desktop.profiles = ["default":"/home/main","api":"/home/api","paused":"/home/paused"]
        desktop.settings.bindings = ["a":"default","b":"api","c":"api","d":"paused","e":"removed"]
        try desktop.settings.save()
        let settings = try FleetSettings.load()
        precondition(settings == desktop.settings)
        let targets = ["a","b","c","d","e","f"].map { DotTarget(repo:$0,name:$0,enabled:$0 != "d") }
        precondition(desktop.missing(targets, requested:nil) == ["default","api"])
        desktop.running = ["api"]
        precondition(desktop.missing(targets, requested:nil) == ["default"])
        precondition(desktop.missing(targets, requested:"c").isEmpty)
        desktop.running.append("default")
        precondition(desktop.missing(targets, requested:nil).isEmpty)
        desktop.running.removeFirst()
        precondition(desktop.missing(targets, requested:nil) == ["api"])
        desktop.uncertain = true
        precondition(desktop.missing(targets, requested:nil).isEmpty)
        let original = Data(#"{"limit":2,"more":false,"order":["team/b","team/a"]}"#.utf8)
        var display = try JSONDecoder().decode(MenuDisplay.self, from: original)
        precondition(display.forms == nil && display.position == nil)
        display.position = QueuePosition(repo: "team/b", filter: "received", top: 157,
                                         anchor: "42", offset: 35, alertsTop: 0)
        display.forms = ["team/a": "皇冠", "team/b": "光环"]
        let saved = try JSONEncoder().encode(display)
        let reloaded = try JSONDecoder().decode(MenuDisplay.self, from: saved)
        precondition(reloaded.forms == display.forms && reloaded.order == ["team/b", "team/a"])
        precondition(reloaded.limit == 2 && !reloaded.more)
        try display.save()
        precondition(MenuDisplay.load().position == display.position)
        display.position = QueuePosition(repo: "team/a", filter: "all", top: 0,
                                         anchor: nil, offset: 0, alertsTop: 0)
        try display.save()
        let latest = MenuDisplay.load()
        precondition(latest.position == display.position && latest.forms == display.forms)
        print("原显示偏好兼容、按仓库保存幽灵造型、仅保留最后一个浏览位置通过")

        var state = LiveState()
        let start = Date()
        func refresh(_ seconds: TimeInterval, _ urls: [String], failed: Bool = false) {
            let dot = Account(name: "Dot", repo: "team/control", capacity: 6, running: 6 - urls.count,
                              waiting: urls.count, waitingURLs: urls, queued: 2 - urls.count,
                              tracked: 8, pending: 0, items: [], error: failed)
            state.update([dot], now: start.addingTimeInterval(seconds))
        }

        refresh(0, [])
        refresh(600, ["a"])
        precondition(state.browser.acceptanceMinutes == 10 && state.slowStartSeconds == 300)
        refresh(1199, ["a", "b"])
        precondition(state.accounts[0].overdue == [])
        refresh(1200, ["a", "b"])
        precondition(state.accounts[0].overdue == ["a"])
        state.browser.acceptanceMinutes = 15
        state.refreshOverdue(now: start.addingTimeInterval(1200))
        precondition(state.accounts[0].overdue == [])
        state.browser.acceptanceMinutes = 2
        state.refreshOverdue(now: start.addingTimeInterval(1200))
        precondition(state.accounts[0].overdue == ["a"])
        refresh(1201, [])
        refresh(1202, ["a"])
        precondition(state.accounts[0].overdue == [])
        refresh(1203, [], failed: true)
        precondition(state.accounts[0].error == true)
        refresh(1400, ["a"])
        precondition(state.accounts[0].overdue == [])
        state.markUnavailable()
        refresh(1700, ["a"])
        precondition(state.accounts[0].overdue == [])
        print("排队时长排除、逐单计时、默认 10 分钟、即时调整、重新排队与断线恢复通过")
        try checkReminders()
        try checkWithdrawal()
        try checkLongRun()
        checkPreview()
        checkStatusItemPlacement()
    }

    static func checkStatusItemPlacement() {
        var placement = StatusItemPlacement()
        let screen = CGRect(x: 0, y: 0, width: 1728, height: 1117)
        let right = CGRect(x: 956, y: 1085, width: 772, height: 32)
        let hidden = CGRect(x: 856, y: 1084, width: 66, height: 33)
        func recover(_ frame: CGRect, area: CGRect? = right, visible: Bool = false) -> Int? {
            placement.recoveryOffset(frame: frame, screen: screen, topRight: area, visible: visible)
        }
        precondition(recover(hidden, area: nil) == nil)
        precondition(recover(hidden, visible: true) == nil)
        let safe = hidden.offsetBy(dx: 257, dy: 0)
        for _ in 0..<3 { precondition(recover(safe) == nil) }
        let crowded = hidden.offsetBy(dx: 143, dy: 0)
        precondition(recover(crowded) == nil)
        precondition(recover(crowded) == 353)
        precondition(recover(crowded, visible: true) == nil)
        precondition(recover(hidden.offsetBy(dx: 0, dy: 32)) == nil)
        precondition(recover(hidden) == 353)
        precondition(recover(hidden) == 177)
        precondition(recover(hidden) == nil)
        precondition(recover(safe, visible: true) == nil)
        precondition(recover(hidden.offsetBy(dx: 90, dy: 0)) == 353)
        print("刘海遮挡、正常位置保留、无刘海屏幕和重试上限通过")
    }

    static func checkPreview() {
        var state = LiveState()
        var account = Account(name: "Dot", repo: "team/a", capacity: 6, running: 2,
                              waiting: 1, waitingURLs: ["a"], queuedURLs: [], queued: 0,
                              tracked: 3, pending: 0, items: [], login: "first", cachedAt: 1_800_000_000_000)
        state.preview([account])
        let savedTime = state.accounts.first?.time
        precondition(savedTime != nil && state.accounts[0].running == 2 && !state.needsWaitingRefresh)
        state.markUnavailable()
        precondition(state.accounts[0].error == true && state.accounts[0].time == savedTime)
        account.cachedAt = nil
        state.update([account])
        precondition(state.accounts[0].cachedAt == nil && state.needsWaitingRefresh)
        let failed = Account(name: "Dot", repo: "team/a", capacity: nil, running: nil,
                             waiting: nil, waitingURLs: nil, queued: nil, tracked: nil, pending: nil,
                             items: [], error: true, login: "second")
        state.update([failed])
        precondition(state.accounts[0].login == "second" && state.accounts[0].running == nil)
        print("缓存预览、断网标记、在线替换和账号切换隔离通过")
    }

    static func checkLongRun() throws {
        let repo = "team/slow"
        let url = "https://github.com/team/slow/pull/1#issuecomment-10"
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        let stamp = ISO8601DateFormatter().string(from: start)
        let job = Ticket(title: "运行中", pr: 1, created: "2020-01-01T00:00:00Z", status: "running",
                         url: url, session: nil, task: "aa", stopURL: nil, sessionName: nil,
                         startedAt: stamp, exitedAt: nil, receivedAt: nil)
        let running = Account(name: "慢单", repo: repo, capacity: 6, running: 1, waiting: 0,
                              waitingURLs: [], olderItems: [job], queuedURLs: [], queued: 0,
                              tracked: 1, pending: 0, items: [])
        let late = start.addingTimeInterval(MenuConfig.longRunInterval)
        var state = LiveState()
        state.update([running], now: late.addingTimeInterval(-1))
        precondition(state.accounts[0].longRuns == [], "等待空位的时长不影响运行提醒")
        state.update([running], now: late)
        precondition(state.accounts[0].longRuns == [url] && !state.needsWaitingRefresh)
        _ = try state.acknowledge(repo: repo, urls: [url], value: true, longRun: true)
        var reopened = LiveState()
        reopened.update([running], now: late)
        precondition(reopened.accounts[0].mutedRuns == [url] && reopened.accounts[0].running == 1)
        var done = running
        done.olderItems = []
        reopened.update([done], now: late)
        let saved = try JSONDecoder().decode([String].self, from: Data(contentsOf: MenuConfig.reminderFile))
        precondition(saved.isEmpty)
        print("按启动标记计时、运行提醒单独确认与重启、结束清理通过")
    }

    static func checkWithdrawal() throws {
        let data = Data(#"""
        {"name":"Dot","repo":"team/a","running":0,"waiting":1,"waitingURLs":["a"],
         "pending":0,"items":[],"queuedURLs":[],"olderItems":[
            {"title":"撤回","pr":5,"created":"2026-12-26","url":"a","session":"codex://threads/abc?hostId=remote-ssh-codex-managed%3Aabc",
             "task":"task","stopURL":"stop","status":"waiting"}]}
        """#.utf8)
        let dot = try JSONDecoder().decode(Account.self, from: data)
        var state = LiveState()
        let start = Date()
        state.update([dot], now: start)
        state.update([dot], now: start.addingTimeInterval(600))
        let current = state.accounts[0]
        precondition(current.tickets[0].threadID == "abc")
        precondition(current.waiting == 1 && current.overdue == [] && !state.needsWaitingRefresh)
        precondition(current.tickets[0].stopURL == "stop" && !current.tickets[0].canWithdraw)
        print("旧单的停止记录回读通过，保留预计占位，不再催接单或重复请求")
    }

    static func checkReminders() throws {
        let repo = "team/a"
        let a = "https://github.com/team/a/pull/5#issuecomment-11"
        let b = "https://github.com/team/a/pull/5#issuecomment-12"
        let c = "https://github.com/team/b/pull/5#issuecomment-13"
        let start = Date()
        func account(_ repo: String, _ waiting: [String], queue: [String] = [], pending: Int = 0) -> Account {
            Account(name: repo, repo: repo, capacity: 6, running: 1, waiting: waiting.count,
                    waitingURLs: waiting, queuedURLs: queue, queued: queue.count,
                    tracked: 4, pending: pending, items: [])
        }
        let original = [account(repo, [a, b]), account("team/b", [c])]
        var state = LiveState()
        state.update(original, now: start)
        precondition(state.needsWaitingRefresh)
        let early = try state.acknowledge(repo: repo, urls: [a], value: true)
        precondition(early.isEmpty)
        state.update(original, now: start.addingTimeInterval(600))
        let changed = try state.acknowledge(repo: repo, urls: [a, b, c], value: true)
        precondition(changed == [a,b] && state.accounts[1].overdue == [c])
        precondition(state.accounts[0].overdue == [] && state.accounts[0].waiting == 2)
        precondition(state.needsWaitingRefresh, "第二个账号还有未确认的待接单")
        _ = try state.acknowledge(repo: "team/b", urls: [c], value: true)
        precondition(!state.needsWaitingRefresh, "全部确认后停止高频刷新")
        var unavailable = account("team/b", [])
        unavailable.error = true
        state.update([original[0], unavailable])
        func stored() throws -> Set<String> {
            try JSONDecoder().decode(Set<String>.self, from: Data(contentsOf: MenuConfig.reminderFile))
        }
        let offline = try stored()
        precondition(offline == [a,b,c])
        state.update([original[0]])
        let removed = try stored()
        precondition(removed == [a,b], "移除账号后不应保留这个账号的确认")
        var reopened = LiveState()
        reopened.update(original)
        precondition(reopened.accounts[0].acknowledged == [a,b])
        _ = try reopened.acknowledge(repo: repo, urls: [a], value: false)
        reopened.update(original)
        precondition(reopened.accounts[0].overdue == [a])
        precondition(reopened.needsWaitingRefresh)
        reopened.markUnavailable()
        precondition(!reopened.needsWaitingRefresh)
        reopened.update([account(repo, [], pending: 1)])
        reopened.update([account(repo, [], queue: [b])])
        reopened.update(original)
        precondition(reopened.accounts[0].acknowledged == [b])
        reopened.update([account(repo, [a])])
        let stale = try reopened.acknowledge(repo: repo, urls: [b], value: false)
        precondition(stale.isEmpty && reopened.accounts[0].acknowledged == [])
        let saved = try JSONDecoder().decode([String].self, from: Data(contentsOf: MenuConfig.reminderFile))
        precondition(saved.isEmpty)
        print("确认范围、重启回读、撤销、排队、断线和迟到接单清理通过")
    }
}
