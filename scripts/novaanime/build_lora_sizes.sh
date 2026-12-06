#!/bin/bash
# Decision 378 – the drawing model with LoRA slots at every picture size: each piece holds, for every size, the plain
# graph (s<size>) and the graph with slots (l<size>), all sharing their weights, so LoRAs work at every size the app
# offers. The full slot layout (decision 377: the owner chose stronger LoRAs over speed).
#
#   source <QAIRT>/bin/envsetup.sh
#   export MODELS=... WORK=... PY=...          # the same as for the build
#   B=~/nova/anima-qnn-8elite/build/anima ~/chronicle-harness/scripts/novaanime/build_lora_sizes.sh
#
# env: SHAPES (default the seven sizes of the 1024 rebuild), STAGE (dlc|ctx|all), PARTS,
#      SOC and ARCH: the chip the pieces are packed for (default the Snapdragon 8 Elite: SOC=69 ARCH=v79)
# Phase 1, per size: export both graphs (export_lora_slots.py --check), convert each to an 8-bit DLC, delete the ONNX.
#   The sizes build_lora_slots.sh converted already ($WORK/qnn/lora/<size>/work/p<k>/q) are reused.
# Phase 2: one weight-shared context per piece with all the graphs -> $WORK/qnn/lora/all/part<k>.bin, one at a time
#   (the published build's note: a context job with 15 graphs peaked at about 45 GB).
# Each step is skipped when its output is there.
set -e -o pipefail
trap 'echo "FAILED at line $LINENO (size ${s:-?} piece ${k:-?})"' ERR
: "${B:?set B to the anima folder of the published build, the one with anima_qnn.py}"
ME=$(cd "$(dirname "$0")" && pwd)
source "$B/../common/settings.sh" # COMMON, HTP_LIB, PYX; stops when QAIRT is not set up
SHAPES=${SHAPES:-"512x512 384x672 672x384 768x768 576x1024 1024x576 1024x1024"}
PARTS=${PARTS:-"0 1 2 3"}
STAGE=${STAGE:-all}
SOC=${SOC:-69}
ARCH=${ARCH:-v79}
Q=$WORK/qnn/lora/all
mkdir -p "$Q"

conv() { # conv <piece> <plain|slots> <graph name> <onnx folder>
  local k=$1 kind=$2 name=$3 O=$4 W=$Q/work/p$1
  [ -f "$W/q/$name.dlc" ] && return 0
  mkdir -p "$W/q"
  $PYX "$COMMON/make_overrides.py" "$O/part$k/$kind/part$k.onnx" "$W/ov_$name.json" 8 > "$W/log_$name.txt"
  qairt-converter --input_network "$O/part$k/$kind/part$k.onnx" --float_bitwidth 16 --quantization_overrides "$W/ov_$name.json" \
    --output_path "$W/$name.dlc" >> "$W/log_$name.txt" 2>&1
  qairt-quantizer -i "$W/$name.dlc" -o "$W/q/$name.dlc" --enable_float_fallback --float_bitwidth 16 >> "$W/log_$name.txt" 2>&1
  rm -f "$W/$name.dlc" "$W/ov_$name.json"
}

if [ "$STAGE" != ctx ]; then
  for s in $SHAPES; do
    # converted before by build_lora_slots.sh for this size: reused
    for k in $PARTS; do
      for g in "s$s" "l$s"; do
        old=$WORK/qnn/lora/$s/work/p$k/q/$g.dlc
        [ -f "$Q/work/p$k/q/$g.dlc" ] || [ ! -f "$old" ] || { mkdir -p "$Q/work/p$k/q"; cp "$old" "$Q/work/p$k/q/"; }
      done
    done
    have=1
    for k in $PARTS; do [ -f "$Q/work/p$k/q/s$s.dlc" ] && [ -f "$Q/work/p$k/q/l$s.dlc" ] || have=0; done
    [ $have = 1 ] && { echo "$s: already converted"; continue; }
    [ -f "$WORK/testdata/rope_$s.pt" ] || { echo "FAILED: $WORK/testdata/rope_$s.pt is missing (make_shapes.py makes it)"; exit 1; }
    t0=$(date +%s)
    O=$WORK/onnx_lora/$s
    if [ ! -f "$O/lora_slots.json" ]; then
      $PYX -I "$ME/export_lora_slots.py" --build "$B" --model "$MODELS/anima-turbo-v1.1.safetensors" \
        --ll "$MODELS/anima-lllite-any-test-like-v2.safetensors" --work "$WORK" --size "$s" --out "$O" --check
    fi
    cp "$O/lora_slots.json" "$Q/lora_slots.json"
    for k in $PARTS; do
      conv $k plain "s$s" "$O" || { echo "FAILED: $s piece $k plain (see $Q/work/p$k/log_s$s.txt)"; exit 1; }
      conv $k slots "l$s" "$O" || { echo "FAILED: $s piece $k slots (see $Q/work/p$k/log_l$s.txt)"; exit 1; }
    done
    rm -rf "$O"
    echo "$s: converted in $(($(date +%s) - t0)) s"
  done
fi

if [ "$STAGE" != dlc ]; then
  # the slots' layout file: from this build's export, or the 768 build's (the same for every size)
  [ -f "$Q/lora_slots.json" ] || cp "$WORK/qnn/lora/768x768/both/lora_slots.json" "$Q/" 2>/dev/null || { echo "FAILED: no lora_slots.json"; exit 1; }
  for k in $PARTS; do
    [ -f "$Q/part$k.bin" ] && { echo "part$k: already built"; continue; }
    W=$Q/work/p$k
    list="" names=""
    for s in $SHAPES; do
      for g in "s$s" "l$s"; do
        [ -f "$W/q/$g.dlc" ] || { echo "FAILED: $W/q/$g.dlc is missing (run with STAGE=dlc first)"; exit 1; }
        list="$list$W/q/$g.dlc,"
        names="$names\"$g\","
      done
    done
    echo "{\"graphs\":[{\"graph_names\":[${names%,}],\"vtcm_mb\":0,\"O\":3}],\"devices\":[{\"soc_model\":$SOC,\"dsp_arch\":\"$ARCH\",\"cores\":[{\"core_id\":0,\"perf_profile\":\"burst\",\"rpc_control_latency\":100}]}],\"context\":{\"weight_sharing_enabled\":true}}" > "$W/htp_all.json"
    echo "{\"backend_extensions\":{\"shared_library_path\":\"$HTP_LIB/libQnnHtpNetRunExtensions.so\",\"config_file_path\":\"$W/htp_all.json\"}}" > "$W/ctx_all.json"
    t0=$(date +%s)
    rm -f "$Q/tmp_part$k.bin"
    qnn-context-binary-generator --backend "$HTP_LIB/libQnnHtp.so" --model "$HTP_LIB/libQnnModelDlc.so" \
      --dlc_path "${list%,}" --binary_file "tmp_part$k" --output_dir "$Q" --config_file "$W/ctx_all.json" \
      --log_level error > "$W/gen_all.log" 2>&1 || { echo "FAILED: piece $k (see $W/gen_all.log)"; exit 1; }
    [ -s "$Q/tmp_part$k.bin" ] || { echo "FAILED: piece $k made no file (see $W/gen_all.log)"; exit 1; }
    mv "$Q/tmp_part$k.bin" "$Q/part$k.bin"
    echo "part$k: $(du -h "$Q/part$k.bin" | cut -f1), $(echo "$names" | tr -cd ',' | wc -c) graphs, in $(($(date +%s) - t0)) s"
  done
  echo "Sizes: $(du -ch "$Q"/part*.bin | tail -1 | cut -f1) in all"
fi
echo DONE
