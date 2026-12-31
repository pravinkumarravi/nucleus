import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { loadConfig, type NucleusConfig } from "../config.js";
import { NucleusError } from "../errors.js";

export interface DevOptions {
  readonly cwd?: string;
  readonly port?: number;
  readonly dryRun?: boolean;
}

export interface DevPlan {
  readonly config: NucleusConfig;
  readonly appDir: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly url: string;
}

export async function createDevPlan(options: DevOptions = {}): Promise<DevPlan> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const { config } = await loadConfig(cwd);
  const appDir = resolve(cwd, config.srcDir);
  const port = options.port ?? 9000;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new NucleusError(
      "ERR_INVALID_ARGS",
      `Invalid dev server port: ${String(port)}.`
    );
  }

  return {
    config,
    appDir,
    command: process.platform === "win32" ? "npx.cmd" : "npx",
    args: ["vite", "--port", String(port), "--strictPort"],
    url: `http://127.0.0.1:${port}/`
  };
}

export async function runDev(options: DevOptions = {}): Promise<DevPlan> {
  const plan = await createDevPlan(options);
  if (options.dryRun) {
    return plan;
  }

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(plan.command, [...plan.args], {
      cwd: plan.appDir,
      stdio: "inherit",
      shell: process.platform === "win32"
    });
    child.on("error", (err) => {
      rejectPromise(
        new NucleusError("ERR_DEV_FAILED", `Failed to start dev server: ${err.message}`, {
          cause: err
        })
      );
    });
    child.on("exit", (code) => {
      if (code === 0 || code === null) {
        resolvePromise();
      } else {
        rejectPromise(
          new NucleusError(
            "ERR_DEV_FAILED",
            `Dev server exited with non-zero code ${code}.`
          )
        );
      }
    });
  });

  return plan;
}
