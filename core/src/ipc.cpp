#include "nucleus/ipc.hpp"

#include <algorithm>
#include <stdexcept>

namespace nucleus {
namespace {

bool is_core_builtin(const std::string& channel) {
  return channel == "nucleus:ping" ||
         channel == "nucleus:version" ||
         channel == "nucleus:listChannels";
}

bool match_permission(const std::string& pattern, const std::string& channel) {
  if (pattern == "*" || pattern == channel) return true;
  // Prefix wildcard support, e.g. "fs:*" matches "fs:read"
  if (pattern.size() >= 2 && pattern.back() == '*') {
    const std::string prefix = pattern.substr(0, pattern.size() - 1);
    return channel.rfind(prefix, 0) == 0;
  }
  return false;
}

} // namespace

void IpcRouter::handle(const std::string& channel, IpcHandler handler) {
  std::lock_guard<std::mutex> lock(mutex_);
  handlers_[channel] = std::move(handler);
}

bool IpcRouter::remove_handler(const std::string& channel) {
  std::lock_guard<std::mutex> lock(mutex_);
  return handlers_.erase(channel) > 0;
}

bool IpcRouter::has_handler(const std::string& channel) const {
  std::lock_guard<std::mutex> lock(mutex_);
  return handlers_.find(channel) != handlers_.end();
}

std::vector<std::string> IpcRouter::channels() const {
  std::lock_guard<std::mutex> lock(mutex_);
  std::vector<std::string> out;
  out.reserve(handlers_.size());
  for (const auto& kv : handlers_) {
    out.push_back(kv.first);
  }
  std::sort(out.begin(), out.end());
  return out;
}

void IpcRouter::bind_capability(const std::string& channel, const std::string& capability) {
  std::lock_guard<std::mutex> lock(mutex_);
  channel_capabilities_[channel] = capability;
}

void IpcRouter::set_permissions(const std::vector<std::string>& permissions) {
  std::lock_guard<std::mutex> lock(mutex_);
  enforce_permissions_ = true;
  permissions_.clear();
  for (const auto& perm : permissions) {
    if (!perm.empty()) permissions_.insert(perm);
  }
}

void IpcRouter::clear_permissions() {
  std::lock_guard<std::mutex> lock(mutex_);
  enforce_permissions_ = false;
  permissions_.clear();
}

bool IpcRouter::is_permitted_locked(const std::string& channel) const {
  if (!enforce_permissions_ || is_core_builtin(channel)) return true;
  const auto cap_it = channel_capabilities_.find(channel);
  const std::string* capability = cap_it != channel_capabilities_.end() ? &cap_it->second : nullptr;
  for (const auto& pattern : permissions_) {
    if (match_permission(pattern, channel)) return true;
    if (capability && match_permission(pattern, *capability)) return true;
  }
  return false;
}

bool IpcRouter::is_permitted(const std::string& channel) const {
  std::lock_guard<std::mutex> lock(mutex_);
  return is_permitted_locked(channel);
}

IpcResult IpcRouter::invoke(const std::string& channel, const std::string& payload_json) const {
  IpcHandler handler;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!is_permitted_locked(channel)) {
      return IpcResult{false, "ERR_PERMISSION_DENIED: Permission denied for IPC channel: " + channel};
    }

    auto it = handlers_.find(channel);
    if (it == handlers_.end()) {
      return IpcResult{false, "No IPC handler registered for channel: " + channel};
    }
    handler = it->second;
  }

  try {
    return handler(payload_json);
  } catch (const std::exception& err) {
    return IpcResult{false, err.what()};
  } catch (...) {
    return IpcResult{false, "Unknown native error in IPC handler: " + channel};
  }
}

} // namespace nucleus
