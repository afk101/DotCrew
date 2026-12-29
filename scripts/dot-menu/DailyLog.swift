import Foundation

// 菜单栏和多个 Chrome 资料的 DotLink 共用此文件。只记录动作、状态和系统错误码。
enum DailyLog {
    static func write(_ event: String) {
        let file = MenuConfig.logFile
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            let fd = open(file.path, O_WRONLY | O_APPEND | O_CREAT, 0o600)
            guard fd >= 0 else { return }
            let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            defer { try? handle.close() }
            guard flock(fd, LOCK_EX) == 0 else { return }
            defer { flock(fd, LOCK_UN) }
            var info = stat()
            guard fstat(fd, &info) == 0 else { return }
            let now = Date()
            let last = Date(timeIntervalSince1970: TimeInterval(info.st_mtimespec.tv_sec))
            let timestamp = DateFormatter()
            timestamp.locale = Locale(identifier: "en_US_POSIX")
            timestamp.dateFormat = "yyyy-MM-dd HH:mm:ss.SSS"
            let line = Data("\(timestamp.string(from: now)) \(ProcessInfo.processInfo.processName) \(event)\n".utf8)
            if !Calendar.current.isDate(last, inSameDayAs: now) || info.st_size + Int64(line.count) > MenuConfig.logLimit {
                try handle.truncate(atOffset: 0)
            }
            try handle.write(contentsOf: line)
        } catch {
            // 日志目录不可写或磁盘已满时仍应正常处理用户操作。
        }
    }
}
