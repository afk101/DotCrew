import Foundation

struct Setup {
    enum Kind: String { case both, dispatch, polling }

    let repo: String
    let login: String
    let directory: URL

    func update() throws -> String {
        """
        请更新本会话中 `\(repo)` 的两条现有自动化，把 PR 新评论派单和每小时巡检的正文分别替换为下方对应标记之间的原文。
        只有两条都能唯一定位时才更新。保留运行时占位符、触发条件、启停状态和执行位置。不新建自动化，不修改其他规则，不发送测试派单。

        【派单规则正文开始】
        \(try render(.dispatch))
        【派单规则正文结束】

        【巡检规则正文开始】
        \(try render(.polling))
        【巡检规则正文结束】
        """
    }

    private func rule(_ file: String) throws -> String {
        // 只展开安装时的两个字段，保留 Dot 在每次执行时填写的其他占位符。
        let template = try String(contentsOf: directory.appendingPathComponent(file), encoding: .utf8)
        guard template.contains("{{GITHUB_REPOSITORY}}"), template.contains("{{GITHUB_LOGIN}}") else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return template.replacingOccurrences(of: "{{GITHUB_REPOSITORY}}", with: repo)
            .replacingOccurrences(of: "{{GITHUB_LOGIN}}", with: login)
    }

    func render(_ kind: Kind) throws -> String {
        switch kind {
        case .dispatch: return try rule("AUTOMATION.md")
        case .polling: return try rule("polling.md")
        case .both:
            return """
            请在当前 Dot 主会话中，只为 GitHub 控制仓库 `\(repo)` 配置下面两条自动化。唯一获准发单的 GitHub 账号是 `\(login)`。
            先核对已有规则。不要重复创建，不要更改其他仓库的规则。将每段开始和结束标记之间的全文逐字用作对应规则的正文，保留所有执行时占位符。
            1. 派单规则在该仓库开放 PR 收到新建顶层评论时触发。只处理获准发单账号的指令。
            2. 巡检规则在同一会话中每小时执行一次。
            保存后回读并核对两份正文，报告各自的仓库、触发条件、启用状态和实际可用的设备。无法核实时说明原因。不要发布测试派单。

            【派单规则正文开始】
            \(try render(.dispatch))
            【派单规则正文结束】

            【巡检规则正文开始】
            \(try render(.polling))
            【巡检规则正文结束】
            """
        }
    }
}
