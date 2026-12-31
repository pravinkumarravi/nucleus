#include "nucleus/nuc_archive.hpp"
#include "nucleus/runtime.hpp"
#include "nucleus/webview_host.hpp"

#include <cstdlib>
#include <iostream>
#include <memory>
#include <string>

namespace {

std::string get_arg(int argc, char** argv, const std::string& flag, const std::string& fallback = "") {
  for (int i = 1; i + 1 < argc; ++i) {
    if (argv[i] == flag) {
      return argv[i + 1];
    }
  }
  return fallback;
}

bool has_flag(int argc, char** argv, const std::string& flag) {
  for (int i = 1; i < argc; ++i) {
    if (argv[i] == flag) return true;
  }
  return false;
}

} // namespace

int main(int argc, char** argv) {
  try {
    const std::string archive_path = get_arg(argc, argv, "--archive");
    const std::string entry = get_arg(argc, argv, "--entry", "index.html");
    const std::string title = get_arg(argc, argv, "--title", "Nucleus App");
    const std::string eval_code = get_arg(argc, argv, "--eval");
    const std::string permissions_arg = get_arg(argc, argv, "--permissions");
    const bool headless = has_flag(argc, argv, "--headless");
    const int width = std::atoi(get_arg(argc, argv, "--width", "1024").c_str());
    const int height = std::atoi(get_arg(argc, argv, "--height", "720").c_str());

    nucleus::NucleusRuntime runtime;

    if (!permissions_arg.empty()) {
      std::vector<std::string> perms;
      size_t start = 0;
      while (start <= permissions_arg.size()) {
        const size_t comma = permissions_arg.find(',', start);
        const size_t end = comma == std::string::npos ? permissions_arg.size() : comma;
        const std::string token = permissions_arg.substr(start, end - start);
        if (!token.empty()) perms.push_back(token);
        if (comma == std::string::npos) break;
        start = comma + 1;
      }
      runtime.ipc().set_permissions(perms);
    }

    if (!archive_path.empty()) {
      auto archive = std::make_shared<nucleus::NucArchive>(nucleus::NucArchive::open_file(archive_path));
      runtime.mount_archive(archive, entry);
      std::cout << "[nucleus] Mounted archive " << archive_path
                << " (" << archive->entries().size() << " entries)\n";
    }

    if (!eval_code.empty()) {
      auto res = runtime.eval(eval_code, "<cli>");
      if (!res.ok) {
        std::cerr << "[nucleus] JS error: " << res.error << "\n";
        return 1;
      }
      if (!res.value.empty() && res.value != "undefined") {
        std::cout << res.value << "\n";
      }
      runtime.run(UV_RUN_DEFAULT);
      for (const auto& line : runtime.logs()) {
        std::cout << line << "\n";
      }
      if (headless) {
        return 0;
      }
    }

    if (headless) {
      if (!archive_path.empty()) {
        const auto resp = runtime.resolve_url("nucleus://app/" + entry);
        if (resp.status != 200) {
          std::cerr << "[nucleus] Failed to resolve nucleus://app/" << entry
                    << " (status=" << resp.status << ")\n";
          return 1;
        }
        std::cout << "[nucleus] Headless smoke OK: nucleus://app/" << entry
                  << " (" << resp.body.size() << " bytes, " << resp.mime_type << ")\n";
      }
      const auto ping = runtime.ipc().invoke("nucleus:ping", "{\"source\":\"smoke\"}");
      if (!ping.ok) {
        std::cerr << "[nucleus] IPC ping failed: " << ping.payload << "\n";
        return 1;
      }
      std::cout << "[nucleus] IPC OK: " << ping.payload << "\n";
      runtime.run(UV_RUN_NOWAIT);
      return 0;
    }

    nucleus::WebViewOptions opts;
    opts.title = title;
    opts.width = width > 0 ? width : 1024;
    opts.height = height > 0 ? height : 720;
    opts.entry_url = "nucleus://app/" + entry;

    nucleus::WebViewHost host(runtime, opts);
    return host.run();
  } catch (const std::exception& err) {
    std::cerr << "[nucleus] Fatal error: " << err.what() << "\n";
    return 1;
  }
}
