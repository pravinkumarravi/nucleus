# nucleus-core

Native C++17 runtime for Nucleus, built with CMake:

- `.nuc` binary archive reader (`NUC1`, CRC32 checksum, bounds checks, optional zlib decompression)
- `saghul/txiki.js`-patterned `QuickJS-ng` + `libuv` async runtime and thread-safe IPC queues
- `webview/webview` native desktop WebView host with `nucleus://` scheme resolution
- No Node.js dependency at runtime
