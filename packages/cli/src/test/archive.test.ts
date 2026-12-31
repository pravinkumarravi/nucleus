import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NUC_FLAG_ED25519_SIGNED,
  NUC_HEADER_SIZE,
  NUC_MAGIC,
  NUC_MAGIC_V2,
  NUC_VERSION,
  NUC_VERSION_V2,
  NucleusArchiveError,
  crc32,
  crc32Update,
  extractEntryData,
  findLooseAssets,
  normalizeArchivePath,
  packDirectory,
  packEntries,
  parseArchive,
  runCli
} from "../index.js";

test("crc32 matches standard IEEE 802.3 test vector", () => {
  assert.equal(crc32(Buffer.from("123456789", "ascii")), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0x00000000);
});

test("normalizeArchivePath rejects traversal and invalid paths", () => {
  assert.equal(normalizeArchivePath("/assets\\app.js"), "assets/app.js");
  assert.throws(() => normalizeArchivePath(""), NucleusArchiveError);
  assert.throws(() => normalizeArchivePath("../secret.txt"), NucleusArchiveError);
  assert.throws(() => normalizeArchivePath("a/../b.js"), NucleusArchiveError);
  assert.throws(() => normalizeArchivePath("a\0b.js"), NucleusArchiveError);
});

test("packEntries and parseArchive round-trip with deflate and none", () => {
  const html = Buffer.from("<html><body><h1>Nucleus</h1>" + "x".repeat(200) + "</body></html>");
  const bin = Buffer.from([1, 2, 3, 4, 5]);

  for (const compression of ["deflate", "none"] as const) {
    const archiveBuf = packEntries(
      [
        { path: "index.html", data: html },
        { path: "assets/data.bin", data: bin }
      ],
      { compression }
    );

    const parsed = parseArchive(archiveBuf);
    assert.equal(parsed.header.magic, NUC_MAGIC);
    assert.equal(parsed.header.version, NUC_VERSION);
    assert.equal(parsed.header.indexOffset, NUC_HEADER_SIZE);
    assert.equal(parsed.header.entryCount, 2);

    assert.deepEqual(extractEntryData(parsed, "index.html"), html);
    assert.deepEqual(extractEntryData(parsed, "assets/data.bin"), bin);
    assert.equal(parsed.entries[0]?.path, "assets/data.bin");
    assert.equal(parsed.entries[1]?.path, "index.html");
  }
});

test("parseArchive rejects corrupted magic, version, truncation, and CRC mismatch", () => {
  const valid = packEntries([{ path: "index.html", data: Buffer.from("hello world") }], {
    compression: "none"
  });

  assert.throws(() => parseArchive(valid.subarray(0, 10)), NucleusArchiveError);

  const badMagic = Buffer.from(valid);
  badMagic.write("NOPE", 0, "ascii");
  assert.throws(() => parseArchive(badMagic), NucleusArchiveError);

  const badVersion = Buffer.from(valid);
  badVersion.writeUInt16LE(99, 4);
  assert.throws(() => parseArchive(badVersion), NucleusArchiveError);

  const flipped = Buffer.from(valid);
  const lastIdx = flipped.length - 1;
  flipped[lastIdx] = (flipped[lastIdx] ?? 0) ^ 0xff;
  assert.throws(() => parseArchive(flipped), /CRC32 mismatch/);

  const badOffset = Buffer.from(valid);
  badOffset.writeUInt32LE(32, 12);
  assert.throws(() => parseArchive(badOffset), NucleusArchiveError);
});

test("packDirectory strips loose HTML/CSS/image assets from distribution folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "nucleus-pack-"));
  const spaDir = join(root, "dist", "spa");
  const assetsDir = join(spaDir, "assets");
  const outFile = join(root, "dist", "app.nuc");

  try {
    await mkdir(assetsDir, { recursive: true });
    await writeFile(join(spaDir, "index.html"), "<!doctype html><html><body>OK</body></html>");
    await writeFile(join(assetsDir, "app.css"), "body { color: black; }");
    await writeFile(join(assetsDir, "logo.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const res = await packDirectory({
      inputDir: spaDir,
      outFile,
      compression: "deflate",
      stripLooseAssets: true
    });

    assert.equal(res.entryCount, 3);
    assert.ok((await stat(outFile)).isFile());

    const distLoose = await findLooseAssets(join(root, "dist"));
    assert.deepEqual(distLoose, []);

    const archiveBuf = await readFile(outFile);
    const parsed = parseArchive(archiveBuf);
    assert.equal(
      extractEntryData(parsed, "index.html").toString("utf8"),
      "<!doctype html><html><body>OK</body></html>"
    );
    assert.equal(
      extractEntryData(parsed, "assets/app.css").toString("utf8"),
      "body { color: black; }"
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("nucleus pack --input <dist-dir> --output <file.nuc> packs any framework bundle without config", async () => {
  const root = await mkdtemp(join(tmpdir(), "nucleus-any-fw-"));
  const distDir = join(root, "dist");
  const outFile = join(root, "release", "react-app.nuc");
  const stdout: string[] = [];
  const stderr: string[] = [];
  const streams = {
    stdout: (m: string) => stdout.push(m),
    stderr: (m: string) => stderr.push(m)
  };

  try {
    await mkdir(join(distDir, "assets"), { recursive: true });
    await writeFile(join(distDir, "index.html"), "<!doctype html><div id='root'></div>");
    await writeFile(join(distDir, "assets", "bundle.js"), "console.log('react/solid/vanilla');");

    const code = await runCli(
      ["pack", "--input", distDir, "--output", outFile],
      streams
    );
    assert.equal(code, 0, stderr.join("\n"));
    assert.match(stdout.join("\n"), /Packed 2 entries/);

    assert.deepEqual(await findLooseAssets(root), []);

    const parsed = parseArchive(await readFile(outFile));
    assert.equal(
      extractEntryData(parsed, "index.html").toString("utf8"),
      "<!doctype html><div id='root'></div>"
    );
    assert.equal(
      extractEntryData(parsed, "assets/bundle.js").toString("utf8"),
      "console.log('react/solid/vanilla');"
    );

    assert.throws(
      () => extractEntryData(parsed, "assets/missing.js"),
      (err: unknown) =>
        err instanceof NucleusArchiveError && err.code === "ERR_ARCHIVE_IO"
    );

    const missingCode = await runCli(
      ["pack", "--input", join(root, "does-not-exist"), "--output", outFile],
      streams
    );
    assert.equal(missingCode, 1);
    assert.match(stderr.join("\n"), /ERR_ARCHIVE_IO/);

    const emptyDir = join(root, "empty");
    await mkdir(emptyDir, { recursive: true });
    await assert.rejects(
      () => packDirectory({ inputDir: emptyDir, outFile }),
      (err: unknown) =>
        err instanceof NucleusArchiveError && err.code === "ERR_ARCHIVE_INVALID"
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("NUC2 v2 supports SHA-256 manifest digest and Ed25519 supply-chain signing", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const wrongPubPem = generateKeyPairSync("ed25519")
    .publicKey.export({ type: "spki", format: "pem" })
    .toString();

  const v2Unsigned = packEntries(
    [{ path: "index.html", data: Buffer.from("<html>v2</html>") }],
    { formatVersion: 2 }
  );
  const parsedUnsigned = parseArchive(v2Unsigned);
  assert.equal(parsedUnsigned.header.magic, NUC_MAGIC_V2);
  assert.equal(parsedUnsigned.header.version, NUC_VERSION_V2);
  assert.equal(typeof parsedUnsigned.header.manifestSha256Hex, "string");
  assert.throws(
    () => parseArchive(v2Unsigned, { requireSignature: true }),
    /signature is required/
  );

  const v2Signed = packEntries(
    [{ path: "index.html", data: Buffer.from("<html>signed</html>") }],
    { signingPrivateKeyPem: privPem }
  );
  const parsedSigned = parseArchive(v2Signed, {
    publicKeyPem: pubPem,
    requireSignature: true
  });
  assert.equal(parsedSigned.header.flags & NUC_FLAG_ED25519_SIGNED, NUC_FLAG_ED25519_SIGNED);
  assert.equal(parsedSigned.header.signatureVerified, true);
  assert.equal(extractEntryData(parsedSigned, "index.html").toString("utf8"), "<html>signed</html>");

  assert.throws(
    () => parseArchive(v2Signed, { publicKeyPem: wrongPubPem, requireSignature: true }),
    /Ed25519 signature verification failed/
  );

  const tamperedSig = Buffer.from(v2Signed);
  tamperedSig[tamperedSig.length - 1] = (tamperedSig[tamperedSig.length - 1] ?? 0) ^ 0xff;
  assert.throws(
    () => parseArchive(tamperedSig, { publicKeyPem: pubPem, requireSignature: true }),
    /Ed25519 signature verification failed/
  );
});

test("zip-bomb guards reject zero compressedSize and excessive expansion ratio", () => {
  const craftBombed = (compSize: number, rawSize: number): Buffer => {
    const pathBuf = Buffer.from("a.bin", "utf8");
    const mimeBuf = Buffer.from("x", "utf8");
    const indexSize = 2 + pathBuf.length + 1 + 1 + 2 + mimeBuf.length + 28;
    const dataOffset = 24 + indexSize;
    const buf = Buffer.alloc(dataOffset + compSize, 0x42);
    buf.write("NUC1", 0, "ascii");
    buf.writeUInt16LE(1, 4);
    buf.writeUInt16LE(0, 6);
    buf.writeUInt32LE(1, 8);
    buf.writeUInt32LE(24, 12);
    buf.writeUInt32LE(indexSize, 16);
    let c = 24;
    buf.writeUInt16LE(pathBuf.length, c); c += 2;
    pathBuf.copy(buf, c); c += pathBuf.length;
    buf.writeUInt8(1, c); c += 1;
    buf.writeUInt8(0, c); c += 1;
    buf.writeUInt16LE(mimeBuf.length, c); c += 2;
    mimeBuf.copy(buf, c); c += mimeBuf.length;
    buf.writeBigUInt64LE(BigInt(dataOffset), c); c += 8;
    buf.writeBigUInt64LE(BigInt(compSize), c); c += 8;
    buf.writeBigUInt64LE(BigInt(rawSize), c); c += 8;
    buf.writeUInt32LE(0, c);
    let crc = 0;
    crc = crc32Update(crc, buf.subarray(0, 20));
    crc = crc32Update(crc, buf.subarray(24));
    buf.writeUInt32LE(crc, 20);
    return buf;
  };

  assert.throws(() => parseArchive(craftBombed(0, 100)), /zero compressedSize/);
  assert.throws(() => parseArchive(craftBombed(10, 5000)), /max expansion ratio/);
  assert.throws(
    () => parseArchive(craftBombed(10, 200), { maxExpansionRatio: 5 }),
    /max expansion ratio/
  );
});
