# Nucleus

A lightweight, cross-platform, framework-agnostic application framework inspired by Electron JS:

- **JS Runtime & Async Engine:** `saghul/txiki.js` architecture (`QuickJS-ng v0.19.0` + `libuv v1.53.0`) — no `qjsuv`, no Node.js in shipped runtimes.
- **Desktop WebView:** `webview/webview v0.12.0` (C++14+/WebView2 on Windows, WebKitGTK on Linux, WKWebView on macOS), auto-detected in CMake (`NUCLEUS_ENABLE_WEBVIEW=AUTO`).
- **UI Framework:** Framework-agnostic — works with SolidJS, React, Vue/Quasar, Svelte, or vanilla builds via configurable `outDir`.
- **Custom Binary Archive (`.nuc`):**
  - `NUC1 v1`: header, sorted index table, per-entry MIME type, optional deflate compression, whole-archive & per-entry CRC32, path-traversal and zip-bomb guards.
  - `NUC2 v2`: optional SHA-256 manifest digest + Ed25519 supply-chain signature verification.
  - Served over `nucleus://` / virtual secure origin (`https://nucleus.app/`).
- **Native Capabilities & Plugin Registry (`@nucleus/sdk`):** Unified `nucleus.alert.show`, `nucleus.notify.show`, `nucleus.camera.capture`, and extensible `nucleus.plugins` registry with permission allowlists, timeouts, and `AbortSignal` cancellation.
- **C ABI (`native/core/include/nucleus/nucleus_c.h`):** RAII-backed C ABI shared across Desktop, Android JNI, and iOS Swift.

## Repository Layout

- `packages/cli` — `@nucleus/cli` (`nucleus init`, `dev`, `build`, `pack`, `.nuc` v1/v2 packer, starter templates: `vanilla`, `solid`, `react`, `vue`, `quasar`)
- `packages/sdk` — `@nucleus/sdk` (strict TypeScript `createWindow`, `ipc`, `nucleus` capabilities, plugin registry)
- `native/core` — C++17/CMake `nucleus-core` (`libuv`, `QuickJS-ng`, `webview/webview`, `.nuc` v1/v2 reader, `nucleus_c.h` C ABI, CTest + fuzz suite)
- `.github/workflows/ci.yml` — TypeScript + ASan/UBSan/LSan native CI

## Quick Start

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run test

# Pack any frontend build directory into a single .nuc archive
node packages/cli/dist/bin.js pack --input ./dist --output ./release/app.nuc

# Build and test native core
cmake -S native/core -B native/core/build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build native/core/build -j
ctest --test-dir native/core/build --output-on-failure
```

## License

MIT
