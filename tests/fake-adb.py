#!/usr/bin/env python3
"""A stand-in for Google's adb, for tests/unit/pccable.test.js: `adb start-server` starts a server that speaks adb's
protocol on ANDROID_ADB_SERVER_PORT. What is plugged in comes from the file FAKE_ADB_STATE (JSON), read again at each
question: {"devices": [{"serial", "state", "model", "taken": [ports apps have], "others": {"8766": 9999}}], "dead": true,
"forwards": true (adb forward opens a port of its own here, which ends with this server, as the real one does),
"fail": "x"}: the first question about rules after a new "fail" goes wrong · "nostart": true: start-server ends with an error.
A device that is not "device" for a moment loses its rules, as on a real phone. The rules really work: a connection to a
"phone port" is passed on, at the port FAKE_ADB_SHIFT + the phone's port, so the app's side can be tested too."""
import json, os, socket, subprocess, sys, threading, time

PORT = int(os.environ.get("ANDROID_ADB_SERVER_PORT") or 5037)
STATE = os.environ["FAKE_ADB_STATE"]
SHIFT = int(os.environ.get("FAKE_ADB_SHIFT") or 0)
LOG = STATE + ".log"

if sys.argv[1:2] == ["start-server"] and json.load(open(STATE)).get("nostart"):
    sys.exit(1)
if sys.argv[1:2] == ["start-server"]:
    with open(LOG, "a") as f:
        f.write("start-server\n")
    subprocess.Popen([sys.executable, __file__, "serve"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for _ in range(100):
        try:
            socket.create_connection(("127.0.0.1", PORT), 1).close()
            sys.exit(0)
        except OSError:
            time.sleep(0.05)
    sys.exit(1)
if sys.argv[1:2] != ["serve"]:
    sys.exit("only start-server")

failed = set()
rules = {}  # serial → {phone port: (port here, listening socket)}
lock = threading.Lock()


def state():
    for _ in range(20):
        try:
            with open(STATE) as f:
                return json.load(f)
        except (OSError, ValueError):
            time.sleep(0.01)  # being written
    return {"devices": []}


def log(s):
    with open(LOG, "a") as f:
        f.write(s + "\n")


def pump(a, b):
    try:
        while True:
            d = a.recv(65536)
            if not d:
                break
            b.sendall(d)
    except OSError:
        pass
    for s in (a, b):
        try:
            s.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


def listen(port, to, conns):
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", port))
    s.listen(20)

    def run():
        while True:
            try:
                c, _ = s.accept()
            except OSError:
                return  # unplugged (drop() shut it). Not one more c.close(): that is the last connection, and closed here before drop() shuts it, its other end never heard of it
            try:
                up = socket.create_connection(("127.0.0.1", to), 3)
                up.settimeout(None)  # a quiet connection is not cut
            except OSError:
                c.close()
                continue
            conns.extend((c, up))
            for x, y in ((c, up), (up, c)):
                threading.Thread(target=pump, args=(x, y), daemon=True).start()

    threading.Thread(target=run, daemon=True).start()
    return s


def drop(rule):
    for s in (rule[1], *rule[2]):
        try:
            s.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        s.close()


def watch():
    """Unplugged: the phone's rules, and what runs over them, end at once."""
    while True:
        st = state()
        if st.get("dead"):
            os._exit(0)
        there = {d["serial"] for d in st["devices"] if d["state"] == "device"}
        with lock:
            for s in [s for s in rules if s not in there]:
                for r in rules.pop(s).values():
                    drop(r)
        time.sleep(0.02)


def block(s):
    return b"%04x" % len(s.encode()) + s.encode()


def serve(c):
    dev = None
    f = c.makefile("rb")
    try:
        while True:
            n = f.read(4)
            if len(n) < 4:
                return
            q = f.read(int(n, 16)).decode()
            st = state()
            devs = {d["serial"]: d for d in st["devices"]}
            if q == "host:devices-l":
                out = "".join(f"{d['serial']:<22} {d['state']}" + (f" usb:1-1 product:x model:{d['model']} device:x transport_id:1" if d["state"] == "device" else " usb:1-1 transport_id:1") + "\n" for d in st["devices"])
                return c.sendall(b"OKAY" + block(out))
            if q.startswith("host:transport:"):
                dev = devs.get(q[15:])
                if not dev or dev["state"] != "device":
                    return c.sendall(b"FAIL" + block(f"device '{q[15:]}' not found" if not dev else f"device {dev['state']}"))
                c.sendall(b"OKAY")
                continue
            log((dev["serial"] + " " if dev else "") + q)
            if st.get("fail") and st["fail"] not in failed:
                failed.add(st["fail"])
                return c.sendall(b"FAIL" + block("protocol fault"))
            if q.startswith("host-serial:"):
                serial, what = q[12:].split(":", 1)
                if serial not in devs:
                    return c.sendall(b"FAIL" + block("device not found"))
                if what.startswith("forward:tcp:0;tcp:") and st.get("forwards"):
                    s = listen(0, int(what.rsplit(":", 1)[1]), [])
                    return c.sendall(b"OKAYOKAY" + block(str(s.getsockname()[1])))
                if what.startswith("forward:tcp:0;tcp:"):  # the phone's port is the same number here
                    return c.sendall(b"OKAYOKAY" + block(what.rsplit(":", 1)[1]))
                return c.sendall(b"OKAYOKAY")
            mine = rules.setdefault(dev["serial"], {})
            others = {int(k): v for k, v in (dev.get("others") or {}).items()}
            if q == "reverse:list-forward":
                return c.sendall(b"OKAY" + block("".join(f"UsbFfs tcp:{p} tcp:{r[0]}\n" for p, r in mine.items()) + "".join(f"host-9 tcp:{p} tcp:{to}\n" for p, to in others.items())))
            if q.startswith("reverse:forward:norebind:"):
                p, to = (int(x.split(":")[1]) for x in q[25:].split(";"))
                if p in mine or p in others:
                    return c.sendall(b"OKAYFAIL" + block("cannot rebind existing socket"))
                if p in (dev.get("taken") or []):
                    return c.sendall(b"OKAYFAIL" + block("cannot bind listener: Address already in use"))
                conns = []
                with lock:
                    mine[p] = (to, listen(p + SHIFT, to, conns), conns) if SHIFT else (to, socket.socket(), conns)
                return c.sendall(b"OKAYOKAY")
            if q.startswith("reverse:killforward:tcp:"):
                r = mine.pop(int(q.rsplit(":", 1)[1]), None)
                if r:
                    drop(r)
                return c.sendall(b"OKAYOKAY" if r else b"OKAYFAIL" + block("listener not found"))
            if q.startswith("shell:"):
                return c.sendall(b"OKAYStarting: Intent { act=android.intent.action.VIEW }\n" if not dev.get("no_app") else b"OKAYError type 3\nError: Activity class {x} does not exist.\n")
            return c.sendall(b"FAIL" + block("unknown host service"))
    except (OSError, ValueError):
        pass
    finally:
        c.close()


srv = socket.socket()
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", PORT))
srv.listen(50)
threading.Thread(target=watch, daemon=True).start()
while True:
    conn, _ = srv.accept()
    threading.Thread(target=serve, args=(conn,), daemon=True).start()
