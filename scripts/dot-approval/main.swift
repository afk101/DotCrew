import Foundation
import ApplicationServices

// LaunchAgent 持续检查。手动执行 --check 时只读取一次窗口状态。
let watcher = Watcher()
let checkOnly = CommandLine.arguments.contains("--check")
repeat {
    let started = ProcessInfo.processInfo.systemUptime
    watcher.tick(checkOnly: checkOnly)
    // 授权变化后，macOS 可能仍缓存旧进程的判断。让 launchd 在下一轮用新进程读取权限。
    if !AXIsProcessTrusted() { break }
    if !checkOnly {
        // 扣除本轮处理耗时，使空闲扫描按一分钟开始一次。耗时较长的一轮仍然串行完成。
        let remaining = Config.pollInterval - (ProcessInfo.processInfo.systemUptime - started)
        if remaining > 0 { Thread.sleep(forTimeInterval: remaining) }
    }
} while !checkOnly
