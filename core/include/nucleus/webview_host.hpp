#pragma once

#include "nucleus/runtime.hpp"

#include <string>
#include <utility>

namespace nucleus {

struct WebViewOptions {
  std::string title = "Nucleus App";
  int width = 1024;
  int height = 720;
  bool resizable = true;
  bool debug = false;
  std::string entry_url = "nucleus://app/index.html";
  std::string csp =
      "default-src 'self' nucleus: https://nucleus.app; "
      "script-src 'self' nucleus: https://nucleus.app; "
      "style-src 'self' 'unsafe-inline' nucleus: https://nucleus.app; "
      "img-src 'self' data: blob: nucleus: https://nucleus.app; "
      "font-src 'self' data: nucleus: https://nucleus.app; "
      "connect-src 'self' nucleus: https://nucleus.app";
};

struct WebViewBindCall {
  std::string channel;
  std::string payload_json = "null";
};

class WebViewHost {
public:
  WebViewHost(NucleusRuntime& runtime, WebViewOptions options);
  ~WebViewHost() = default;

  // Builds the JavaScript bridge injected into every WebView page.
  static std::string build_bridge_script();

  // Parses webview::bind JSON arguments array: ["channel", "payloadJson"] or ["channel", {...}]
  static bool parse_bind_args(const std::string& args_json, WebViewBindCall& out, std::string& error);

  // Dispatches a webview::bind call dynamically into runtime.ipc().invoke(...)
  static IpcResult dispatch_bind_call(NucleusRuntime& runtime, const std::string& args_json);

  // Resolves a subresource URL (nucleus://app/* or https://nucleus.app/*) from the mounted .nuc archive
  ProtocolResponse resolve_request(const std::string& url) const;

  // Builds an HTML response injected with strict CSP meta tag when serving entry HTML
  static std::string inject_csp_meta(const std::string& html, const std::string& csp);

  // Returns true if this binary was compiled with native webview/webview backend support.
  static bool has_native_webview() noexcept;

  // Launches the window and blocks until closed (returns 0 on clean exit).
  int run();

private:
  NucleusRuntime& runtime_;
  WebViewOptions options_;
};

} // namespace nucleus
