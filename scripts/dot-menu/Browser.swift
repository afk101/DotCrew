import AppKit

struct DotTarget: Codable, Equatable {
    let repo: String
    let name: String
    var enabled: Bool?
}

struct DispatchSettings: Decodable {
    enum Strategy: String, Codable { case roundRobin, manual }
    let dots: [DotTarget]
    let strategy: Strategy
    let priority: [String]
    var acceptanceMinutes: Int?
    var receiptMode: String?
}

struct ExtensionInfo: Decodable {
    let directory: String
    let version: String
    let origin: String
    let id: String
    let dotLandingPage: String
    let configFile: String

    static func load() throws -> Self {
        let file = Bundle.main.resourceURL!.appendingPathComponent("extension.json")
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: file))
    }

    func readDispatch() throws -> DispatchSettings {
        let file = URL(fileURLWithPath: configFile)
        let data = FileManager.default.fileExists(atPath: file.path) ? try Data(contentsOf: file) : Data("[]".utf8)
        let decoder = JSONDecoder()
        if let dots = try? decoder.decode([DotTarget].self, from: data) {
            return DispatchSettings(dots: dots, strategy: .roundRobin, priority: dots.map(\.repo))
        }
        let settings = try decoder.decode(DispatchSettings.self, from: data)
        guard settings.priority.sorted() == settings.dots.map(\.repo).sorted() else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return settings
    }
}

struct ChromeProfile: Encodable, Equatable {
    enum Issue: String, Encodable { case missing, disabled, wrongDirectory }
    let id: String
    let name: String
    let installed: Bool
    let issue: Issue?

    private static func read(_ file: URL) -> [String: Any]? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    static func extensionIssue(profile: String, id: String) -> Issue? {
        let directory = MenuConfig.chrome.appendingPathComponent(profile)
        var issue = Issue.missing
        for filename in ["Secure Preferences", "Preferences"] {
            let data = read(directory.appendingPathComponent(filename))
            let extensions = data?["extensions"] as? [String: Any]
            guard let settings = extensions?["settings"] as? [String: [String: Any]] else { continue }
            if let entry = settings[id] {
                let reasons = entry["disable_reasons"]
                if entry["state"] as? Int == 0 || (reasons as? Int ?? 0) != 0 ||
                    (reasons as? [Any])?.isEmpty == false { return .disabled }
                return nil
            }
            // 同名的旧目录会生成不同的扩展 ID，不能用它打开本次注册的连接页。
            if settings.values.contains(where: { ($0["path"] as? NSString)?.lastPathComponent == MenuConfig.extensionFolder }) {
                issue = .wrongDirectory
            }
        }
        return issue
    }

    static func list(extensionID: String) -> [ChromeProfile] {
        let data = read(MenuConfig.chrome.appendingPathComponent("Local State"))
        let profile = data?["profile"] as? [String: Any]
        let cache = profile?["info_cache"] as? [String: [String: Any]] ?? [:]
        return cache.keys.sorted().compactMap { id in
            let directory = MenuConfig.chrome.appendingPathComponent(id)
            guard FileManager.default.fileExists(atPath: directory.path) else { return nil }
            let issue = extensionIssue(profile: id, id: extensionID)
            return ChromeProfile(id: id, name: cache[id]?["name"] as? String ?? id,
                                 installed: issue == nil, issue: issue)
        }
    }
}

struct WebCheck: Encodable, Equatable {
    var since = Date().timeIntervalSince1970 * 1000
    var outcome = "checking"
}

struct BrowserState: Encodable, Equatable {
    var targets: [DotTarget] = []
    var dispatchLoaded = false
    var strategy: DispatchSettings.Strategy = .roundRobin
    var priority: [String] = []
    var acceptanceMinutes = MenuConfig.defaultAcceptanceMinutes
    var receiptMode = "queue"
    var profiles: [ChromeProfile] = []
    var links: [ChromeLink] = []
    var draft: ChromeLink?
    var reports: [String: WebReport] = [:]
    var checks: [String: WebCheck] = [:]
    var chromeStarted: Double = 0
    var extensionVersion = ""
    var launcherPaused = false
    var error: String?
    var launcherError = false

    mutating func refresh() throws {
        dispatchLoaded = false
        let info = try ExtensionInfo.load()
        extensionVersion = info.version
        let dispatch = try info.readDispatch()
        targets = dispatch.dots
        dispatchLoaded = true
        strategy = dispatch.strategy
        priority = dispatch.priority
        acceptanceMinutes = dispatch.acceptanceMinutes.flatMap { $0 > 0 ? $0 : nil } ?? MenuConfig.defaultAcceptanceMinutes
        receiptMode = dispatch.receiptMode == "steer" ? "steer" : "queue"
        var settings = try ChromeSettings.load()
        profiles = ChromeProfile.list(extensionID: info.id)
        if try settings.finishConnection() { launcherError = !installLauncher(info) }
        links = settings.links
        draft = settings.draft
        chromeStarted = NSRunningApplication.runningApplications(withBundleIdentifier: MenuConfig.chromeID)
            .filter { !$0.isTerminated }.compactMap { $0.launchDate?.timeIntervalSince1970 }.min().map { $0 * 1000 } ?? 0
        let active = Set(recoveryLinks(requested:nil).map { $0.token.uuidString })
        checks = checks.filter { active.contains($0.key) }
        reports = [:]
        for link in links {
            if let status = link.report(), status.current { reports[link.repo] = status }
        }
    }

    func recoveryLinks(requested: String?) -> [ChromeLink] {
        let enabled = Set(targets.filter { $0.enabled != false }.map(\.repo))
        return links.filter { enabled.contains($0.repo) && (requested == nil || requested == $0.repo) }
    }

    mutating func beginChecks(requested: String?, updatesOnly: Bool = false) -> [ChromeLink] {
        guard error == nil else { return [] }
        let selected = recoveryLinks(requested:requested).filter { link in
            checks[link.token.uuidString]?.outcome != "checking" &&
                profiles.contains { $0.id == link.profile && $0.installed } &&
                (!updatesOnly || link.report()?.version != extensionVersion)
        }
        for link in selected { checks[link.token.uuidString] = WebCheck() }
        return selected
    }

    private func installLauncher(_ info: ExtensionInfo) -> Bool {
        let script = URL(fileURLWithPath: info.directory).deletingLastPathComponent()
            .appendingPathComponent(MenuConfig.approvalInstaller)
        return (try? run("/bin/bash", [script.path, "install-web"])) != nil
    }

    private func run(_ path: String, _ arguments: [String]) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = arguments
        process.standardOutput = FileHandle.nullDevice
        try process.run()
        process.waitUntilExit()
        if process.terminationStatus != 0 { throw CocoaError(.executableLoad) }
    }

    private func open(_ url: String, profile: String, background: Bool = false) throws {
        guard profiles.contains(where: { $0.id == profile }) else { throw CocoaError(.fileNoSuchFile) }
        try run("/usr/bin/open", (background ? ["-g"] : []) + ["-n", "-b", MenuConfig.chromeID, "--args", "--profile-directory=" + profile, url])
    }

    func runCommand(_ command: WebCommand, link: ChromeLink) throws {
        let info = try ExtensionInfo.load()
        let checking = command.action == "ensure"
        if checking {
            guard try info.readDispatch().dots.contains(where: { $0.repo == link.repo && $0.enabled != false }),
                  try ChromeSettings.load().links.contains(link) else { throw CocoaError(.fileReadNoPermission) }
        }
        guard ChromeProfile.extensionIssue(profile: link.profile, id: info.id) == nil else {
            throw CocoaError(.fileNoSuchFile)
        }
        try FileManager.default.createDirectory(at: MenuConfig.support, withIntermediateDirectories:true)
        if checking { try Data().write(to: link.checkingFile, options: .atomic) }
        try JSONEncoder().encode(command).write(to: WebCommand.file(command.id), options: .atomic)
        let url = info.origin + "command.html?" + command.id.uuidString + (checking ? "#ensure" : "")
        try open(url, profile: link.profile, background: true)
    }

    @MainActor mutating func apply(_ request: [String: String]) throws {
        error = nil
        let info = try ExtensionInfo.load()
        let action = request["action"]
        let repo = request["repo"] ?? ""
        var settings = try ChromeSettings.load()
        var draft = settings.draft
        switch action {
        case "choose":
            let name = targets.first { $0.repo == repo }?.name ?? "仅网页审批"
            draft = ChromeLink(repo: repo, name: name, profile: "", profileName: "", step: "profile")
        case "select":
            guard let target = draft, let profile = profiles.first(where: { $0.id == request["profile"] }) else { return }
            let webOnly = target.repo.isEmpty
            draft = ChromeLink(repo: webOnly ? "web:" + profile.id : target.repo,
                               name: webOnly ? profile.name : target.name, profile: profile.id, profileName: profile.name)
        case "cancel": draft = nil
        case "reconnect":
            guard let link = settings.links.first(where: { $0.repo == repo }) else { return }
            let installed = profiles.first(where: { $0.id == link.profile })?.installed == true
            draft = ChromeLink(repo: repo, name: link.name, profile: link.profile, profileName: link.profileName,
                               step: installed ? "login" : "install")
        case "remove":
            settings.links.removeAll { $0.repo == repo }
        case "chrome":
            try run("/usr/bin/open", ["-b", MenuConfig.chromeID])
            return
        case "finder":
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: info.directory)])
            return
        case "retry":
            launcherError = !installLauncher(info)
            return
        case "settings", "show":
            guard let link = settings.links.first(where: { $0.repo == repo }) else { return }
            guard ChromeProfile.extensionIssue(profile: link.profile, id: info.id) == nil else { return }
            try open(info.origin + "popup.html?" + (action == "show" ? "show" : "settings"), profile: link.profile)
            return
        case "login", "next", "extensions", "pair":
            guard let current = draft, let profile = profiles.first(where: { $0.id == current.profile }) else { return }
            if action == "login" {
                try open(info.dotLandingPage, profile: profile.id)
            } else if action == "extensions" {
                try open(MenuConfig.extensionPage, profile: profile.id)
                if !profile.installed { draft?.step = "install" }
            } else if ChromeProfile.extensionIssue(profile: profile.id, id: info.id) == nil {
                draft?.step = "connect"
                try open(info.origin + "popup.html?connect=" + current.token.uuidString, profile: profile.id)
            } else {
                draft?.step = "install"
            }
        default: return
        }
        settings.draft = draft
        try settings.save()
    }
}
