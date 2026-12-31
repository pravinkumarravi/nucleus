#include "nucleus/nucleus_c.h"

#include "nucleus/nuc_archive.hpp"
#include "nucleus/protocol.hpp"
#include "nucleus/runtime.hpp"
#include "nucleus/webview_host.hpp"

#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

struct NucleusArchiveHandle {
  std::shared_ptr<nucleus::NucArchive> archive;
};

struct NucleusRuntimeHandle {
  std::unique_ptr<nucleus::NucleusRuntime> runtime;
};

namespace {

void copy_error(char* err_buf, size_t err_buf_len, const std::string& msg) {
  if (!err_buf || err_buf_len == 0) return;
  const size_t n = std::min(err_buf_len - 1, msg.size());
  std::memcpy(err_buf, msg.data(), n);
  err_buf[n] = '\0';
}

char* dup_cstr(const std::string& s) {
  char* out = static_cast<char*>(std::malloc(s.size() + 1));
  if (!out) return nullptr;
  std::memcpy(out, s.data(), s.size());
  out[s.size()] = '\0';
  return out;
}

void fill_buffer(NucleusBuffer* out_buf, int status, const std::string& mime, const std::vector<uint8_t>& body) {
  out_buf->status = status;
  out_buf->mime_type = dup_cstr(mime);
  out_buf->len = body.size();
  if (!body.empty()) {
    out_buf->data = static_cast<uint8_t*>(std::malloc(body.size()));
    if (out_buf->data) {
      std::memcpy(out_buf->data, body.data(), body.size());
    } else {
      out_buf->len = 0;
    }
  } else {
    out_buf->data = nullptr;
  }
}

} // namespace

extern "C" {

NucleusArchiveHandle* nucleus_archive_open_file(const char* file_path, char* err_buf, size_t err_buf_len) {
  if (!file_path) {
    copy_error(err_buf, err_buf_len, "file_path is null");
    return nullptr;
  }
  try {
    auto arc = std::make_shared<nucleus::NucArchive>(nucleus::NucArchive::open_file(file_path));
    return new NucleusArchiveHandle{std::move(arc)};
  } catch (const std::exception& err) {
    copy_error(err_buf, err_buf_len, err.what());
    return nullptr;
  }
}

NucleusArchiveHandle* nucleus_archive_open_memory(
    const uint8_t* bytes,
    size_t len,
    char* err_buf,
    size_t err_buf_len) {
  if (!bytes && len > 0) {
    copy_error(err_buf, err_buf_len, "bytes pointer is null with non-zero length");
    return nullptr;
  }
  try {
    std::vector<uint8_t> vec;
    if (len > 0) vec.assign(bytes, bytes + len);
    auto arc = std::make_shared<nucleus::NucArchive>(nucleus::NucArchive::open_memory(std::move(vec)));
    return new NucleusArchiveHandle{std::move(arc)};
  } catch (const std::exception& err) {
    copy_error(err_buf, err_buf_len, err.what());
    return nullptr;
  }
}

void nucleus_archive_close(NucleusArchiveHandle* handle) {
  delete handle;
}

uint32_t nucleus_archive_entry_count(const NucleusArchiveHandle* handle) {
  if (!handle || !handle->archive) return 0;
  return static_cast<uint32_t>(handle->archive->entries().size());
}

uint16_t nucleus_archive_version(const NucleusArchiveHandle* handle) {
  if (!handle || !handle->archive) return 0;
  return handle->archive->header().version;
}

int nucleus_archive_contains(const NucleusArchiveHandle* handle, const char* path) {
  if (!handle || !handle->archive || !path) return 0;
  return handle->archive->contains(path) ? 1 : 0;
}

int nucleus_archive_read_entry(
    const NucleusArchiveHandle* handle,
    const char* path,
    NucleusBuffer* out_buf,
    char* err_buf,
    size_t err_buf_len) {
  if (!handle || !handle->archive || !path || !out_buf) {
    copy_error(err_buf, err_buf_len, "invalid argument");
    return NUCLEUS_ERR_INVALID_ARG;
  }
  out_buf->data = nullptr;
  out_buf->len = 0;
  out_buf->mime_type = nullptr;
  out_buf->status = 0;

  try {
    if (!handle->archive->contains(path)) {
      copy_error(err_buf, err_buf_len, std::string("entry not found: ") + path);
      return NUCLEUS_ERR_NOT_FOUND;
    }
    const auto res = handle->archive->read_entry(path);
    fill_buffer(out_buf, 200, res.mime_type, res.data);
    return NUCLEUS_OK;
  } catch (const std::exception& err) {
    copy_error(err_buf, err_buf_len, err.what());
    return NUCLEUS_ERR_ARCHIVE;
  }
}

int nucleus_protocol_resolve(
    const NucleusArchiveHandle* handle,
    const char* default_entry,
    const char* url,
    NucleusBuffer* out_buf) {
  if (!handle || !handle->archive || !url || !out_buf) {
    return NUCLEUS_ERR_INVALID_ARG;
  }
  out_buf->data = nullptr;
  out_buf->len = 0;
  out_buf->mime_type = nullptr;
  out_buf->status = 0;

  const std::string entry = default_entry ? default_entry : "index.html";
  nucleus::ProtocolResolver resolver(*handle->archive, entry);
  const auto res = resolver.resolve(url);
  fill_buffer(out_buf, res.status, res.mime_type, res.body);
  return res.status == 200 ? NUCLEUS_OK : NUCLEUS_ERR_NOT_FOUND;
}

void nucleus_buffer_free(NucleusBuffer* buf) {
  if (!buf) return;
  std::free(buf->data);
  std::free(buf->mime_type);
  buf->data = nullptr;
  buf->mime_type = nullptr;
  buf->len = 0;
  buf->status = 0;
}

NucleusRuntimeHandle* nucleus_runtime_create(char* err_buf, size_t err_buf_len) {
  try {
    return new NucleusRuntimeHandle{std::make_unique<nucleus::NucleusRuntime>()};
  } catch (const std::exception& err) {
    copy_error(err_buf, err_buf_len, err.what());
    return nullptr;
  }
}

void nucleus_runtime_destroy(NucleusRuntimeHandle* handle) {
  delete handle;
}

int nucleus_runtime_mount_archive_file(
    NucleusRuntimeHandle* handle,
    const char* archive_path,
    const char* default_entry,
    char* err_buf,
    size_t err_buf_len) {
  if (!handle || !handle->runtime || !archive_path) {
    copy_error(err_buf, err_buf_len, "invalid argument");
    return NUCLEUS_ERR_INVALID_ARG;
  }
  try {
    auto arc = std::make_shared<nucleus::NucArchive>(nucleus::NucArchive::open_file(archive_path));
    handle->runtime->mount_archive(std::move(arc), default_entry ? default_entry : "index.html");
    return NUCLEUS_OK;
  } catch (const std::exception& err) {
    copy_error(err_buf, err_buf_len, err.what());
    return NUCLEUS_ERR_ARCHIVE;
  }
}

int nucleus_runtime_set_permissions(
    NucleusRuntimeHandle* handle,
    const char* const* permissions,
    size_t count) {
  if (!handle || !handle->runtime) return NUCLEUS_ERR_INVALID_ARG;
  std::vector<std::string> perms;
  perms.reserve(count);
  for (size_t i = 0; i < count; ++i) {
    if (permissions && permissions[i]) {
      perms.emplace_back(permissions[i]);
    }
  }
  handle->runtime->ipc().set_permissions(std::move(perms));
  return NUCLEUS_OK;
}

NucleusIpcResponse nucleus_runtime_ipc_invoke(
    NucleusRuntimeHandle* handle,
    const char* channel,
    const char* payload_json) {
  if (!handle || !handle->runtime || !channel) {
    return NucleusIpcResponse{0, dup_cstr("invalid argument")};
  }
  const auto res = handle->runtime->ipc().invoke(channel, payload_json ? payload_json : "null");
  return NucleusIpcResponse{res.ok ? 1 : 0, dup_cstr(res.payload)};
}

int nucleus_runtime_eval(
    NucleusRuntimeHandle* handle,
    const char* code,
    const char* filename,
    char* out_buf,
    size_t out_buf_len,
    char* err_buf,
    size_t err_buf_len) {
  if (!handle || !handle->runtime || !code) {
    copy_error(err_buf, err_buf_len, "invalid argument");
    return NUCLEUS_ERR_INVALID_ARG;
  }
  const auto res = handle->runtime->eval(code, filename ? filename : "<c-api>");
  if (!res.ok) {
    copy_error(err_buf, err_buf_len, res.error);
    return NUCLEUS_ERR_RUNTIME;
  }
  copy_error(out_buf, out_buf_len, res.value);
  return NUCLEUS_OK;
}

void nucleus_ipc_response_free(NucleusIpcResponse* resp) {
  if (!resp) return;
  std::free(resp->payload);
  resp->payload = nullptr;
  resp->ok = 0;
}

NucleusIpcResponse nucleus_webview_dispatch_bind(
    NucleusRuntimeHandle* handle,
    const char* bind_args_json) {
  if (!handle || !handle->runtime || !bind_args_json) {
    return NucleusIpcResponse{0, dup_cstr("invalid argument")};
  }
  const auto res = nucleus::WebViewHost::dispatch_bind_call(*handle->runtime, bind_args_json);
  return NucleusIpcResponse{res.ok ? 1 : 0, dup_cstr(res.payload)};
}

void nucleus_string_free(char* str) {
  std::free(str);
}

} // extern "C"
