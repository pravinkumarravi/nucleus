#include "nucleus/protocol.hpp"

#include <algorithm>
#include <cstring>

namespace nucleus {
namespace {

std::vector<uint8_t> make_text_body(const std::string& text) {
  return std::vector<uint8_t>(text.begin(), text.end());
}

} // namespace

ProtocolResolver::ProtocolResolver(const NucArchive& archive, std::string default_entry)
    : archive_(archive), default_entry_(std::move(default_entry)) {}

std::string ProtocolResolver::extract_path(const std::string& url, const std::string& default_entry) {
  const std::string prefix(kSchemePrefix);
  if (url.size() < prefix.size()) {
    return "";
  }
  // Case-insensitive scheme comparison
  for (size_t i = 0; i < prefix.size(); ++i) {
    char a = url[i];
    if (a >= 'A' && a <= 'Z') a = static_cast<char>(a - 'A' + 'a');
    if (a != prefix[i]) {
      return "";
    }
  }

  std::string rest = url.substr(prefix.size());

  // Strip fragment (#...) and query (?...)
  const size_t hash_pos = rest.find('#');
  if (hash_pos != std::string::npos) rest.resize(hash_pos);
  const size_t query_pos = rest.find('?');
  if (query_pos != std::string::npos) rest.resize(query_pos);

  // Skip virtual authority host (e.g. "app" in nucleus://app/index.html)
  const size_t slash_pos = rest.find('/');
  if (slash_pos == std::string::npos) {
    return default_entry;
  }

  std::string path = rest.substr(slash_pos + 1);
  if (path.empty()) {
    return default_entry;
  }
  return path;
}

ProtocolResponse ProtocolResolver::resolve(const std::string& url) const {
  ProtocolResponse response;

  const std::string raw_path = extract_path(url, default_entry_);
  if (raw_path.empty()) {
    response.status = 400;
    response.body = make_text_body("Invalid nucleus:// URL");
    return response;
  }

  std::string normalized;
  try {
    normalized = NucArchive::normalize_path(raw_path);
  } catch (const NucArchiveError& err) {
    response.status = 403;
    response.body = make_text_body(err.what());
    return response;
  }

  if (!archive_.contains(normalized)) {
    response.status = 404;
    response.resolved_path = normalized;
    response.body = make_text_body("Resource not found in .nuc archive: " + normalized);
    return response;
  }

  try {
    NucResource res = archive_.read_entry(normalized);
    response.status = 200;
    response.mime_type = std::move(res.mime_type);
    response.body = std::move(res.data);
    response.resolved_path = std::move(res.path);
  } catch (const NucArchiveError& err) {
    response.status = 500;
    response.resolved_path = normalized;
    response.body = make_text_body(err.what());
  }

  return response;
}

} // namespace nucleus
