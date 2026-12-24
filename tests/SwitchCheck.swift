import Foundation

private struct SequenceCheck: Decodable {
    let reports: [[UInt8]]
    let effects: [RumbleEffect]

    func received(_ device: SwitchPad) -> [[UInt32]?] {
        var input = SwitchPad.Input()
        return reports.map { report in
            if device == .proController { input.calibrate(report) }
            guard let frame = input.read(report) else { return nil }
            // Compare the exact Float values after normalizing signed zero.
            var data = frame.axes.map { $0 == 0 ? UInt32(0) : $0.bitPattern }
            data += frame.buttons.map { UInt32($0) }
            data += [frame.home ? 1 : 0, frame.capture ? 1 : 0]
            return data
        }
    }

    func sent(_ device: SwitchPad) -> [[UInt8]?] {
        var counter: UInt8 = 0
        var packets = [[UInt8]?]()
        func record(_ report: [UInt8]?) {
            packets.append(report)
            if report != nil { counter &+= 1 }
        }
        for player in 0...5 {
            record(SwitchPad.packet(.light(player: player), counter: counter))
        }
        record(SwitchPad.requestStatus(counter: counter))
        for block in [SwitchPad.Calibration.factory, .user] {
            record(device.calibration(block, counter: counter))
        }
        record(device.enableRumble(counter: counter))
        for effect in effects {
            record(device.rumble(effect, counter: counter))
        }
        record(device.rumble(nil, counter: counter))
        record(SwitchPad.packet(.sleep, counter: counter))
        return packets
    }
}

@main
struct SwitchCheck {
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let input = try JSONDecoder().decode(SequenceCheck.self, from: data)
        struct Result: Encodable {
            let received: [[UInt32]?]
            let sent: [[UInt8]?]
        }
        struct Output: Encodable {
            let levels: [Double]
            let profiles: [Result]
        }
        let profiles = [SwitchPad.horipad, .proController].map {
            Result(received: input.received($0), sent: input.sent($0))
        }
        let output = Output(levels: SwitchPad.rumbleMagnitudes, profiles: profiles)
        FileHandle.standardOutput.write(try JSONEncoder().encode(output))
    }
}
