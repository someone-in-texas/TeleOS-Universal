// Standalone development probe. No app bundle, file URL,
// persistent web data store, external navigation or device handlers.
import AppKit
import WebKit

struct Fixture: Decodable {
    let bridge: String
    let html: String?
    let observe: String
    let assets: [String: Asset]?
}

struct Asset: Decodable {
    let headers: [String: String]
    let data: Data
}

private let entries = ["teleos://teleos.comet-run/index.html",
                       "teleos://example.managed/index.html",
                       "teleos://example.cooperative/index.html"]

@MainActor
final class Site: NSObject, WKURLSchemeHandler {
    private let assets: [String: Asset]

    init(_ assets: [String: Asset]) { self.assets = assets }

    func webView(_ view: WKWebView, start task: WKURLSchemeTask) {
        let request = task.request
        guard request.httpMethod == "GET", let url = request.url,
              let asset = assets[url.absoluteString],
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: asset.headers)
        else {
            task.didFailWithError(URLError(.resourceUnavailable))
            return
        }
        task.didReceive(response)
        task.didReceive(asset.data)
        task.didFinish()
    }

    func webView(_ view: WKWebView, stop task: WKURLSchemeTask) {}
}

@MainActor
final class Probe: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private let web: WKWebView
    private let fixture: Fixture
    private let entry: String
    private var messages: [String] = []

    init(_ fixture: Fixture) {
        self.fixture = fixture
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = .all
        if let assets = fixture.assets {
            config.setURLSchemeHandler(Site(assets), forURLScheme: "teleos")
            let pages = entries.filter { assets[$0] != nil }
            guard pages.count == 1 else { exit(8) }
            entry = pages[0]
        } else {
            entry = "about:blank"
        }
        config.userContentController.addUserScript(WKUserScript(
            source: fixture.bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 640, height: 360), configuration: config)
        super.init()
        web.navigationDelegate = self
        config.userContentController.add(self, name: "consoleHost")
        if let html = fixture.html {
            web.loadHTMLString(html, baseURL: nil)
        } else if let url = URL(string: entry) {
            web.setAllMediaPlaybackSuspended(true, completionHandler: nil)
            web.load(URLRequest(url: url))
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === web, message.frameInfo.isMainFrame,
              message.name == "consoleHost", let text = message.body as? String,
              ["controllers", "home", "players:1"].contains(text), messages.count < 4 else { exit(2) }
        messages.append(text)
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let local = action.targetFrame?.isMainFrame == true && action.request.url?.absoluteString == entry
        decisionHandler(local ? .allow : .cancel)
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        guard !web.configuration.websiteDataStore.isPersistent, web.url?.absoluteString == entry else { exit(3) }
        let code = "return JSON.stringify(await (\(fixture.observe))())"
        web.callAsyncJavaScript(code, arguments: [:], in: nil, in: .page) { result in
            guard case .success(let value) = result, let trace = value as? String else { exit(4) }
            let build = Bundle(for: WKWebView.self).object(forInfoDictionaryKey: "CFBundleVersion") as? String
            let data: [String: Any] = ["trace": trace, "messages": self.messages, "build": build ?? "unknown"]
            guard let output = try? JSONSerialization.data(withJSONObject: data) else { exit(5) }
            FileHandle.standardOutput.write(output)
            exit(0)
        }
    }

    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { exit(6) }
}

@main
struct Check {
    @MainActor
    static func main() {
        var translated: Int32 = 0
        var length = MemoryLayout.size(ofValue: translated)
        if sysctlbyname("sysctl.proc_translated", &translated, &length, nil, 0) == 0, translated != 0 { exit(7) }
        let payload = FileHandle.standardInput.readDataToEndOfFile()
        guard let input = try? JSONDecoder().decode(Fixture.self, from: payload) else { exit(1) }
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let probe = Probe(input)
        withExtendedLifetime(probe) { app.run() }
    }
}
