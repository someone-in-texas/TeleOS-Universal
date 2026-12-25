import Foundation

// Synthetic event fields and a recorder for the three destinations used by
// ConsoleWindow.scrollSelection. This check never creates a native window.
private struct NSEvent: Decodable {
    enum Phase: String, Decodable { case began, changed, none }
    let phase: Phase
    let momentumPhase: String
    let hasPreciseScrollingDeltas: Bool
    let scrollingDeltaX: CGFloat
    let scrollingDeltaY: CGFloat
}

private final class Receiver {
    enum Action: String { case up, down, left, right }
    let card = 5
    var browsingShops = false
    var action = ""
    func resetPointer() {}
    func focusCard(_ next: Int) {
        precondition(abs(next - card) == 1)
        action = next > card ? "wheelNext" : "wheelPrevious"
    }
    func handle(_ direction: Action) { action = direction.rawValue }
}

private final class Window {
    var scrollDistance: CGFloat = 0
    let console = Receiver()

    // Insert the verified method here.
}

@main
struct WheelCheck {
    static func main() throws {
        let steps = try JSONDecoder().decode([NSEvent].self, from: FileHandle.standardInput.readDataToEndOfFile())
        var result: [String: [String]] = [:]
        for destination in ["home", "gallery", "shop"] {
            let window = Window()
            window.console.browsingShops = destination == "shop"
            result[destination] = steps.map { event in
                window.console.action = ""
                window.scrollSelection(event, gallery: destination == "gallery")
                return window.console.action
            }
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(result))
    }
}
