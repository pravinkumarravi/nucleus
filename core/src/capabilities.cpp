#include "nucleus/capabilities.hpp"

#include <algorithm>
#include <stdexcept>

namespace nucleus {

void NativePluginRegistry::register_plugin(NativePlugin plugin, IpcRouter& router) {
  if (plugin.name.empty()) {
    throw std::invalid_argument("Native plugin name must not be empty.");
  }
  if (plugins_.find(plugin.name) != plugins_.end()) {
    throw std::runtime_error("Native plugin already registered: " + plugin.name);
  }
  if (plugin.register_handlers) {
    plugin.register_handlers(router);
  }
  const std::string name = plugin.name;
  plugins_.emplace(name, std::move(plugin));
}

bool NativePluginRegistry::has_plugin(const std::string& name) const {
  return plugins_.find(name) != plugins_.end();
}

std::vector<std::string> NativePluginRegistry::list_plugins() const {
  std::vector<std::string> out;
  out.reserve(plugins_.size());
  for (const auto& kv : plugins_) {
    out.push_back(kv.first);
  }
  std::sort(out.begin(), out.end());
  return out;
}

void register_core_capabilities(IpcRouter& router, CapabilityPlatformHooks hooks) {
  router.bind_capability("nucleus:alert.show", "alerts");
  router.bind_capability("nucleus:notify.show", "notifications");
  router.bind_capability("nucleus:camera.capture", "camera");

  router.handle("nucleus:alert.show", [fn = std::move(hooks.on_alert)](const std::string& payload_json) -> IpcResult {
    if (fn) return fn(payload_json);
    return IpcResult{
        true,
        "{\"buttonIndex\":0,\"label\":\"OK\",\"dismissed\":false,\"backend\":\"desktop-fallback\"}"};
  });

  router.handle("nucleus:notify.show", [fn = std::move(hooks.on_notify)](const std::string& payload_json) -> IpcResult {
    if (fn) return fn(payload_json);
    return IpcResult{
        true,
        "{\"shown\":true,\"id\":\"desktop-note\",\"channel\":\"default\",\"backend\":\"desktop-fallback\"}"};
  });

  router.handle("nucleus:camera.capture", [fn = std::move(hooks.on_camera)](const std::string& payload_json) -> IpcResult {
    if (fn) return fn(payload_json);
    return IpcResult{
        false,
        "ERR_UNAVAILABLE: Camera capture is not available on this desktop build."};
  });
}

} // namespace nucleus
