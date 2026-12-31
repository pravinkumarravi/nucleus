import { existsSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export interface NucleusVitePluginOptions {
  /** Override output .nuc archive path (defaults to nucleus.config.json archive.outFile) */
  readonly archiveOut?: string;
  /** Keep loose web assets in dist/ after packing (default false) */
  readonly keepLooseAssets?: boolean;
  /** Auto-copy packed .nuc into android/app/src/main/assets when android/ exists (default true) */
  readonly syncAndroidAssets?: boolean;
}

export interface MinimalVitePlugin {
  readonly name: string;
  config(): Record<string, unknown>;
  configResolved(config: { readonly root: string; readonly build: { readonly outDir: string } }): void;
  closeBundle(): Promise<void>;
}

/**
 * Vite plugin for Nucleus apps:
 * - Enforces base: "./" for nucleus:// and .nuc compatibility
 * - Disables public/ directory (use assets/ instead)
 * - Injects __NUCLEUS_PROTOCOL__ global define
 * - Auto-packs dist/ into a single .nuc archive and syncs android assets on build
 */
export function nucleus(options: NucleusVitePluginOptions = {}): MinimalVitePlugin {
  let rootDir = process.cwd();
  let outDir = "dist/web";

  return {
    name: "nucleus-vite-plugin",
    config() {
      return {
        base: "./",
        publicDir: false,
        define: {
          __NUCLEUS_PROTOCOL__: JSON.stringify("nucleus://")
        }
      };
    },
    configResolved(resolved) {
      rootDir = resolved.root;
      outDir = resolved.build.outDir;
    },
    async closeBundle() {
      const resolvedOutDir = resolve(rootDir, outDir);
      if (!existsSync(resolvedOutDir)) return;

      const cliEntry = "../../cli/dist/index.js";
      const cliMod = await import(cliEntry) as {
        loadConfig: (cwd: string) => Promise<{
          readonly config: {
            readonly name: string;
            readonly archive: {
              readonly outFile: string;
              readonly compression: "none" | "deflate";
              readonly stripLooseAssets: boolean;
            };
          };
        }>;
        packDirectory: (opts: {
          readonly inputDir: string;
          readonly outFile: string;
          readonly compression?: "none" | "deflate";
          readonly stripLooseAssets?: boolean;
        }) => Promise<{ readonly archivePath: string; readonly entryCount: number; readonly totalBytes: number }>;
      };

      const { config } = await cliMod.loadConfig(rootDir);
      const outFile = resolve(rootDir, options.archiveOut ?? config.archive.outFile);
      const stripLooseAssets =
        options.keepLooseAssets === true ? false : config.archive.stripLooseAssets;

      const packed = await cliMod.packDirectory({
        inputDir: resolvedOutDir,
        outFile,
        compression: config.archive.compression,
        stripLooseAssets
      });

      const androidDir = resolve(rootDir, "android", "app", "src", "main");
      if (options.syncAndroidAssets !== false && existsSync(androidDir)) {
        const assetPath = resolve(androidDir, "assets", `${config.name}.nuc`);
        await mkdir(dirname(assetPath), { recursive: true });
        await copyFile(packed.archivePath, assetPath);
      }
    }
  };
}
