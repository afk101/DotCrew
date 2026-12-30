import Foundation

struct Ticket: Codable {
    let title: String
    let pr: Int
    let created: String
    let status: String
    let url: String
    let session: String?
    let task: String?
    let stopURL: String?
    let sessionName: String?
    let startedAt: String?
    let exitedAt: String?
    let receivedAt: String?

    var threadID: String? {
        session.flatMap { URL(string: $0)?.lastPathComponent }
    }

    var canWithdraw: Bool {
        (status == "waiting" || status == "queued") && stopURL == nil && session != nil && task != nil
    }
}

struct Account: Codable {
    let name: String
    let repo: String
    let capacity: Int?
    let running: Int?
    let waiting: Int?
    let waitingURLs: [String]?
    var olderItems: [Ticket]?
    var queuedURLs: [String]?
    var overdue: [String]?
    var acknowledged: [String]?
    var longRuns: [String]?
    var mutedRuns: [String]?
    let queued: Int?
    let tracked: Int?
    let pending: Int?
    let items: [Ticket]
    var error: Bool?
    var time: String?
    var login: String?
    var cachedAt: Double?

    var tickets: [Ticket] { items + (olderItems ?? []) }

    func longRunning(at now: Date) -> [String] {
        let parser = ISO8601DateFormatter()
        return tickets.compactMap { ticket in
            guard ticket.status == "running", let started = ticket.startedAt,
                  let start = parser.date(from: started),
                  now.timeIntervalSince(start) >= MenuConfig.longRunInterval else { return nil }
            return ticket.url
        }
    }
}

// 只覆盖上次浏览的位置。列表插入新单后，按评论 ID 找回原来的首行。
struct QueuePosition: Codable, Equatable {
    let repo: String
    let filter: String
    let top: Double
    let anchor: String?
    let offset: Double
    let alertsTop: Double
    var attentionTop: Double?
}

// 菜单栏只记录显示偏好，仓库名用于匹配账号。派单策略和队列数据都不写入此文件。
struct MenuDisplay: Codable {
    var limit = MenuConfig.defaultVisible
    var more = true
    var order: [String] = []
    var forms: [String: String]?
    var position: QueuePosition?

    static func load() -> Self {
        guard let data = try? Data(contentsOf: MenuConfig.displayFile),
              let display = try? JSONDecoder().decode(Self.self, from: data),
              display.limit > 0 else { return Self() }
        return display
    }

    func save() throws {
        let file = MenuConfig.displayFile
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: file, options: .atomic)
    }
}

struct LiveState: Encodable {
    let statsDays = MenuConfig.statsDays
    let slowStartSeconds = MenuConfig.slowStartSeconds
    let defaultAcceptanceMinutes = MenuConfig.defaultAcceptanceMinutes
    var browser = BrowserState()
    var display = MenuDisplay.load()
    var displayError: String?
    var ghostSVG = ""
    var desktop = Desktop()
    var clients = 0
    var loading = false
    var accounts: [Account] = []
    var updatingTickets: Set<String> = []

    var needsWaitingRefresh: Bool {
        waitingSince.keys.contains { !confirmed.contains($0) }
    }

    // 只保存原评论链接。运行提醒附加独立后缀，确认接单超时不能屏蔽后续运行提醒。
    // 是否运行或已回执始终由新快照决定。
    private var confirmed: Set<String> = {
        guard let data = try? Data(contentsOf: MenuConfig.reminderFile) else { return [] }
        return (try? JSONDecoder().decode(Set<String>.self, from: data)) ?? []
    }()

    private mutating func saveConfirmations(_ next: Set<String>) throws {
        guard next != confirmed else { return }
        let file = MenuConfig.reminderFile
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(next.sorted()).write(to: file, options: .atomic)
        confirmed = next
    }

    // 批量和撤销只处理点击时列出的原单。刷新后已经启动的任务不再参与。
    mutating func acknowledge(repo: String, urls: [String], value: Bool, longRun: Bool = false) throws -> [String] {
        guard let i = accounts.firstIndex(where: { $0.repo == repo && $0.error != true }) else { return [] }
        let dot = accounts[i]
        if longRun {
            let eligible = dot.longRuns ?? []
            let changed = eligible.filter { urls.contains($0) && (dot.mutedRuns?.contains($0) == true) != value }
            let keys = changed.map { $0 + MenuConfig.runReminderSuffix }
            try saveConfirmations(value ? confirmed.union(keys) : confirmed.subtracting(keys))
            accounts[i].mutedRuns = eligible.filter { confirmed.contains($0 + MenuConfig.runReminderSuffix) }
            return changed
        }
        let eligible = value ? dot.overdue : dot.acknowledged
        let changed = (eligible ?? []).filter { urls.contains($0) }
        guard !changed.isEmpty else { return [] }
        try saveConfirmations(value ? confirmed.union(changed) : confirmed.subtracting(changed))
        let late = (dot.overdue ?? []) + (dot.acknowledged ?? [])
        accounts[i].overdue = late.filter { !confirmed.contains($0) }
        accounts[i].acknowledged = late.filter { confirmed.contains($0) }
        return changed
    }

    // 仅保留上次确认待接单的评论，不把之前等空位的时间算进超时。
    private var waitingSince: [String: Date] = [:]

    private var acceptanceTimeout: TimeInterval { TimeInterval(browser.acceptanceMinutes) * 60 }

    // 启动预览只用于显示。保留原同步时间，不启动超时计时或清理本地确认。
    mutating func preview(_ cached: [Account]) {
        guard accounts.isEmpty, cached.contains(where: { $0.cachedAt != nil }) else { return }
        accounts = cached.map { account in
            var current = account
            if let stamp = account.cachedAt {
                let date = Date(timeIntervalSince1970: stamp / 1000)
                current.time = date.formatted(date: .omitted, time: .shortened)
                current.acknowledged = account.waitingURLs?.filter { confirmed.contains($0) }
            }
            return current
        }
    }

    // 修改阈值时沿用首次观察时间，不重置计时，也不改快照时间。
    mutating func refreshOverdue(now: Date = Date()) {
        let threshold = acceptanceTimeout
        for index in accounts.indices where accounts[index].error != true {
            accounts[index].overdue = accounts[index].waitingURLs?.filter { url in
                guard !confirmed.contains(url), let start = waitingSince[url] else { return false }
                return now.timeIntervalSince(start) >= threshold
            }
        }
    }

    mutating func update(_ fresh: [Account], now: Date = Date()) {
        let time = now.formatted(date: .omitted, time: .shortened)
        var starts: [String: Date] = [:]
        var retained = Set<String>()
        accounts = fresh.map { account in
            // GitHub 收到停止请求后，不再催接单。运行和排队计数仍由 Dot 的表情决定。
            let stopping = Set(account.tickets.filter { $0.stopURL != nil }.map(\.url))
            let waiting = account.waitingURLs?.filter { !stopping.contains($0) }
            let longRuns = account.longRunning(at: now)
            // 从当前配置重建保留集合。移除账号时清理它的链接，读取失败时保留该账号原有记录。
            if account.error != true, account.pending == 0, let waiting, let queued = account.queuedURLs {
                retained.formUnion(confirmed.intersection(waiting + queued).subtracting(stopping))
                retained.formUnion(confirmed.intersection(longRuns.map { $0 + MenuConfig.runReminderSuffix }))
            } else {
                let prefix = "https://github.com/\(account.repo)/pull/"
                retained.formUnion(confirmed.filter { $0.lowercased().hasPrefix(prefix.lowercased()) })
            }
            if account.error == true {
                var previous = accounts.first { $0.repo == account.repo && $0.login == account.login } ?? account
                previous.error = true
                return previous
            }
            var current = account
            current.time = time
            current.longRuns = longRuns
            current.mutedRuns = longRuns.filter { confirmed.contains($0 + MenuConfig.runReminderSuffix) }
            current.acknowledged = waiting?.filter { confirmed.contains($0) }
            for url in waiting ?? [] {
                starts[url] = confirmed.contains(url) ? now.addingTimeInterval(-acceptanceTimeout) : waitingSince[url] ?? now
            }
            return current
        }
        waitingSince = starts
        refreshOverdue(now: now)
        try? saveConfirmations(retained)
    }

    // 离线重启时仍允许调整本地策略，不能把缺失的统计显示为零。
    mutating func markUnavailable() {
        waitingSince.removeAll()
        if accounts.isEmpty {
            accounts = browser.targets.map {
                Account(name: $0.name, repo: $0.repo, capacity: nil, running: nil,
                        waiting: nil, waitingURLs: nil, queued: nil,
                        tracked: nil, pending: nil, items: [], error: true)
            }
        }
        for i in accounts.indices { accounts[i].error = true }
    }
}

func startScript(_ script: String, arguments: [String]) throws -> (Process, FileHandle) {
    let resources = Bundle.main.resourceURL!
    let path = try String(contentsOf: resources.appendingPathComponent("path"), encoding: .utf8)
    let process = Process()
    let pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["node", resources.appendingPathComponent(script).path] + arguments
    process.environment = ProcessInfo.processInfo.environment.merging(["PATH": path]) { _, new in new }
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    try process.run()
    return (process, pipe.fileHandleForReading)
}

func scriptOutput(_ job: (Process, FileHandle)) throws -> Data {
    let (process, output) = job
    let data = output.readDataToEndOfFile()
    process.waitUntilExit()
    guard !data.isEmpty else { throw URLError(.badServerResponse) }
    return data
}

func runScript(_ script: String, arguments: [String]) throws -> Data {
    try scriptOutput(startScript(script, arguments:arguments))
}

func readAccounts(_ options: [String] = []) throws -> [Account] {
    let data = try runScript("dot.mjs", arguments: ["status", "--menu"] + options)
    return try JSONDecoder().decode([Account].self, from: data)
}

enum TicketAction: String {
    case withdraw
    case markReceived = "mark-received"

    func allows(_ job: Ticket) -> Bool {
        switch self {
        case .withdraw: return job.canWithdraw
        case .markReceived: return job.status == "running"
        }
    }

    func message(_ result: TicketUpdate?) -> String {
        if let error = result?.error { return error }
        switch self {
        case .withdraw:
            return result?.stopURL != nil ? "已请求撤回，请在原 Codex 会话核对结果" : "撤回结果待核实，请查看原 PR，勿重复发送。"
        case .markReceived:
            return result?.received == true ? "已更新 GitHub 回执标记" : "标记结果待核实，请查看原派单。"
        }
    }
}

struct TicketUpdate: Decodable {
    let received: Bool?
    let stopURL: String?
    let error: String?

    static func run(_ action: TicketAction, url: String, thread: String, task: String) throws -> Self {
        let data = try runScript("dot.mjs", arguments: [action.rawValue, url, thread, task])
        return try JSONDecoder().decode(Self.self, from: data)
    }
}

struct SettingsResult: Codable {
    var stage: String?
    var identity: String?
    var hint: String?
    var repos: [String]?
    var login: String?
    var activity: Bool?
    var saved: Bool?
    var error: String?

    static func run(_ arguments: [String]) throws -> Self {
        let data = try runScript("settings.mjs", arguments: arguments)
        return try JSONDecoder().decode(Self.self, from: data)
    }
}
