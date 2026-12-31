#pragma once

#include "nucleus/nuc_archive.hpp"

#include <cstdint>
#include <string>
#include <vector>

namespace nucleus {

struct ProtocolResponse {
  int status = 404;
  std::string mime_type = "text/plain; charset=utf-8";
  std::vector<uint8_t> body;
  std::string resolved_path;
};

class ProtocolResolver {
public:
  static constexpr const char* kSchemePrefix = "nucleus://";

  explicit ProtocolResolver(const NucArchive& archive, std::string default_entry = "index.html");

  // Resolves a nucleus:// URL (e.g. "nucleus://app/assets/index.js?v=1#hash") against the .nuc archive.
  ProtocolResponse resolve(const std::string& url) const;

  // Extracts and normalizes the archive-relative path from a nucleus:// URL.
  // Returns empty string if the URL does not use the nucleus:// scheme or is invalid.
  static std::string extract_path(const std::string& url, const std::string& default_entry = "index.html");

private:
  const NucArchive& archive_;
  std::string default_entry_;
};

} // namespace nucleus
