import Foundation

struct ChromeLink: Codable, Equatable {
    let repo: String
    let name: String
    let profile: String
    let profileName: String
    var token = UUID()
    var step = "login"

    var reportFile: URL { MenuConfig.support.appendingPathComponent(token.uuidString + ".json") }

    func report() -> WebReport? {
        guard let data = try? Data(contentsOf: reportFile),
              let result = try? JSONDecoder().decode(WebReport.self, from: data),
              result.token == token else { return nil }
        return result
    }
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
        try JSONEncoder().encode(report).write(to: link.reportFile, options: .atomic)
        return ["name": link.name, "profile": link.profileName]
    }
}
