#include "nucleus/nuc_archive.hpp"

#include <cassert>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

std::vector<uint8_t> read_raw_file(const std::string& path) {
  std::ifstream in(path, std::ios::binary | std::ios::ate);
  if (!in.is_open()) {
    throw std::runtime_error("Cannot open fixture: " + path);
  }
  const auto sz = static_cast<size_t>(in.tellg());
  std::vector<uint8_t> buf(sz);
  in.seekg(0, std::ios::beg);
  in.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(sz));
  return buf;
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
    std::cerr << "Usage: test_nuc_archive <path-to-archive.nuc>\n";
    return 1;
  }

  const std::string archive_path = argv[1];

  // 1. CRC32 vector
  const std::string vec = "123456789";
  const uint32_t crc = nucleus::NucArchive::crc32(
      reinterpret_cast<const uint8_t*>(vec.data()), vec.size());
  assert(crc == 0xCBF43926u);

  // 2. Round-trip read of archive packed by Node.js
  auto archive = nucleus::NucArchive::open_file(archive_path);
  assert(archive.header().version == 1);
  assert(archive.contains("index.html"));
  assert(!archive.contains("../secret.txt"));

  auto html = archive.read_entry("index.html");
  const std::string html_text(html.data.begin(), html.data.end());
  assert(html_text.find("<!doctype html>") != std::string::npos ||
         html_text.find("<html") != std::string::npos);
  assert(html.mime_type.find("text/html") != std::string::npos);

  // 3. Corruption / bounds / magic / traversal rejections
  auto raw = read_raw_file(archive_path);

  auto truncated = raw;
  truncated.resize(12);
  expect_throw([&]() { (void)nucleus::NucArchive::open_memory(truncated); }, "truncated header");

  auto bad_magic = raw;
  bad_magic[0] = 'X';
  expect_throw([&]() { (void)nucleus::NucArchive::open_memory(bad_magic); }, "bad magic");

  auto flipped = raw;
  flipped.back() ^= 0xFFu;
  expect_throw([&]() { (void)nucleus::NucArchive::open_memory(flipped); }, "corrupted payload CRC32");

  expect_throw([&]() { (void)archive.read_entry("../etc/passwd"); }, "path traversal");
  expect_throw([&]() { (void)archive.read_entry("does-not-exist.js"); }, "missing entry");

  std::cout << "PASS: test_nuc_archive verified " << archive.entries().size()
            << " entries from " << archive_path << "\n";
  return 0;
}
