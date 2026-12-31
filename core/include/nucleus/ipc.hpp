#pragma once

#include <deque>
#include <functional>
#include <mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace nucleus {

struct IpcResult {
  bool ok = false;
  std::string payload; // JSON string on success, or error message on failure
};

using IpcHandler = std::function<IpcResult(const std::string& payload_json)>;

template <typename T>
class AsyncQueue {
public:
  void push(T item) {
    std::lock_guard<std::mutex> lock(mutex_);
    queue_.push_back(std::move(item));
  }

  std::vector<T> drain() {
    std::lock_guard<std::mutex> lock(mutex_);
    std::vector<T> out;
    out.reserve(queue_.size());
    while (!queue_.empty()) {
      out.push_back(std::move(queue_.front()));
      queue_.pop_front();
    }
    return out;
  }

  bool empty() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return queue_.empty();
  }

private:
  mutable std::mutex mutex_;
  std::deque<T> queue_;
};

class IpcRouter {
public:
  IpcRouter() = default;

  void handle(const std::string& channel, IpcHandler handler);
  bool remove_handler(const std::string& channel);
  bool has_handler(const std::string& channel) const;
  std::vector<std::string> channels() const;

  // Maps an IPC channel to a logical capability name (e.g. "nucleus:camera.capture" -> "camera")
  void bind_capability(const std::string& channel, const std::string& capability);

  // Capability allowlist enforcement. When enabled, only permitted channels (plus safe
  // core builtins: nucleus:ping, nucleus:version, nucleus:listChannels) may be invoked.
  void set_permissions(const std::vector<std::string>& permissions);
  void clear_permissions();
  bool is_permitted(const std::string& channel) const;

  IpcResult invoke(const std::string& channel, const std::string& payload_json) const;

private:
  bool is_permitted_locked(const std::string& channel) const;

  mutable std::mutex mutex_;
  std::unordered_map<std::string, IpcHandler> handlers_;
  std::unordered_map<std::string, std::string> channel_capabilities_;
  bool enforce_permissions_ = false;
  std::unordered_set<std::string> permissions_;
};

} // namespace nucleus
