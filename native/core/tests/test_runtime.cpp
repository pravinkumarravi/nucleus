#include "nucleus/nuc_archive.hpp"
#include "nucleus/runtime.hpp"

#include <atomic>
#include <cassert>
#include <iostream>
#include <memory>
#include <string>
#include <thread>

int main(int argc, char** argv) {
  nucleus::NucleusRuntime runtime;

  // 1. Mount .nuc archive if passed and read via QuickJS-ng host binding
  if (argc >= 2) {
    auto archive = std::make_shared<nucleus::NucArchive>(nucleus::NucArchive::open_file(argv[1]));
    runtime.mount_archive(archive, "index.html");

    auto res = runtime.eval("const r = __nucleus.readResource('index.html'); r.status + ':' + r.mimeType;");
    assert(res.ok);
    assert(res.value.find("200:text/html") == 0);
  }

  // 2. QuickJS-ng evaluation + built-in IPC invoke
  auto ping = runtime.eval("__nucleus.ipc.invoke('nucleus:ping', JSON.stringify({n:42}))");
  assert(ping.ok);
  assert(ping.value.find("quickjs-ng+libuv") != std::string::npos);
  assert(ping.value.find("42") != std::string::npos);

  // 3. Register a JS IPC handler and invoke it from C++
  auto reg = runtime.eval(
      "__nucleus.ipc.handle('math:double', (raw) => String(JSON.parse(raw).x * 2));");
  assert(reg.ok);
  auto doubled = runtime.ipc().invoke("math:double", "{\"x\":21}");
  assert(doubled.ok);
  assert(doubled.payload == "42");

  // 4. Register a native C++ IPC handler and invoke it from JS
  runtime.ipc().handle("native:greet", [](const std::string& payload) {
    return nucleus::IpcResult{true, "hello:" + payload};
  });
  auto greet = runtime.eval("__nucleus.ipc.invoke('native:greet', 'nucleus')");
  assert(greet.ok);
  assert(greet.value == "hello:nucleus");

  // 5. libuv timer (setTimeout) + Promise microtask draining
  auto timer_eval = runtime.eval(
      "let fired = false; setTimeout(() => { console.log('timer-ok'); fired = true; }, 10); Promise.resolve().then(() => console.log('microtask-ok'));");
  assert(timer_eval.ok);

  // 6. Thread-safe uv_async_t queue wakeup from background worker thread
  std::atomic<bool> worker_ran{false};
  std::thread worker([&]() {
    runtime.post_task([&]() {
      worker_ran.store(true);
      runtime.eval("console.log('async-ok');");
    });
  });
  worker.join();

  // Keep a small libuv timer so async wakeup is guaranteed to drain before loop exit
  auto guard_timer = runtime.eval("setTimeout(() => { console.log('guard-ok'); }, 30);");
  assert(guard_timer.ok);

  runtime.run(UV_RUN_DEFAULT);

  assert(worker_ran.load());

  bool saw_microtask = false;
  bool saw_timer = false;
  bool saw_async = false;
  for (const auto& line : runtime.logs()) {
    if (line == "microtask-ok") saw_microtask = true;
    if (line == "timer-ok") saw_timer = true;
    if (line == "async-ok") saw_async = true;
  }
  assert(saw_microtask);
  assert(saw_timer);
  assert(saw_async);

  // 7. Missing IPC channel returns error
  auto missing = runtime.ipc().invoke("does:not:exist", "{}");
  assert(!missing.ok);

  std::cout << "PASS: test_runtime verified QuickJS-ng, libuv timers, microtasks, uv_async_t queue, .nuc read, and IPC\n";
  return 0;
}
