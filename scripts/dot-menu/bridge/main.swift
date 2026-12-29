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

let size = try readBytes(MemoryLayout<UInt32>.size).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }
let report = try JSONDecoder().decode(WebReport.self, from: readBytes(Int(size)))
let reply = try JSONEncoder().encode(ChromeSettings.load().accept(report))
let header = withUnsafeBytes(of: UInt32(reply.count)) { Data($0) }
try FileHandle.standardOutput.write(contentsOf: header + reply)
