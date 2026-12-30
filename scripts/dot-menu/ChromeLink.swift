import Foundation

struct ChromeLink: Codable, Equatable {
    let repo: String
    let name: String
    let profile: String
    let profileName: String
    var token = UUID()
    var step = "login"

    var reportFile: URL { MenuConfig.support.appendingPathComponent(token.uuidString + ".json") }
    var checkingFile: URL { MenuConfig.support.appendingPathComponent(token.uuidString + ".checking") }

    func report() -> WebReport? {
        guard let data = try? Data(contentsOf: reportFile),
              let result = try? JSONDecoder().decode(WebReport.self, from: data),
              result.token == token else { return nil }
        return result
    }
}

struct InboxItem: Codable, Equatable {
    let id: String
    let kind: String
    let text: String
    let choices: [String]
}

struct WebReport: Codable, Equatable {
    let token: UUID
    let kind: String
    let checked: Double
    let autoAllow: Bool
    let autoAnswer: Bool
    var approvals: Int?
    var questions: Int?
    var attention: Bool?
    var monitoring: Bool?
    var version: String?
    var reason: String?
    var room: String?
    var items: [InboxItem]?

    var current: Bool {
        Date().timeIntervalSince1970 - checked / 1000 < MenuConfig.statusLifetime
    }
}

struct ChromeSettings: Codable {
    var managed = false
    var links: [ChromeLink] = []
    var draft: ChromeLink?

    static func load() throws -> ChromeSettings {
        guard FileManager.default.fileExists(atPath: MenuConfig.settings.path) else { return ChromeSettings() }
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: MenuConfig.settings))
    }

    func save() throws {
        try FileManager.default.createDirectory(at: MenuConfig.settings.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: MenuConfig.settings, options: .atomic)
    }

    // 收到本次连接的回信后才替换旧关联。中途关闭向导保留原账号。
    mutating func finishConnection() throws -> Bool {
        guard let draft, draft.step == "connect", draft.report() != nil else { return false }
        links.removeAll { $0.repo == draft.repo || $0.profile == draft.profile }
        links.append(draft)
        self.draft = nil
        managed = true
        try save()
        return true
    }

    // 只有菜单栏改写关联清单。不同资料的扩展各自只写最后一次检查结果。
    func accept(_ report: WebReport) throws -> [String: String] {
        let link = links.first { $0.token == report.token } ?? draft
        guard let link, link.token == report.token else { return ["removed": "true"] }
        if let previous = link.report(), previous.checked > report.checked {
            return ["name": link.name, "profile": link.profileName]
        }
        try FileManager.default.createDirectory(at: MenuConfig.support, withIntermediateDirectories: true)
        var latest = report
        if let previous = link.report(), report.kind != "ready", report.room == nil || report.room == previous.room {
            latest.room = previous.room
            latest.items = previous.items
        }
        try JSONEncoder().encode(latest).write(to: link.reportFile, options: .atomic)
        var reply = ["name": link.name, "profile": link.profileName]
        if let index = links.firstIndex(of: link), (try? FleetSettings.load().stagger) == true {
            reply["slot"] = "\(index)/\(links.count)"
        }
        return reply
    }
}

// 只有匹配当前 Chrome 资料的扩展能取走这次操作。URL 只携带一次性编号。
struct WebCommand: Codable {
    let id: UUID
    let token: UUID
    let room: String
    let action: String
    let item: InboxItem?
    let value: String
    var created = Date()

    func confirmsCheck(_ report: WebReport?) -> Bool {
        guard let report else { return false }
        return report.token == token && report.checked >= created.timeIntervalSince1970 * 1000 &&
            report.version == value && report.monitoring != nil
    }

    static func file(_ id: UUID) -> URL {
        MenuConfig.support.appendingPathComponent(id.uuidString + ".request")
    }

    static func result(_ id: UUID) -> URL {
        MenuConfig.support.appendingPathComponent(id.uuidString + ".result")
    }

    static func exchange(_ request: [String: String]) throws -> Data {
        guard let id = UUID(uuidString: request["command"] ?? ""),
              let token = UUID(uuidString: request["token"] ?? ""),
              try ChromeSettings.load().links.contains(where: { $0.token == token }) else {
            throw CocoaError(.fileReadNoPermission)
        }
        let url = file(id)
        let command = try JSONDecoder().decode(Self.self, from: Data(contentsOf: url))
        guard command.id == id, command.token == token,
              -command.created.timeIntervalSinceNow < MenuConfig.commandLifetime else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let claim = url.appendingPathExtension("claimed")
        if let result = request["result"] {
            guard FileManager.default.fileExists(atPath: claim.path) else { throw CocoaError(.fileReadNoPermission) }
            try Data(result.utf8).write(to: Self.result(id), options: .atomic)
            return Data("{}".utf8)
        }
        try Data().write(to: claim, options: .withoutOverwriting)
        return try JSONEncoder().encode(command)
    }
}
