#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(_WIN32)
  #if defined(NUCLEUS_CORE_BUILD_SHARED)
    #define NUCLEUS_API __declspec(dllexport)
  #else
    #define NUCLEUS_API
  #endif
#else
  #define NUCLEUS_API __attribute__((visibility("default")))
#endif

typedef struct NucleusArchiveHandle NucleusArchiveHandle;
typedef struct NucleusRuntimeHandle NucleusRuntimeHandle;

typedef struct NucleusBuffer {
  uint8_t* data;
  size_t len;
  char* mime_type;
  int status;
} NucleusBuffer;

typedef struct NucleusIpcResponse {
  int ok;
  char* payload;
} NucleusIpcResponse;

/* Shared status codes */
#define NUCLEUS_OK 0
#define NUCLEUS_ERR_INVALID_ARG -1
#define NUCLEUS_ERR_ARCHIVE -2
#define NUCLEUS_ERR_NOT_FOUND -3
#define NUCLEUS_ERR_PERMISSION -4
#define NUCLEUS_ERR_RUNTIME -5

/* Archive API (shared by Desktop, Android JNI, and iOS Swift) */
NUCLEUS_API NucleusArchiveHandle* nucleus_archive_open_file(
    const char* file_path,
    char* err_buf,
    size_t err_buf_len);

NUCLEUS_API NucleusArchiveHandle* nucleus_archive_open_memory(
    const uint8_t* bytes,
    size_t len,
    char* err_buf,
    size_t err_buf_len);

NUCLEUS_API void nucleus_archive_close(NucleusArchiveHandle* handle);

NUCLEUS_API uint32_t nucleus_archive_entry_count(const NucleusArchiveHandle* handle);
NUCLEUS_API uint16_t nucleus_archive_version(const NucleusArchiveHandle* handle);
NUCLEUS_API int nucleus_archive_contains(const NucleusArchiveHandle* handle, const char* path);

NUCLEUS_API int nucleus_archive_read_entry(
    const NucleusArchiveHandle* handle,
    const char* path,
    NucleusBuffer* out_buf,
    char* err_buf,
    size_t err_buf_len);

NUCLEUS_API int nucleus_protocol_resolve(
    const NucleusArchiveHandle* handle,
    const char* default_entry,
    const char* url,
    NucleusBuffer* out_buf);

NUCLEUS_API void nucleus_buffer_free(NucleusBuffer* buf);

/* Runtime & IPC API */
NUCLEUS_API NucleusRuntimeHandle* nucleus_runtime_create(char* err_buf, size_t err_buf_len);
NUCLEUS_API void nucleus_runtime_destroy(NucleusRuntimeHandle* handle);

NUCLEUS_API int nucleus_runtime_mount_archive_file(
    NucleusRuntimeHandle* handle,
    const char* archive_path,
    const char* default_entry,
    char* err_buf,
    size_t err_buf_len);

NUCLEUS_API int nucleus_runtime_set_permissions(
    NucleusRuntimeHandle* handle,
    const char* const* permissions,
    size_t count);

NUCLEUS_API NucleusIpcResponse nucleus_runtime_ipc_invoke(
    NucleusRuntimeHandle* handle,
    const char* channel,
    const char* payload_json);

NUCLEUS_API int nucleus_runtime_eval(
    NucleusRuntimeHandle* handle,
    const char* code,
    const char* filename,
    char* out_buf,
    size_t out_buf_len,
    char* err_buf,
    size_t err_buf_len);

NUCLEUS_API void nucleus_ipc_response_free(NucleusIpcResponse* resp);

/* WebView bind helper: parses JSON array [channel, payloadJson] and dispatches cleanly */
NUCLEUS_API NucleusIpcResponse nucleus_webview_dispatch_bind(
    NucleusRuntimeHandle* handle,
    const char* bind_args_json);

/* Returns malloc-allocated copy owned by caller; free via nucleus_string_free */
NUCLEUS_API void nucleus_string_free(char* str);

#ifdef __cplusplus
}
#endif
