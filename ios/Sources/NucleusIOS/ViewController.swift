import UIKit
import WebKit

final class ViewController: UIViewController, WKScriptMessageHandler {
    private var webView: WKWebView!
    private var capabilities: CapabilitiesBridge!

    override func viewDidLoad() {
        super.viewDidLoad()

        capabilities = CapabilitiesBridge(presenter: self) { [weak self] id, ok, result, errorCode, error in
            var response: [String: Any] = ["id": id, "ok": ok]
            if ok {
                response["result"] = result ?? NSNull()
            } else {
                response["error"] = "\(errorCode ?? "ERR_UNAVAILABLE"): \(error ?? "Native error")"
            }
            self?.sendResponse(response)
        }

        let config = WKWebViewConfiguration()
        let contentController = WKUserContentController()
        contentController.add(self, name: "nucleus")
        config.userContentController = contentController

        if let archiveURL = Bundle.main.url(forResource: "demo-mobile", withExtension: "nuc") {
            let schemeHandler = NucleusSchemeHandler(archiveURL: archiveURL)
            config.setURLSchemeHandler(schemeHandler, forURLScheme: "nucleus")
        }

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(webView)

        if let entry = URL(string: "nucleus://app/index.html") {
            webView.load(URLRequest(url: entry))
        }
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "nucleus",
              let raw = message.body as? String,
              let data = raw.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = json["id"] as? String,
              let channel = json["channel"] as? String else {
            return
        }

        if capabilities.canHandle(channel) {
            let payload = json["payload"] as? [String: Any] ?? [:]
            capabilities.dispatch(id: id, channel: channel, payload: payload)
            return
        }

        sendResponse([
            "id": id,
            "ok": true,
            "result": [
                "platform": "ios",
                "protocol": "nucleus://",
                "channel": channel
            ]
        ])
    }

    private func sendResponse(_ response: [String: Any]) {
        guard let respData = try? JSONSerialization.data(withJSONObject: response),
              let respStr = String(data: respData, encoding: .utf8) else {
            return
        }
        let escaped = respStr
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "'", with: "\\'")
        DispatchQueue.main.async { [weak self] in
            self?.webView.evaluateJavaScript(
                "window.__NUCLEUS_MOBILE_RESOLVE__ && window.__NUCLEUS_MOBILE_RESOLVE__('\(escaped)');"
            )
        }
    }
}
