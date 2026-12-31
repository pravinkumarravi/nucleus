#pragma once

#include <array>
#include <cstdint>
#include <functional>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

namespace nucleus {

enum class NucCompression : uint8_t {
  None = 0,
  Deflate = 1
};

class NucArchiveError : public std::runtime_error {
public:
  explicit NucArchiveError(const std::string& message)
      : std::runtime_error(message) {}
};

using Ed25519Verifier = std::function<bool(const std::array<uint8_t, 32>& digest, const std::array<uint8_t, 64>& signature)>;

struct NucArchiveOptions {
  double max_expansion_ratio = 100.0;
  bool require_signature = false;
  Ed25519Verifier ed25519_verifier{};
};

struct NucHeader {
  uint16_t version = 0;
  uint16_t flags = 0;
  uint32_t entry_count = 0;
  uint32_t index_offset = 0;
  uint32_t index_size = 0;
  uint32_t archive_crc32 = 0;
  bool has_sha256 = false;
  bool signed_ed25519 = false;
  bool signature_verified = false;
  std::array<uint8_t, 32> manifest_sha256{};
};

struct NucEntryInfo {
  std::string path;
  NucCompression compression = NucCompression::None;
  std::string mime_type;
  uint64_t data_offset = 0;
  uint64_t compressed_size = 0;
  uint64_t raw_size = 0;
  uint32_t raw_crc32 = 0;
};

struct NucResource {
  std::string path;
  std::string mime_type;
  std::vector<uint8_t> data;
};

class NucArchive {
public:
  static constexpr uint16_t kSupportedVersion = 1;
  static constexpr uint16_t kSupportedVersionV2 = 2;
  static constexpr uint16_t kFlagEd25519Signed = 1;
  static constexpr uint32_t kHeaderSize = 24;
  static constexpr uint32_t kSha256Size = 32;
  static constexpr uint32_t kEd25519SigSize = 64;
  static constexpr uint64_t kMaxEntryRawBytes = 256ULL * 1024ULL * 1024ULL;
  static constexpr double kDefaultMaxExpansionRatio = 100.0;

  NucArchive() = default;
  ~NucArchive() = default;

  NucArchive(const NucArchive&) = delete;
  NucArchive& operator=(const NucArchive&) = delete;
  NucArchive(NucArchive&&) noexcept = default;
  NucArchive& operator=(NucArchive&&) noexcept = default;

  static NucArchive open_file(const std::string& file_path, const NucArchiveOptions& options = {});
  static NucArchive open_memory(std::vector<uint8_t> bytes, const NucArchiveOptions& options = {});

  static uint32_t crc32_update(uint32_t current, const uint8_t* data, size_t len) noexcept;
  static uint32_t crc32(const uint8_t* data, size_t len) noexcept;
  static std::array<uint8_t, 32> sha256(const uint8_t* part1, size_t len1, const uint8_t* part2, size_t len2) noexcept;
  static std::string normalize_path(const std::string& raw_path);

  const NucHeader& header() const noexcept { return header_; }
  const std::vector<NucEntryInfo>& entries() const noexcept { return entries_; }
  bool contains(const std::string& path) const;
  std::optional<NucEntryInfo> find_entry(const std::string& path) const;
  NucResource read_entry(const std::string& path) const;

private:
  void parse_and_verify(const NucArchiveOptions& options);

  std::vector<uint8_t> bytes_;
  NucHeader header_;
  std::vector<NucEntryInfo> entries_;
  std::unordered_map<std::string, size_t> index_map_;
  double max_expansion_ratio_ = kDefaultMaxExpansionRatio;
};

} // namespace nucleus
