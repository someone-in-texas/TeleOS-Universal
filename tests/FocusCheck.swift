import Foundation

// Insert the Home tools here.

private enum Action: String {
    case up, down, left, right, back, select, details, close, home, previous, next, capture
}

private struct Move: Decodable {
    let key: String
    let pad: Bool
}

private struct Start: Decodable {
    let card: Int
    let shortcut: Int?
    let library: Bool
}

private struct Sample: Decodable {
    let starts: [Start]
    let moves: [Move]
    let buttons: [Move]
}

private final class Shelf {
    let games = [0, 1, 2]
    let changingMode = false
    let suspended = false
    var card = 0
    // Insert the selection observer here.

    // Record the selection and requests for Details or Close without
    // presenting a panel, launching a game or reaching a device.
    enum Sound { case move }
    var audio: Shelf { self }
    var hub: Shelf { self }
    func play(_ sound: Sound) {}
    func releaseInputs() {}
    func resume() { preconditionFailure() }
    private(set) var request = 0
    var selected: Int? { games.indices.contains(card) ? games[card] : nil }
    func present(_ panel: Action) {
        precondition(panel == .details)
        request = 1
    }
    func requestClose() { request = 2 }
    func startSelected(fromController: Bool) { preconditionFailure() }
    func perform(_ tool: HomeTool, fromController: Bool) { preconditionFailure() }

    // Insert the availability check here.

    init(_ start: Start) {
        // Previously visited a tool, then pointed at a cover.
        focusTool(.settings)
        focusCard(start.card)
        if let index = start.shortcut { focusTool(HomeTool.shortcuts[index]) }
        if start.library { focusTool(.allGames) }
    }

    func tabAction(_ code: Int) -> Action {
        let console = self
        let action: Action
        switch code {
        // Insert the Tab key here.
        default: preconditionFailure()
        }
        return action
    }

    func step(_ move: Move) {
        let action = move.key == "tab" ? tabAction(48) : Action(rawValue: move.key)!
        let fromController = move.pad
        // Insert the Home navigation here.
    }

    // Insert the focus methods here.

    var position: [Int] { [card, tool?.rawValue ?? -1] }
}

@main
enum FocusCheck {
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let sample = try JSONDecoder().decode(Sample.self, from: data)
        var paths: [[Int]] = []
        var requests: [[Int]] = []
        for start in sample.starts {
            for first in sample.moves {
                for second in sample.moves {
                    let shelf = Shelf(start)
                    shelf.step(first)
                    let before = shelf.position
                    shelf.step(second)
                    paths.append(before + shelf.position)
                }
            }
            for button in sample.buttons {
                let shelf = Shelf(start)
                if button.key == "select" && shelf.tool != .fullScreen { continue }
                shelf.step(button)
                requests.append(shelf.position + [shelf.request])
            }
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(["paths": paths, "requests": requests]))
    }
}
