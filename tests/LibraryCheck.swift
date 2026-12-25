import Foundation

// Only the disposable roots created by mac-library.cjs. No preferences,
// browser storage, application target or game code is involved.
private struct Input: Decodable {
    let roots: [String]
    let visits: [[String: Int]]
}

@main
struct LibraryCheck {
    static func main() throws {
        let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
        var scans = [[String: Any]]()
        var shelves = [[String]]()
        for path in input.roots {
            let root = URL(fileURLWithPath: path, isDirectory: true)
            let files = Library.discover(in: root, excluding: ["myshops"])
            let library = Library(manifests: files, lastPlayed: [:])
            scans.append([
                "found": files.map { $0.deletingLastPathComponent().lastPathComponent.precomposedStringWithCanonicalMapping },
                "issues": library.issues.count,
                "games": library.games.map { [$0.id, $0.title, $0.entryDigest ?? ""] }
            ])
            for visit in input.visits {
                let dates = visit.mapValues { Date(timeIntervalSince1970: Double($0)) }
                shelves.append(Library.ordered(library.games, lastPlayed: dates).map(\.id))
            }
        }
        let output: [String: Any] = ["scans": scans, "shelves": shelves]
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: output))
    }
}
