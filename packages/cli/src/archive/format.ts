import { NucleusArchiveError } from "../errors.js";

export const NUC_MAGIC = "NUC1" as const;
export const NUC_MAGIC_V2 = "NUC2" as const;
export const NUC_MAGIC_BYTES = Buffer.from(NUC_MAGIC, "ascii");
export const NUC_MAGIC_V2_BYTES = Buffer.from(NUC_MAGIC_V2, "ascii");
export const NUC_VERSION = 1 as const;
export const NUC_VERSION_V2 = 2 as const;
export const NUC_FLAG_ED25519_SIGNED = 1 as const;
export const NUC_HEADER_SIZE = 24 as const;
export const NUC_SHA256_SIZE = 32 as const;
export const NUC_ED25519_SIG_SIZE = 64 as const;
export const NUC_MAX_PATH_BYTES = 1024 as const;
export const NUC_MAX_MIME_BYTES = 256 as const;
export const NUC_MAX_ENTRY_RAW_BYTES = 256 * 1024 * 1024; // 256 MiB
export const NUC_MAX_EXPANSION_RATIO = 100 as const;

export const enum NucCompression {
  None = 0,
  Deflate = 1
}

export interface NucArchiveInputEntry {
  readonly path: string;
  readonly data: Uint8Array;
  readonly mimeType?: string;
}

export interface NucArchiveEntryInfo {
  readonly path: string;
  readonly compression: NucCompression;
  readonly mimeType: string;
  readonly dataOffset: number;
  readonly compressedSize: number;
  readonly rawSize: number;
  readonly rawCrc32: number;
}

export interface NucArchiveHeader {
  readonly magic: string;
  readonly version: number;
  readonly flags: number;
  readonly entryCount: number;
  readonly indexOffset: number;
  readonly indexSize: number;
  readonly archiveCrc32: number;
  readonly manifestSha256Hex?: string;
  readonly signatureVerified?: boolean;
}

export interface ParsedNucArchive {
  readonly header: NucArchiveHeader;
  readonly entries: readonly NucArchiveEntryInfo[];
  readonly buffer: Buffer;
}

export function normalizeArchivePath(rawPath: string): string {
  const normalized = rawPath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (normalized.length === 0) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_INVALID",
      `Archive entry path must not be empty: "${rawPath}".`
    );
  }
  if (normalized.includes("\0")) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_INVALID",
      `Archive entry path contains NUL byte: "${rawPath}".`
    );
  }
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (seg.length === 0 || seg === "." || seg === "..") {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_INVALID",
        `Archive entry path contains invalid segment "${seg}": "${rawPath}".`
      );
    }
  }
  const byteLen = Buffer.byteLength(normalized, "utf8");
  if (byteLen > NUC_MAX_PATH_BYTES) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_INVALID",
      `Archive entry path exceeds ${NUC_MAX_PATH_BYTES} bytes: "${normalized}".`
    );
  }
  return normalized;
}
