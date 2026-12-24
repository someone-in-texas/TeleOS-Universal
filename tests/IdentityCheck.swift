import Foundation

private struct Fixtures: Decodable {
    let sources: [String]
    let versions: [String]
    let tags: [String]
    let branches: [String]
    let messages: [String]
}

private struct Results: Encodable {
    let urls: [String?]
    let normalized: [String?]
    let ordering: [[Int]]
    let matches: [[Bool]]
    let branches: [Bool]
    let quiet: [Bool]
}

@main
struct IdentityCheck {
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let samples = try JSONDecoder().decode(Fixtures.self, from: data)
        var urls = [String?]()
        for source in samples.sources {
            for clone in [false, true] {
                urls.append(try? GitHubSource(source, existingClone: clone).url)
            }
        }
        let versions = samples.versions.map { try? PackageVersion($0) }
        let valid = versions.compactMap { $0 }
        let ordering = valid.map { a in
            valid.map { b in a < b ? -1 : a == b ? 0 : 1 }
        }
        let commit = String(repeating: "1", count: 40)
        let matches = samples.tags.map { name in
            let tag = try? PublishedTag(name: name, commit: commit)
            return samples.versions.map { tag?.matches(version: $0) ?? false }
        }
        let result = Results(
            urls: urls, normalized: versions.map { $0?.normalized },
            ordering: ordering, matches: matches,
            branches: samples.branches.map(GitRevision.validBranch),
            quiet: samples.messages.map(ConsoleUpdatePolicy.isQuiet))
        FileHandle.standardOutput.write(try JSONEncoder().encode(result))
    }
}
