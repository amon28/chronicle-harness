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
set(LLAMA_BUILD_MTMD ON CACHE BOOL "" FORCE) # the speech model's audio encoder (decision 421)
set(MTMD_VIDEO OFF CACHE BOOL "" FORCE)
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

# The Snapdragon NPU for GGUF speech models (decision 425): llama.cpp's Hexagon backend, made by Qualcomm. Built only when
# scripts/fetch-hexagon.sh has put Qualcomm's Hexagon SDK in hexagon-sdk/ (not in git). Like the GPU backend it is a
# library of its own name, so the start does not load it: it is loaded when a speech model is asked to run on the NPU.
set(HEX_SDK ${CMAKE_CURRENT_LIST_DIR}/hexagon-sdk)
if (ANDROID AND EXISTS ${HEX_SDK}/hexagon_sdk.json)
    file(GLOB HEX_TOOLS LIST_DIRECTORIES true ${HEX_SDK}/tools/HEXAGON_Tools/*)
    set(GGML_HEXAGON ON CACHE BOOL "" FORCE)
    set(HEXAGON_SDK_ROOT ${HEX_SDK} CACHE PATH "" FORCE)
    set(HEXAGON_TOOLS_ROOT ${HEX_TOOLS} CACHE PATH "" FORCE)
    set(PREBUILT_LIB_DIR "android_aarch64" CACHE STRING "" FORCE) # the SDK's Android-side libraries (its Snapdragon preset)
elseif (ANDROID)
    message(WARNING "No Hexagon SDK in ${HEX_SDK} (run scripts/fetch-hexagon.sh): this build has no NPU for GGUF models")
endif ()

add_subdirectory(${CMAKE_CURRENT_LIST_DIR}/llama.cpp build-llama)
if (TARGET ggml-hexagon)
    set_target_properties(ggml-hexagon PROPERTIES OUTPUT_NAME chronicle_npu_hexagon)
    # the NPU's own side, one library per Hexagon version (8 Gen 2 v73, 8 Gen 3 v75, 8 Elite v79, 8 Elite Gen 5 v81, v85),
    # put next to the backend in the app's lib folder, where it looks for them
    get_target_property(HEX_BIN ggml-hexagon BINARY_DIR)
    set(HEX_COPY)
    foreach (V v73 v75 v79 v81 v85)
        list(APPEND HEX_COPY COMMAND ${CMAKE_COMMAND} -E copy ${HEX_BIN}/libggml-htp-${V}.so ${CMAKE_LIBRARY_OUTPUT_DIRECTORY}/libggml-htp-${V}.so)
    endforeach ()
    # the Android build makes only library targets and packs what is in the library folder: the copy hangs on ours
    add_custom_target(chronicle_htp_skels ${HEX_COPY})
    add_dependencies(chronicle_htp_skels ggml-hexagon htp-v73 htp-v75 htp-v79 htp-v81 htp-v85)
    set(CHRONICLE_NPU ON)
endif ()
if (TARGET ggml-opencl)
    set_target_properties(ggml-opencl PROPERTIES OUTPUT_NAME chronicle_gpu_opencl)
endif ()

add_library(chronicle_llama SHARED chronicle_llama.cpp llama_engine.cpp asr_engine.cpp asr_jni.cpp)
target_compile_options(chronicle_llama PRIVATE -Wno-deprecated-declarations)
target_include_directories(chronicle_llama PRIVATE
        ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/include
        ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/common
        ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/ggml/include
        ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/tools/mtmd)
target_link_libraries(chronicle_llama llama llama-common mtmd ggml android log)
if (CHRONICLE_NPU)
    add_dependencies(chronicle_llama chronicle_htp_skels)
endif ()

# NeuTTS Mini 1, the on-device voice (decision 655): Neuphonic's own library, built apart by scripts/fetch-neutts.sh (not
# in git; its ggml is of another version and stays hidden inside it), and our bridge to it.
set(NEUTTS_DIR ${CMAKE_CURRENT_LIST_DIR}/neutts)
if (ANDROID AND EXISTS ${NEUTTS_DIR}/lib/${ANDROID_ABI}/libneutts.so AND EXISTS ${NEUTTS_DIR}/include/neutts.h)
    add_library(neutts SHARED IMPORTED)
    set_target_properties(neutts PROPERTIES IMPORTED_LOCATION ${NEUTTS_DIR}/lib/${ANDROID_ABI}/libneutts.so)
    add_library(chronicle_neutts SHARED neutts/neutts_jni.cpp)
    target_include_directories(chronicle_neutts PRIVATE ${NEUTTS_DIR}/include)
    target_link_libraries(chronicle_neutts neutts)
elseif (ANDROID)
    message(WARNING "No NeuTTS library in ${NEUTTS_DIR} (run scripts/fetch-neutts.sh): this build has no NeuTTS voice")
endif ()

# Qwen3-ASR 0.6B on the 8 Elite's NPU (decision 426): a program as anima_engine is, around LiteRT's graph built for that
# chip. LiteRT is opened at run time (dlopen), so it builds without LiteRT or Qualcomm's headers; nlohmann/json reads
# the model's vocabulary.
if (ANDROID)
    add_executable(asr_npu asr_npu/engine_main.cpp asr_npu/front.cpp)
    set_target_properties(asr_npu PROPERTIES PREFIX "lib" OUTPUT_NAME "asr_npu" SUFFIX ".so")
    target_include_directories(asr_npu PRIVATE ${CMAKE_CURRENT_LIST_DIR}/llama.cpp/vendor)
    target_compile_options(asr_npu PRIVATE -O2)
    target_link_libraries(asr_npu dl)
    target_link_options(asr_npu PRIVATE -static-libstdc++)
    # AGP builds only the libraries: build it with the llama library, as the Hexagon skels are
    add_dependencies(chronicle_llama asr_npu)
endif ()

# Anima Turbo's engine on the NPU (decision 324): a program, not a library – the app starts it as its own process, so a
# crash on the NPU ends it and not the app. Named lib*.so so Android unpacks it with the libraries. Built only when
# scripts/fetch-qnn.sh has put Qualcomm's headers in qnn-sdk/ (they are not in git); llama.cpp's unicode tables do the
# tokenizers' NFC and split pattern.
set(QNN_INC ${CMAKE_CURRENT_LIST_DIR}/qnn-sdk/include/QNN)
if (ANDROID AND EXISTS ${QNN_INC}/QnnInterface.h)
    add_executable(anima_engine anima/engine_main.cpp anima/pipeline.cpp anima/schedule.cpp anima/lora.cpp anima/diskcache.cpp anima/qnn.cpp anima/tokenize.cpp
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
