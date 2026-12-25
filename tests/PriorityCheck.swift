import Foundation

// Insert NavigationPriority here.

private enum Phase { case home, loading, playing, stopping }

private struct Console {
    var navigationPriority = NavigationPriority()
    var state = Phase.home {
        didSet {
            // Insert the state change here.
        }
    }
}

private struct Attempt: Decodable {
    let owner, change: String
    let player, elapsed: Int
    let promotion: Bool

    func accepted() -> Bool {
        var console = Console()
        if owner == "first" {
            _ = console.navigationPriority.accepts(0, at: 0, hasFirst: true, choosingSeat: false)
        } else {
            console.navigationPriority.desktop(at: 0, motion: owner == "motion")
            if owner == "keyThenMotion" { console.navigationPriority.desktop(at: 0.1, motion: true) }
        }
        // Panels, keyboard focus and seating can change entirely within Home.
        switch change {
        case "cancel": console.state = .loading
        case "resume": console.state = .playing
        case "close": console.state = .stopping
        default: break
        }
        console.state = .home
        return console.navigationPriority.accepts(player, at: Double(elapsed) / 1000,
            hasFirst: change != "empty", choosingSeat: promotion)
    }
}

@main
enum PriorityCheck {
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let inputs = try JSONDecoder().decode([Attempt].self, from: data)
        let decisions = inputs.map { $0.accepted() }
        FileHandle.standardOutput.write(try JSONEncoder().encode(["accepted": decisions]))
    }
}
