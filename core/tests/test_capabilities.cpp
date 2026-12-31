#include "nucleus/capabilities.hpp"
#include "nucleus/runtime.hpp"

#include <cassert>
#include <iostream>
#include <string>

int main() {
  nucleus::NucleusRuntime runtime;

  // Enforce only alerts & notifications (camera intentionally denied)
  runtime.ipc().set_permissions({"alerts", "notifications"});

  const auto alert_res = runtime.ipc().invoke("nucleus:alert.show", "{\"title\":\"Hi\",\"message\":\"OK\"}");
  assert(alert_res.ok);
  assert(alert_res.payload.find("desktop-fallback") != std::string::npos);

  const auto note_res = runtime.ipc().invoke("nucleus:notify.show", "{\"title\":\"Hi\",\"body\":\"Done\"}");
  assert(note_res.ok);
  assert(note_res.payload.find("\"shown\":true") != std::string::npos);

  const auto cam_denied = runtime.ipc().invoke("nucleus:camera.capture", "{}");
  assert(!cam_denied.ok);
  assert(cam_denied.payload.find("ERR_PERMISSION_DENIED") != std::string::npos);

  // Grant camera -> desktop build returns explicit ERR_UNAVAILABLE when no hook is present
  runtime.ipc().set_permissions({"camera"});
  const auto cam_unavail = runtime.ipc().invoke("nucleus:camera.capture", "{}");
  assert(!cam_unavail.ok);
  assert(cam_unavail.payload.find("ERR_UNAVAILABLE") != std::string::npos);

  // Plugin registry extensibility
  nucleus::NativePluginRegistry registry;
  registry.register_plugin(
      nucleus::NativePlugin{
          "clipboard",
          "1.0.0",
          {"clipboard:read"},
          [](nucleus::IpcRouter& router) {
            router.bind_capability("plugin:clipboard.read", "clipboard:read");
            router.handle("plugin:clipboard.read", [](const std::string&) {
              return nucleus::IpcResult{true, "{\"text\":\"nucleus\"}"};
            });
          }},
      runtime.ipc());

  assert(registry.has_plugin("clipboard"));
  const auto clip_denied = runtime.ipc().invoke("plugin:clipboard.read", "{}");
  assert(!clip_denied.ok);
  assert(clip_denied.payload.find("ERR_PERMISSION_DENIED") != std::string::npos);

  runtime.ipc().set_permissions({"clipboard:read"});
  const auto clip_ok = runtime.ipc().invoke("plugin:clipboard.read", "{}");
  assert(clip_ok.ok);
  assert(clip_ok.payload.find("nucleus") != std::string::npos);

  // Custom desktop alert hook override
  nucleus::IpcRouter hooked;
  nucleus::CapabilityPlatformHooks hooks;
  hooks.on_alert = [](const std::string&) {
    return nucleus::IpcResult{true, "{\"buttonIndex\":1,\"label\":\"Yes\",\"dismissed\":false}"};
  };
  nucleus::register_core_capabilities(hooked, std::move(hooks));
  const auto hooked_alert = hooked.invoke("nucleus:alert.show", "{}");
  assert(hooked_alert.ok);
  assert(hooked_alert.payload.find("Yes") != std::string::npos);

  std::cout << "PASS: test_capabilities verified permissions, fallbacks, ERR_UNAVAILABLE, and plugin registry\n";
  return 0;
}
