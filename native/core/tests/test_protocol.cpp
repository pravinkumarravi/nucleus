#include "nucleus/nuc_archive.hpp"
#include "nucleus/protocol.hpp"

#include <cassert>
#include <iostream>
#include <string>

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "Usage: test_protocol <path-to-archive.nuc>\n";
    return 1;
  }

  auto archive = nucleus::NucArchive::open_file(argv[1]);
  nucleus::ProtocolResolver resolver(archive, "index.html");

  // Default entry resolution
  auto root = resolver.resolve("nucleus://app/");
  assert(root.status == 200);
  assert(root.resolved_path == "index.html");
  assert(root.mime_type.find("text/html") != std::string::npos);

  // Query & hash stripping
  auto queried = resolver.resolve("nucleus://app/index.html?v=123#section");
  assert(queried.status == 200);
  assert(queried.resolved_path == "index.html");

  // Missing asset -> 404
  auto missing = resolver.resolve("nucleus://app/assets/nope.js");
  assert(missing.status == 404);

  // Path traversal -> 403
  auto traversal = resolver.resolve("nucleus://app/../secret.txt");
  assert(traversal.status == 403);

  // Invalid scheme -> 400
  auto bad_scheme = resolver.resolve("https://example.com/index.html");
  assert(bad_scheme.status == 400);

  std::cout << "PASS: test_protocol verified nucleus:// resolution, query stripping, 404, 403, and 400\n";
  return 0;
}
