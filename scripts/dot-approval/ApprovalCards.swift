import ApplicationServices
import CryptoKit
import Foundation

enum CardStatus {
    case ready, busy, approved, closed, unavailable

    // 选中但仍能点击只是界面已响应。提交中或控件已失效也不能算批准。
    init(enabled: Bool?, busy: Bool, selection: Int?) {
        guard let enabled else { self = .unavailable; return }
        if busy { self = .busy; return }
        if enabled { self = .ready; return }
        switch selection {
        case 1: self = .approved
        case 0: self = .closed
        default: self = .unavailable
        }
    }
}

struct ApprovalCard {
    let button: AXUIElement
    let row: AXUIElement?
    let key: String?
    let status: CardStatus

    // 客户端重绘后，旧控件的属性可能完全消失。只有明确读到禁用和选中才表示已批准。
    static func readStatus(_ button: AXUIElement) -> CardStatus {
        CardStatus(enabled: button.attribute(kAXEnabledAttribute) as? Bool, busy: button.busy,
                   selection: (button.attribute(kAXValueAttribute) as? NSNumber)?.intValue)
    }
}

struct CardControls {
    let button: AXUIElement
    let row: AXUIElement?
}

// 一次扫描保留全部卡片，包括已批准的卡，供点击后的新扫描回读。
struct ApprovalCards {
    var all: [ApprovalCard] = []

    init(_ controls: [CardControls] = []) {
        guard !controls.isEmpty else { return }
        let rows = Set(controls.compactMap(\.row))
        var rowKeys: [AXUIElement: String] = [:]
        if let list = controls.compactMap(\.row).first?.element(kAXParentAttribute) {
            // 对话顶部会插入历史消息。用前一条用户消息的摘要和其后的消息顺序定位，
            // 这样顶部补历史、底部追加请求、弹窗重建控件都不会改变现有卡的标识。
            var anchor: AXUIElement?
            var digest: String?
            var offset = 0
            for row in list.children {
                let classes = row.attribute("AXDOMClassList") as? [String] ?? []
                guard classes.contains(Config.messageRowClass) else { continue }
                if classes.contains(Config.ownMessageClass) {
                    anchor = row
                    digest = nil
                    offset = 0
                } else {
                    offset += 1
                }
                if rows.contains(row), let anchor {
                    if digest == nil { digest = Self.anchorDigest(anchor) }
                    if let digest { rowKeys[row] = "\(digest)-\(offset)" }
                }
            }
        }
        var counts: [AXUIElement: Int] = [:]
        for control in controls {
            let key = control.row.flatMap { row -> String? in
                let index = counts[row, default: 0]
                counts[row] = index + 1
                return rowKeys[row].map { "\($0)-\(index)" }
            }
            all.append(ApprovalCard(button: control.button, row: control.row, key: key,
                                    status: ApprovalCard.readStatus(control.button)))
        }
    }

    // 只摘要消息正文，不把对话文本写入日志。时间和悬浮按钮会随界面状态变化。
    private static func anchorDigest(_ row: AXUIElement) -> String? {
        var stack = [row]
        var text: [String] = []
        while let node = stack.popLast() {
            let classes = node.attribute("AXDOMClassList") as? [String] ?? []
            if classes.contains(where: { $0.hasPrefix("message-inline-actions") || $0.localizedCaseInsensitiveContains("timestamp") }) { continue }
            if node.role == "AXStaticText" {
                if let label = node.labels.first(where: { !$0.isEmpty }) { text.append(label) }
            } else if node.role != "AXButton" {
                stack.append(contentsOf: node.children.reversed())
            }
        }
        guard !text.isEmpty else { return nil }
        let digest = SHA256.hash(data: Data(text.joined(separator: "\u{1f}").utf8))
        return digest.prefix(8).map { String(format: "%02x", $0) }.joined()
    }

    func unique(_ key: String?) -> ApprovalCard? {
        guard let key else { return nil }
        let matches = all.filter { $0.key == key }
        return matches.count == 1 ? matches[0] : nil
    }

    // 重复正文可能生成相同摘要。此时只在原生控件仍可辨认时跟踪这次点击。
    func trackingID(_ card: ApprovalCard) -> String {
        if let key = card.key, unique(key) != nil { return key }
        return "控件-\(CFHash(card.button))"
    }

    // 每轮每张可操作的卡出现一次。新卡在前，旧卡按上次尝试的时间重试。
    func pending(after attempts: [String: TimeInterval]) -> [ApprovalCard] {
        all.filter { $0.status == .ready }.sorted {
            attempts[trackingID($0), default: 0] < attempts[trackingID($1), default: 0]
        }
    }

    // 按钮可能被重建而消息行仍在。两者都失效时，只接受前后两次扫描中均唯一的消息标识。
    func resolve(_ original: ApprovalCard, from before: ApprovalCards) -> ApprovalCard? {
        if let exact = all.first(where: { $0.button == original.button }) { return exact }
        if let row = original.row, before.all.filter({ $0.row == row }).count == 1 {
            let matches = all.filter { $0.row == row }
            if matches.count == 1 { return matches[0] }
        }
        guard before.unique(original.key) != nil else { return nil }
        return unique(original.key)
    }
}
