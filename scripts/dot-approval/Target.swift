import AppKit
import ApplicationServices
import Darwin

enum Profile: Equatable {
    case main, named, unknown

    // 只读取进程参数中的两个 profile 配置和 HOME，不记录完整参数或环境变量。
    static func of(_ pid: pid_t) -> Profile {
        var mib: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
        var length = 0
        guard sysctl(&mib, 3, nil, &length, nil, 0) == 0, length >= MemoryLayout<Int32>.size else {
            return .unknown
        }
        var bytes = [UInt8](repeating: 0, count: length)
        guard bytes.withUnsafeMutableBytes({ sysctl(&mib, 3, $0.baseAddress, &length, nil, 0) }) == 0,
              length >= MemoryLayout<Int32>.size else { return .unknown }
        let argc = bytes.withUnsafeBytes { $0.loadUnaligned(as: Int32.self) }
        guard argc > 0 else { return .unknown }
        var rest = bytes[MemoryLayout<Int32>.size..<length].drop(while: { $0 != 0 }).drop(while: { $0 == 0 })
        for _ in 0..<argc {
            guard let nul = rest.firstIndex(of: 0) else { return .unknown }
            let argument = rest[..<nul]
            if argument.elementsEqual(Config.userDataArgument.utf8) ||
                argument.starts(with: (Config.userDataArgument + "=").utf8) { return .named }
            rest = rest[rest.index(after: nul)...]
        }
        guard !rest.isEmpty else { return .unknown }
        let environment = rest.split(separator: 0)
        func configuredValue(_ key: String) -> String? {
            let prefix = (key + "=").utf8
            return environment.first { $0.starts(with: prefix) }.map {
                String(decoding: $0.dropFirst(prefix.count), as: UTF8.self)
            }
        }
        if let path = configuredValue(Config.userDataKey), !path.isEmpty { return .named }
        if let home = configuredValue("HOME"), URL(fileURLWithPath: home).resolvingSymlinksInPath() !=
            Config.userHome.resolvingSymlinksInPath() { return .named }
        if let home = configuredValue(Config.codexHomeKey) {
            guard home.hasPrefix("/"), URL(fileURLWithPath: home).resolvingSymlinksInPath() ==
                Config.mainCodexHome.resolvingSymlinksInPath() else { return .named }
        }
        return .main
    }
}

// AX 窗口对象只能在当前脚本进程中持有。记录窗口服务器 ID 和客户端启动时间后，脚本重启可认回自己创建的窗口。
struct OwnedWindow: Codable {
    let pid: pid_t
    let launchDate: Date
    let id: CGWindowID

    init?(_ window: AXUIElement, application: NSRunningApplication) {
        guard let launchDate = application.launchDate, let id = Self.windowID(window) else { return nil }
        self.pid = application.processIdentifier
        self.launchDate = launchDate
        self.id = id
    }

    func locate(in windows: [AXUIElement], application: NSRunningApplication) -> AXUIElement? {
        guard pid == application.processIdentifier, launchDate == application.launchDate else { return nil }
        return windows.first { Self.windowID($0) == id }
    }

    func save() throws {
        try FileManager.default.createDirectory(at: Config.windowRecord.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: Config.windowRecord, options: .atomic)
    }

    static func load() -> OwnedWindow? {
        guard let data = try? Data(contentsOf: Config.windowRecord) else { return nil }
        return try? JSONDecoder().decode(OwnedWindow.self, from: data)
    }

    private typealias ReadWindowID = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
    private static let readWindowID: ReadWindowID? = {
        // 当前客户端没有通过公开 AX 属性提供窗口 ID。系统缺少该接口时，只在本次运行中持有 AX 窗口对象。
        guard let library = dlopen(Config.accessibilityFramework, RTLD_LAZY),
              let symbol = dlsym(library, Config.windowIDSymbol) else { return nil }
        return unsafeBitCast(symbol, to: ReadWindowID.self)
    }()

    private static func windowID(_ window: AXUIElement) -> CGWindowID? {
        var id: CGWindowID = 0
        guard let readWindowID, readWindowID(window, &id) == .success, id != 0 else { return nil }
        return id
    }
}
