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
    static let extensionPage = "chrome://extensions/"
    static let approvalInstaller = "dot-approval.sh"
}
