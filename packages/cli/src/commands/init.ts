import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NucleusError } from "../errors.js";
import {
  CONFIG_FILENAME,
  type NucleusFramework,
  type NucleusTarget
} from "../config.js";

export type InitTemplateName = "vanilla" | "solid" | "react" | "vue" | "quasar";

export interface InitOptions {
  readonly targetDir: string;
  readonly name?: string;
  readonly target?: NucleusTarget;
  readonly framework?: InitTemplateName;
  readonly force?: boolean;
}

export interface InitResult {
  readonly projectDir: string;
  readonly name: string;
  readonly target: NucleusTarget;
  readonly framework: NucleusFramework;
  readonly configPath: string;
}

const TEMPLATE_DIR_MAP: Readonly<Record<InitTemplateName, string>> = {
  vanilla: "vanilla",
  solid: "solid",
  react: "react",
  vue: "vue",
  quasar: "quasar-starter"
};

function getTemplateDir(framework: InitTemplateName): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const folder = TEMPLATE_DIR_MAP[framework];
  return resolve(here, "..", "..", "templates", folder);
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export function normalizeAppName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : "nucleus-app";
}

export async function runInit(options: InitOptions): Promise<InitResult> {
  const projectDir = resolve(options.targetDir);
  const target: NucleusTarget = options.target ?? "desktop";
  const framework: InitTemplateName = options.framework ?? "vanilla";
  const name = normalizeAppName(
    options.name ??
      projectDir.split(/[\\/]/).filter(Boolean).pop() ??
      "nucleus-app"
  );

  if (!options.force && (await pathExists(resolve(projectDir, CONFIG_FILENAME)))) {
    throw new NucleusError(
      "ERR_INIT_TARGET_EXISTS",
      `Target directory already contains ${CONFIG_FILENAME}: ${projectDir}`
    );
  }

  const templateDir = getTemplateDir(framework);
  if (!(await pathExists(templateDir))) {
    throw new NucleusError(
      "ERR_TEMPLATE_NOT_FOUND",
      `Template "${framework}" not found at ${templateDir}`
    );
  }

  await mkdir(projectDir, { recursive: true });
  await cp(templateDir, projectDir, { recursive: true, force: options.force ?? false });

  // Replace __APP_NAME__ placeholders in key starter files
  const filesToPatch = [
    "package.json",
    "index.html",
    "src/App.jsx",
    "src/App.vue"
  ];
  for (const rel of filesToPatch) {
    const filePath = resolve(projectDir, rel);
    if (await pathExists(filePath)) {
      const content = await readFile(filePath, "utf8");
      if (content.includes("__APP_NAME__")) {
        await writeFile(filePath, content.replaceAll("__APP_NAME__", name), "utf8");
      }
    }
  }

  const outDir = framework === "quasar" ? "dist/spa" : "dist";
  const configPath = resolve(projectDir, CONFIG_FILENAME);
  const config = {
    name,
    version: "0.1.0",
    target,
    framework,
    srcDir: ".",
    outDir,
    entry: "index.html",
    protocol: "nucleus",
    permissions: ["nucleus:ping", "nucleus:version"],
    window: {
      title: name,
      width: target === "mobile" ? 412 : 1024,
      height: target === "mobile" ? 915 : 720,
      resizable: true
    },
    archive: {
      outFile: `dist/${name}.nuc`,
      compression: "deflate",
      stripLooseAssets: true
    }
  };
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");

  return { projectDir, name, target, framework, configPath };
}
