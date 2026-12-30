import Foundation

@main
enum SetupTest {
    static func main() throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[1])
        func original(_ filename: String) throws -> String {
            try String(contentsOf: directory.appendingPathComponent(filename), encoding: .utf8)
        }
        for login in ["first-user", "second-user"] {
            let repo = "example-org/dispatch-2"
            let setup = Setup(repo: repo, login: login, directory: directory)
            let full = try setup.render(.both)
            let update = try setup.update()
            let instruction = update.components(separatedBy:"【派单规则正文开始】")[0]
            precondition(instruction.contains(repo) && instruction.contains("唯一定位") && instruction.contains("保留运行时占位符"))
            precondition(!instruction.contains(login) && !instruction.contains("回复") && !instruction.contains("UNKNOWN"))
            precondition(!update.contains("DOTCREW_RESULT"))
            for (kind, file) in [(Setup.Kind.dispatch, "AUTOMATION.md"), (.polling, "polling.md")] {
                let template = try original(file)
                let text = try setup.render(kind)
                precondition(text == template.replacingOccurrences(of: "{{GITHUB_LOGIN}}", with: login)
                    .replacingOccurrences(of: "{{GITHUB_REPOSITORY}}", with: repo))
                precondition(text.contains(login) && text.contains(repo))
                precondition(text.contains("{{原 PR 评论链接}}"))
                precondition(full.components(separatedBy: text).count == 2)
                precondition(update.components(separatedBy: text).count == 2)
            }
            // 配置说明、派单规则和巡检规则各使用一次当前账号和所选仓库。
            for value in [login, repo] {
                precondition(full.components(separatedBy: "`\(value)`").count == 4)
            }
            precondition(!full.contains("/Users/") && !full.contains("{{GITHUB_"))
            precondition(full.contains("每小时") && full.contains("不要发布测试派单"))
        }
        print("两个发单账号、组织仓库、两份原文和整份配置均通过")
    }
}
