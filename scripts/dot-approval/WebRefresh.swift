import AppKit
import Carbon

@main
struct WebRefresh {
    static func main() {
        // 只检查已有的 macOS 自动化权限。定时或终端调用时不弹出授权请求。
        guard let chrome = NSRunningApplication.runningApplications(withBundleIdentifier: Config.chromeBundleID).first,
              !chrome.isTerminated else {
            fail("Chrome 未运行。")
        }
        let target = NSAppleEventDescriptor(bundleIdentifier: Config.chromeBundleID)
        let permission = AEDeterminePermissionToAutomateTarget(
            target.aeDesc, AEEventClass(kAECoreSuite), AEEventID(kAEGetData), false
        )
        guard permission == noErr else { fail("当前进程没有控制 Chrome 的 macOS 自动化权限。") }

        // Chrome 自带按 Tab 重载的命令。保留各窗口的选中标签，只重载唯一且未选中的 Dot 主对话。
        let script = NSAppleScript(source: """
        if application id "\(Config.chromeBundleID)" is not running then return "closed"
        tell application id "\(Config.chromeBundleID)"
            set dotTab to missing value
            repeat with browserWindow in windows
                repeat with browserTab in tabs of browserWindow
                    set tabRoute to URL of browserTab
                    if tabRoute is not missing value and tabRoute starts with "\(Config.chromeDotRoute)" ¬
                        and tabRoute contains "~" and tabRoute does not contain "?" and tabRoute does not contain "#" then
                        if dotTab is not missing value then return "multiple"
                        set dotTab to contents of browserTab
                        set dotWindow to contents of browserWindow
                    end if
                end repeat
            end repeat
            if dotTab is missing value then return "missing"
            set dotID to (id of dotTab) as text
            set previousID to (id of active tab of dotWindow) as text
            if dotID is previousID then return "selected"
            if loading of dotTab then return "loading"

            set originalRoute to URL of dotTab
            set originalTitle to title of dotTab
            reload dotTab
            -- 读回 Chrome 的实际加载过程。只有同一标签回到原页面，才确认这次重载完成。
            set sawLoading to false
            set deadline to (current date) + \(Int(Config.chromeRefreshTimeout))
            repeat until (current date) > deadline
                if ((id of active tab of dotWindow) as text) is not previousID then return "selectionChanged"
                if loading of dotTab then
                    set sawLoading to true
                else if sawLoading and URL of dotTab is originalRoute and title of dotTab is originalTitle then
                    return "done"
                end if
                delay \(Config.renderInterval)
            end repeat
            return "unconfirmed"
        end tell
        """)
        var error: NSDictionary?
        // 标签或窗口在重载期间关闭时，AppleScript 会报错。输出状态而不记录对话链接和标识。
        let result = script?.executeAndReturnError(&error).stringValue
        if let error { fail("Chrome 重载未确认，系统错误 \(error[NSAppleScript.errorNumber] ?? "未知")。") }
        switch result {
        case "done": print("Chrome 的 Dot 后台标签已重载，原网页仍选中。")
        case "closed": fail("Chrome 未运行。")
        case "missing": fail("Chrome 中没有打开 Dot 主对话。")
        case "multiple": fail("Chrome 中有多个 Dot 主对话，无法唯一定位。")
        case "selected": fail("Dot 是其窗口的当前标签，跳过本轮重载。")
        case "loading": fail("Dot 标签正在加载，跳过本轮重载。")
        case "selectionChanged": fail("Chrome 的选中标签已改变，本轮重载未确认。")
        default: fail("未读回 Dot 标签重载完成的状态。")
        }
    }

    private static func fail(_ message: String) -> Never {
        fputs(message + "\n", stderr)
        exit(1)
    }
}
