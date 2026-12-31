import { createHash, sign, verify } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { NucleusArchiveError } from "../errors.js";
import { crc32, crc32Update } from "./crc32.js";
import {
  NUC_ED25519_SIG_SIZE,
  NUC_FLAG_ED25519_SIGNED,
  NUC_HEADER_SIZE,
  NUC_MAGIC,
  NUC_MAGIC_BYTES,
  NUC_MAGIC_V2,
  NUC_MAGIC_V2_BYTES,
  NUC_MAX_ENTRY_RAW_BYTES,
  NUC_MAX_EXPANSION_RATIO,
  NUC_MAX_MIME_BYTES,
  NUC_SHA256_SIZE,
  NUC_VERSION,
  NUC_VERSION_V2,
  NucCompression,
  normalizeArchivePath,
  type NucArchiveEntryInfo,
  type NucArchiveHeader,
  type NucArchiveInputEntry,
  type ParsedNucArchive
} from "./format.js";
import { getMimeType } from "./mime.js";

const LOOSE_ASSET_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".css",
  ".js",
  ".mjs",
  ".cjs",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf"
]);

export interface PackEntriesOptions {
  readonly compression?: "none" | "deflate";
  readonly formatVersion?: 1 | 2;
  readonly signingPrivateKeyPem?: string;
}

export interface ParseArchiveOptions {
  readonly maxExpansionRatio?: number;
  readonly publicKeyPem?: string;
  readonly requireSignature?: boolean;
}

export interface PackDirectoryOptions extends PackEntriesOptions {
  readonly inputDir: string;
  readonly outFile: string;
  readonly stripLooseAssets?: boolean;
}

export interface PackDirectoryResult {
  readonly archivePath: string;
  readonly entryCount: number;
  readonly totalBytes: number;
  readonly rawBytes: number;
  readonly archiveCrc32: number;
  readonly formatVersion: 1 | 2;
  readonly signed: boolean;
}

interface PreparedEntry {
  readonly path: string;
  readonly pathBytes: Buffer;
  readonly mimeType: string;
  readonly mimeBytes: Buffer;
  readonly compression: NucCompression;
  readonly payload: Buffer;
  readonly rawSize: number;
  readonly rawCrc32: number;
}

function computeManifestSha256(archive: Buffer, bodyEnd: number): Buffer {
  const hash = createHash("sha256");
  hash.update(archive.subarray(0, 20));
  hash.update(archive.subarray(NUC_HEADER_SIZE, bodyEnd));
  return hash.digest();
}

export function packEntries(
  inputs: readonly NucArchiveInputEntry[],
  options: PackEntriesOptions = {}
): Buffer {
  const useDeflate = (options.compression ?? "deflate") === "deflate";
  const formatVersion: 1 | 2 =
    options.signingPrivateKeyPem !== undefined ? 2 : (options.formatVersion ?? 1);
  const signed = options.signingPrivateKeyPem !== undefined;
  const seen = new Set<string>();
  const prepared: PreparedEntry[] = [];

  for (const input of inputs) {
    const path = normalizeArchivePath(input.path);
    if (seen.has(path)) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_INVALID",
        `Duplicate archive entry path: "${path}".`
      );
    }
    seen.add(path);

    const rawBuf = Buffer.from(input.data);
    if (rawBuf.length > NUC_MAX_ENTRY_RAW_BYTES) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_INVALID",
        `Entry "${path}" exceeds maximum raw size (${rawBuf.length} bytes).`
      );
    }

    const mimeType = input.mimeType ?? getMimeType(path);
    const pathBytes = Buffer.from(path, "utf8");
    const mimeBytes = Buffer.from(mimeType, "utf8");
    if (mimeBytes.length > NUC_MAX_MIME_BYTES) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_INVALID",
        `MIME type for "${path}" exceeds ${NUC_MAX_MIME_BYTES} bytes.`
      );
    }

    let compression: NucCompression = NucCompression.None;
    let payload: Buffer = rawBuf;
    if (useDeflate && rawBuf.length > 0) {
      const deflated = deflateSync(rawBuf, { level: 6 });
      if (deflated.length > 0 && deflated.length < rawBuf.length) {
        compression = NucCompression.Deflate;
        payload = deflated;
      }
    }

    prepared.push({
      path,
      pathBytes,
      mimeType,
      mimeBytes,
      compression,
      payload,
      rawSize: rawBuf.length,
      rawCrc32: crc32(rawBuf)
    });
  }

  prepared.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  let indexSize = 0;
  let dataSize = 0;
  for (const entry of prepared) {
    indexSize += 2 + entry.pathBytes.length + 1 + 1 + 2 + entry.mimeBytes.length + 28;
    dataSize += entry.payload.length;
  }

  const trailerSize =
    formatVersion === 2
      ? NUC_SHA256_SIZE + (signed ? NUC_ED25519_SIG_SIZE : 0)
      : 0;
  const bodyEnd = NUC_HEADER_SIZE + indexSize + dataSize;
  const out = Buffer.alloc(bodyEnd + trailerSize);

  const magicBytes = formatVersion === 2 ? NUC_MAGIC_V2_BYTES : NUC_MAGIC_BYTES;
  const flags = signed ? NUC_FLAG_ED25519_SIGNED : 0;

  magicBytes.copy(out, 0);
  out.writeUInt16LE(formatVersion === 2 ? NUC_VERSION_V2 : NUC_VERSION, 4);
  out.writeUInt16LE(flags, 6);
  out.writeUInt32LE(prepared.length, 8);
  out.writeUInt32LE(NUC_HEADER_SIZE, 12);
  out.writeUInt32LE(indexSize, 16);

  let indexCursor = NUC_HEADER_SIZE;
  let dataCursor = NUC_HEADER_SIZE + indexSize;

  for (const entry of prepared) {
    out.writeUInt16LE(entry.pathBytes.length, indexCursor);
    indexCursor += 2;
    entry.pathBytes.copy(out, indexCursor);
    indexCursor += entry.pathBytes.length;

    out.writeUInt8(entry.compression, indexCursor);
    indexCursor += 1;
    out.writeUInt8(0, indexCursor);
    indexCursor += 1;

    out.writeUInt16LE(entry.mimeBytes.length, indexCursor);
    indexCursor += 2;
    entry.mimeBytes.copy(out, indexCursor);
    indexCursor += entry.mimeBytes.length;

    out.writeBigUInt64LE(BigInt(dataCursor), indexCursor);
    indexCursor += 8;
    out.writeBigUInt64LE(BigInt(entry.payload.length), indexCursor);
    indexCursor += 8;
    out.writeBigUInt64LE(BigInt(entry.rawSize), indexCursor);
    indexCursor += 8;
    out.writeUInt32LE(entry.rawCrc32, indexCursor);
    indexCursor += 4;

    entry.payload.copy(out, dataCursor);
    dataCursor += entry.payload.length;
  }

  // Whole-archive CRC32 covers header[0..19] + body[24..bodyEnd]
  let archiveCrc = 0;
  archiveCrc = crc32Update(archiveCrc, out.subarray(0, 20));
  archiveCrc = crc32Update(archiveCrc, out.subarray(NUC_HEADER_SIZE, bodyEnd));
  out.writeUInt32LE(archiveCrc, 20);

  if (formatVersion === 2) {
    const digest = computeManifestSha256(out, bodyEnd);
    digest.copy(out, bodyEnd);
    if (options.signingPrivateKeyPem !== undefined) {
      const signature = sign(null, digest, options.signingPrivateKeyPem);
      if (signature.length !== NUC_ED25519_SIG_SIZE) {
        throw new NucleusArchiveError(
          "ERR_ARCHIVE_INVALID",
          `Expected ${NUC_ED25519_SIG_SIZE}-byte Ed25519 signature, got ${signature.length}.`
        );
      }
      signature.copy(out, bodyEnd + NUC_SHA256_SIZE);
    }
  }

  return out;
}

export function parseArchive(
  buffer: Buffer,
  options: ParseArchiveOptions = {}
): ParsedNucArchive {
  const maxExpansionRatio = options.maxExpansionRatio ?? NUC_MAX_EXPANSION_RATIO;
  if (!Number.isFinite(maxExpansionRatio) || maxExpansionRatio <= 0) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_INVALID",
      `Invalid maxExpansionRatio: ${String(maxExpansionRatio)}.`
    );
  }

  if (buffer.length < NUC_HEADER_SIZE) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_CORRUPT",
      `Archive too small (${buffer.length} bytes < ${NUC_HEADER_SIZE}).`
    );
  }

  const magic = buffer.subarray(0, 4).toString("ascii");
  const version = buffer.readUInt16LE(4);
  if (
    !(magic === NUC_MAGIC && version === NUC_VERSION) &&
    !(magic === NUC_MAGIC_V2 && version === NUC_VERSION_V2)
  ) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_INVALID",
      `Invalid archive magic/version ("${magic}" v${version}). Expected NUC1 v1 or NUC2 v2.`
    );
  }

  const flags = buffer.readUInt16LE(6);
  const isSigned = version === 2 && (flags & NUC_FLAG_ED25519_SIGNED) !== 0;
  if (options.requireSignature && !isSigned) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_INVALID",
      "Archive signature is required, but archive is unsigned."
    );
  }

  const trailerSize =
    version === 2 ? NUC_SHA256_SIZE + (isSigned ? NUC_ED25519_SIG_SIZE : 0) : 0;
  if (buffer.length < NUC_HEADER_SIZE + trailerSize) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_CORRUPT",
      "Archive is truncated inside header or verification trailer."
    );
  }
  const bodyEnd = buffer.length - trailerSize;

  const entryCount = buffer.readUInt32LE(8);
  const indexOffset = buffer.readUInt32LE(12);
  const indexSize = buffer.readUInt32LE(16);
  const expectedCrc = buffer.readUInt32LE(20);

  if (indexOffset !== NUC_HEADER_SIZE) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_CORRUPT",
      `Invalid index offset ${indexOffset}. Expected ${NUC_HEADER_SIZE}.`
    );
  }

  if (indexSize > bodyEnd - indexOffset) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_CORRUPT",
      `Index table extends past end of archive body (offset=${indexOffset}, size=${indexSize}, bodyEnd=${bodyEnd}).`
    );
  }

  let actualCrc = 0;
  actualCrc = crc32Update(actualCrc, buffer.subarray(0, 20));
  actualCrc = crc32Update(actualCrc, buffer.subarray(NUC_HEADER_SIZE, bodyEnd));
  if (actualCrc !== expectedCrc) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_CORRUPT",
      `Archive CRC32 mismatch: expected 0x${expectedCrc.toString(16).padStart(8, "0")}, got 0x${actualCrc.toString(16).padStart(8, "0")}.`
    );
  }

  let manifestSha256Hex: string | undefined;
  let signatureVerified: boolean | undefined;

  if (version === 2) {
    const expectedDigest = buffer.subarray(bodyEnd, bodyEnd + NUC_SHA256_SIZE);
    const actualDigest = computeManifestSha256(buffer, bodyEnd);
    if (!actualDigest.equals(expectedDigest)) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_CORRUPT",
        "Archive SHA-256 manifest digest mismatch."
      );
    }
    manifestSha256Hex = actualDigest.toString("hex");

    if (isSigned) {
      const sig = buffer.subarray(
        bodyEnd + NUC_SHA256_SIZE,
        bodyEnd + NUC_SHA256_SIZE + NUC_ED25519_SIG_SIZE
      );
      if (options.publicKeyPem !== undefined) {
        const ok = verify(null, expectedDigest, options.publicKeyPem, sig);
        if (!ok) {
          throw new NucleusArchiveError(
            "ERR_ARCHIVE_CORRUPT",
            "Archive Ed25519 signature verification failed."
          );
        }
        signatureVerified = true;
      } else if (options.requireSignature) {
        throw new NucleusArchiveError(
          "ERR_ARCHIVE_INVALID",
          "publicKeyPem is required to verify signed archive."
        );
      } else {
        signatureVerified = false;
      }
    }
  }

  const indexEnd = indexOffset + indexSize;
  const dataStart = indexEnd;
  let cursor = indexOffset;
  const entries: NucArchiveEntryInfo[] = [];
  const seen = new Set<string>();

  const requireBytes = (needed: number, label: string): void => {
    if (needed > indexEnd - cursor) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_CORRUPT",
        `Truncated index table while reading ${label}.`
      );
    }
  };

  for (let i = 0; i < entryCount; i += 1) {
    requireBytes(2, "pathLen");
    const pathLen = buffer.readUInt16LE(cursor);
    cursor += 2;
    requireBytes(pathLen, "path");
    const rawPath = buffer.subarray(cursor, cursor + pathLen).toString("utf8");
    cursor += pathLen;
    const path = normalizeArchivePath(rawPath);
    if (seen.has(path)) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_CORRUPT",
        `Duplicate archive entry "${path}".`
      );
    }
    seen.add(path);

    requireBytes(4, "compression/mimeLen");
    const compVal = buffer.readUInt8(cursor);
    cursor += 1;
    if (compVal !== NucCompression.None && compVal !== NucCompression.Deflate) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_INVALID",
        `Unsupported compression method ${compVal} for "${path}".`
      );
    }
    cursor += 1;
    const mimeLen = buffer.readUInt16LE(cursor);
    cursor += 2;
    requireBytes(mimeLen, "mimeType");
    const mimeType = buffer.subarray(cursor, cursor + mimeLen).toString("utf8");
    cursor += mimeLen;

    requireBytes(28, "entry metadata");
    const dataOffsetBig = buffer.readBigUInt64LE(cursor);
    cursor += 8;
    const compressedSizeBig = buffer.readBigUInt64LE(cursor);
    cursor += 8;
    const rawSizeBig = buffer.readBigUInt64LE(cursor);
    cursor += 8;
    const rawCrc32 = buffer.readUInt32LE(cursor);
    cursor += 4;

    if (
      dataOffsetBig > BigInt(Number.MAX_SAFE_INTEGER) ||
      compressedSizeBig > BigInt(Number.MAX_SAFE_INTEGER) ||
      rawSizeBig > BigInt(NUC_MAX_ENTRY_RAW_BYTES)
    ) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_CORRUPT",
        `Entry "${path}" has out-of-range size/offset metadata.`
      );
    }

    const dataOffset = Number(dataOffsetBig);
    const compressedSize = Number(compressedSizeBig);
    const rawSize = Number(rawSizeBig);

    if (
      dataOffset < dataStart ||
      dataOffset > bodyEnd ||
      compressedSize > bodyEnd - dataOffset
    ) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_CORRUPT",
        `Entry "${path}" payload bounds [${dataOffset}, ${dataOffset + compressedSize}) are invalid.`
      );
    }

    // Zip-bomb & decompression guards
    if (compVal === NucCompression.Deflate) {
      if (compressedSize === 0) {
        throw new NucleusArchiveError(
          "ERR_ARCHIVE_CORRUPT",
          `Compressed entry "${path}" has zero compressedSize.`
        );
      }
      if (rawSize / compressedSize > maxExpansionRatio) {
        throw new NucleusArchiveError(
          "ERR_ARCHIVE_CORRUPT",
          `Entry "${path}" exceeds max expansion ratio (${maxExpansionRatio}x).`
        );
      }
    }

    entries.push({
      path,
      compression: compVal,
      mimeType,
      dataOffset,
      compressedSize,
      rawSize,
      rawCrc32
    });
  }

  if (cursor !== indexEnd) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_CORRUPT",
      `Index table has unexpected trailing bytes (${indexEnd - cursor}).`
    );
  }

  const header: NucArchiveHeader = {
    magic,
    version,
    flags,
    entryCount,
    indexOffset,
    indexSize,
    archiveCrc32: expectedCrc,
    ...(manifestSha256Hex !== undefined ? { manifestSha256Hex } : {}),
    ...(signatureVerified !== undefined ? { signatureVerified } : {})
  };

  return { header, entries, buffer };
}

export function extractEntryData(
  archive: ParsedNucArchive,
  entryPath: string,
  maxExpansionRatio: number = NUC_MAX_EXPANSION_RATIO
): Buffer {
  const normalized = normalizeArchivePath(entryPath);
  const info = archive.entries.find((e) => e.path === normalized);
  if (!info) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_IO",
      `Archive entry not found: "${normalized}".`
    );
  }
  const slice = archive.buffer.subarray(
    info.dataOffset,
    info.dataOffset + info.compressedSize
  );
  let raw: Buffer;
  if (info.compression === NucCompression.None) {
    raw = Buffer.from(slice);
  } else {
    if (info.compressedSize === 0) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_CORRUPT",
        `Compressed entry "${normalized}" has zero compressedSize.`
      );
    }
    if (info.rawSize / info.compressedSize > maxExpansionRatio) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_CORRUPT",
        `Entry "${normalized}" exceeds max expansion ratio (${maxExpansionRatio}x).`
      );
    }
    try {
      raw = inflateSync(slice, {
        maxOutputLength: Math.min(NUC_MAX_ENTRY_RAW_BYTES, info.rawSize)
      });
    } catch (err) {
      throw new NucleusArchiveError(
        "ERR_ARCHIVE_CORRUPT",
        `Failed to inflate entry "${normalized}".`,
        { cause: err }
      );
    }
  }

  if (raw.length !== info.rawSize) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_CORRUPT",
      `Entry "${normalized}" raw size mismatch: expected ${info.rawSize}, got ${raw.length}.`
    );
  }

  const actualCrc = crc32(raw);
  if (actualCrc !== info.rawCrc32) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_CORRUPT",
      `Entry "${normalized}" CRC32 mismatch.`
    );
  }

  return raw;
}

async function collectFiles(rootDir: string, currentDir: string): Promise<string[]> {
  const results: string[] = [];
  const dirents = await readdir(currentDir, { withFileTypes: true });
  for (const d of dirents) {
    const full = join(currentDir, d.name);
    if (d.isDirectory()) {
      const nested = await collectFiles(rootDir, full);
      results.push(...nested);
    } else if (d.isFile()) {
      results.push(full);
    }
  }
  return results;
}

export async function findLooseAssets(dir: string): Promise<string[]> {
  const files = await collectFiles(dir, dir);
  const loose: string[] = [];
  for (const file of files) {
    const lower = file.toLowerCase();
    const dot = lower.lastIndexOf(".");
    if (dot >= 0 && LOOSE_ASSET_EXTENSIONS.has(lower.slice(dot))) {
      loose.push(relative(dir, file).replaceAll("\\", "/"));
    }
  }
  return loose;
}

export async function packDirectory(
  options: PackDirectoryOptions
): Promise<PackDirectoryResult> {
  const inputDir = resolve(options.inputDir);
  const outFile = resolve(options.outFile);

  let st;
  try {
    st = await stat(inputDir);
  } catch (err) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_IO",
      `Input directory does not exist: ${inputDir}`,
      { cause: err }
    );
  }
  if (!st.isDirectory()) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_INVALID",
      `Input path is not a directory: ${inputDir}`
    );
  }

  const files = await collectFiles(inputDir, inputDir);
  const entries: NucArchiveInputEntry[] = [];
  let rawBytes = 0;

  for (const fullPath of files) {
    if (resolve(fullPath) === outFile) continue;
    const relPath = relative(inputDir, fullPath).replaceAll("\\", "/");
    if (relPath.toLowerCase().endsWith(".nuc")) continue;
    const data = await readFile(fullPath);
    rawBytes += data.length;
    entries.push({ path: relPath, data });
  }

  if (entries.length === 0) {
    throw new NucleusArchiveError(
      "ERR_ARCHIVE_INVALID",
      `No files found to pack in ${inputDir}.`
    );
  }

  const archiveBuf = packEntries(entries, {
    ...(options.compression !== undefined ? { compression: options.compression } : {}),
    ...(options.formatVersion !== undefined ? { formatVersion: options.formatVersion } : {}),
    ...(options.signingPrivateKeyPem !== undefined
      ? { signingPrivateKeyPem: options.signingPrivateKeyPem }
      : {})
  });

  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, archiveBuf);

  if (options.stripLooseAssets !== false) {
    const relOut = relative(inputDir, outFile);
    const outInsideInput = !relOut.startsWith("..") && relOut !== "";
    if (outInsideInput) {
      for (const fullPath of files) {
        if (resolve(fullPath) !== outFile) {
          await rm(fullPath, { force: true });
        }
      }
    } else {
      await rm(inputDir, { recursive: true, force: true });
    }
  }

  const archiveCrc32 = archiveBuf.readUInt32LE(20);
  const formatVersion: 1 | 2 = archiveBuf.readUInt16LE(4) === 2 ? 2 : 1;
  const signed =
    formatVersion === 2 &&
    (archiveBuf.readUInt16LE(6) & NUC_FLAG_ED25519_SIGNED) !== 0;

  return {
    archivePath: outFile,
    entryCount: entries.length,
    totalBytes: archiveBuf.length,
    rawBytes,
    archiveCrc32,
    formatVersion,
    signed
  };
}
