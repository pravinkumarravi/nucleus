#include "nucleus/nuc_archive.hpp"

#include <cassert>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <random>
#include <string>
#include <vector>

namespace {

std::vector<uint8_t> read_raw(const std::string& path) {
  std::ifstream in(path, std::ios::binary | std::ios::ate);
  assert(in.is_open());
  const auto sz = static_cast<size_t>(in.tellg());
  std::vector<uint8_t> buf(sz);
  in.seekg(0, std::ios::beg);
  if (sz > 0) {
    in.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(sz));
  }
  return buf;
}

void write_u32_le(std::vector<uint8_t>& buf, size_t offset, uint32_t val) {
  buf[offset + 0] = static_cast<uint8_t>(val & 0xFFu);
  buf[offset + 1] = static_cast<uint8_t>((val >> 8) & 0xFFu);
  buf[offset + 2] = static_cast<uint8_t>((val >> 16) & 0xFFu);
  buf[offset + 3] = static_cast<uint8_t>((val >> 24) & 0xFFu);
}

void write_u64_le(std::vector<uint8_t>& buf, size_t offset, uint64_t val) {
  for (int i = 0; i < 8; ++i) {
    buf[offset + i] = static_cast<uint8_t>((val >> (i * 8)) & 0xFFu);
  }
}

void recompute_crc(std::vector<uint8_t>& buf) {
  uint32_t crc = 0u;
  crc = nucleus::NucArchive::crc32_update(crc, buf.data(), 20);
  if (buf.size() > 24) {
    crc = nucleus::NucArchive::crc32_update(crc, buf.data() + 24, buf.size() - 24);
  }
  write_u32_le(buf, 20, crc);
}

std::vector<uint8_t> craft_single_entry(uint8_t compression, uint64_t comp_size, uint64_t raw_size) {
  // path="a.bin"(5), mime="x"(1) -> index entry = 2+5+1+1+2+1+28 = 40 bytes
  const std::string path = "a.bin";
  const std::string mime = "x";
  const uint32_t index_size = 2 + 5 + 1 + 1 + 2 + 1 + 28;
  const uint32_t data_offset = 24 + index_size;
  std::vector<uint8_t> out(data_offset + static_cast<size_t>(comp_size), 0x42u);

  std::memcpy(out.data(), "NUC1", 4);
  out[4] = 1; out[5] = 0; // version 1
  out[6] = 0; out[7] = 0; // flags 0
  write_u32_le(out, 8, 1);
  write_u32_le(out, 12, 24);
  write_u32_le(out, 16, index_size);

  size_t c = 24;
  out[c++] = 5; out[c++] = 0;
  std::memcpy(out.data() + c, path.data(), 5); c += 5;
  out[c++] = compression;
  out[c++] = 0;
  out[c++] = 1; out[c++] = 0;
  out[c++] = mime[0];
  write_u64_le(out, c, data_offset); c += 8;
  write_u64_le(out, c, comp_size); c += 8;
  write_u64_le(out, c, raw_size); c += 8;
  write_u32_le(out, c, 0u);
  recompute_crc(out);
  return out;
}

template <typename Fn>
void expect_throw(Fn&& fn, const char* label) {
  bool threw = false;
  try {
    fn();
  } catch (const nucleus::NucArchiveError&) {
    threw = true;
  }
  if (!threw) {
    std::cerr << "FAIL: expected NucArchiveError for: " << label << "\n";
    std::exit(1);
  }
}

} // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "Usage: test_nuc_fuzz <path-to-archive.nuc>\n";
    return 1;
  }

  // 1. Explicit zip-bomb & decompression guards
  expect_throw([]() {
    (void)nucleus::NucArchive::open_memory(craft_single_entry(1, 0, 100));
  }, "compressed entry with zero compressed_size");

  expect_throw([]() {
    (void)nucleus::NucArchive::open_memory(craft_single_entry(1, 10, 5000));
  }, "expansion ratio exceeding 100x");

  expect_throw([]() {
    (void)nucleus::NucArchive::open_memory(
        craft_single_entry(0, 1, nucleus::NucArchive::kMaxEntryRawBytes + 1));
  }, "raw_size exceeding 256 MiB cap");

  // 2. NUC2 SHA-256 verification vector (empty -> e3b0c442...)
  const auto empty_sha = nucleus::NucArchive::sha256(nullptr, 0, nullptr, 0);
  assert(empty_sha[0] == 0xe3 && empty_sha[1] == 0xb0 && empty_sha[2] == 0xc4 && empty_sha[3] == 0x42);

  // 3. Deterministic fuzz: 2000 mutated/truncated/random inputs must never crash or UB
  const auto seed_archive = read_raw(argv[1]);
  std::mt19937 rng(0x4E554332u);
  std::uniform_int_distribution<int> byte_dist(0, 255);
  std::uniform_int_distribution<size_t> len_dist(0, seed_archive.size() + 32);

  for (int i = 0; i < 2000; ++i) {
    std::vector<uint8_t> mutated;
    const int mode = i % 4;
    if (mode == 0) {
      // Pure random bytes
      const size_t n = len_dist(rng);
      mutated.resize(n);
      for (auto& b : mutated) b = static_cast<uint8_t>(byte_dist(rng));
    } else if (mode == 1) {
      // Truncated valid archive
      const size_t n = seed_archive.empty() ? 0 : (rng() % seed_archive.size());
      mutated.assign(seed_archive.begin(), seed_archive.begin() + static_cast<std::ptrdiff_t>(n));
    } else if (mode == 2) {
      // Flip random bytes in valid archive
      mutated = seed_archive;
      const int flips = 1 + (rng() % 5);
      for (int f = 0; f < flips && !mutated.empty(); ++f) {
        mutated[rng() % mutated.size()] ^= static_cast<uint8_t>(1 + (rng() % 255));
      }
    } else {
      // Mutate with recomputed CRC32 to stress index & bounds parser directly
      mutated = seed_archive;
      if (mutated.size() > 30) {
        const size_t pos = 4 + (rng() % (mutated.size() - 4));
        mutated[pos] ^= static_cast<uint8_t>(1 + (rng() % 255));
        recompute_crc(mutated);
      }
    }

    try {
      auto arc = nucleus::NucArchive::open_memory(std::move(mutated));
      for (const auto& entry : arc.entries()) {
        try {
          (void)arc.read_entry(entry.path);
        } catch (const nucleus::NucArchiveError&) {
        }
      }
    } catch (const nucleus::NucArchiveError&) {
    }
  }

  // 4. Huge entry_count with valid CRC must be rejected before allocation
  std::vector<uint8_t> huge_count(64, 0);
  std::memcpy(huge_count.data(), "NUC1", 4);
  huge_count[4] = 1;
  write_u32_le(huge_count, 8, 0xFFFFFFFFu);
  write_u32_le(huge_count, 12, 24);
  write_u32_le(huge_count, 16, 40);
  recompute_crc(huge_count);
  expect_throw([&]() { (void)nucleus::NucArchive::open_memory(huge_count); }, "entry_count OOM guard");

  std::cout << "PASS: test_nuc_fuzz passed zip-bomb guards, SHA-256 vector, OOM guard, and 2000 fuzz iterations\n";
  return 0;
}
