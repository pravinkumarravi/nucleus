package dev.nucleus.android

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32
import java.util.zip.Inflater

/**
 * Bounds-checked Android Kotlin reader for Nucleus .nuc (NUC1 v1) binary archives.
 * Matches packages/cli/src/archive/packer.ts and native/core/src/nuc_archive.cpp byte-for-byte.
 */
class NucArchive private constructor(
    private val bytes: ByteArray,
    private val entriesByPath: Map<String, EntryInfo>,
    val version: Int,
    val archiveCrc32: Long
) {
    data class EntryInfo(
        val path: String,
        val compression: Int,
        val mimeType: String,
        val dataOffset: Long,
        val compressedSize: Long,
        val rawSize: Long,
        val rawCrc32: Long
    )

    data class Resource(
        val path: String,
        val mimeType: String,
        val data: ByteArray
    )

    class NucArchiveException(message: String, cause: Throwable? = null) :
        RuntimeException(message, cause)

    val entryCount: Int get() = entriesByPath.size

    fun contains(rawPath: String): Boolean = try {
        entriesByPath.containsKey(normalizePath(rawPath))
    } catch (_: NucArchiveException) {
        false
    }

    fun readEntry(rawPath: String): Resource {
        val norm = normalizePath(rawPath)
        val info = entriesByPath[norm]
            ?: throw NucArchiveException("NUC entry not found: $norm")

        val start = info.dataOffset.toInt()
        val compLen = info.compressedSize.toInt()
        val rawBytes: ByteArray = when (info.compression) {
            COMPRESSION_NONE -> bytes.copyOfRange(start, start + compLen)
            COMPRESSION_DEFLATE -> inflate(bytes, start, compLen, info.rawSize.toInt(), norm)
            else -> throw NucArchiveException("Unsupported compression ${info.compression} for $norm")
        }

        if (rawBytes.size.toLong() != info.rawSize) {
            throw NucArchiveException("Size mismatch for $norm: expected ${info.rawSize}, got ${rawBytes.size}")
        }

        val actualCrc = crc32(rawBytes, 0, rawBytes.size)
        if (actualCrc != info.rawCrc32) {
            throw NucArchiveException("CRC32 mismatch for $norm")
        }

        return Resource(norm, info.mimeType, rawBytes)
    }

    companion object {
        private val MAGIC = byteArrayOf('N'.code.toByte(), 'U'.code.toByte(), 'C'.code.toByte(), '1'.code.toByte())
        private const val SUPPORTED_VERSION = 1
        private const val HEADER_SIZE = 24
        private const val COMPRESSION_NONE = 0
        private const val COMPRESSION_DEFLATE = 1
        private const val MAX_PATH_BYTES = 1024
        private const val MAX_MIME_BYTES = 256
        private const val MAX_ENTRY_RAW_BYTES = 256L * 1024L * 1024L

        fun openStream(input: InputStream): NucArchive {
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                out.write(buf, 0, n)
            }
            return openBytes(out.toByteArray())
        }

        fun openBytes(bytes: ByteArray): NucArchive {
            if (bytes.size < HEADER_SIZE) {
                throw NucArchiveException("Archive too small for NUC1 header (${bytes.size} bytes)")
            }
            for (i in 0 until 4) {
                if (bytes[i] != MAGIC[i]) {
                    throw NucArchiveException("Invalid archive magic header; expected NUC1")
                }
            }

            val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val version = bb.getShort(4).toInt() and 0xFFFF
            if (version != SUPPORTED_VERSION) {
                throw NucArchiveException("Unsupported NUC archive version: $version")
            }
            val entryCount = bb.getInt(8).toLong() and 0xFFFFFFFFL
            val indexOffset = bb.getInt(12).toLong() and 0xFFFFFFFFL
            val indexSize = bb.getInt(16).toLong() and 0xFFFFFFFFL
            val expectedCrc = bb.getInt(20).toLong() and 0xFFFFFFFFL

            if (indexOffset != HEADER_SIZE.toLong()) {
                throw NucArchiveException("Invalid index offset: $indexOffset")
            }
            if (indexSize > bytes.size.toLong() - indexOffset) {
                throw NucArchiveException("Index table extends past end of archive")
            }

            val crc = CRC32()
            crc.update(bytes, 0, 20)
            if (bytes.size > HEADER_SIZE) {
                crc.update(bytes, HEADER_SIZE, bytes.size - HEADER_SIZE)
            }
            if (crc.value != expectedCrc) {
                throw NucArchiveException("Archive CRC32 checksum mismatch")
            }

            val indexEnd = (indexOffset + indexSize).toInt()
            val dataStart = indexEnd.toLong()
            var cursor = HEADER_SIZE
            val map = LinkedHashMap<String, EntryInfo>()

            fun requireBytes(needed: Int, label: String) {
                if (needed < 0 || needed > indexEnd - cursor) {
                    throw NucArchiveException("Truncated index table while reading $label")
                }
            }

            for (i in 0 until entryCount) {
                requireBytes(2, "pathLen")
                val pathLen = bb.getShort(cursor).toInt() and 0xFFFF
                cursor += 2

                requireBytes(pathLen, "path")
                val rawPath = String(bytes, cursor, pathLen, Charsets.UTF_8)
                cursor += pathLen
                val normPath = normalizePath(rawPath)
                if (map.containsKey(normPath)) {
                    throw NucArchiveException("Duplicate entry path: $normPath")
                }

                requireBytes(4, "compression/mimeLen")
                val compression = bytes[cursor].toInt() and 0xFF
                cursor += 1
                if (compression != COMPRESSION_NONE && compression != COMPRESSION_DEFLATE) {
                    throw NucArchiveException("Unsupported compression method $compression")
                }
                cursor += 1 // reserved
                val mimeLen = bb.getShort(cursor).toInt() and 0xFFFF
                cursor += 2

                if (mimeLen > MAX_MIME_BYTES) {
                    throw NucArchiveException("MIME type too long for $normPath")
                }
                requireBytes(mimeLen, "mimeType")
                val mimeType = String(bytes, cursor, mimeLen, Charsets.UTF_8)
                cursor += mimeLen

                requireBytes(28, "entry metadata")
                val dataOffset = bb.getLong(cursor)
                cursor += 8
                val compressedSize = bb.getLong(cursor)
                cursor += 8
                val rawSize = bb.getLong(cursor)
                cursor += 8
                val rawCrc32 = bb.getInt(cursor).toLong() and 0xFFFFFFFFL
                cursor += 4

                if (rawSize < 0 || rawSize > MAX_ENTRY_RAW_BYTES) {
                    throw NucArchiveException("Raw size out of bounds for $normPath")
                }
                if (dataOffset < dataStart || compressedSize < 0 ||
                    dataOffset > bytes.size.toLong() ||
                    compressedSize > bytes.size.toLong() - dataOffset
                ) {
                    throw NucArchiveException("Payload bounds invalid for $normPath")
                }

                map[normPath] = EntryInfo(
                    path = normPath,
                    compression = compression,
                    mimeType = mimeType,
                    dataOffset = dataOffset,
                    compressedSize = compressedSize,
                    rawSize = rawSize,
                    rawCrc32 = rawCrc32
                )
            }

            if (cursor != indexEnd) {
                throw NucArchiveException("Index table has unexpected trailing bytes")
            }

            return NucArchive(bytes, map, version, expectedCrc)
        }

        fun normalizePath(rawPath: String): String {
            if (rawPath.indexOf('\u0000') >= 0) {
                throw NucArchiveException("Archive entry path contains NUL byte")
            }
            val normalized = rawPath.replace('\\', '/').trimStart('/')
            if (normalized.isEmpty()) {
                throw NucArchiveException("Archive entry path must not be empty")
            }
            if (normalized.toByteArray(Charsets.UTF_8).size > MAX_PATH_BYTES) {
                throw NucArchiveException("Archive entry path exceeds max length")
            }
            for (seg in normalized.split('/')) {
                if (seg.isEmpty() || seg == "." || seg == "..") {
                    throw NucArchiveException("Invalid path segment in: $rawPath")
                }
            }
            return normalized
        }

        private fun crc32(data: ByteArray, offset: Int, len: Int): Long {
            val crc = CRC32()
            crc.update(data, offset, len)
            return crc.value
        }

        private fun inflate(
            src: ByteArray,
            offset: Int,
            len: Int,
            expectedSize: Int,
            path: String
        ): ByteArray {
            if (expectedSize == 0) return ByteArray(0)
            val inflater = Inflater(false)
            try {
                inflater.setInput(src, offset, len)
                val out = ByteArray(expectedSize)
                var total = 0
                while (total < expectedSize && !inflater.finished()) {
                    val count = inflater.inflate(out, total, expectedSize - total)
                    if (count == 0) {
                        if (inflater.needsInput() || inflater.needsDictionary()) break
                    }
                    total += count
                }
                if (total != expectedSize) {
                    throw NucArchiveException("Failed to inflate $path: got $total/$expectedSize bytes")
                }
                return out
            } catch (err: Exception) {
                if (err is NucArchiveException) throw err
                throw NucArchiveException("Zlib inflate failed for $path", err)
            } finally {
                inflater.end()
            }
        }
    }
}
