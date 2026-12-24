import Foundation

private struct Input: Decodable {
    struct Report: Decodable {
        let buttons: [Float]
        let axes: [Float]
        let home: Bool
        let capture: Bool
        let cancel: Bool
        let suppress: Bool
    }

    let reports: [Report]
    let seats: [[Int]]
}

@main
struct InputCheck {
    static func main() throws {
        let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
        var traces = [[String]]()
        for flipped in [false, true] {
            var gate = InputGate()
            for (step, report) in input.reports.enumerated() {
                if report.suppress { gate.suppress() }
                let last = gate.state
                let pad = PadState(buttons: report.buttons, axes: report.axes,
                                   home: report.home, capture: report.capture)
                let time = Double(step)
                let action = gate.accept(pad, switchLayout: flipped, time: time)
                if report.cancel { gate.cancelRepeat() }
                let flags = [gate.isRepeating, pad.centered, gate.state.beganInput(after: last)]
                // Sample either side of both deadlines, avoiding ties in
                // floating point representations of elapsed wall time.
                let ticks = [0.339, 0.341, 0.455, 0.457].map { gate.tick(time: time + $0) }
                traces.append(flags.map { $0 ? "1" : "0" } +
                    ([action] + ticks).map { $0.map { String(describing: $0) } ?? "" })
            }
        }

        var seats = PlayerSlots<Int>()
        var moves = [[Int]]()
        for op in input.seats {
            let result: Int
            switch op[0] {
            case 0: result = seats.connect(op[1]) ?? -1
            case 1:
                seats.disconnect(op[1])
                result = 0
            default: result = seats.move(from: op[1], to: op[2]) ? 1 : 0
            }
            moves.append([result] + seats.seats.map { $0 ?? -1 })
        }

        var visible = [[Int]]()
        for count in 1...4 {
            var access = GamepadAccess(maximum: 4)
            access.setCount(count)
            for mask in 0..<16 {
                let frames: [GamepadFrame?] = (0..<4).map { i in
                    guard mask & (1 << i) != 0 else { return nil }
                    return GamepadFrame(index: i, id: "Pad", state: PadState(), switchLayout: false)
                }
                visible.append(access.visible(frames).map { $0?.index ?? -1 })
            }
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: [
            "traces": traces, "moves": moves, "visible": visible
        ] as [String: Any]))
    }
}
