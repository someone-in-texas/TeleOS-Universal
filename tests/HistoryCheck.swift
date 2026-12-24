import Foundation

// Exercise the public library, clock and calendar without starting an app
// or reading any preference store. Every game here belongs to the fixture.
private struct Input: Decodable {
    struct Session: Decodable {
        let id: String
        let title: String
        let zone: String
        let start: Int
        let checkpoints: [Int]
        let adjustment: Int
    }

    let manifests: [String]
    let sessions: [Session]
    let queries: [Int]
    let durations: [Int]
}

private func date(_ ms: Int) -> Date { Date(timeIntervalSince1970: Double(ms) / 1000) }
private func milliseconds(_ seconds: Double) -> Int { Int((seconds * 1000).rounded()) }

@main
struct HistoryCheck {
    static func main() throws {
        let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
        var calendar = Calendar(identifier: .gregorian)
        var clock = PlayClock()
        var launches = [String: Date]()
        for session in input.sessions {
            calendar.timeZone = TimeZone(identifier: session.zone)!
            launches[session.id] = date(session.start)
            clock.start(id: session.id, title: session.title, uptime: 0)
            for (index, elapsed) in session.checkpoints.enumerated() {
                let end = date(session.start + elapsed + session.adjustment)
                clock.checkpoint(now: end, uptime: Double(elapsed) / 1000,
                    stop: index == session.checkpoints.count - 1, calendar: calendar)
            }
            precondition(clock.activeID == nil)
        }
        // Once stored, the labels must be stable in a different time zone.
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        func key(_ day: Date) -> String {
            let parts = calendar.dateComponents([.year, .month, .day], from: day)
            return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
        }
        let history = clock.history
        let records = history.records(calendar: calendar)
        let recordData = records.mapValues { record -> [String: Any] in
            ["first": key(record.first!), "last": key(record.last!), "peak": key(record.bestDay!),
             "total": milliseconds(record.total), "peakTime": milliseconds(record.bestTime),
             "activeDays": record.activeDays]
        }
        let games = try input.manifests.map { try Cartridge(at: URL(fileURLWithPath: $0)) }
        let shelf = Library.ordered(games, lastPlayed: launches)
        let orders = LibraryOrder.allCases.map { order in
            [order.rawValue] + order.ordered(shelf, records: records, lastPlayed: launches).map(\.id)
        }
        var grids = [[String]]()
        var reports = [[String: Any]]()
        for day in input.queries.map(date) {
            for start in 1...7 {
                calendar.firstWeekday = start
                grids.append(PlayHistory.grid(containing: day, calendar: calendar).map(key))
            }
            for game in [nil] + history.titles.keys.sorted().map(Optional.some) {
                for period in PlayPeriod.allCases {
                    let result = history.summary(for: period, on: day, game: game, calendar: calendar)
                    reports.append(["activeDays": result.activeDays, "total": milliseconds(result.total),
                                    "ranking": result.ranked, "times": result.seconds.mapValues(milliseconds)])
                }
            }
        }
        let durations = input.durations.flatMap { ms in
            [false, true].map { PlayHistory.duration(Double(ms) / 1000, compact: $0) }
        }
        let response: [String: Any] = ["orders": orders, "records": recordData, "titles": history.titles,
                                       "grids": grids, "reports": reports, "durations": durations]
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: response))
    }
}
