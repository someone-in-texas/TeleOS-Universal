import Foundation

// GameUpdates reads these four operations. Keep all values in this fixture.
private final class Preferences: UserDefaults {
    private var values: [String: Any] = [:]
    override func bool(forKey key: String) -> Bool { values[key] as? Bool ?? false }
    override func dictionary(forKey key: String) -> [String: Any]? { values[key] as? [String: Any] }
    override func set(_ value: Any?, forKey key: String) { values[key] = value }
    override func removeObject(forKey key: String) { values[key] = nil }
}

@main
struct UnreadCheck {
    struct Input: Decodable {
        let manifests: [String]
        let played: [[Int]?]
    }

    static func main() throws {
        let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
        let games = try input.manifests.map { try Cartridge(at: URL(fileURLWithPath: $0)) }
        let calendar = Calendar(identifier: .gregorian)
        var decisions = [[Bool]]()
        for parts in input.played {
            let last = parts.map {
                calendar.date(from: DateComponents(year: $0[0], month: $0[1], day: $0[2],
                                                   hour: $0[3], minute: $0[4]))!
            }
            for first in games {
                for next in games {
                    let updates = GameUpdates(defaults: Preferences())
                    func unread(_ game: Cartridge) -> Bool {
                        updates.isUnread(game, lastPlayed: last)
                    }
                    var row = [unread(first), unread(first), unread(next), unread(first)]
                    updates.markUnread(first)
                    row += [unread(first), unread(next)]
                    updates.played(first)
                    row += [unread(first), unread(next)]
                    updates.markUnread(next)
                    row += [unread(first)]
                    updates.played(next)
                    row += [unread(next), unread(first)]
                    decisions.append(row)
                }
            }
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(["decisions": decisions]))
    }
}
