import AppKit

struct ClientAccount: Codable {
    var identity: String?
    var error: String?

    @MainActor static func read(home: String, login: Bool = false, started: (Process) -> Void = { _ in }) async -> Self {
        let timeout = login ? MenuConfig.loginMilliseconds : MenuConfig.accountCheckMilliseconds
        do {
            let job = try startScript("client-account.mjs", arguments:[login ? "login" : "status", home, String(timeout)])
            started(job.0)
            return try await Task.detached {
                try JSONDecoder().decode(Self.self, from:scriptOutput(job))
            }.value
        } catch {
            return Self(error:"无法检查登录，请确认已安装 Codex CLI。")
        }
    }
}

struct Desktop: Encodable {
    let homePrefix = MenuConfig.namedHomePrefix
    let userHome = Config.userHome.path
    var settings = FleetSettings()
    var profiles: [String: String] = [:]
    var managedHomes: [String] = []
    var shareable: [String: [String]] = [:]
    var accounts: [String: ClientAccount] = [:]
    var completed: String?
    var issue: String?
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

    static func webLauncherPaused() -> Bool {
        guard let settings = try? output("/bin/launchctl", ["print-disabled", "gui/\(getuid())"]) else { return false }
        return settings.split(separator: "\n").contains {
            $0.contains("\"\(MenuConfig.webLauncher)\"") && ($0.hasSuffix("disabled") || $0.hasSuffix("true"))
        }
    }

    mutating func reload() throws {
        settings = try FleetSettings.load()
        let previous = profiles
        profiles = settings.registeredHomes.filter { Self.isDirectory($0.value) }
        profiles[MenuConfig.defaultProfile] = Config.mainCodexHome.resolvingSymlinksInPath().path
        managedHomes = profiles.keys.filter { settings.managesHome($0) }
        shareable = profiles.mapValues(FleetSettings.shareableEntries)
        accounts = accounts.filter { profiles[$0.key] != nil && profiles[$0.key] == previous[$0.key] }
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
    private static func namedHome(_ name: String) -> URL {
        Config.userHome.resolvingSymlinksInPath().appendingPathComponent(MenuConfig.namedHomePrefix + name, isDirectory:true)
    }

    // 旧版只记录已绑定的名字。只沿用这些绑定，不枚举主目录或读取第三方工具的配置。
    var registeredHomes: [String:String] {
        if let homes { return homes }
        var existing: [String:String] = [:]
        for name in bindings.values where name != MenuConfig.defaultProfile && !name.contains("/") {
            let url = Self.namedHome(name)
            if Desktop.isDirectory(url.path) { existing[name] = url.resolvingSymlinksInPath().path }
        }
        return existing
    }

    enum HomeError: String, Error {
        case name = "名称须以字母或数字开头，只能包含字母、数字、点、短横线和下划线。"
        case duplicate = "配置名称或目录已在使用，请从列表中选择或更换名称。"
        case occupied = "同名目录已存在。请在「已有配置」中添加已有目录，或更换名称。"
        case missing = "找不到这个目录，请填写已有 CODEX_HOME 的完整路径。"
        case create = "无法创建配置目录，请检查名称和写入权限。"
        case share = "无法共享配置，请检查来源目录和权限。"
        case changed = "配置或绑定已变，请取消后重新选择。"
        case account = "登录状态已变，请核对账号后重新绑定。"
        case used = "配置正在使用。请先解除所有 Dot 绑定并退出对应的客户端。"
        case linked = "其他配置仍在使用此目录或其中的共享文件，已保留原配置。"
        case trash = "无法移到废纸篓，已保留配置。请检查目录权限。"
    }

    func profilePath(_ name: String) -> String? {
        name == MenuConfig.defaultProfile ? Config.mainCodexHome.resolvingSymlinksInPath().path : registeredHomes[name]
    }

    static func shareableEntries(_ path: String) -> [String] {
        MenuConfig.sharedEntries.filter { FileManager.default.fileExists(atPath:path + "/" + $0) }
    }

    // 旧版没有记录来源，只认 homes 下与配置同名的直属目录。手动接入的目录只移除登记。
    // ~/.codex-* 也可能由其他工具创建，只有明确记录为自建的目录才可移到废纸篓。
    func managesHome(_ name: String) -> Bool {
        guard name != MenuConfig.defaultProfile, !name.contains("/"), ![".", "..", ""].contains(name),
              attachedHomes?.contains(name) != true, let path = registeredHomes[name] else { return false }
        let url = createdHomes?.contains(name) == true ? Self.namedHome(name) :
            MenuConfig.homesDirectory.resolvingSymlinksInPath().appendingPathComponent(name)
        return url.path == path && url.resolvingSymlinksInPath().path == path
    }

    private func hasDependents(_ path: String) -> Bool {
        let others = Array(registeredHomes.values) + [Config.mainCodexHome.resolvingSymlinksInPath().path]
        for other in others where other != path {
            if other.hasPrefix(path + "/") { return true }
            for entry in MenuConfig.sharedEntries {
                let link = other + "/" + entry
                guard let target = try? FileManager.default.destinationOfSymbolicLink(atPath:link) else { continue }
                let destination = URL(fileURLWithPath:target, relativeTo:URL(fileURLWithPath:other, isDirectory:true)).standardizedFileURL.path
                if destination == path || destination.hasPrefix(path + "/") { return true }
            }
        }
        return false
    }

    func removeHome(name: String, path: String, trash: Bool,
                    moveToTrash: (URL) throws -> Void = { try FileManager.default.trashItem(at:$0, resultingItemURL:nil) }) throws {
        guard name != MenuConfig.defaultProfile, registeredHomes[name] == path,
              managesHome(name) == trash else { throw HomeError.changed }
        guard !bindings.values.contains(name) else { throw HomeError.used }
        if trash && hasDependents(path) { throw HomeError.linked }
        var next = self
        next.homes = registeredHomes
        next.homes?[name] = nil
        next.attachedHomes?.remove(name)
        next.createdHomes?.remove(name)
        // 先确认配置可写。系统若拒绝移动目录，恢复原登记。
        try next.save()
        if trash {
            do {
                try moveToTrash(URL(fileURLWithPath:path))
            } catch {
                try save()
                throw HomeError.trash
            }
        }
    }

    private func createHome(_ name: String, sharing source: String?) throws -> URL {
        let files = FileManager.default
        let url = Self.namedHome(name)
        guard !files.fileExists(atPath:url.path) else { throw HomeError.occupied }
        do {
            try files.createDirectory(at:url, withIntermediateDirectories:false, attributes:[.posixPermissions:0o700])
        } catch { throw HomeError.create }
        do {
            if let source {
                guard let path = profilePath(source), Desktop.isDirectory(path) else { throw HomeError.share }
                for entry in Self.shareableEntries(path) {
                    let origin = URL(fileURLWithPath:path).appendingPathComponent(entry)
                    try files.createSymbolicLink(at:url.appendingPathComponent(entry), withDestinationURL:origin)
                }
            }
        } catch {
            try? files.removeItem(at:url)
            throw HomeError.share
        }
        return url.resolvingSymlinksInPath()
    }

    // 注册目录和绑定 Dot 是两个独立操作。中途退出登录也能在配置库继续。
    mutating func addHome(name: String, existingPath: String?, sharing: String? = nil) throws {
        guard name.range(of: #"^[A-Za-z0-9][A-Za-z0-9._-]*\z"#, options:.regularExpression) != nil else {
            throw HomeError.name
        }
        var paths = registeredHomes
        guard profilePath(name) == nil else { throw HomeError.duplicate }
        let url: URL
        if let existingPath {
            let path = (existingPath as NSString).expandingTildeInPath
            guard path.hasPrefix("/"), Desktop.isDirectory(path) else { throw HomeError.missing }
            url = URL(fileURLWithPath:path).resolvingSymlinksInPath()
            guard !paths.values.contains(url.path), url.path != Config.mainCodexHome.resolvingSymlinksInPath().path else {
                throw HomeError.duplicate
            }
            attachedHomes = (attachedHomes ?? []).union([name])
        } else {
            url = try createHome(name, sharing:sharing)
            createdHomes = (createdHomes ?? []).union([name])
        }
        paths[name] = url.path
        homes = paths
    }

    mutating func bind(repo: String, previous: String, name: String, verifiedPath: String?) throws {
        guard (bindings[repo] ?? "") == previous else { throw HomeError.changed }
        if !name.isEmpty {
            guard let verifiedPath, profilePath(name) == verifiedPath, Desktop.isDirectory(verifiedPath) else {
                throw HomeError.changed
            }
        }
        bindings[repo] = name.isEmpty ? nil : name
    }
}
