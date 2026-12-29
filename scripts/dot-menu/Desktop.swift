import AppKit

struct Desktop: Encodable {
    let homesRoot = MenuConfig.homesDirectory.path
    var settings = FleetSettings()
    var profiles: [String: String] = [:]
    var running: [String] = []
    var hidden: [String] = []
    var starting: [String] = []
    var failures: [String: String] = [:]
    var memory: [String: Int] = [:]
    var uncertain = false
    var error: String?

    private static func output(_ tool: String, _ arguments: [String]) throws -> String {
        let command = Process()
        command.executableURL = URL(fileURLWithPath: tool)
        command.arguments = arguments
        command.currentDirectoryURL = Config.userHome
        let pipe = Pipe()
        command.standardOutput = pipe
        command.standardError = FileHandle.nullDevice
        try command.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        command.waitUntilExit()
        guard command.terminationStatus == 0 else { throw CocoaError(.executableLoad) }
        return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .newlines)
    }

    mutating func reload() throws {
        settings = try FleetSettings.load()
        profiles = settings.registeredHomes.filter { Self.isDirectory($0.value) }
        profiles[MenuConfig.defaultProfile] = Config.mainCodexHome.resolvingSymlinksInPath().path
        error = nil
    }

    static func isDirectory(_ path: String) -> Bool {
        var directory: ObjCBool = false
        return FileManager.default.fileExists(atPath: path, isDirectory: &directory) && directory.boolValue
    }

    // 默认实例保留原桌面登录。独立实例的 Codex 和 Electron 分别使用自己的目录。
    static func launchArguments(home: String) throws -> [String] {
        let main = home == Config.mainCodexHome.resolvingSymlinksInPath().path
        guard main || isDirectory(home) else { throw CocoaError(.fileNoSuchFile) }
        let data = main ? "" : URL(fileURLWithPath:home).appendingPathComponent(Config.electronDirectory).path
        if !main && !isDirectory(data) {
            try FileManager.default.createDirectory(atPath:data, withIntermediateDirectories:false,
                                                    attributes:[.posixPermissions:0o700])
        }
        var args = ["-n", "--env", "\(Config.codexHomeKey)=\(home)", "--env", "\(Config.userDataKey)=\(data)",
                    "-b", Config.appBundleID, Config.userHome.path]
        if !main { args += ["--args", "\(Config.userDataArgument)=\(data)"] }
        return args
    }

    static func launch(home: String) throws {
        _ = try output(MenuConfig.openCommand, launchArguments(home:home))
    }

    @MainActor mutating func inspect() -> [String: NSRunningApplication] {
        let apps = NSRunningApplication.runningApplications(withBundleIdentifier: Config.appBundleID)
        var result: [String: NSRunningApplication] = [:]
        uncertain = false
        for app in apps where !app.isTerminated {
            guard let path = Profile.inspect(app.processIdentifier).home?.path else {
                uncertain = true
                continue
            }
            if let name = profiles.first(where: { $0.value == path })?.key {
                result[name] = app
                if app.isFinishedLaunching { failures[name] = nil }
            }
        }
        running = result.keys.sorted()
        hidden = running.filter { result[$0]?.isHidden == true }
        return result
    }

    func missing(_ targets: [DotTarget], requested: String?) -> [String] {
        guard !uncertain, starting.isEmpty else { return [] }
        var seen = Set(running)
        return targets.compactMap { target in
            guard target.enabled != false, requested == nil || requested == target.repo,
                  let name = settings.bindings[target.repo], profiles[name] != nil,
                  seen.insert(name).inserted else { return nil }
            return name
        }
    }

    // RSS 按主进程及应用包内的后代进程合计，不计用户启动的构建进程。
    static func memoryUsage(_ roots: [String: pid_t], bundle: String) throws -> [String: Int] {
        let rows = try output(MenuConfig.memoryCommand, ["-axo", "pid=,ppid=,rss=,comm="])
        var children: [pid_t: [pid_t]] = [:]
        var rss: [pid_t: Int] = [:]
        for row in rows.split(separator: "\n") {
            let columns = row.split(maxSplits: 3, whereSeparator: \.isWhitespace)
            guard columns.count == 4, let pid = pid_t(columns[0]), let parent = pid_t(columns[1]) else { continue }
            children[parent, default: []].append(pid)
            if columns[3].hasPrefix(bundle + "/") { rss[pid] = Int(columns[2]) }
        }
        return roots.mapValues { root in
            var total = 0
            var remaining = [root]
            while let pid = remaining.popLast() {
                total += rss[pid] ?? 0
                remaining += children[pid] ?? []
            }
            return total
        }
    }
}

extension FleetSettings {
    // 旧版只记录已绑定的名字。只沿用这些绑定，不枚举主目录或读取第三方工具的配置。
    var registeredHomes: [String:String] {
        if let homes { return homes }
        var existing: [String:String] = [:]
        for name in bindings.values where name != MenuConfig.defaultProfile && !name.contains("/") {
            let url = Config.userHome.appendingPathComponent(MenuConfig.legacyHomePrefix + name)
            if Desktop.isDirectory(url.path) { existing[name] = url.resolvingSymlinksInPath().path }
        }
        return existing
    }

    enum HomeError: String, Error {
        case name = "请输入配置名称，不能使用斜杠、点或保留名称 default。"
        case duplicate = "配置名称或目录已在使用，请从列表中选择或更换名称。"
        case missing = "找不到这个目录，请填写已有 CODEX_HOME 的完整路径。"
        case create = "无法创建配置目录，请检查名称和写入权限。"
    }

    mutating func addHome(repo: String, name: String, existingPath: String?) throws {
        guard !name.isEmpty, !name.contains("/"), ![".", "..", MenuConfig.defaultProfile].contains(name) else {
            throw HomeError.name
        }
        var paths = registeredHomes
        guard paths[name] == nil else { throw HomeError.duplicate }
        let url: URL
        if let existingPath {
            let path = (existingPath as NSString).expandingTildeInPath
            guard path.hasPrefix("/"), Desktop.isDirectory(path) else { throw HomeError.missing }
            url = URL(fileURLWithPath:path).resolvingSymlinksInPath()
            guard !paths.values.contains(url.path), url.path != Config.mainCodexHome.resolvingSymlinksInPath().path else {
                throw HomeError.duplicate
            }
        } else {
            let base = MenuConfig.homesDirectory
            url = base.appendingPathComponent(name, isDirectory:true)
            guard !FileManager.default.fileExists(atPath:url.path) else { throw HomeError.duplicate }
            do {
                try FileManager.default.createDirectory(at:base, withIntermediateDirectories:true)
                try FileManager.default.createDirectory(at:url, withIntermediateDirectories:false,
                                                        attributes:[.posixPermissions:0o700])
            } catch { throw HomeError.create }
        }
        paths[name] = url.path
        homes = paths
        bindings[repo] = name
    }
}
