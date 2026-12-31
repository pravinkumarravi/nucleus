#pragma once

#include "nucleus/ipc.hpp"

#include <functional>
#include <string>
#include <unordered_map>
#include <vector>

namespace nucleus {

struct CapabilityPlatformHooks {
  // Optional OS-specific implementations. When unset, safe deterministic fallbacks are used.
  std::function<IpcResult(const std::string& payload_json)> on_alert;
  std::function<IpcResult(const std::string& payload_json)> on_notify;
  std::function<IpcResult(const std::string& payload_json)> on_camera;
};

struct NativePlugin {
  std::string name;
  std::string version;
  std::vector<std::string> required_permissions;
  std::function<void(IpcRouter& router)> register_handlers;
};

class NativePluginRegistry {
public:
  void register_plugin(NativePlugin plugin, IpcRouter& router);
  bool has_plugin(const std::string& name) const;
  std::vector<std::string> list_plugins() const;

private:
  std::unordered_map<std::string, NativePlugin> plugins_;
};

// Registers nucleus:alert.show, nucleus:notify.show, and nucleus:camera.capture
// with capability permission mappings (alerts, notifications, camera).
void register_core_capabilities(IpcRouter& router, CapabilityPlatformHooks hooks = {});

} // namespace nucleus
