# Copied to chronicle/BUILD inside a LiteRT-LM checkout by build-omni.sh (decision 463).
load("@rules_cc//cc:defs.bzl", "cc_binary")

cc_binary(
    name = "asr_omni",
    srcs = ["asr_omni.cc"],
    deps = [
        "//omni:omni_engine",
        "//omni:omni_session",
        "//omni/base:io_types",
        "//omni/speech2text:qwen3_asr",  # registers qwen3-asr-0.6b (alwayslink)
        "//runtime/executor:default_gpu_accelerator",  # as omni_runner links it: --backend gpu where the phone has it
        "//runtime/proto:speech2text_session_config_cc_proto",
        "@com_google_absl//absl/status",
        "@com_google_absl//absl/status:statusor",
    ],
)
