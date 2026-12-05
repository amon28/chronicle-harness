# llama.cpp for Chronicle's on-device GGUF models (decision 296). llama.cpp's own Android example's setup: its CPU
# backend built in every ARM variant (dotprod, i8mm, SVE…) and loaded at run time for the phone's chip, Arm's
# KleidiAI kernels, and our engine (llama_engine.cpp, tested on a computer by host-test/) behind a small JNI bridge.
cmake_minimum_required(VERSION 3.22)
project("chronicle_llama" LANGUAGES C CXX)
set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED true)

set(BUILD_SHARED_LIBS ON CACHE BOOL "" FORCE)
set(LLAMA_BUILD_COMMON ON CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_APP OFF CACHE BOOL "" FORCE)
set(LLAMA_OPENSSL OFF CACHE BOOL "" FORCE)
set(LLAMA_CURL OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_BACKEND_DL ON CACHE BOOL "" FORCE)
set(GGML_CPU_ALL_VARIANTS ON CACHE BOOL "" FORCE)
set(GGML_OPENMP ON CACHE BOOL "" FORCE)
set(GGML_CPU_KLEIDIAI ON CACHE BOOL "" FORCE)
set(GGML_SYSTEM_ARCH "ARM" CACHE STRING "" FORCE)

# The phone's GPU (decision 309): llama.cpp's OpenCL backend, made by Qualcomm for Adreno. It is built against Khronos'
# headers and loader (scripts/fetch-llama.sh) but the loader is not shipped (build.gradle leaves libOpenCL.so out): on the
# phone it uses the phone's own libOpenCL.so. The backend is a library of its own name, loaded only when a model is set
# to run on the GPU (llama_engine.cpp), and none of Qualcomm's prebuilt kernels are fetched.
set(CL_DIR ${CMAKE_CURRENT_LIST_DIR}/opencl)
if (ANDROID AND EXISTS ${CL_DIR}/OpenCL-Headers/CL/cl.h AND EXISTS ${CL_DIR}/OpenCL-ICD-Loader/CMakeLists.txt)
    set(OPENCL_ICD_LOADER_HEADERS_DIR ${CL_DIR}/OpenCL-Headers CACHE PATH "" FORCE)
    set(OPENCL_ICD_LOADER_BUILD_SHARED_LIBS ON CACHE BOOL "" FORCE)
    set(ENABLE_OPENCL_LAYERS OFF CACHE BOOL "" FORCE)
    add_subdirectory(${CL_DIR}/OpenCL-ICD-Loader build-opencl-loader EXCLUDE_FROM_ALL)
    # no symbol versions (the loader's version script would add OPENCL_x.y needs): the phone's own libOpenCL.so may
    # define none, or other ones
    set_target_properties(OpenCL PROPERTIES LINK_FLAGS "")
    set(OpenCL_INCLUDE_DIR ${CL_DIR}/OpenCL-Headers CACHE PATH "" FORCE)
    set(OpenCL_LIBRARY OpenCL CACHE STRING "" FORCE) # the loader's target: linked against, not shipped
    set(GGML_OPENCL ON CACHE BOOL "" FORCE)
    set(GGML_OPENCL_USE_ADRENO_KERNELS ON CACHE BOOL "" FORCE)
    set(GGML_OPENCL_USE_ADRENO_BIN_KERNELS OFF CACHE BOOL "" FORCE)
    set(GGML_OPENCL_ADRENO_BIN_KERNELS_FETCH OFF CACHE BOOL "" FORCE)
elseif (ANDROID)
    message(WARNING "No OpenCL headers/loader in ${CL_DIR} (run scripts/fetch-llama.sh): this build has no GPU for GGUF models")
endif ()

add_subdirectory(${CMAKE_CURRENT_LIST_DIR}/llama.cpp build-llama)
if (TARGET ggml-opencl)
    set_target_properties(ggml-opencl PROPERTIES OUTPUT_NAME chronicle_gpu_opencl)
endif ()

add_library(chronicle_llama SHARED chronicle_llama.cpp llama_engine.cpp)
target_compile_options(chronicle_llama PRIVATE -Wno-deprecated-declarations)
target_include_directories(chronicle_llama PRIVATE
        ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/include
        ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/common
        ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/ggml/include)
target_link_libraries(chronicle_llama llama llama-common ggml android log)

# Anima Turbo's engine on the NPU (decision 324): a program, not a library – the app starts it as its own process, so a
# crash on the NPU ends it and not the app. Named lib*.so so Android unpacks it with the libraries. Built only when
# scripts/fetch-qnn.sh has put Qualcomm's headers in qnn-sdk/ (they are not in git); llama.cpp's unicode tables do the
# tokenizers' NFC and split pattern.
set(QNN_INC ${CMAKE_CURRENT_LIST_DIR}/qnn-sdk/include/QNN)
if (ANDROID AND EXISTS ${QNN_INC}/QnnInterface.h)
    add_executable(anima_engine anima/engine_main.cpp anima/pipeline.cpp anima/lora.cpp anima/diskcache.cpp anima/qnn.cpp anima/tokenize.cpp
            llama.cpp/src/unicode.cpp llama.cpp/src/unicode-data.cpp)
    set_target_properties(anima_engine PROPERTIES PREFIX "lib" OUTPUT_NAME "anima_engine" SUFFIX ".so")
    target_include_directories(anima_engine PRIVATE ${QNN_INC} ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/vendor)
    target_compile_options(anima_engine PRIVATE -O2 -Wno-missing-field-initializers)
    target_link_libraries(anima_engine dl)
    # a program of its own, started with only the NPU runtime and the system on its library path: the C++ runtime is
    # built in, so it never looks for libc++_shared.so (decision 331: it did, and could not start)
    target_link_options(anima_engine PRIVATE -static-libstdc++)
elseif (ANDROID)
    message(WARNING "No QNN headers in ${QNN_INC} (run scripts/fetch-qnn.sh): this build has no Anima Turbo engine")
endif ()
