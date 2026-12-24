// Compile only with the verified Photo and PhotoStore sources. These types
// supply the small part of CartridgeKit needed by those two files.
import Foundation

public struct Cartridge: Sendable {
    public let id: String
    public let title: String
    public let version: String?
}

public struct CartridgeError: Error {
    let detail: String
    init(_ detail: String) { self.detail = detail }
}

@main
struct PhotoCheck {
    static func main() async throws {
        let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)
        let store = PhotoStore(folder: root.appendingPathComponent("samples", isDirectory: true))
        let before = try await store.index()
        guard before.skipped == 1 else { throw CartridgeError("Unexpected invalid entries") }
        let originals = before.photos.filter { $0.metadata.effect == .original }
        guard originals.count == 4, before.photos.count == originals.count * PhotoEffect.allCases.count else {
            throw CartridgeError("Incomplete Universal samples")
        }
        for photo in originals {
            let metadata = photo.metadata
            let copies = before.photos.filter { $0.metadata.parentID == photo.id }
            for (index, effect) in PhotoEffect.allCases.enumerated() where effect != .original {
                guard let copy = copies.first(where: { $0.metadata.effect == effect }),
                      copy.metadata.originalID == photo.id, copy.metadata.origin == metadata.origin,
                      copy.metadata.capturedAt == metadata.capturedAt, copy.metadata.offset == metadata.offset
                else { throw CartridgeError("Universal copy metadata changed") }
                _ = try await store.preview(copy, maxSize: 128)
                _ = try await store.copy(photo, effect: effect,
                                         now: metadata.capturedAt.addingTimeInterval(Double(60 + index)))
            }
        }
        guard let parent = before.photos.first(where: { $0.metadata.effect == .pixel }) else {
            throw CartridgeError("Missing nested copy source")
        }
        _ = try await store.copy(parent, effect: .dusk, now: parent.metadata.savedAt.addingTimeInterval(90))
        let after = try await store.index()
        guard after.skipped == 1 else { throw CartridgeError("Readback failed") }
        var report: [String: [UUID]] = [:]
        for order in PhotoOrder.allCases {
            report[order.rawValue] = order.ordered(after.photos).map(\.id)
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(report))
    }
}
