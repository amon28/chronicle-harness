#!/usr/bin/env bash
# Qualcomm AI Runtime (QAIRT) 2.52's NPU runtime for the Snapdragon 8 Elite (Hexagon V79), for the speech engine on the
# NPU only (decision 456). LiteRT 2.4.1's Qualcomm dispatch is built against QAIRT 2.52 and refuses an older QNN System
# library ("version 1.15.0 is mismatched, the minimum is 1.16.0"); the image engines stay on the 2.51 runtime they are
# built against (assets/ldrt, scripts/fetch-sd.sh). This reads just these files out of Qualcomm's public SDK zip with
# range requests (the zip is about 3 GB) into assets/qnn252 (not in git; copied to internal storage on first use), and
# checks each against its SHA-256. Qualcomm's server turns away clients that do not look like a browser, hence the
# browser user agent.
set -euo pipefail
cd "$(dirname "$0")/.."
VER=2.52.0.261104
RT=android/app/src/main/assets/qnn252
# where in the zip – where it goes – its SHA-256
FILES=(
  "lib/aarch64-android/libQnnHtp.so $RT/libQnnHtp.so 1f39073711e87bca212fef7a1d3dc21a5aa18ba4ab60f2750639eff4e6bfbb52"
  "lib/aarch64-android/libQnnSystem.so $RT/libQnnSystem.so a727710c45e3c8d92e555475c2476a7d68c5470a06103a2a32971632c2b88dff"
  "lib/aarch64-android/libQnnHtpV79Stub.so $RT/libQnnHtpV79Stub.so 5be5c57919b456a5bf1552e93082972018bd98eaf65f04fb5632da67f9b2655a"
  "lib/hexagon-v79/unsigned/libQnnHtpV79Skel.so $RT/libQnnHtpV79Skel.so f4fd254a5e1571a9c62e1e10c06228ff89a29c08168d67bcabf5fd7f6c8a69b3"
  "LICENSE.pdf $RT/licenses/QNN_LICENSE.pdf ec1dccfdcba5c6e64126e84199b8362bf4999107bfa567ebe831dbb4c461692b"
  "QNN_NOTICE.txt $RT/licenses/QNN_NOTICE.txt 0c5e8aad3506d0ab881cabaf0dae8de64e1784dc1ee6c873caf24a78fbf01924"
)
ok() { echo "$2  $1" | sha256sum -c --status 2>/dev/null; }
have=1
for f in "${FILES[@]}"; do set -- $f; ok "$2" "$3" || have=0; done
if [ $have = 1 ]; then echo "speech NPU runtime $VER already present"; exit 0; fi
mkdir -p "$RT/licenses"
args=()
for f in "${FILES[@]}"; do set -- $f; args+=("qairt/$VER/$1" "$2"); done
python3 -I - "https://apigwx-aws.qualcomm.com/qsc/public/v1/api/download/software/sdks/Qualcomm_AI_Runtime_Community/All/$VER/v$VER.zip" "${args[@]}" <<'PY'
import io, sys, urllib.request, zipfile
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
url, pairs = sys.argv[1], sys.argv[2:]

class Remote(io.RawIOBase):
    def __init__(self, u):
        self.u, self.p = u, 0
        self.n = int(self.get(0, 0)[1].split("/")[-1])
    def get(self, a, b):
        req = urllib.request.Request(self.u, headers={"User-Agent": UA, "Range": f"bytes={a}-{b}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.read(), r.headers["Content-Range"]
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.p
    def seek(self, o, w=0):
        self.p = o if w == 0 else self.p + o if w == 1 else self.n + o
        return self.p
    def readinto(self, b):
        if self.p >= self.n: return 0
        d, _ = self.get(self.p, min(self.p + len(b), self.n) - 1)
        b[: len(d)] = d
        self.p += len(d)
        return len(d)

z = zipfile.ZipFile(io.BufferedReader(Remote(url), buffer_size=1 << 20))
for name, dst in zip(pairs[::2], pairs[1::2]):
    with open(dst, "wb") as f: f.write(z.read(name))
print(f"{len(pairs) // 2} files")
PY
for f in "${FILES[@]}"; do
  set -- $f
  ok "$2" "$3" || { echo "$1 did not match its checksum" >&2; rm -f "$2"; exit 1; }
done
echo "speech NPU runtime $VER ready: $RT"
