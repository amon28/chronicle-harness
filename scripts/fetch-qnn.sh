#!/usr/bin/env bash
# Qualcomm AI Runtime (QAIRT) 2.51's QNN headers, to build the Anima Turbo engine against (decision 324). They are
# Qualcomm's ("Confidential and Proprietary"), so they are not in git: this reads just include/QNN out of the public
# SDK zip with range requests (the zip is 3 GB) into android/app/src/main/cpp/qnn-sdk/, and checks them against a
# pinned hash. Qualcomm's server turns away clients that do not look like a browser, hence the browser user agent.
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=android/app/src/main/cpp/qnn-sdk
VER=2.51.0.260929
SUM=14e22cb1e72febd0a4ce1ee2c1997e070725de97ce0a03e5fbc510d11bc78918
check() { (cd "$DIR" && find include/QNN -name '*.h' | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-64); }
if [ -d "$DIR/include/QNN" ] && [ "$(check)" = "$SUM" ]; then echo "QNN headers $VER already present"; exit 0; fi
rm -rf "$DIR"
mkdir -p "$DIR"
python3 -I - "https://apigwx-aws.qualcomm.com/qsc/public/v1/api/download/software/sdks/Qualcomm_AI_Runtime_Community/All/$VER/v$VER.zip" "qairt/$VER/include/QNN/" "$DIR/include/QNN" <<'EOF'
import io, os, sys, urllib.request, zipfile
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
url, prefix, out = sys.argv[1:4]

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
n = 0
for i in z.infolist():
    name = i.filename
    if not name.startswith(prefix) or not name.endswith(".h") or ".." in name: continue
    rel = name[len(prefix):]
    if "/" in rel and rel.split("/")[0] not in ("HTP", "System") or rel.count("/") > 1: continue
    dst = os.path.join(out, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, "wb") as f: f.write(z.read(i))
    n += 1
print(f"{n} headers")
EOF
[ "$(check)" = "$SUM" ] || { echo "the QNN headers do not match the pinned hash" >&2; rm -rf "$DIR"; exit 1; }
echo "QNN headers $VER ready: $DIR"
