import { resolve } from "node:path";
import { loadConfig } from "../config.js";
import { packDirectory } from "../archive/packer.js";

export interface PackOptions {
  readonly cwd?: string;
  readonly inputDir?: string;
  readonly outFile?: string;
  readonly compression?: "none" | "deflate";
  readonly stripLooseAssets?: boolean;
}

export interface PackResult {
  readonly archivePath: string;
  readonly entryCount: number;
  readonly totalBytes: number;
  readonly rawBytes: number;
  readonly archiveCrc32: number;
}

export async function runPack(options: PackOptions = {}): Promise<PackResult> {
  const cwd = resolve(options.cwd ?? process.cwd());
  let inputDir = options.inputDir ? resolve(cwd, options.inputDir) : undefined;
  let outFile = options.outFile ? resolve(cwd, options.outFile) : undefined;
  let compression = options.compression;
  let stripLooseAssets = options.stripLooseAssets;

  if (inputDir === undefined || outFile === undefined) {
    const { config } = await loadConfig(cwd);
    inputDir ??= resolve(cwd, config.outDir);
    outFile ??= resolve(cwd, config.archive.outFile);
    compression ??= config.archive.compression;
    stripLooseAssets ??= config.archive.stripLooseAssets;
  }

  return packDirectory({
    inputDir,
    outFile,
    compression: compression ?? "deflate",
    stripLooseAssets: stripLooseAssets ?? true
  });
}
