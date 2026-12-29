import Foundation

// 客户端在中英文界面中使用的控件名称集中在这里。
enum Config {
    static let appBundleID = "com.openai.codex"
    static let userHome = FileManager.default.homeDirectoryForCurrentUser
    static let mainCodexHome = userHome.appendingPathComponent(".codex")
    static let windowRecord = userHome.appendingPathComponent(
        "Library/Application Support/call-dot-subagent/dot-window.json"
    )
    static let codexHomeKey = "CODEX_HOME"
    static let userDataKey = "CODEX_ELECTRON_USER_DATA_PATH"
    static let userDataArgument = "--user-data-dir"
    static let electronDirectory = "electron-user-data"
    static let windowIDSymbol = "_AXUIElementGetWindow"
    static let accessibilityFramework = "/System/Library/Frameworks/ApplicationServices.framework/Frameworks/HIServices.framework/HIServices"
    static let backgroundLaunchVariable = "CODEX_ELECTRON_START_IN_BACKGROUND=1"
    static let newWindowNames: Set<String> = ["New Window", "新建窗口", "新窗口"]
    static let dotProfileNames = ["你的 dot 的个人资料", "your dot's profile", "your dot’s profile"]
    static let dotSidebarNames: Set<String> = ["你的 Dot", "Your Dot"]
    static let dotUnreadPrefixes = ["你的 Dot 未读消息", "Your Dot. Unread"]
    static let approvalGroup = "Action approval"
    static let messageRowClass = "message-row"
    static let ownMessageClass = "self"
    static let dialogClass = "codex-dialog"
    static let dialogSubroles: Set<String> = ["AXApplicationDialog", "AXApplicationAlertDialog"]
    static let scrollToVisible = "AXScrollToVisible"
    static let scrollToBottomClass = "group/scroll-to-bottom"
    static let inactiveScrollClasses: Set<String> = ["opacity-0", "pointer-events-none", "hidden"]
    static let alwaysAllow = "Always allow"
    static let confirmationTitles: Set<String> = [
        "是否始终允许访问此应用？", "是否始终允许访问此应用?",
        "Always allow access to this app?", "Always allow this app?"
    ]

    // 界面切换需要异步渲染。启动间隔用于避免客户端尚在启动时重复发出请求。
    static let pollInterval: TimeInterval = 60
    static let renderInterval: TimeInterval = 0.15
    static let renderTimeout: TimeInterval = 8
    static let confirmationAttempts = 2
    static let launchInterval: TimeInterval = 30

    // 网页刷新只接受 Chrome 中的 ChatGPT Dot 主对话，不依赖账户标识或本地登录文件。
    static let chromeBundleID = "com.google.Chrome"
    static let chromeDotRoute = "https://chatgpt.com/dots/"
    static let chromeRefreshTimeout: TimeInterval = 15
}
