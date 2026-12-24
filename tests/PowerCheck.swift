import Foundation

private struct Step: Decodable {
    struct Source: Decodable {
        let type: String
        let current: Int?
        let maximum: Int?
        let charging: Bool?

        var source: HostPower.Source {
            switch type {
            case "internal":
                return .internalBattery(current: current, maximum: maximum, charging: charging!)
            case "ups":
                return .ups
            default:
                precondition(type == "unavailable")
                return .unavailable
            }
        }
    }

    let external: Bool?
    let sources: [Source]
    let active: Bool
}

private struct Reading: Encodable {
    let kind: String
    let percent: Int?
    let charging: Bool?
    let severity: String
    let warning: Int?

    init(_ power: HostPower, warning: Int?) {
        switch power {
        case .unknown: kind = "unknown"
        case .desktop: kind = "desktop"
        case .battery: kind = "battery"
        case .external: kind = "external"
        }
        if case .external(_, let active) = power { charging = active }
        else { charging = nil }
        percent = power.percent
        severity = String(describing: power.severity)
        self.warning = warning
    }
}

@main
struct PowerCheck {
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let steps = try JSONDecoder().decode([Step].self, from: data)
        var warnings = HostPowerWarnings()
        let readings = steps.map { step in
            let power = HostPower(onExternalPower: step.external, sources: step.sources.map(\.source))
            warnings.update(power)
            return Reading(power, warning: step.active ? warnings.nextWarning() : nil)
        }
        let pads: [[Int]] = (0...255).map { value in
            guard let pad = PadBattery(switchStatus: UInt8(value)),
                  case .bars(let bars) = pad.level else { return [] }
            let status: Int
            switch pad.state {
            case .unknown: status = 0
            case .discharging: status = 1
            case .charging: status = 3
            case .full: status = 4
            }
            return [bars, status, pad.needsCharge ? 1 : 0]
        }
        struct Result: Encodable {
            let readings: [Reading]
            let pads: [[Int]]
        }
        let output = Result(readings: readings, pads: pads)
        FileHandle.standardOutput.write(try JSONEncoder().encode(output))
    }
}
