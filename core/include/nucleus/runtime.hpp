#pragma once

#include "nucleus/ipc.hpp"
#include "nucleus/nuc_archive.hpp"
#include "nucleus/protocol.hpp"

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <unordered_map>

#include <quickjs.h>
#include <uv.h>

namespace nucleus {

struct EvalResult {
  bool ok = false;
  std::string value;
  std::string error;
};

class NucleusRuntime {
public:
  NucleusRuntime();
  ~NucleusRuntime();

  NucleusRuntime(const NucleusRuntime&) = delete;
  NucleusRuntime& operator=(const NucleusRuntime&) = delete;

  // Attaches a loaded .nuc archive for nucleus:// resolution and JS readResource calls.
  void mount_archive(std::shared_ptr<const NucArchive> archive, std::string default_entry = "index.html");

  // Access the underlying libuv event loop and IPC router.
  uv_loop_t* loop() noexcept { return &loop_; }
  IpcRouter& ipc() noexcept { return ipc_; }
  const IpcRouter& ipc() const noexcept { return ipc_; }

  // Evaluates JavaScript code inside QuickJS-ng and drains pending microtasks.
  EvalResult eval(const std::string& code, const std::string& filename = "<eval>");

  // Drains all pending QuickJS-ng microtask jobs.
  void drain_jobs();

  // Thread-safe enqueue executed on the libuv event loop thread via uv_async_t.
  void post_task(std::function<void()> task);

  // Runs the libuv event loop until idle or stop() is called.
  int run(uv_run_mode mode = UV_RUN_DEFAULT);

  // Requests clean shutdown of the event loop from any thread.
  void stop();

  // Logs captured from JS console.log for diagnostics and automated tests.
  const std::vector<std::string>& logs() const noexcept { return logs_; }

  // Resolves a nucleus:// URL against the mounted archive.
  ProtocolResponse resolve_url(const std::string& url) const;

private:
  struct TimerEntry {
    uv_timer_t handle{};
    NucleusRuntime* runtime = nullptr;
    uint64_t id = 0;
    JSValue callback = JS_UNDEFINED;
    bool closed = false;
  };

  void install_globals();
  void register_builtin_ipc();
  void close_all_timers();

  static void on_async_wakeup(uv_async_t* handle);
  static void on_timer_fire(uv_timer_t* handle);
  static void on_timer_close(uv_handle_t* handle);
  static void on_handle_close(uv_handle_t* handle);

  static JSValue js_console_log(JSContext* ctx, JSValueConst this_val, int argc, JSValueConst* argv);
  static JSValue js_set_timeout(JSContext* ctx, JSValueConst this_val, int argc, JSValueConst* argv);
  static JSValue js_clear_timeout(JSContext* ctx, JSValueConst this_val, int argc, JSValueConst* argv);
  static JSValue js_ipc_invoke(JSContext* ctx, JSValueConst this_val, int argc, JSValueConst* argv);
  static JSValue js_ipc_handle(JSContext* ctx, JSValueConst this_val, int argc, JSValueConst* argv);
  static JSValue js_read_resource(JSContext* ctx, JSValueConst this_val, int argc, JSValueConst* argv);

  uv_loop_t loop_{};
  uv_async_t async_{};
  bool loop_initialized_ = false;
  bool async_initialized_ = false;
  std::atomic<bool> stopping_{false};

  JSRuntime* js_runtime_ = nullptr;
  JSContext* js_context_ = nullptr;

  AsyncQueue<std::function<void()>> task_queue_;
  IpcRouter ipc_;
  std::shared_ptr<const NucArchive> archive_;
  std::string default_entry_ = "index.html";

  uint64_t next_timer_id_ = 1;
  std::unordered_map<uint64_t, TimerEntry*> timers_;
  std::unordered_map<std::string, JSValue> js_ipc_handlers_;
  std::vector<std::string> logs_;
};

} // namespace nucleus
