#!/bin/bash
# Decision 367 – the LoRA slots prototype: one picture size of the drawing model, the Standard (8-bit) version, as
# two graphs in each piece's file that share their weights:
#   s<size>  the plain graph, as today
#   l<size>  the same with a LoRA slot on every layer a LoRA trains (export_lora_slots.py)
# It also builds the plain graph alone, to show what the second graph costs in size.
#
#   source <QAIRT>/bin/envsetup.sh
#   export MODELS=... WORK=... PY=...          # the same as for the build (JANIMA's or NovaAnime's own folders)
#   B=~/nova/anima-qnn-8elite/build/anima SIZE=768x768 ~/chronicle-harness/scripts/novaanime/build_lora_slots.sh
#
# Writes $WORK/qnn/lora/<size>/both/part0..3.bin (both graphs) and plain/part0..3.bin (the plain graph alone).
#
# Decision 374: a variant of the slot layout, to compare its speed on the phone:
#   VARIANT=nomods SLOT_ARGS="--no-mods"    no slots on the 6 modulation layers (kohya's LoRAs do not train them)
#   VARIANT=r16    SLOT_ARGS="--rank 16"    slots of rank 16 instead of 32
# A variant goes to $WORK/onnx_lora/<size>-<variant> and $WORK/qnn/lora/<size>-<variant>/both; its plain graph is the
# same as without a variant, so the plain graph alone is not built for it.
# Each step is skipped when its output is there; delete $WORK/qnn/lora/<size> to start again.
set -e -o pipefail
trap 'echo "FAILED at line $LINENO"' ERR
: "${B:?set B to the anima folder of the published build, the one with anima_qnn.py}"
SIZE=${SIZE:-768x768}
VARIANT=${VARIANT:-}
SLOT_ARGS=${SLOT_ARGS:-}
[ -n "$VARIANT" ] || [ -z "$SLOT_ARGS" ] || { echo "SLOT_ARGS needs a VARIANT name, so the builds do not mix"; exit 1; }
ME=$(cd "$(dirname "$0")" && pwd)
source "$B/../common/settings.sh" # COMMON, HTP_LIB, PYX; stops when QAIRT is not set up
O=$WORK/onnx_lora/$SIZE${VARIANT:+-$VARIANT}
Q=$WORK/qnn/lora/$SIZE${VARIANT:+-$VARIANT}
mkdir -p "$Q/both" "$Q/plain"

# 1. both graphs as ONNX, checked in fp32 first (about 15 GB of memory, as the build's own export)
if [ ! -f "$O/lora_slots.json" ]; then
  t0=$(date +%s)
  $PYX -I "$ME/export_lora_slots.py" --build "$B" --model "$MODELS/anima-turbo-v1.1.safetensors" \
    --ll "$MODELS/anima-lllite-any-test-like-v2.safetensors" --work "$WORK" --size "$SIZE" --out "$O" --check $SLOT_ARGS
  echo "exported in $(($(date +%s) - t0)) s"
fi
cp "$O/lora_slots.json" "$Q/both/"

# 2. each graph to an 8-bit DLC, as the build makes the Standard version
conv() { # conv <piece> <plain|slots> <graph name>
  local k=$1 kind=$2 name=$3 W=$Q/work/p$1
  [ -f "$W/q/$name.dlc" ] && return 0
  mkdir -p "$W/q"
  $PYX "$COMMON/make_overrides.py" "$O/part$k/$kind/part$k.onnx" "$W/ov_$name.json" 8 > "$W/log_$name.txt"
  qairt-converter --input_network "$O/part$k/$kind/part$k.onnx" --float_bitwidth 16 --quantization_overrides "$W/ov_$name.json" \
    --output_path "$W/$name.dlc" >> "$W/log_$name.txt" 2>&1
  qairt-quantizer -i "$W/$name.dlc" -o "$W/q/$name.dlc" --enable_float_fallback --float_bitwidth 16 >> "$W/log_$name.txt" 2>&1
  rm -f "$W/$name.dlc"
}
for k in 0 1 2 3; do
  conv $k plain "s$SIZE" || { echo "FAILED: piece $k plain (see $Q/work/p$k/log_s$SIZE.txt)"; exit 1; }
  conv $k slots "l$SIZE" || { echo "FAILED: piece $k slots (see $Q/work/p$k/log_l$SIZE.txt)"; exit 1; }
  echo "piece $k converted"
done

# 3. one file per piece: both graphs sharing their weights, and the plain graph alone for comparison
ctx() { # ctx <piece> <out folder> <graph names...>
  local k=$1 out=$2 W=$Q/work/p$1
  shift 2
  [ -f "$out/part$k.bin" ] && return 0
  local list="" names=""
  for g in "$@"; do list="$list$W/q/$g.dlc,"; names="$names\"$g\","; done
  local cfg=$W/htp_$(basename "$out").json
  echo "{\"graphs\":[{\"graph_names\":[${names%,}],\"vtcm_mb\":0,\"O\":3}],\"devices\":[{\"soc_model\":69,\"dsp_arch\":\"v79\",\"cores\":[{\"core_id\":0,\"perf_profile\":\"burst\",\"rpc_control_latency\":100}]}],\"context\":{\"weight_sharing_enabled\":true}}" > "$cfg"
  echo "{\"backend_extensions\":{\"shared_library_path\":\"$HTP_LIB/libQnnHtpNetRunExtensions.so\",\"config_file_path\":\"$cfg\"}}" > "$W/ctx_$(basename "$out").json"
  qnn-context-binary-generator --backend "$HTP_LIB/libQnnHtp.so" --model "$HTP_LIB/libQnnModelDlc.so" \
    --dlc_path "${list%,}" --binary_file "tmp_part$k" --output_dir "$out" --config_file "$W/ctx_$(basename "$out").json" \
    --log_level error > "$W/gen_$(basename "$out").log" 2>&1
  [ -s "$out/tmp_part$k.bin" ] && mv "$out/tmp_part$k.bin" "$out/part$k.bin"
}
for k in 0 1 2 3; do
  t0=$(date +%s)
  ctx $k "$Q/both" "s$SIZE" "l$SIZE" || { echo "FAILED: piece $k, both graphs (see $Q/work/p$k/gen_both.log)"; exit 1; }
  if [ -z "$VARIANT" ]; then
    ctx $k "$Q/plain" "s$SIZE" || { echo "FAILED: piece $k, plain alone (see $Q/work/p$k/gen_plain.log)"; exit 1; }
    echo "piece $k: both $(du -h "$Q/both/part$k.bin" | cut -f1), plain alone $(du -h "$Q/plain/part$k.bin" | cut -f1) ($(($(date +%s) - t0)) s)"
  else
    echo "piece $k: both $(du -h "$Q/both/part$k.bin" | cut -f1) ($(($(date +%s) - t0)) s)"
  fi
done
if [ -z "$VARIANT" ]; then
  echo "Sizes: both $(du -ch "$Q"/both/part*.bin | tail -1 | cut -f1), plain alone $(du -ch "$Q"/plain/part*.bin | tail -1 | cut -f1)"
else
  echo "Sizes ($VARIANT): both $(du -ch "$Q"/both/part*.bin | tail -1 | cut -f1)"
fi
echo DONE
