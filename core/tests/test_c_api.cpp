#include "nucleus/nucleus_c.h"
#include "nucleus/webview_host.hpp"

#include <cassert>
#include <cstring>
#include <iostream>
#include <string>

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "Usage: test_c_api <path-to-archive.nuc>\n";
    return 1;
  }

  char err[256] = {};
  NucleusArchiveHandle* arc = nucleus_archive_open_file(argv[1], err, sizeof(err));
  assert(arc != nullptr);
  assert(nucleus_archive_version(arc) >= 1);
  assert(nucleus_archive_entry_count(arc) >= 1);
  assert(nucleus_archive_contains(arc, "index.html") == 1);
  assert(nucleus_archive_contains(arc, "../secret.txt") == 0);

  NucleusBuffer buf{};
  assert(nucleus_archive_read_entry(arc, "index.html", &buf, err, sizeof(err)) == NUCLEUS_OK);
  assert(buf.status == 200);
  assert(buf.len > 0);
  assert(buf.mime_type != nullptr && std::strstr(buf.mime_type, "text/html") != nullptr);
  nucleus_buffer_free(&buf);

  assert(nucleus_archive_read_entry(arc, "missing.js", &buf, err, sizeof(err)) == NUCLEUS_ERR_NOT_FOUND);
  assert(nucleus_protocol_resolve(arc, "index.html", "nucleus://app/", &buf) == NUCLEUS_OK);
  assert(buf.status == 200);
  nucleus_buffer_free(&buf);
  nucleus_archive_close(arc);

  // Runtime + dynamic webview bind dispatch + permission allowlist
  NucleusRuntimeHandle* rt = nucleus_runtime_create(err, sizeof(err));
  assert(rt != nullptr);
  assert(nucleus_runtime_mount_archive_file(rt, argv[1], "index.html", err, sizeof(err)) == NUCLEUS_OK);

  char out[512] = {};
  assert(nucleus_runtime_eval(
             rt,
             "__nucleus.ipc.handle('fs:read', (p) => JSON.stringify({ok:true,path:JSON.parse(p).path}));"
             "__nucleus.ipc.handle('fs:delete', () => JSON.stringify({deleted:true}));",
             "<test>",
             out,
             sizeof(out),
             err,
             sizeof(err)) == NUCLEUS_OK);

  // Dynamic webview::bind dispatch parses [channel, payloadJson]
  NucleusIpcResponse ping = nucleus_webview_dispatch_bind(rt, "[\"nucleus:ping\",\"{\\\"seq\\\":7}\"]");
  assert(ping.ok == 1);
  assert(ping.payload != nullptr && std::strstr(ping.payload, "7") != nullptr);
  nucleus_ipc_response_free(&ping);

  // Restrict permissions to fs:read only
  const char* perms[] = {"fs:read"};
  assert(nucleus_runtime_set_permissions(rt, perms, 1) == NUCLEUS_OK);

  NucleusIpcResponse allowed = nucleus_webview_dispatch_bind(rt, "[\"fs:read\",\"{\\\"path\\\":\\\"a.txt\\\"}\"]");
  assert(allowed.ok == 1);
  assert(allowed.payload != nullptr && std::strstr(allowed.payload, "a.txt") != nullptr);
  nucleus_ipc_response_free(&allowed);

  NucleusIpcResponse denied = nucleus_webview_dispatch_bind(rt, "[\"fs:delete\",\"{}\"]");
  assert(denied.ok == 0);
  assert(denied.payload != nullptr && std::strstr(denied.payload, "Permission denied") != nullptr);
  nucleus_ipc_response_free(&denied);

  // Builtin safe channel remains permitted
  NucleusIpcResponse ver = nucleus_runtime_ipc_invoke(rt, "nucleus:version", "{}");
  assert(ver.ok == 1);
  nucleus_ipc_response_free(&ver);

  // CSP meta injection check
  const std::string csp_html = nucleus::WebViewHost::inject_csp_meta(
      "<html><head><title>x</title></head><body></body></html>",
      "default-src 'self' nucleus:");
  assert(csp_html.find("Content-Security-Policy") != std::string::npos);

  nucleus_runtime_destroy(rt);
  std::cout << "PASS: test_c_api verified C ABI, dynamic bind dispatch, CSP injection, and permission allowlist\n";
  return 0;
}
