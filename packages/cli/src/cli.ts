import { NucleusError } from "./errors.js";
import type { NucleusTarget } from "./config.js";
import { runInit, type InitTemplateName } from "./commands/init.js";
import { runDev } from "./commands/dev.js";
import { runBuild, type BuildTarget } from "./commands/build.js";
import { runPack } from "./commands/pack.js";

export interface CliStreams {
  readonly stdout: (msg: string) => void;
  readonly stderr: (msg: string) => void;
}

interface ParsedArgs {
  readonly command: string | undefined;
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string | true>;
}

export function parseArgv(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  let command: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) continue;

    if (token.startsWith("--")) {
      const body = token.slice(2);
      const eqIdx = body.indexOf("=");
      if (eqIdx >= 0) {
        flags.set(body.slice(0, eqIdx), body.slice(eqIdx + 1));
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags.set(body, next);
          i += 1;
        } else {
          flags.set(body, true);
        }
      }
    } else if (command === undefined) {
      command = token;
    } else {
      positionals.push(token);
    }
  }

  return { command, positionals, flags };
}

function getStringFlag(
  flags: ReadonlyMap<string, string | true>,
  name: string
): string | undefined {
  const val = flags.get(name);
  return typeof val === "string" ? val : undefined;
}

const HELP_TEXT = `Nucleus CLI

Usage:
  nucleus init <dir> [--name <name>] [--framework vanilla|solid|react|vue|quasar] [--target desktop|mobile] [--force]
  nucleus dev [--cwd <dir>] [--port <port>] [--dry-run]
  nucleus build [--cwd <dir>] [--base <base>] [--target desktop|android|ios] [--dry-run]
  nucleus pack --input <dist-dir> --output <file.nuc> [--cwd <dir>] [--compression none|deflate] [--keep-loose]
`;

export async function runCli(
  argv: readonly string[],
  streams: CliStreams = {
    stdout: (msg) => process.stdout.write(`${msg}\n`),
    stderr: (msg) => process.stderr.write(`${msg}\n`)
  }
): Promise<number> {
  try {
    const parsed = parseArgv(argv);
    if (
      parsed.command === undefined ||
      parsed.command === "help" ||
      parsed.flags.get("help") === true
    ) {
      streams.stdout(HELP_TEXT.trimEnd());
      return 0;
    }

    switch (parsed.command) {
      case "init": {
        const targetDir = parsed.positionals[0];
        if (!targetDir) {
          throw new NucleusError(
            "ERR_INVALID_ARGS",
            "Usage: nucleus init <dir> [--name <name>] [--target desktop|mobile]"
          );
        }
        const targetRaw = getStringFlag(parsed.flags, "target");
        let target: NucleusTarget | undefined;
        if (targetRaw !== undefined) {
          if (targetRaw !== "desktop" && targetRaw !== "mobile") {
            throw new NucleusError(
              "ERR_INVALID_ARGS",
              `Invalid target "${targetRaw}". Expected "desktop" or "mobile".`
            );
          }
          target = targetRaw;
        }
        const frameworkRaw = getStringFlag(parsed.flags, "framework");
        let framework: InitTemplateName | undefined;
        if (frameworkRaw !== undefined) {
          const allowed: readonly InitTemplateName[] = ["vanilla", "solid", "react", "vue", "quasar"];
          if (!allowed.includes(frameworkRaw as InitTemplateName)) {
            throw new NucleusError(
              "ERR_INVALID_ARGS",
              `Invalid framework "${frameworkRaw}". Expected one of: ${allowed.join(", ")}.`
            );
          }
          framework = frameworkRaw as InitTemplateName;
        }
        const name = getStringFlag(parsed.flags, "name");
        const initOpts: Parameters<typeof runInit>[0] = {
          targetDir,
          force: parsed.flags.get("force") === true,
          ...(name !== undefined ? { name } : {}),
          ...(target !== undefined ? { target } : {}),
          ...(framework !== undefined ? { framework } : {})
        };
        const result = await runInit(initOpts);
        streams.stdout(
          `Initialized Nucleus ${result.framework} (${result.target}) app "${result.name}" at ${result.projectDir}`
        );
        return 0;
      }
      case "dev": {
        const cwd = getStringFlag(parsed.flags, "cwd");
        const portRaw = getStringFlag(parsed.flags, "port");
        const port = portRaw !== undefined ? Number(portRaw) : undefined;
        const plan = await runDev({
          ...(cwd !== undefined ? { cwd } : {}),
          ...(port !== undefined ? { port } : {}),
          dryRun: parsed.flags.get("dry-run") === true
        });
        streams.stdout(`Dev server configured for ${plan.url}`);
        return 0;
      }
      case "build": {
        const cwd = getStringFlag(parsed.flags, "cwd");
        const base = getStringFlag(parsed.flags, "base");
        const targetRaw = getStringFlag(parsed.flags, "target");
        let target: BuildTarget | undefined;
        if (targetRaw !== undefined) {
          if (targetRaw !== "desktop" && targetRaw !== "android" && targetRaw !== "ios") {
            throw new NucleusError(
              "ERR_INVALID_ARGS",
              `Invalid build target "${targetRaw}". Expected "desktop", "android", or "ios".`
            );
          }
          target = targetRaw;
        }
        const dryRun = parsed.flags.get("dry-run") === true;
        const result = await runBuild({
          ...(cwd !== undefined ? { cwd } : {}),
          ...(base !== undefined ? { base } : {}),
          ...(target !== undefined ? { target } : {}),
          ...(dryRun ? { dryRun } : {})
        });
        streams.stdout(
          dryRun
            ? `Build plan (${result.target}): ${result.outDir} -> ${result.mobileAssetPath ?? result.archivePath}`
            : `Built "${result.config.name}" (${result.target}) to ${result.mobileAssetPath ?? result.outDir}`
        );
        return 0;
      }
      case "pack": {
        const cwd = getStringFlag(parsed.flags, "cwd");
        const inputDir =
          getStringFlag(parsed.flags, "input") ??
          getStringFlag(parsed.flags, "in");
        const outFile =
          getStringFlag(parsed.flags, "output") ??
          getStringFlag(parsed.flags, "out");
        const compressionRaw = getStringFlag(parsed.flags, "compression");
        let compression: "none" | "deflate" | undefined;
        if (compressionRaw !== undefined) {
          if (compressionRaw !== "none" && compressionRaw !== "deflate") {
            throw new NucleusError(
              "ERR_INVALID_ARGS",
              `Invalid compression "${compressionRaw}". Expected "none" or "deflate".`
            );
          }
          compression = compressionRaw;
        }
        const result = await runPack({
          ...(cwd !== undefined ? { cwd } : {}),
          ...(inputDir !== undefined ? { inputDir } : {}),
          ...(outFile !== undefined ? { outFile } : {}),
          ...(compression !== undefined ? { compression } : {}),
          stripLooseAssets: parsed.flags.get("keep-loose") !== true
        });
        streams.stdout(
          `Packed ${result.entryCount} entries (${result.totalBytes} bytes) into ${result.archivePath}`
        );
        return 0;
      }
      default:
        throw new NucleusError(
          "ERR_UNKNOWN_COMMAND",
          `Unknown command "${parsed.command}". Run "nucleus --help" for usage.`
        );
    }
  } catch (err) {
    if (err instanceof NucleusError) {
      streams.stderr(`[${err.code}] ${err.message}`);
    } else if (err instanceof Error) {
      streams.stderr(err.message);
    } else {
      streams.stderr(String(err));
    }
    return 1;
  }
}
