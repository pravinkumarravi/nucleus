import { spawn } from "node:child_process";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadConfig, type NucleusConfig } from "../config.js";
import { packDirectory } from "../archive/packer.js";
import { NucleusBuildError } from "../errors.js";

export type BuildTarget = "desktop" | "android" | "ios";

export interface BuildOptions {
  readonly cwd?: string;
  readonly base?: string;
  readonly target?: BuildTarget;
  readonly dryRun?: boolean;
  readonly formatVersion?: 1 | 2;
}

export interface BuildPlan {
  readonly config: NucleusConfig;
  readonly target: BuildTarget;
  readonly appDir: string;
  readonly outDir: string;
  readonly entryPath: string;
  readonly archivePath: string;
  readonly mobileAssetPath?: string;
  readonly nativeCommand?: string;
  readonly nativeArgs?: readonly string[];
}

export interface BuildResult extends BuildPlan {
  readonly packedEntries?: number;
}

export function resolveViteCommand(appDir: string): {
  readonly command: string;
  readonly args: readonly string[];
  readonly shell: boolean;
} {
  let cursor = resolve(appDir);
  while (true) {
    const candidate = resolve(cursor, "node_modules", "vite", "bin", "vite.js");
    if (existsSync(candidate)) {
      return {
        command: process.execPath,
        args: [candidate],
        shell: false
      };
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  return {
    command: process.platform === "win32" ? "npx.cmd" : "npx",
    args: ["vite"],
    shell: process.platform === "win32"
  };
}

export async function createBuildPlan(options: BuildOptions = {}): Promise<BuildPlan> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const { config } = await loadConfig(cwd);
  const target: BuildTarget = options.target ?? (config.target === "mobile" ? "android" : "desktop");
  const appDir = resolve(cwd, config.srcDir);
  const outDir = resolve(cwd, config.outDir);
  const entryPath = resolve(outDir, config.entry);
  const archivePath = resolve(cwd, config.archive.outFile);

  if (target === "android") {
    const mobileAssetPath = resolve(cwd, "android", "app", "src", "main", "assets", `${config.name}.nuc`);
    return {
      config,
      target,
      appDir,
      outDir,
      entryPath,
      archivePath,
      mobileAssetPath,
      nativeCommand: process.platform === "win32" ? "gradlew.bat" : "gradle",
      nativeArgs: ["assembleDebug", "--no-daemon"]
    };
  }

  if (target === "ios") {
    const mobileAssetPath = resolve(cwd, "ios", "NucleusMobile", `${config.name}.nuc`);
    return {
      config,
      target,
      appDir,
      outDir,
      entryPath,
      archivePath,
      mobileAssetPath,
      nativeCommand: "xcodebuild",
      nativeArgs: ["-configuration", "Debug", "build"]
    };
  }

  return {
    config,
    target,
    appDir,
    outDir,
    entryPath,
    archivePath
  };
}

function runSpawn(
  command: string,
  args: readonly string[],
  cwd: string,
  shell: boolean,
  env: NodeJS.ProcessEnv
): Promise<void> {
  return new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(command, [...args], {
      cwd,
      stdio: "inherit",
      shell,
      env
    });
    child.on("error", (err) => {
      rejectPromise(
        new NucleusBuildError(`Failed to spawn "${command}": ${err.message}`, {
          cause: err
        })
      );
    });
    child.on("exit", (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(
          new NucleusBuildError(`Command "${command}" exited with code ${String(code)}.`)
        );
      }
    });
  });
}

export async function runBuild(options: BuildOptions = {}): Promise<BuildResult> {
  const plan = await createBuildPlan(options);
  if (options.dryRun) {
    return plan;
  }

  const vite = resolveViteCommand(plan.appDir);
  const base = options.base ?? "./";
  const viteArgs = [
    ...vite.args,
    "build",
    "--base",
    base,
    "--outDir",
    plan.outDir,
    "--emptyOutDir"
  ];

  await runSpawn(vite.command, viteArgs, plan.appDir, vite.shell, {
    ...process.env,
    NUCLEUS_PROTOCOL: `${plan.config.protocol}://`,
    NUCLEUS_TARGET: plan.target
  });

  try {
    await stat(plan.entryPath);
  } catch (err) {
    throw new NucleusBuildError(
      `Build completed but entry file was not found at ${plan.entryPath}.`,
      { cause: err }
    );
  }

  if (plan.target === "desktop") {
    return plan;
  }

  // Pack web bundle into .nuc and sync into native mobile assets directory
  const packed = await packDirectory({
    inputDir: plan.outDir,
    outFile: plan.archivePath,
    compression: plan.config.archive.compression,
    stripLooseAssets: plan.config.archive.stripLooseAssets,
    ...(options.formatVersion !== undefined ? { formatVersion: options.formatVersion } : {})
  });

  if (plan.mobileAssetPath !== undefined) {
    await mkdir(dirname(plan.mobileAssetPath), { recursive: true });
    await copyFile(plan.archivePath, plan.mobileAssetPath);
  }

  if (plan.target === "ios" && process.platform !== "darwin") {
    throw new NucleusBuildError(
      `Packed ${packed.archivePath} and synced to ${plan.mobileAssetPath ?? "ios/"}. Native iOS compilation requires macOS with Xcode (xcodebuild).`
    );
  }

  if (plan.target === "android") {
    const cwd = resolve(options.cwd ?? process.cwd());
    const androidDir = resolve(cwd, "android");
    if (!existsSync(resolve(androidDir, "build.gradle.kts")) && !existsSync(resolve(androidDir, "build.gradle"))) {
      throw new NucleusBuildError(
        `Android project not found at ${androidDir}. Archive was packed to ${plan.archivePath}.`
      );
    }
    const localWrapper = resolve(androidDir, process.platform === "win32" ? "gradlew.bat" : "gradlew");
    const cmd = existsSync(localWrapper) ? localWrapper : "gradle";
    await runSpawn(cmd, ["assembleDebug", "--no-daemon"], androidDir, process.platform === "win32", process.env);
  }

  return { ...plan, packedEntries: packed.entryCount };
}
