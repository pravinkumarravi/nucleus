#include "nucleus/webview_host.hpp"

#include <cctype>
#include <cstring>
#include <iostream>
#include <sstream>

#if defined(NUCLEUS_ENABLE_WEBVIEW) && NUCLEUS_ENABLE_WEBVIEW
#include "webview/webview.h"
#endif

namespace nucleus {
namespace {

void skip_ws(const std::string& s, size_t& i) {
  while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) {
    ++i;
  }
}

bool parse_json_string(const std::string& s, size_t& i, std::string& out, std::string& error) {
  skip_ws(s, i);
  if (i >= s.size() || s[i] != '"') {
    error = "Expected JSON string";
    return false;
  }
  ++i;
  out.clear();
  while (i < s.size()) {
    char ch = s[i++];
    if (ch == '"') {
      return true;
    }
    if (ch == '\\') {
      if (i >= s.size()) {
        error = "Unterminated escape sequence in JSON string";
        return false;
      }
      char esc = s[i++];
      switch (esc) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        default: out.push_back(esc); break;
      }
    } else {
      out.push_back(ch);
    }
  }
  error = "Unterminated JSON string";
  return false;
}

bool extract_json_value_raw(const std::string& s, size_t& i, std::string& out, std::string& error) {
  skip_ws(s, i);
  if (i >= s.size()) {
    error = "Unexpected end of JSON array";
    return false;
  }
  const size_t start = i;
  char first = s[i];
  if (first == '"') {
    std::string dummy;
    if (!parse_json_string(s, i, dummy, error)) return false;
    out = s.substr(start, i - start);
    return true;
  }
  if (first == '{' || first == '[') {
    char open = first;
    char close = (open == '{') ? '}' : ']';
    int depth = 0;
    bool in_str = false;
    while (i < s.size()) {
      char c = s[i++];
      if (in_str) {
        if (c == '\\' && i < s.size()) {
          ++i;
        } else if (c == '"') {
          in_str = false;
        }
      } else {
        if (c == '"') in_str = true;
        else if (c == open) ++depth;
        else if (c == close) {
          --depth;
          if (depth == 0) {
            out = s.substr(start, i - start);
            return true;
          }
        }
      }
    }
    error = "Unterminated JSON container";
    return false;
  }
  while (i < s.size() && s[i] != ',' && s[i] != ']' && !std::isspace(static_cast<unsigned char>(s[i]))) {
    ++i;
  }
  if (i == start) {
    error = "Empty JSON value";
    return false;
  }
  out = s.substr(start, i - start);
  return true;
}

#if defined(NUCLEUS_ENABLE_WEBVIEW) && NUCLEUS_ENABLE_WEBVIEW
std::string json_escape_str(const std::string& input) {
  std::string out;
  out.reserve(input.size() + 2);
  for (char ch : input) {
    switch (ch) {
      case '\\': out += "\\\\"; break;
      case '"': out += "\\\""; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default: out.push_back(ch); break;
    }
  }
  return out;
}
#endif

std::string escape_html_attr(const std::string& input) {
  std::string out;
  out.reserve(input.size());
  for (char ch : input) {
    if (ch == '"') out += "&quot;";
    else if (ch == '<') out += "&lt;";
    else if (ch == '>') out += "&gt;";
    else out.push_back(ch);
  }
  return out;
}

} // namespace

WebViewHost::WebViewHost(NucleusRuntime& runtime, WebViewOptions options)
    : runtime_(runtime), options_(std::move(options)) {}

bool WebViewHost::has_native_webview() noexcept {
#if defined(NUCLEUS_ENABLE_WEBVIEW) && NUCLEUS_ENABLE_WEBVIEW
  return true;
#else
  return false;
#endif
}

std::string WebViewHost::build_bridge_script() {
  return R"JS(
(() => {
  if (window.__NUCLEUS_BRIDGE__) return;
  window.__NUCLEUS_BRIDGE__ = {
    protocol: "nucleus://",
    platform: "desktop",
    invoke(channel, payloadJson) {
      if (typeof window.__nucleus_native_ipc === "function") {
        const body = typeof payloadJson === "string" ? payloadJson : JSON.stringify(payloadJson ?? null);
        return window.__nucleus_native_ipc(String(channel), body);
      }
      return Promise.reject(new Error("Native Nucleus IPC bridge is not attached."));
    }
  };
})();
)JS";
}

bool WebViewHost::parse_bind_args(const std::string& args_json, WebViewBindCall& out, std::string& error) {
  size_t i = 0;
  skip_ws(args_json, i);
  if (i >= args_json.size() || args_json[i] != '[') {
    error = "Expected JSON array for bind arguments";
    return false;
  }
  ++i;
  if (!parse_json_string(args_json, i, out.channel, error)) {
    return false;
  }
  if (out.channel.empty()) {
    error = "IPC channel must not be empty";
    return false;
  }

  skip_ws(args_json, i);
  if (i < args_json.size() && args_json[i] == ',') {
    ++i;
    skip_ws(args_json, i);
    if (i < args_json.size() && args_json[i] == '"') {
      // Second arg is a JSON-encoded string (e.g. ["nucleus:ping", "{\"x\":1}"])
      std::string decoded;
      if (!parse_json_string(args_json, i, decoded, error)) {
        return false;
      }
      out.payload_json = decoded.empty() ? "null" : std::move(decoded);
    } else {
      // Second arg is already a JSON value (e.g. ["nucleus:ping", {"x":1}])
      if (!extract_json_value_raw(args_json, i, out.payload_json, error)) {
        return false;
      }
    }
  } else {
    out.payload_json = "null";
  }

  skip_ws(args_json, i);
  if (i >= args_json.size() || args_json[i] != ']') {
    error = "Expected closing ']' for bind arguments";
    return false;
  }
  return true;
}

IpcResult WebViewHost::dispatch_bind_call(NucleusRuntime& runtime, const std::string& args_json) {
  WebViewBindCall call;
  std::string err;
  if (!parse_bind_args(args_json, call, err)) {
    return IpcResult{false, "Malformed IPC bind call: " + err};
  }
  return runtime.ipc().invoke(call.channel, call.payload_json);
}

ProtocolResponse WebViewHost::resolve_request(const std::string& url) const {
  // Accept both nucleus://app/* and virtual secure origin https://nucleus.app/*
  constexpr const char* kVirtualOrigin = "https://nucleus.app/";
  if (url.rfind(kVirtualOrigin, 0) == 0) {
    return runtime_.resolve_url(std::string("nucleus://app/") + url.substr(std::strlen(kVirtualOrigin)));
  }
  return runtime_.resolve_url(url);
}

std::string WebViewHost::inject_csp_meta(const std::string& html, const std::string& csp) {
  const std::string meta =
      "<meta http-equiv=\"Content-Security-Policy\" content=\"" + escape_html_attr(csp) + "\">";
  const size_t head_pos = html.find("<head>");
  if (head_pos != std::string::npos) {
    std::string out = html;
    out.insert(head_pos + 6, meta);
    return out;
  }
  return meta + html;
}

int WebViewHost::run() {
#if defined(NUCLEUS_ENABLE_WEBVIEW) && NUCLEUS_ENABLE_WEBVIEW
  webview::webview w(options_.debug, nullptr);
  w.set_title(options_.title);
  w.set_size(options_.width, options_.height, options_.resizable ? WEBVIEW_HINT_NONE : WEBVIEW_HINT_FIXED);
  w.init(build_bridge_script());

  w.bind("__nucleus_native_ipc", [this](const std::string& req) -> std::string {
    const IpcResult res = dispatch_bind_call(runtime_, req);
    return res.ok ? res.payload : std::string("{\"error\":\"") + json_escape_str(res.payload) + "\"}";
  });

  // Expose synchronous subresource loader for JS shims when custom URI scheme
  // hooks aren't registered by the underlying OS WebView wrapper.
  w.bind("__nucleus_load_asset", [this](const std::string& req) -> std::string {
    WebViewBindCall call;
    std::string err;
    if (!parse_bind_args(req, call, err)) {
      return "{\"status\":400,\"error\":\"" + json_escape_str(err) + "\"}";
    }
    const ProtocolResponse resp = resolve_request(call.channel);
    const std::string body(resp.body.begin(), resp.body.end());
    return "{\"status\":" + std::to_string(resp.status) +
           ",\"mimeType\":\"" + json_escape_str(resp.mime_type) +
           "\",\"body\":\"" + json_escape_str(body) + "\"}";
  });

  const ProtocolResponse entry = resolve_request(options_.entry_url);
  if (entry.status != 200) {
    std::cerr << "Failed to resolve entry URL " << options_.entry_url
              << " (status " << entry.status << ")\n";
    return 1;
  }

  const std::string raw_html(entry.body.begin(), entry.body.end());
  w.set_html(inject_csp_meta(raw_html, options_.csp));
  w.run();
  runtime_.stop();
  return 0;
#else
  const ProtocolResponse entry = resolve_request(options_.entry_url);
  if (entry.status != 200) {
    std::cerr << "Failed to resolve entry URL " << options_.entry_url
              << " (status " << entry.status << ")\n";
    return 1;
  }
  std::cout << "[nucleus-core] Headless host verified " << options_.entry_url
            << " (" << entry.body.size() << " bytes, " << entry.mime_type << ")\n";
  return 0;
#endif
}

} // namespace nucleus
