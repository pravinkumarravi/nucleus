# Nucleus

A lightweight, cross-platform, framework-agnostic application framework inspired by Electron JS.

- **JS Runtime & Async Engine:** `saghul/txiki.js` pattern (`QuickJS-ng v0.19.0` + `libuv v1.53.0`) — no `qjsuv`, no Node.js in shipped runtimes.
- **Desktop WebView:** `webview/webview v0.12.0` (`NUCLEUS_ENABLE_WEBVIEW=AUTO`).
- **UI Framework:** Framework-agnostic (React, SolidJS, Vue, Quasar, vanilla).
- **Single-Archive Assets (`.nuc`):** `NUC1 v1` (CRC32) and `NUC2 v2` (SHA-256 + optional Ed25519 signing), zip-bomb guards, served over `nucleus://` / `https://nucleus.app/`.
- **Assets Convention:** Use `assets/` (no `public/` folder needed).

## Install as an npm Package (from GitHub)

```bash
npm install github:pravinkumarravi/nucleus
```

Everything lives inside `node_modules/nucleus/`:

```text
node_modules/nucleus/
├── packages/sdk/          # Import as "nucleus/sdk"
├── packages/vite-plugin/  # Import as "nucleus/vite-plugin"
├── packages/cli/          # CLI binary: npx nucleus
├── core/                  # C++17 nucleus-core (QuickJS-ng, libuv, .nuc reader, nucleus_c.h)
├── android/               # Android library (NucleusActivity, NucArchive, CapabilitiesPlugin)
└── ios/                   # Swift package (NucleusIOS)
```

## App Usage (Simple Vite Structure)

```text
my-app/
├── assets/          # App icon & images (no public/)
├── src/             # React / SolidJS / Vue / Vanilla
├── android/         # Thin app shell (MainActivity : NucleusActivity())
├── ios/             # Thin app shell
├── index.html
├── vite.config.js
├── nucleus.config.json
└── package.json
```

### `vite.config.js`
```js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { nucleus } from "nucleus/vite-plugin";

export default defineConfig({
  plugins: [react(), nucleus()]
});
```

### `android/settings.gradle.kts`
```kotlin
include(":nucleus-android")
project(":nucleus-android").projectDir = file("../node_modules/nucleus/android")
```

### `android/app/src/main/kotlin/.../MainActivity.kt`
```kotlin
import dev.nucleus.android.NucleusActivity

class MainActivity : NucleusActivity()
```

## License

MIT
