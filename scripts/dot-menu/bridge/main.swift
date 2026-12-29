import Foundation

// Chrome 的 sendNativeMessage 每次启动一个短进程，使用本机字节序的四字节长度头。
func readBytes(_ count: Int) throws -> Data {
    var result = Data()
    while result.count < count {
        guard let chunk = try FileHandle.standardInput.read(upToCount: count - result.count), !chunk.isEmpty else {
            throw CocoaError(.fileReadCorruptFile)
        }
        result.append(chunk)
    }
    return result
}

func respond(to data: Data) throws -> Data {
    if let request = try? JSONDecoder().decode([String: String].self, from: data), request["command"] != nil {
        let response = try WebCommand.exchange(request)
        DailyLog.write(request["result"] == nil ? "command claimed" : "command completed")
        return response
    }
    let report = try JSONDecoder().decode(WebReport.self, from: data)
    let settings = try ChromeSettings.load()
    let response = try settings.accept(report)
    let profile = settings.links.first { $0.token == report.token }?.profile ?? settings.draft?.profile
    let kinds = ["ready", "login", "loading", "changed", "waiting", "offline", "permission"]
    let kind = kinds.contains(report.kind) ? report.kind : "unknown"
    DailyLog.write(response["removed"] == nil ? "report \(profile ?? "-") \(kind)" : "report unlinked")
    return try JSONEncoder().encode(response)
}

do {
    let size = try readBytes(MemoryLayout<UInt32>.size).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }
    let reply = try respond(to: readBytes(Int(size)))
    let header = withUnsafeBytes(of: UInt32(reply.count)) { Data($0) }
    try FileHandle.standardOutput.write(contentsOf: header + reply)
} catch {
    DailyLog.write("exchange failed code=\((error as NSError).code)")
    exit(1)
}
