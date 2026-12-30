import Foundation

enum MenuConfig {
    static let width = 432.0
    static let defaultHeight = 460.0
    static let refreshInterval: TimeInterval = 300
    static let waitingRefreshInterval: TimeInterval = 15
    static let defaultAcceptanceMinutes = 10
    static let slowStartSeconds: TimeInterval = 5 * 60
    static let longRunInterval: TimeInterval = 6 * 60 * 60
    static let statsDays = 7
    static let runReminderSuffix = "/running"
    static let channel = "menu"
    static let displayFile = settings.deletingLastPathComponent().appendingPathComponent("menu.json")
    static let reminderFile = settings.deletingLastPathComponent().appendingPathComponent("acknowledged.json")
    static let positionSaveDelay: TimeInterval = 0.3
    static let defaultVisible = 3
}

extension MenuConfig {
    static let support = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
        "Library/Application Support/call-dot-subagent/web", isDirectory: true)
    static let chrome = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
        "Library/Application Support/Google/Chrome", isDirectory: true)
    static let settings = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
        ".config/call-dot-subagent/links.json")
    static let statusLifetime: TimeInterval = 20 * 60
    static let guideInterval: TimeInterval = 3
    static let statusLayoutDelay: TimeInterval = 0.5
    static let recoveryPositions: [CGFloat] = [0.5, 0.25]
    static let preferredPositionKey = "NSStatusItem Preferred Position "
    static let chromeID = "com.google.Chrome"
    static let webLauncher = "com.call-dot-subagent.web-chrome"
    static let extensionPage = "chrome://extensions/"
    static let extensionFolder = "dot-approval-web"
    static let logFile = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
        "Library/Logs/DotCrew/today.log")
    static let logLimit = 2 * 1024 * 1024
    static let approvalInstaller = "dot-approval.sh"
    static let fleetFile = settings.deletingLastPathComponent().appendingPathComponent("fleet.json")
    static let homesDirectory = settings.deletingLastPathComponent().appendingPathComponent("homes", isDirectory: true)
    static let namedHomePrefix = ".codex-"
    static let openCommand = "/usr/bin/open"
    static let defaultProfile = "default"
    static let sharedEntries = ["config.toml", "AGENTS.md", "AGENTS.override.md", "instructions.md",
                                "custom-instructions.md", "rules", "plugins"]
    static let launchChecks = 30
    static let launchDelay: UInt64 = 500_000_000
    static let commandLifetime = 45.0
    static let accountCheckMilliseconds = 10_000
    static let loginMilliseconds = 5 * 60 * 1000
    static let resultPoll: UInt64 = 350_000_000
    static let memoryCommand = "/bin/ps"
}

struct FleetSettings: Codable, Equatable {
    var bindings: [String: String] = [:]
    var homes: [String: String]?
    var attachedHomes: Set<String>?
    var createdHomes: Set<String>?
    var serial = true
    var hidden = false
    var stagger = false

    static func load() throws -> Self {
        guard FileManager.default.fileExists(atPath: MenuConfig.fleetFile.path) else { return Self() }
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: MenuConfig.fleetFile))
    }

    func save() throws {
        try FileManager.default.createDirectory(at: MenuConfig.fleetFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: MenuConfig.fleetFile, options: .atomic)
    }
}
