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
    let id: String
    let name: String
    let installed: Bool

    private static func read(_ file: URL) -> [String: Any]? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    private static func hasExtension(at directory: URL, id: String) -> Bool {
        for filename in ["Secure Preferences", "Preferences"] {
            let data = read(directory.appendingPathComponent(filename))
            let extensions = data?["extensions"] as? [String: Any]
            let settings = extensions?["settings"] as? [String: Any]
            if settings?[id] != nil { return true }
        }
        return false
    }

    static func list(extensionID: String) -> [ChromeProfile] {
        let data = read(MenuConfig.chrome.appendingPathComponent("Local State"))
        let profile = data?["profile"] as? [String: Any]
        let cache = profile?["info_cache"] as? [String: [String: Any]] ?? [:]
        return cache.keys.sorted().compactMap { id in
            let directory = MenuConfig.chrome.appendingPathComponent(id)
            guard FileManager.default.fileExists(atPath: directory.path) else { return nil }
            return ChromeProfile(id: id, name: cache[id]?["name"] as? String ?? id,
                                 installed: hasExtension(at: directory, id: extensionID))
        }
    }
}

struct BrowserState: Encodable, Equatable {
    var targets: [DotTarget] = []
    var strategy: DispatchSettings.Strategy = .roundRobin
    var priority: [String] = []
    var acceptanceMinutes = MenuConfig.defaultAcceptanceMinutes
    var receiptMode = "queue"
    var profiles: [ChromeProfile] = []
    var links: [ChromeLink] = []
    var draft: ChromeLink?
    var reports: [String: WebReport] = [:]
    var error: String?
    var launcherError = false

    mutating func refresh() throws {
        let info = try ExtensionInfo.load()
        let dispatch = try info.readDispatch()
        targets = dispatch.dots
        strategy = dispatch.strategy
        priority = dispatch.priority
        acceptanceMinutes = dispatch.acceptanceMinutes.flatMap { $0 > 0 ? $0 : nil } ?? MenuConfig.defaultAcceptanceMinutes
        receiptMode = dispatch.receiptMode == "steer" ? "steer" : "queue"
        var settings = try ChromeSettings.load()
        profiles = ChromeProfile.list(extensionID: info.id)
        if try settings.finishConnection() { launcherError = !installLauncher(info) }
        links = settings.links
        draft = settings.draft
        reports = [:]
        for link in links {
            if let status = link.report(), status.current { reports[link.repo] = status }
        }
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

    private func open(_ url: String, profile: String) throws {
        guard profiles.contains(where: { $0.id == profile }) else { throw CocoaError(.fileNoSuchFile) }
        try run("/usr/bin/open", ["-n", "-b", MenuConfig.chromeID, "--args", "--profile-directory=" + profile, url])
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
            draft = ChromeLink(repo: repo, name: link.name, profile: link.profile, profileName: link.profileName)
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
            try open(info.origin + "popup.html?" + (action == "show" ? "show" : "settings"), profile: link.profile)
            return
        case "login", "next", "extensions", "pair":
            guard let current = draft, let profile = profiles.first(where: { $0.id == current.profile }) else { return }
            if action == "login" {
                try open(info.dotLandingPage, profile: profile.id)
            } else if action == "extensions" {
                try open(MenuConfig.extensionPage, profile: profile.id)
                if !profile.installed { draft?.step = "install" }
            } else if action == "pair" || profile.installed {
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
