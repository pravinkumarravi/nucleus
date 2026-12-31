import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { NucleusConfigError } from "./errors.js";

export type NucleusTarget = "desktop" | "mobile";
export type NucleusCoreCapability = "camera" | "notifications" | "alerts";
export const CORE_CAPABILITIES: readonly NucleusCoreCapability[] = [
  "camera",
  "notifications",
  "alerts"
] as const;
export type NucleusFramework =
  | "react"
  | "solid"
  | "vue"
  | "quasar"
  | "vanilla"
  | "custom";

export interface NucleusWindowConfig {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly resizable: boolean;
}

export interface NucleusArchiveConfig {
  readonly outFile: string;
  readonly compression: "none" | "deflate";
  readonly stripLooseAssets: boolean;
}

export interface NucleusConfig {
  readonly name: string;
  readonly version: string;
  readonly target: NucleusTarget;
  readonly framework: NucleusFramework;
  readonly srcDir: string;
  readonly outDir: string;
  readonly entry: string;
  readonly protocol: "nucleus";
  readonly permissions: readonly string[];
  readonly window: NucleusWindowConfig;
  readonly archive: NucleusArchiveConfig;
}

export const CONFIG_FILENAME = "nucleus.config.json" as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(
  obj: Record<string, unknown>,
  key: string,
  context: string
): string {
  const val = obj[key];
  if (typeof val !== "string" || val.trim().length === 0) {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      `Expected non-empty string for "${context}.${key}".`
    );
  }
  return val;
}

function optionalPositiveInt(
  obj: Record<string, unknown>,
  key: string,
  fallback: number,
  context: string
): number {
  const val = obj[key];
  if (val === undefined) return fallback;
  if (typeof val !== "number" || !Number.isInteger(val) || val <= 0) {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      `Expected positive integer for "${context}.${key}".`
    );
  }
  return val;
}

export function validateConfig(raw: unknown): NucleusConfig {
  if (!isRecord(raw)) {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      "Configuration root must be a JSON object."
    );
  }

  const name = requireString(raw, "name", "config");
  const version =
    typeof raw["version"] === "string" && raw["version"].trim().length > 0
      ? raw["version"]
      : "0.1.0";

  const targetRaw = raw["target"] ?? "desktop";
  if (targetRaw !== "desktop" && targetRaw !== "mobile") {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      `Invalid target "${String(targetRaw)}". Expected "desktop" or "mobile".`
    );
  }

  const frameworkRaw = raw["framework"] ?? "custom";
  const validFrameworks: readonly NucleusFramework[] = [
    "react",
    "solid",
    "vue",
    "quasar",
    "vanilla",
    "custom"
  ];
  if (
    typeof frameworkRaw !== "string" ||
    !validFrameworks.includes(frameworkRaw as NucleusFramework)
  ) {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      `Invalid framework "${String(frameworkRaw)}". Expected one of: ${validFrameworks.join(", ")}.`
    );
  }

  const srcDir =
    typeof raw["srcDir"] === "string" && raw["srcDir"].trim().length > 0
      ? raw["srcDir"]
      : ".";
  const outDir =
    typeof raw["outDir"] === "string" && raw["outDir"].trim().length > 0
      ? raw["outDir"]
      : "dist";
  const entry =
    typeof raw["entry"] === "string" && raw["entry"].trim().length > 0
      ? raw["entry"]
      : "index.html";

  const protocolRaw = raw["protocol"] ?? "nucleus";
  if (protocolRaw !== "nucleus") {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      `Invalid protocol "${String(protocolRaw)}". Only "nucleus" is supported.`
    );
  }

  const permissionsRaw = raw["permissions"];
  let permissions: string[] = [];
  if (permissionsRaw !== undefined) {
    if (!Array.isArray(permissionsRaw)) {
      throw new NucleusConfigError(
        "ERR_CONFIG_INVALID",
        'Expected string array for "config.permissions".'
      );
    }
    const seen = new Set<string>();
    const validPermPattern = /^[a-zA-Z0-9][a-zA-Z0-9:_.*-]*$/;
    for (const item of permissionsRaw) {
      if (typeof item !== "string" || item.trim().length === 0) {
        throw new NucleusConfigError(
          "ERR_CONFIG_INVALID",
          'Every entry in "config.permissions" must be a non-empty string.'
        );
      }
      const trimmed = item.trim();
      if (!validPermPattern.test(trimmed)) {
        throw new NucleusConfigError(
          "ERR_CONFIG_INVALID",
          `Invalid permission "${trimmed}". Use capability names (camera, notifications, alerts) or channel patterns like "fs:read".`
        );
      }
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        permissions.push(trimmed);
      }
    }
  }

  const windowRaw = raw["window"] === undefined ? {} : raw["window"];
  if (!isRecord(windowRaw)) {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      'Expected object for "config.window".'
    );
  }

  const windowConfig: NucleusWindowConfig = {
    title:
      typeof windowRaw["title"] === "string" &&
      windowRaw["title"].trim().length > 0
        ? windowRaw["title"]
        : name,
    width: optionalPositiveInt(windowRaw, "width", 1024, "config.window"),
    height: optionalPositiveInt(windowRaw, "height", 720, "config.window"),
    resizable:
      typeof windowRaw["resizable"] === "boolean"
        ? windowRaw["resizable"]
        : true
  };

  const archiveRaw = raw["archive"] === undefined ? {} : raw["archive"];
  if (!isRecord(archiveRaw)) {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      'Expected object for "config.archive".'
    );
  }

  const compressionRaw = archiveRaw["compression"] ?? "deflate";
  if (compressionRaw !== "none" && compressionRaw !== "deflate") {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      `Invalid compression "${String(compressionRaw)}". Expected "none" or "deflate".`
    );
  }

  const archiveConfig: NucleusArchiveConfig = {
    outFile:
      typeof archiveRaw["outFile"] === "string" &&
      archiveRaw["outFile"].trim().length > 0
        ? archiveRaw["outFile"]
        : `dist/${name}.nuc`,
    compression: compressionRaw,
    stripLooseAssets:
      typeof archiveRaw["stripLooseAssets"] === "boolean"
        ? archiveRaw["stripLooseAssets"]
        : true
  };

  return {
    name,
    version,
    target: targetRaw,
    framework: frameworkRaw as NucleusFramework,
    srcDir,
    outDir,
    entry,
    protocol: "nucleus",
    permissions,
    window: windowConfig,
    archive: archiveConfig
  };
}

export async function loadConfig(cwd: string = process.cwd()): Promise<{
  readonly config: NucleusConfig;
  readonly configPath: string;
}> {
  const configPath = resolve(cwd, CONFIG_FILENAME);
  let text: string;
  try {
    text = await readFile(configPath, "utf8");
  } catch (err) {
    throw new NucleusConfigError(
      "ERR_CONFIG_NOT_FOUND",
      `Could not read ${CONFIG_FILENAME} at ${configPath}.`,
      { cause: err }
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (err) {
    throw new NucleusConfigError(
      "ERR_CONFIG_INVALID",
      `Invalid JSON in ${configPath}.`,
      { cause: err }
    );
  }

  return { config: validateConfig(parsed), configPath };
}
