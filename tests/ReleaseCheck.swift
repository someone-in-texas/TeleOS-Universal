import Foundation

private struct Declaration: Decodable {
    let kind: String
    let xml: String
}

@main
struct ReleaseCheck {
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let cases = try JSONDecoder().decode([Declaration].self, from: data)
        let rows: [[String?]?] = cases.map { item in
            let kind: PackageKind = item.kind == "game" ? .game : .controller
            guard let release = try? ReleaseInfo(kind: kind, data: Data(item.xml.utf8)) else { return nil }
            return [
                release.id, release.title, release.version, release.minimumTeleOSVersion,
                release.updatePolicy?.rawValue, release.allowsHTTPS ? "https" : "offline",
                release.digest, release.repository?.url
            ]
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(rows))
    }
}
