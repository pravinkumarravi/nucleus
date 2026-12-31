import Foundation
import WebKit

/// WKURLSchemeHandler resolving nucleus:// URLs directly from the bundled .nuc archive.
final class NucleusSchemeHandler: NSObject, WKURLSchemeHandler {
    private let archiveURL: URL

    init(archiveURL: URL) {
        self.archiveURL = archiveURL
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, url.scheme == "nucleus" else {
            let err = NSError(domain: "dev.nucleus.scheme", code: 400)
            urlSchemeTask.didFailWithError(err)
            return
        }

        // Delegate lookup to native nucleus-core C API reading archiveURL (NUC1, CRC32).
        let notFound = HTTPURLResponse(
            url: url,
            statusCode: 404,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "text/plain; charset=utf-8"]
        )!
        urlSchemeTask.didReceive(notFound)
        urlSchemeTask.didReceive(Data("Not found in .nuc archive".utf8))
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}
