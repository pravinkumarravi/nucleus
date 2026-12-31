#include "nucleus/runtime.hpp"
#include "nucleus/capabilities.hpp"

#include <cstring>
#include <sstream>
#include <stdexcept>

namespace nucleus {
namespace {

NucleusRuntime* get_runtime(JSContext* ctx) {
  return static_cast<NucleusRuntime*>(JS_GetContextOpaque(ctx));
}

std::string js_value_to_string(JSContext* ctx, JSValueConst val) {
  size_t len = 0;
  const char* cstr = JS_ToCStringLen(ctx, &len, val);
  if (!cstr) return "";
  std::string out(cstr, len);
  JS_FreeCString(ctx, cstr);
  return out;
}

std::string json_escape(const std::string& input) {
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

} // namespace

NucleusRuntime::NucleusRuntime() {
  if (uv_loop_init(&loop_) != 0) {
    throw std::runtime_error("Failed to initialize libuv event loop.");
  }
  loop_initialized_ = true;

  if (uv_async_init(&loop_, &async_, &NucleusRuntime::on_async_wakeup) != 0) {
    uv_loop_close(&loop_);
    loop_initialized_ = false;
    throw std::runtime_error("Failed to initialize libuv async handle.");
  }
  async_.data = this;
  async_initialized_ = true;
  uv_unref(reinterpret_cast<uv_handle_t*>(&async_));

  js_runtime_ = JS_NewRuntime();
  if (!js_runtime_) {
    stop();
    throw std::runtime_error("Failed to create QuickJS-ng runtime.");
  }

  js_context_ = JS_NewContext(js_runtime_);
  if (!js_context_) {
    JS_FreeRuntime(js_runtime_);
    js_runtime_ = nullptr;
    stop();
    throw std::runtime_error("Failed to create QuickJS-ng context.");
  }

  JS_SetContextOpaque(js_context_, this);
  register_builtin_ipc();
  register_core_capabilities(ipc_);
  install_globals();
}

NucleusRuntime::~NucleusRuntime() {
  stopping_.store(true);

  close_all_timers();

  if (js_context_) {
    for (auto& kv : js_ipc_handlers_) {
      JS_FreeValue(js_context_, kv.second);
    }
    js_ipc_handlers_.clear();
  }

  if (async_initialized_ && !uv_is_closing(reinterpret_cast<uv_handle_t*>(&async_))) {
    uv_close(reinterpret_cast<uv_handle_t*>(&async_), &NucleusRuntime::on_handle_close);
  }

  if (loop_initialized_) {
    // Walk and close any remaining libuv handles cleanly (txiki.js shutdown pattern)
    uv_walk(
        &loop_,
        [](uv_handle_t* handle, void*) {
          if (!uv_is_closing(handle)) {
            uv_close(handle, nullptr);
          }
        },
        nullptr);
    uv_run(&loop_, UV_RUN_DEFAULT);
    uv_loop_close(&loop_);
    loop_initialized_ = false;
    async_initialized_ = false;
  }

  if (js_context_) {
    JS_FreeContext(js_context_);
    js_context_ = nullptr;
  }
  if (js_runtime_) {
    JS_FreeRuntime(js_runtime_);
    js_runtime_ = nullptr;
  }
}

void NucleusRuntime::mount_archive(std::shared_ptr<const NucArchive> archive, std::string default_entry) {
  archive_ = std::move(archive);
  default_entry_ = std::move(default_entry);
}

ProtocolResponse NucleusRuntime::resolve_url(const std::string& url) const {
  if (!archive_) {
    ProtocolResponse res;
    res.status = 503;
    const std::string msg = "No .nuc archive is mounted.";
    res.body.assign(msg.begin(), msg.end());
    return res;
  }
  ProtocolResolver resolver(*archive_, default_entry_);
  return resolver.resolve(url);
}

void NucleusRuntime::register_builtin_ipc() {
  ipc_.handle("nucleus:ping", [](const std::string& payload_json) {
    return IpcResult{
        true,
        std::string("{\"ok\":true,\"runtime\":\"nucleus-core\",\"engine\":\"quickjs-ng+libuv\",\"echo\":") +
            (payload_json.empty() ? "null" : payload_json) + "}"};
  });

  ipc_.handle("nucleus:version", [](const std::string&) {
    return IpcResult{
        true,
        "{\"framework\":\"nucleus\",\"version\":\"0.1.0\",\"engine\":\"quickjs-ng\",\"loop\":\"libuv\",\"pattern\":\"txiki.js\"}"};
  });

  ipc_.handle("nucleus:listChannels", [this](const std::string&) {
    const auto chans = ipc_.channels();
    std::ostringstream oss;
    oss << "[";
    for (size_t i = 0; i < chans.size(); ++i) {
      if (i > 0) oss << ",";
      oss << "\"" << json_escape(chans[i]) << "\"";
    }
    oss << "]";
    return IpcResult{true, oss.str()};
  });
}

void NucleusRuntime::install_globals() {
  JSValue global = JS_GetGlobalObject(js_context_);

  // console.log
  JSValue console_obj = JS_NewObject(js_context_);
  JS_SetPropertyStr(
      js_context_, console_obj, "log", JS_NewCFunction(js_context_, &NucleusRuntime::js_console_log, "log", 1));
  JS_SetPropertyStr(js_context_, global, "console", console_obj);

  // Timers backed by libuv uv_timer_t
  JS_SetPropertyStr(
      js_context_, global, "setTimeout", JS_NewCFunction(js_context_, &NucleusRuntime::js_set_timeout, "setTimeout", 2));
  JS_SetPropertyStr(
      js_context_, global, "clearTimeout", JS_NewCFunction(js_context_, &NucleusRuntime::js_clear_timeout, "clearTimeout", 1));

  // globalThis.__nucleus bridge
  JSValue nucleus_obj = JS_NewObject(js_context_);
  JSValue ipc_obj = JS_NewObject(js_context_);
  JS_SetPropertyStr(
      js_context_, ipc_obj, "invoke", JS_NewCFunction(js_context_, &NucleusRuntime::js_ipc_invoke, "invoke", 2));
  JS_SetPropertyStr(
      js_context_, ipc_obj, "handle", JS_NewCFunction(js_context_, &NucleusRuntime::js_ipc_handle, "handle", 2));
  JS_SetPropertyStr(js_context_, nucleus_obj, "ipc", ipc_obj);
  JS_SetPropertyStr(
      js_context_,
      nucleus_obj,
      "readResource",
      JS_NewCFunction(js_context_, &NucleusRuntime::js_read_resource, "readResource", 1));
  JS_SetPropertyStr(js_context_, nucleus_obj, "protocol", JS_NewString(js_context_, "nucleus://"));
  JS_SetPropertyStr(js_context_, global, "__nucleus", nucleus_obj);

  JS_FreeValue(js_context_, global);
}

EvalResult NucleusRuntime::eval(const std::string& code, const std::string& filename) {
  EvalResult out;
  JSValue val = JS_Eval(js_context_, code.c_str(), code.size(), filename.c_str(), JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(val)) {
    JSValue exc = JS_GetException(js_context_);
    out.ok = false;
    out.error = js_value_to_string(js_context_, exc);
    JS_FreeValue(js_context_, exc);
  } else {
    out.ok = true;
    out.value = js_value_to_string(js_context_, val);
  }
  JS_FreeValue(js_context_, val);
  drain_jobs();
  return out;
}

void NucleusRuntime::drain_jobs() {
  JSContext* ctx = nullptr;
  int err = 0;
  while ((err = JS_ExecutePendingJob(js_runtime_, &ctx)) > 0) {
    // Keep draining microtasks
  }
  if (err < 0 && ctx) {
    JSValue exc = JS_GetException(ctx);
    logs_.push_back(std::string("[unhandled-job-error] ") + js_value_to_string(ctx, exc));
    JS_FreeValue(ctx, exc);
  }
}

void NucleusRuntime::post_task(std::function<void()> task) {
  task_queue_.push(std::move(task));
  if (async_initialized_ && !stopping_.load()) {
    uv_async_send(&async_);
  }
}

int NucleusRuntime::run(uv_run_mode mode) {
  drain_jobs();
  return uv_run(&loop_, mode);
}

void NucleusRuntime::stop() {
  stopping_.store(true);
  close_all_timers();
  if (loop_initialized_) {
    uv_stop(&loop_);
  }
  if (async_initialized_) {
    uv_async_send(&async_);
  }
}

void NucleusRuntime::close_all_timers() {
  for (auto& kv : timers_) {
    TimerEntry* entry = kv.second;
    if (entry && !entry->closed) {
      entry->closed = true;
      uv_timer_stop(&entry->handle);
      if (!uv_is_closing(reinterpret_cast<uv_handle_t*>(&entry->handle))) {
        uv_close(reinterpret_cast<uv_handle_t*>(&entry->handle), &NucleusRuntime::on_timer_close);
      }
    }
  }
  timers_.clear();
}

void NucleusRuntime::on_async_wakeup(uv_async_t* handle) {
  auto* self = static_cast<NucleusRuntime*>(handle->data);
  if (!self) return;

  auto tasks = self->task_queue_.drain();
  for (auto& task : tasks) {
    if (task) task();
  }
  self->drain_jobs();

  if (self->stopping_.load()) {
    self->close_all_timers();
    uv_stop(&self->loop_);
  }
}

void NucleusRuntime::on_timer_fire(uv_timer_t* handle) {
  auto* entry = static_cast<TimerEntry*>(handle->data);
  if (!entry || !entry->runtime || entry->closed) return;

  NucleusRuntime* rt = entry->runtime;
  rt->timers_.erase(entry->id);
  entry->closed = true;

  JSValue cb = entry->callback;
  entry->callback = JS_UNDEFINED;

  JSValue global = JS_GetGlobalObject(rt->js_context_);
  JSValue ret = JS_Call(rt->js_context_, cb, global, 0, nullptr);
  if (JS_IsException(ret)) {
    JSValue exc = JS_GetException(rt->js_context_);
    rt->logs_.push_back(std::string("[timer-error] ") + js_value_to_string(rt->js_context_, exc));
    JS_FreeValue(rt->js_context_, exc);
  }
  JS_FreeValue(rt->js_context_, ret);
  JS_FreeValue(rt->js_context_, global);
  JS_FreeValue(rt->js_context_, cb);

  rt->drain_jobs();
  uv_close(reinterpret_cast<uv_handle_t*>(handle), &NucleusRuntime::on_timer_close);
}

void NucleusRuntime::on_timer_close(uv_handle_t* handle) {
  auto* entry = static_cast<TimerEntry*>(handle->data);
  if (!entry) return;
  if (entry->runtime && entry->runtime->js_context_ && !JS_IsUndefined(entry->callback)) {
    JS_FreeValue(entry->runtime->js_context_, entry->callback);
    entry->callback = JS_UNDEFINED;
  }
  delete entry;
}

void NucleusRuntime::on_handle_close(uv_handle_t*) {}

JSValue NucleusRuntime::js_console_log(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  NucleusRuntime* rt = get_runtime(ctx);
  std::ostringstream oss;
  for (int i = 0; i < argc; ++i) {
    if (i > 0) oss << ' ';
    oss << js_value_to_string(ctx, argv[i]);
  }
  if (rt) rt->logs_.push_back(oss.str());
  return JS_UNDEFINED;
}

JSValue NucleusRuntime::js_set_timeout(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  NucleusRuntime* rt = get_runtime(ctx);
  if (!rt || argc < 1 || !JS_IsFunction(ctx, argv[0])) {
    return JS_ThrowTypeError(ctx, "setTimeout expects a callback function.");
  }

  int64_t delay_ms = 0;
  if (argc >= 2) {
    if (JS_ToInt64(ctx, &delay_ms, argv[1]) != 0 || delay_ms < 0) {
      delay_ms = 0;
    }
  }

  auto* entry = new TimerEntry();
  entry->runtime = rt;
  entry->id = rt->next_timer_id_++;
  entry->callback = JS_DupValue(ctx, argv[0]);
  entry->handle.data = entry;

  if (uv_timer_init(&rt->loop_, &entry->handle) != 0) {
    JS_FreeValue(ctx, entry->callback);
    delete entry;
    return JS_ThrowInternalError(ctx, "Failed to initialize libuv timer.");
  }

  rt->timers_[entry->id] = entry;
  uv_timer_start(&entry->handle, &NucleusRuntime::on_timer_fire, static_cast<uint64_t>(delay_ms), 0);
  return JS_NewInt64(ctx, static_cast<int64_t>(entry->id));
}

JSValue NucleusRuntime::js_clear_timeout(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  NucleusRuntime* rt = get_runtime(ctx);
  if (!rt || argc < 1) return JS_UNDEFINED;

  int64_t id = 0;
  if (JS_ToInt64(ctx, &id, argv[0]) != 0 || id <= 0) return JS_UNDEFINED;

  auto it = rt->timers_.find(static_cast<uint64_t>(id));
  if (it != rt->timers_.end()) {
    TimerEntry* entry = it->second;
    rt->timers_.erase(it);
    if (!entry->closed) {
      entry->closed = true;
      uv_timer_stop(&entry->handle);
      uv_close(reinterpret_cast<uv_handle_t*>(&entry->handle), &NucleusRuntime::on_timer_close);
    }
  }
  return JS_UNDEFINED;
}

JSValue NucleusRuntime::js_ipc_invoke(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  NucleusRuntime* rt = get_runtime(ctx);
  if (!rt || argc < 1) {
    return JS_ThrowTypeError(ctx, "__nucleus.ipc.invoke requires a channel name.");
  }

  const std::string channel = js_value_to_string(ctx, argv[0]);
  const std::string payload_json = argc >= 2 ? js_value_to_string(ctx, argv[1]) : "null";

  const IpcResult res = rt->ipc_.invoke(channel, payload_json);
  if (!res.ok) {
    return JS_ThrowInternalError(ctx, "%s", res.payload.c_str());
  }
  return JS_NewStringLen(ctx, res.payload.data(), res.payload.size());
}

JSValue NucleusRuntime::js_ipc_handle(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  NucleusRuntime* rt = get_runtime(ctx);
  if (!rt || argc < 2 || !JS_IsFunction(ctx, argv[1])) {
    return JS_ThrowTypeError(ctx, "__nucleus.ipc.handle requires (channel, fn).");
  }

  const std::string channel = js_value_to_string(ctx, argv[0]);
  auto prev = rt->js_ipc_handlers_.find(channel);
  if (prev != rt->js_ipc_handlers_.end()) {
    JS_FreeValue(ctx, prev->second);
    rt->js_ipc_handlers_.erase(prev);
  }
  JSValue fn = JS_DupValue(ctx, argv[1]);
  rt->js_ipc_handlers_[channel] = fn;

  rt->ipc_.handle(channel, [rt, channel](const std::string& payload_json) -> IpcResult {
    auto it = rt->js_ipc_handlers_.find(channel);
    if (it == rt->js_ipc_handlers_.end()) {
      return IpcResult{false, "JS IPC handler removed: " + channel};
    }
    JSValue arg = JS_NewStringLen(rt->js_context_, payload_json.data(), payload_json.size());
    JSValue global = JS_GetGlobalObject(rt->js_context_);
    JSValue ret = JS_Call(rt->js_context_, it->second, global, 1, &arg);
    JS_FreeValue(rt->js_context_, global);
    JS_FreeValue(rt->js_context_, arg);

    if (JS_IsException(ret)) {
      JSValue exc = JS_GetException(rt->js_context_);
      const std::string err = js_value_to_string(rt->js_context_, exc);
      JS_FreeValue(rt->js_context_, exc);
      JS_FreeValue(rt->js_context_, ret);
      return IpcResult{false, err};
    }

    const std::string result = js_value_to_string(rt->js_context_, ret);
    JS_FreeValue(rt->js_context_, ret);
    return IpcResult{true, result};
  });

  return JS_UNDEFINED;
}

JSValue NucleusRuntime::js_read_resource(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  NucleusRuntime* rt = get_runtime(ctx);
  if (!rt || argc < 1) {
    return JS_ThrowTypeError(ctx, "__nucleus.readResource requires a URL or path.");
  }

  std::string target = js_value_to_string(ctx, argv[0]);
  if (target.rfind("nucleus://", 0) != 0) {
    target = "nucleus://app/" + target;
  }

  ProtocolResponse res = rt->resolve_url(target);
  if (res.status != 200) {
    return JS_ThrowInternalError(ctx, "Resource error %d for %s", res.status, target.c_str());
  }

  JSValue obj = JS_NewObject(ctx);
  JS_SetPropertyStr(ctx, obj, "status", JS_NewInt32(ctx, res.status));
  JS_SetPropertyStr(ctx, obj, "mimeType", JS_NewString(ctx, res.mime_type.c_str()));
  JS_SetPropertyStr(
      ctx,
      obj,
      "body",
      JS_NewStringLen(ctx, reinterpret_cast<const char*>(res.body.data()), res.body.size()));
  return obj;
}

} // namespace nucleus
