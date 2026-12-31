export {
  NucleusError,
  NucleusConfigError,
  NucleusBuildError,
  NucleusArchiveError,
  type NucleusErrorCode
} from "./errors.js";

export {
  CONFIG_FILENAME,
  CORE_CAPABILITIES,
  validateConfig,
  loadConfig,
  type NucleusTarget,
  type NucleusCoreCapability,
  type NucleusFramework,
  type NucleusWindowConfig,
  type NucleusArchiveConfig,
  type NucleusConfig
} from "./config.js";

export { crc32, crc32Update } from "./archive/crc32.js";
export { getMimeType } from "./archive/mime.js";
export {
  NUC_MAGIC,
  NUC_MAGIC_V2,
  NUC_VERSION,
  NUC_VERSION_V2,
  NUC_FLAG_ED25519_SIGNED,
  NUC_HEADER_SIZE,
  NUC_SHA256_SIZE,
  NUC_ED25519_SIG_SIZE,
  NUC_MAX_PATH_BYTES,
  NUC_MAX_MIME_BYTES,
  NUC_MAX_ENTRY_RAW_BYTES,
  NUC_MAX_EXPANSION_RATIO,
  NucCompression,
  normalizeArchivePath,
  type NucArchiveInputEntry,
  type NucArchiveEntryInfo,
  type NucArchiveHeader,
  type ParsedNucArchive
} from "./archive/format.js";
export {
  packEntries,
  parseArchive,
  extractEntryData,
  findLooseAssets,
  packDirectory,
  type PackEntriesOptions,
  type ParseArchiveOptions,
  type PackDirectoryOptions,
  type PackDirectoryResult
} from "./archive/packer.js";

export {
  runInit,
  normalizeAppName,
  type InitTemplateName,
  type InitOptions,
  type InitResult
} from "./commands/init.js";
export { runDev, createDevPlan, type DevOptions, type DevPlan } from "./commands/dev.js";
export {
  runBuild,
  createBuildPlan,
  type BuildTarget,
  type BuildOptions,
  type BuildPlan,
  type BuildResult
} from "./commands/build.js";
export { runPack, type PackOptions, type PackResult } from "./commands/pack.js";
export { runCli, parseArgv, type CliStreams } from "./cli.js";
