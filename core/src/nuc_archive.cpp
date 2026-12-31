#include "nucleus/nuc_archive.hpp"

#include <array>
#include <cstring>
#include <fstream>
#include <limits>
#include <zlib.h>

namespace nucleus {
namespace {

constexpr std::array<uint8_t, 4> kMagicV1 = {'N', 'U', 'C', '1'};
constexpr std::array<uint8_t, 4> kMagicV2 = {'N', 'U', 'C', '2'};
constexpr size_t kMaxPathBytes = 1024;
constexpr size_t kMaxMimeBytes = 256;

std::array<uint32_t, 256> make_crc_table() noexcept {
  std::array<uint32_t, 256> table{};
  for (uint32_t i = 0; i < 256; ++i) {
    uint32_t c = i;
    for (int bit = 0; bit < 8; ++bit) {
      c = (c & 1u) ? (0xEDB88320u ^ (c >> 1)) : (c >> 1);
    }
    table[i] = c;
  }
  return table;
}

const std::array<uint32_t, 256> kCrcTable = make_crc_table();

// Self-contained FIPS 180-4 SHA-256 (zero OpenSSL dependency for mobile/desktop)
class Sha256Ctx {
public:
  Sha256Ctx() noexcept {
    state_ = {0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
              0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u};
  }

  void update(const uint8_t* data, size_t len) noexcept {
    if (!data || len == 0) return;
    bit_len_ += static_cast<uint64_t>(len) * 8ULL;
    size_t i = 0;
    while (i < len) {
      buf_[buf_len_++] = data[i++];
      if (buf_len_ == 64) {
        transform(buf_.data());
        buf_len_ = 0;
      }
    }
  }

  std::array<uint8_t, 32> finalize() noexcept {
    buf_[buf_len_++] = 0x80u;
    if (buf_len_ > 56) {
      while (buf_len_ < 64) buf_[buf_len_++] = 0u;
      transform(buf_.data());
      buf_len_ = 0;
    }
    while (buf_len_ < 56) buf_[buf_len_++] = 0u;
    for (int i = 7; i >= 0; --i) {
      buf_[buf_len_++] = static_cast<uint8_t>((bit_len_ >> (i * 8)) & 0xFFu);
    }
    transform(buf_.data());

    std::array<uint8_t, 32> out{};
    for (size_t i = 0; i < 8; ++i) {
      out[i * 4 + 0] = static_cast<uint8_t>((state_[i] >> 24) & 0xFFu);
      out[i * 4 + 1] = static_cast<uint8_t>((state_[i] >> 16) & 0xFFu);
      out[i * 4 + 2] = static_cast<uint8_t>((state_[i] >> 8) & 0xFFu);
      out[i * 4 + 3] = static_cast<uint8_t>(state_[i] & 0xFFu);
    }
    return out;
  }

private:
  static constexpr uint32_t rotr(uint32_t x, uint32_t n) noexcept {
    return (x >> n) | (x << (32u - n));
  }

  void transform(const uint8_t* chunk) noexcept {
    static constexpr std::array<uint32_t, 64> k = {
        0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
        0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
        0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
        0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
        0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
        0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
        0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
        0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u};

    uint32_t w[64]{};
    for (int i = 0; i < 16; ++i) {
      w[i] = (static_cast<uint32_t>(chunk[i * 4]) << 24) |
             (static_cast<uint32_t>(chunk[i * 4 + 1]) << 16) |
             (static_cast<uint32_t>(chunk[i * 4 + 2]) << 8) |
             static_cast<uint32_t>(chunk[i * 4 + 3]);
    }
    for (int i = 16; i < 64; ++i) {
      const uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
      const uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }

    uint32_t a = state_[0], b = state_[1], c = state_[2], d = state_[3];
    uint32_t e = state_[4], f = state_[5], g = state_[6], h = state_[7];
    for (int i = 0; i < 64; ++i) {
      const uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const uint32_t ch = (e & f) ^ ((~e) & g);
      const uint32_t temp1 = h + S1 + ch + k[i] + w[i];
      const uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
      const uint32_t temp2 = S0 + maj;
      h = g; g = f; f = e; e = d + temp1;
      d = c; c = b; b = a; a = temp1 + temp2;
    }

    state_[0] += a; state_[1] += b; state_[2] += c; state_[3] += d;
    state_[4] += e; state_[5] += f; state_[6] += g; state_[7] += h;
  }

  std::array<uint32_t, 8> state_{};
  std::array<uint8_t, 64> buf_{};
  size_t buf_len_ = 0;
  uint64_t bit_len_ = 0;
};

uint16_t read_u16_le(const uint8_t* p) noexcept {
  return static_cast<uint16_t>(p[0]) | (static_cast<uint16_t>(p[1]) << 8);
}

uint32_t read_u32_le(const uint8_t* p) noexcept {
  return static_cast<uint32_t>(p[0]) |
         (static_cast<uint32_t>(p[1]) << 8) |
         (static_cast<uint32_t>(p[2]) << 16) |
         (static_cast<uint32_t>(p[3]) << 24);
}

uint64_t read_u64_le(const uint8_t* p) noexcept {
  uint64_t value = 0;
  for (int i = 0; i < 8; ++i) {
    value |= static_cast<uint64_t>(p[i]) << (i * 8);
  }
  return value;
}

} // namespace

uint32_t NucArchive::crc32_update(uint32_t current, const uint8_t* data, size_t len) noexcept {
  uint32_t crc = current ^ 0xFFFFFFFFu;
  for (size_t i = 0; i < len; ++i) {
    crc = kCrcTable[(crc ^ data[i]) & 0xFFu] ^ (crc >> 8);
  }
  return crc ^ 0xFFFFFFFFu;
}

uint32_t NucArchive::crc32(const uint8_t* data, size_t len) noexcept {
  return crc32_update(0u, data, len);
}

std::array<uint8_t, 32> NucArchive::sha256(
    const uint8_t* part1,
    size_t len1,
    const uint8_t* part2,
    size_t len2) noexcept {
  Sha256Ctx ctx;
  ctx.update(part1, len1);
  ctx.update(part2, len2);
  return ctx.finalize();
}

std::string NucArchive::normalize_path(const std::string& raw_path) {
  std::string out;
  out.reserve(raw_path.size());
  for (char ch : raw_path) {
    if (ch == '\0') {
      throw NucArchiveError("Archive entry path contains NUL byte.");
    }
    out.push_back(ch == '\\' ? '/' : ch);
  }

  size_t start = 0;
  while (start < out.size() && out[start] == '/') {
    ++start;
  }
  out.erase(0, start);

  if (out.empty()) {
    throw NucArchiveError("Archive entry path must not be empty.");
  }
  if (out.size() > kMaxPathBytes) {
    throw NucArchiveError("Archive entry path exceeds maximum allowed length.");
  }

  size_t seg_start = 0;
  while (seg_start <= out.size()) {
    size_t slash = out.find('/', seg_start);
    size_t seg_end = (slash == std::string::npos) ? out.size() : slash;
    std::string seg = out.substr(seg_start, seg_end - seg_start);
    if (seg.empty() || seg == "." || seg == "..") {
      throw NucArchiveError("Archive entry path contains invalid segment: " + raw_path);
    }
    if (slash == std::string::npos) break;
    seg_start = slash + 1;
  }

  return out;
}

NucArchive NucArchive::open_file(const std::string& file_path, const NucArchiveOptions& options) {
  std::ifstream file(file_path, std::ios::binary | std::ios::ate);
  if (!file.is_open()) {
    throw NucArchiveError("Failed to open archive file: " + file_path);
  }
  const std::streamoff end_pos = file.tellg();
  if (end_pos < 0) {
    throw NucArchiveError("Failed to determine archive file size: " + file_path);
  }
  const size_t size = static_cast<size_t>(end_pos);
  std::vector<uint8_t> bytes(size);
  file.seekg(0, std::ios::beg);
  if (size > 0 && !file.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(size))) {
    throw NucArchiveError("Failed to read archive file: " + file_path);
  }
  return open_memory(std::move(bytes), options);
}

NucArchive NucArchive::open_memory(std::vector<uint8_t> bytes, const NucArchiveOptions& options) {
  NucArchive archive;
  archive.bytes_ = std::move(bytes);
  archive.max_expansion_ratio_ = options.max_expansion_ratio > 0.0
                                     ? options.max_expansion_ratio
                                     : kDefaultMaxExpansionRatio;
  archive.parse_and_verify(options);
  return archive;
}

void NucArchive::parse_and_verify(const NucArchiveOptions& options) {
  if (bytes_.size() < kHeaderSize) {
    throw NucArchiveError("Archive too small for NUC header.");
  }

  const bool is_v1 = std::memcmp(bytes_.data(), kMagicV1.data(), kMagicV1.size()) == 0;
  const bool is_v2 = std::memcmp(bytes_.data(), kMagicV2.data(), kMagicV2.size()) == 0;
  if (!is_v1 && !is_v2) {
    throw NucArchiveError("Invalid archive magic header; expected NUC1 or NUC2.");
  }

  header_.version = read_u16_le(bytes_.data() + 4);
  if ((is_v1 && header_.version != kSupportedVersion) ||
      (is_v2 && header_.version != kSupportedVersionV2)) {
    throw NucArchiveError("Unsupported NUC archive version for magic header.");
  }

  header_.flags = read_u16_le(bytes_.data() + 6);
  header_.signed_ed25519 = is_v2 && ((header_.flags & kFlagEd25519Signed) != 0);
  if (options.require_signature && !header_.signed_ed25519) {
    throw NucArchiveError("Signed NUC2 archive is required.");
  }

  const size_t trailer_size = is_v2 ? (kSha256Size + (header_.signed_ed25519 ? kEd25519SigSize : 0u)) : 0u;
  if (bytes_.size() < kHeaderSize + trailer_size) {
    throw NucArchiveError("Archive truncated inside verification trailer.");
  }
  const size_t body_end = bytes_.size() - trailer_size;

  header_.entry_count = read_u32_le(bytes_.data() + 8);
  header_.index_offset = read_u32_le(bytes_.data() + 12);
  header_.index_size = read_u32_le(bytes_.data() + 16);
  header_.archive_crc32 = read_u32_le(bytes_.data() + 20);

  if (header_.index_offset != kHeaderSize) {
    throw NucArchiveError("Invalid NUC index offset.");
  }
  if (header_.index_size > body_end - header_.index_offset) {
    throw NucArchiveError("NUC index table extends past end of archive body.");
  }

  uint32_t actual_crc = 0u;
  actual_crc = crc32_update(actual_crc, bytes_.data(), 20);
  if (body_end > kHeaderSize) {
    actual_crc = crc32_update(actual_crc, bytes_.data() + kHeaderSize, body_end - kHeaderSize);
  }
  if (actual_crc != header_.archive_crc32) {
    throw NucArchiveError("NUC archive CRC32 checksum mismatch.");
  }

  if (is_v2) {
    const uint8_t* body_ptr = body_end > kHeaderSize ? bytes_.data() + kHeaderSize : nullptr;
    const size_t body_len = body_end > kHeaderSize ? body_end - kHeaderSize : 0u;
    const auto actual_sha = sha256(bytes_.data(), 20, body_ptr, body_len);

    std::array<uint8_t, 32> expected_sha{};
    std::memcpy(expected_sha.data(), bytes_.data() + body_end, kSha256Size);
    if (actual_sha != expected_sha) {
      throw NucArchiveError("NUC2 SHA-256 manifest digest mismatch.");
    }
    header_.has_sha256 = true;
    header_.manifest_sha256 = actual_sha;

    if (header_.signed_ed25519) {
      std::array<uint8_t, 64> sig{};
      std::memcpy(sig.data(), bytes_.data() + body_end + kSha256Size, kEd25519SigSize);
      if (options.ed25519_verifier) {
        if (!options.ed25519_verifier(expected_sha, sig)) {
          throw NucArchiveError("NUC2 Ed25519 signature verification failed.");
        }
        header_.signature_verified = true;
      } else if (options.require_signature) {
        throw NucArchiveError("Ed25519 verifier callback is required for signed archive.");
      }
    }
  }

  const size_t index_end = static_cast<size_t>(header_.index_offset) + header_.index_size;
  const uint64_t data_start = static_cast<uint64_t>(index_end);
  size_t cursor = header_.index_offset;

  auto require_bytes = [&](size_t needed, const char* label) {
    if (needed > index_end - cursor) {
      throw NucArchiveError(std::string("Truncated NUC index table while reading ") + label);
    }
  };

  // Sanity cap to prevent OOM on crafted entry_count headers
  const size_t max_possible_entries = header_.index_size / 34u;
  if (header_.entry_count > max_possible_entries) {
    throw NucArchiveError("NUC entry count exceeds index table capacity.");
  }

  entries_.reserve(header_.entry_count);
  index_map_.reserve(header_.entry_count);

  for (uint32_t i = 0; i < header_.entry_count; ++i) {
    require_bytes(2, "pathLen");
    const uint16_t path_len = read_u16_le(bytes_.data() + cursor);
    cursor += 2;

    require_bytes(path_len, "path");
    std::string raw_path(reinterpret_cast<const char*>(bytes_.data() + cursor), path_len);
    cursor += path_len;
    std::string norm_path = normalize_path(raw_path);

    if (index_map_.find(norm_path) != index_map_.end()) {
      throw NucArchiveError("Duplicate NUC entry path: " + norm_path);
    }

    require_bytes(4, "compression/mimeLen");
    const uint8_t comp_raw = bytes_[cursor];
    cursor += 1;
    if (comp_raw != static_cast<uint8_t>(NucCompression::None) &&
        comp_raw != static_cast<uint8_t>(NucCompression::Deflate)) {
      throw NucArchiveError("Unsupported NUC compression method.");
    }
    cursor += 1; // reserved
    const uint16_t mime_len = read_u16_le(bytes_.data() + cursor);
    cursor += 2;

    if (mime_len > kMaxMimeBytes) {
      throw NucArchiveError("NUC entry MIME type exceeds maximum length.");
    }
    require_bytes(mime_len, "mimeType");
    std::string mime_type(reinterpret_cast<const char*>(bytes_.data() + cursor), mime_len);
    cursor += mime_len;

    require_bytes(28, "entry metadata");
    const uint64_t data_offset = read_u64_le(bytes_.data() + cursor);
    cursor += 8;
    const uint64_t compressed_size = read_u64_le(bytes_.data() + cursor);
    cursor += 8;
    const uint64_t raw_size = read_u64_le(bytes_.data() + cursor);
    cursor += 8;
    const uint32_t raw_crc32 = read_u32_le(bytes_.data() + cursor);
    cursor += 4;

    if (raw_size > kMaxEntryRawBytes) {
      throw NucArchiveError("NUC entry raw size exceeds 256 MiB safety cap.");
    }
    if (data_offset < data_start || data_offset > body_end ||
        compressed_size > static_cast<uint64_t>(body_end) - data_offset) {
      throw NucArchiveError("NUC entry payload bounds are invalid: " + norm_path);
    }

    // Zip-bomb & decompression guards
    if (comp_raw == static_cast<uint8_t>(NucCompression::Deflate)) {
      if (compressed_size == 0) {
        throw NucArchiveError("Compressed NUC entry has zero compressed_size: " + norm_path);
      }
      const double ratio = static_cast<double>(raw_size) / static_cast<double>(compressed_size);
      if (ratio > max_expansion_ratio_) {
        throw NucArchiveError("NUC entry exceeds max expansion ratio: " + norm_path);
      }
    }

    NucEntryInfo info;
    info.path = norm_path;
    info.compression = static_cast<NucCompression>(comp_raw);
    info.mime_type = std::move(mime_type);
    info.data_offset = data_offset;
    info.compressed_size = compressed_size;
    info.raw_size = raw_size;
    info.raw_crc32 = raw_crc32;

    const size_t idx = entries_.size();
    entries_.push_back(std::move(info));
    index_map_.emplace(std::move(norm_path), idx);
  }

  if (cursor != index_end) {
    throw NucArchiveError("NUC index table has unexpected trailing bytes.");
  }
}

bool NucArchive::contains(const std::string& path) const {
  try {
    const std::string norm = normalize_path(path);
    return index_map_.find(norm) != index_map_.end();
  } catch (...) {
    return false;
  }
}

std::optional<NucEntryInfo> NucArchive::find_entry(const std::string& path) const {
  const std::string norm = normalize_path(path);
  auto it = index_map_.find(norm);
  if (it == index_map_.end()) return std::nullopt;
  return entries_[it->second];
}

NucResource NucArchive::read_entry(const std::string& path) const {
  const std::string norm = normalize_path(path);
  auto it = index_map_.find(norm);
  if (it == index_map_.end()) {
    throw NucArchiveError("NUC entry not found: " + norm);
  }
  const NucEntryInfo& info = entries_[it->second];

  const uint8_t* src = bytes_.data() + static_cast<size_t>(info.data_offset);
  const size_t src_len = static_cast<size_t>(info.compressed_size);

  NucResource res;
  res.path = info.path;
  res.mime_type = info.mime_type;

  if (info.compression == NucCompression::None) {
    res.data.assign(src, src + src_len);
  } else {
    if (info.compressed_size == 0) {
      throw NucArchiveError("Compressed NUC entry has zero compressed_size: " + norm);
    }
    const double ratio = static_cast<double>(info.raw_size) / static_cast<double>(info.compressed_size);
    if (ratio > max_expansion_ratio_) {
      throw NucArchiveError("NUC entry exceeds max expansion ratio: " + norm);
    }
    if (info.raw_size > static_cast<uint64_t>(std::numeric_limits<uLongf>::max())) {
      throw NucArchiveError("NUC entry too large to decompress.");
    }
    res.data.resize(static_cast<size_t>(info.raw_size));
    uLongf dest_len = static_cast<uLongf>(res.data.size());
    if (res.data.empty()) {
      dest_len = 0;
    } else {
      const int zres = ::uncompress(
          res.data.data(),
          &dest_len,
          src,
          static_cast<uLong>(src_len));
      if (zres != Z_OK) {
        throw NucArchiveError("Failed to inflate NUC entry: " + norm);
      }
    }
    if (dest_len != info.raw_size) {
      throw NucArchiveError("NUC entry raw size mismatch after inflate: " + norm);
    }
  }

  if (res.data.size() != info.raw_size) {
    throw NucArchiveError("NUC entry raw size mismatch: " + norm);
  }

  const uint32_t actual_crc = crc32(res.data.data(), res.data.size());
  if (actual_crc != info.raw_crc32) {
    throw NucArchiveError("NUC entry CRC32 mismatch: " + norm);
  }

  return res;
}

} // namespace nucleus
