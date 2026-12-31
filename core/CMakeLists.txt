cmake_minimum_required(VERSION 3.20)
project(nucleus_core VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_C_STANDARD 11)

option(NUCLEUS_BUILD_TESTS "Build nucleus-core CTest suite" ON)
option(NUCLEUS_ENABLE_WEBVIEW "Enable webview/webview desktop backend when available" AUTO)
option(NUCLEUS_ENABLE_ASAN "Enable AddressSanitizer" OFF)
option(NUCLEUS_ENABLE_UBSAN "Enable UndefinedBehaviorSanitizer" OFF)
option(NUCLEUS_ENABLE_LSAN "Enable LeakSanitizer" OFF)
set(NUCLEUS_TEST_ARCHIVE "${CMAKE_CURRENT_BINARY_DIR}/demo-desktop.nuc" CACHE FILEPATH "Path to .nuc archive used by CTest")

if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
  if(NUCLEUS_ENABLE_ASAN)
    add_compile_options(-fsanitize=address -fno-omit-frame-pointer)
    add_link_options(-fsanitize=address)
  endif()
  if(NUCLEUS_ENABLE_UBSAN)
    add_compile_options(-fsanitize=undefined -fno-omit-frame-pointer)
    add_link_options(-fsanitize=undefined)
  endif()
  if(NUCLEUS_ENABLE_LSAN)
    add_compile_options(-fsanitize=leak -fno-omit-frame-pointer)
    add_link_options(-fsanitize=leak)
  endif()
endif()

include(FetchContent)

# Actively maintained replacement for sax1johno/qjsuv:
# Patterned on saghul/txiki.js (QuickJS-ng + libuv)
set(LIBUV_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LIBUV_BUILD_BENCH OFF CACHE BOOL "" FORCE)
FetchContent_Declare(
  libuv
  GIT_REPOSITORY https://github.com/libuv/libuv.git
  GIT_TAG v1.53.0
  GIT_SHALLOW TRUE
)

set(QJS_BUILD_CLI OFF CACHE BOOL "" FORCE)
set(QJS_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(QJS_ENABLE_INSTALL OFF CACHE BOOL "" FORCE)
set(BUILD_TESTING OFF CACHE BOOL "" FORCE)
FetchContent_Declare(
  quickjs_ng
  GIT_REPOSITORY https://github.com/quickjs-ng/quickjs.git
  GIT_TAG v0.19.0
  GIT_SHALLOW TRUE
)

FetchContent_Declare(
  webview
  GIT_REPOSITORY https://github.com/webview/webview.git
  GIT_TAG 0.12.0
  GIT_SHALLOW TRUE
)

FetchContent_MakeAvailable(libuv quickjs_ng)

find_package(ZLIB REQUIRED)
find_package(Threads REQUIRED)

add_library(nucleus_core STATIC
  src/nuc_archive.cpp
  src/protocol.cpp
  src/ipc.cpp
  src/capabilities.cpp
  src/runtime.cpp
  src/webview_host.cpp
  src/nucleus_c.cpp
)

target_include_directories(nucleus_core
  PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
    ${libuv_SOURCE_DIR}/include
    ${quickjs_ng_SOURCE_DIR}
)

target_link_libraries(nucleus_core
  PUBLIC
    uv_a
    qjs
    ZLIB::ZLIB
    Threads::Threads
)

if(WIN32)
  target_link_libraries(nucleus_core PUBLIC ws2_32 psapi iphlpapi userenv dbghelp ole32 shell32)
endif()

# Auto-detect native webview backend availability when set to AUTO
set(_nucleus_use_webview OFF)
if(NUCLEUS_ENABLE_WEBVIEW STREQUAL "ON" OR NUCLEUS_ENABLE_WEBVIEW STREQUAL "TRUE")
  set(_nucleus_use_webview ON)
elseif(NUCLEUS_ENABLE_WEBVIEW STREQUAL "AUTO")
  if(APPLE)
    set(_nucleus_use_webview ON)
  elseif(WIN32)
    find_path(_WV2_INCLUDE WebView2.h)
    if(_WV2_INCLUDE)
      set(_nucleus_use_webview ON)
    endif()
  else()
    find_package(PkgConfig QUIET)
    if(PkgConfig_FOUND)
      pkg_check_modules(_GTK_WV QUIET webkit2gtk-4.1 webkit2gtk-4.0)
      if(_GTK_WV_FOUND)
        set(_nucleus_use_webview ON)
      endif()
    endif()
  endif()
endif()

if(_nucleus_use_webview)
  FetchContent_MakeAvailable(webview)
  target_link_libraries(nucleus_core PUBLIC webview::core_static)
  target_compile_definitions(nucleus_core PUBLIC NUCLEUS_ENABLE_WEBVIEW=1)
else()
  target_compile_definitions(nucleus_core PUBLIC NUCLEUS_ENABLE_WEBVIEW=0)
endif()

if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
  target_compile_options(nucleus_core PRIVATE -Wall -Wextra -Wpedantic)
endif()

add_executable(nucleus-desktop src/main.cpp)
target_link_libraries(nucleus-desktop PRIVATE nucleus_core)

if(NUCLEUS_BUILD_TESTS)
  enable_testing()

  add_executable(test_nuc_archive tests/test_nuc_archive.cpp)
  target_link_libraries(test_nuc_archive PRIVATE nucleus_core)
  add_test(NAME nuc_archive COMMAND test_nuc_archive "${NUCLEUS_TEST_ARCHIVE}")

  add_executable(test_protocol tests/test_protocol.cpp)
  target_link_libraries(test_protocol PRIVATE nucleus_core)
  add_test(NAME protocol COMMAND test_protocol "${NUCLEUS_TEST_ARCHIVE}")

  add_executable(test_runtime tests/test_runtime.cpp)
  target_link_libraries(test_runtime PRIVATE nucleus_core)
  add_test(NAME runtime COMMAND test_runtime "${NUCLEUS_TEST_ARCHIVE}")

  add_executable(test_c_api tests/test_c_api.cpp)
  target_link_libraries(test_c_api PRIVATE nucleus_core)
  add_test(NAME c_api COMMAND test_c_api "${NUCLEUS_TEST_ARCHIVE}")

  add_executable(test_nuc_fuzz tests/test_nuc_fuzz.cpp)
  target_link_libraries(test_nuc_fuzz PRIVATE nucleus_core)
  add_test(NAME nuc_fuzz COMMAND test_nuc_fuzz "${NUCLEUS_TEST_ARCHIVE}")

  add_executable(test_capabilities tests/test_capabilities.cpp)
  target_link_libraries(test_capabilities PRIVATE nucleus_core)
  add_test(NAME capabilities COMMAND test_capabilities)
endif()
