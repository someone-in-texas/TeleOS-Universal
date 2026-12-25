import Foundation

// Record the outcome of the unmodified character switch. Special keys,
// repeats, keyboard layout translation and responder state are separate.
private struct Input: Decodable {
    let characters: [String]
    let panels: [String]
}
private struct KeyEvent {
    let charactersIgnoringModifiers: String?
    let isARepeat = false
}

private final class Recorder {
    enum Panel: String { case library, gallery, stats, controllers, settings, shop }
    enum Action: String { case previous, next, details, close }
    var panel: Panel?
    var browsingShops: Bool { panel == .shop }
    var shops: Recorder { self }
    var result = ""
    func requestPowerOff() { result = "power" }
    func openLog() { result = "log" }
    func toggleMusic() { result = "shopMute" }
    func perform(_ target: Panel) { result = target.rawValue }
    func present(_ target: Panel) { result = target.rawValue }

    func route(_ event: KeyEvent) -> Bool {
        let console = self
        var action: Action?
    // Insert the verified method here.
        guard let action else { return false }
        result = action.rawValue
        return true
    }
}

@main
struct MenuKeyCheck {
    static func main() throws {
        let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
        var results: [String: [String]] = [:]
        for name in input.panels {
            let console = Recorder()
            console.panel = Recorder.Panel(rawValue: name)
            precondition(name == "home" || console.panel != nil)
            results[name] = input.characters.map { key in
                console.result = ""
                let handled = console.route(KeyEvent(charactersIgnoringModifiers: key))
                precondition(handled == !console.result.isEmpty)
                return console.result
            }
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(results))
    }
}
