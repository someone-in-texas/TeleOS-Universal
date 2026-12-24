import Foundation

// These profiles are always personal. Never enumerate a device or
// create a driver for a rule, even if its name matches a built-in.
private struct Inputs: Decodable {
    struct Frame: Decodable {
        let profile: Int
        let id: Int
        let bytes: [UInt8]
    }
    struct Sample: Decodable {
        let profile: Int
        let buttons: [Float]
        let axes: [Float]
        let home: Bool
        let capture: Bool
    }
    let xml: [String]
    let reports: [Frame]
    let samples: [Sample]
}

private struct Profile: Encodable {
    struct Device: Encodable {
        let vendorID: Int
        let productID: Int
        let product: String
        let transport: String
        let usage: Int
    }
    struct Report: Encodable {
        let id: Int
        let bytes: Int
        let hasCapture: Bool
    }
    let id: String
    let gamepadID: String
    let driver: String
    let switchLayout: Bool
    let device: Device?
    let report: Report?

    init(_ item: ControllerProfile) {
        id = item.id
        gamepadID = item.gamepadID
        driver = item.driver.rawValue
        switchLayout = item.switchLayout
        device = item.device.map {
            Device(vendorID: $0.vendorID, productID: $0.productID, product: $0.product,
                   transport: $0.transport, usage: $0.usage)
        }
        report = item.report.map { Report(id: $0.id, bytes: $0.byteCount, hasCapture: $0.hasCapture) }
    }
}

private struct Results: Encodable {
    let profiles: [Profile?]
    let reports: [[UInt32]?]
    let samples: [[UInt32]?]
}

private func bits(_ state: PadState) -> [UInt32] {
    (state.buttons + state.axes).map { $0.bitPattern } + [state.home ? 1 : 0, state.capture ? 1 : 0]
}

@main
struct ProfileCheck {
    static func main() throws {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let inputs = try JSONDecoder().decode(Inputs.self, from: data)
        let items = inputs.xml.map { try? ControllerProfile(data: Data($0.utf8), bundled: false) }
        let results = Results(
            profiles: items.map { $0.map(Profile.init) },
            reports: inputs.reports.map { frame in
                (items[frame.profile]?.report?.decode(id: frame.id, bytes: frame.bytes)).map(bits)
            },
            samples: inputs.samples.map { sample in
                let raw = PadState(buttons: sample.buttons, axes: sample.axes, home: sample.home, capture: sample.capture)
                return items[sample.profile].map { bits($0.map(raw)) }
            })
        FileHandle.standardOutput.write(try JSONEncoder().encode(results))
    }
}
