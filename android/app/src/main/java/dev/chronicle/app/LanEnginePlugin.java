package dev.chronicle.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Another phone's image engine over the Wi-Fi (decision 322). Off unless the user turns it on, and never kept on
 * over a restart.
 *
 * Lending (serve): a small HTTP server on this phone's own Wi-Fi address only (not every interface), answering a phone
 * that sends the pairing code the user reads off this screen: GET /v1/info (the image models offered), POST
 * /v1/generate (one picture at a time; the answer is a line per step, then the picture), POST /v1/cancel. A wrong code
 * waits half a second; the tenth wrong code turns lending off. It also turns off after two hours with no picture asked
 * for, and when the app goes. The pictures themselves are made by the app (the "lanRequest" event and reply()), with
 * the same checks as its own.
 *
 * Using (info / generate / cancel): requests to a literal private IPv4 address only, never a name, with no redirects.
 */
@CapacitorPlugin(name = "LanEngine")
public class LanEnginePlugin extends Plugin {
    static final int PORT = 47830;
    private static final String ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O, 1/I
    private static final int MAX_BAD = 10;
    private static final long IDLE_MS = 2 * 3600_000L;
    private static final int MAX_REQUEST = 64 * 1024;
    private static final int MAX_LINE = 24 * 1024 * 1024;
    private static final long HEAD_MS = 10000;

    private ServerSocket server;
    private volatile String code = "";
    private final java.util.concurrent.atomic.AtomicInteger bad = new java.util.concurrent.atomic.AtomicInteger();
    private volatile long lastAsked;
    private volatile JSONArray offered = new JSONArray();
    private final Semaphore conns = new Semaphore(4);
    private final AtomicBoolean drawing = new AtomicBoolean(false);
    private volatile String current = "";
    private final Map<String, LinkedBlockingQueue<String>> answers = new ConcurrentHashMap<>();
    private final Map<String, HttpURLConnection> asking = new ConcurrentHashMap<>();
    private final Map<String, String> ridOf = new ConcurrentHashMap<>();
    private final java.util.Set<String> stopped = ConcurrentHashMap.newKeySet();
    private final SecureRandom rnd = new SecureRandom();

    /** A literal private IPv4 address (10/8, 172.16/12, 192.168/16), else null. The same rule as lan.js's lanIp. */
    static String privateIp(String v) {
        if (v == null || !v.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}")) return null;
        String[] p = v.split("\\.");
        int[] b = new int[4];
        for (int i = 0; i < 4; i++) {
            b[i] = Integer.parseInt(p[i]);
            if (b[i] > 255) return null;
        }
        boolean priv = b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168);
        return priv ? b[0] + "." + b[1] + "." + b[2] + "." + b[3] : null;
    }

    /** Is this one of this phone's own addresses now, on a Wi-Fi (or wired) interface – not mobile data or a VPN? */
    private static boolean ownAddress(String ip) {
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp()) continue;
                String n = ni.getName() == null ? "" : ni.getName().toLowerCase(java.util.Locale.ROOT);
                if (!(n.startsWith("wlan") || n.startsWith("eth") || n.startsWith("swlan") || n.startsWith("ap"))) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && ip.equals(a.getHostAddress())) return true;
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private String newCode() {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < 10; i++) b.append(ALPHABET.charAt(rnd.nextInt(ALPHABET.length())));
        return b.toString();
    }

    // ---------- lending ----------

    /** { address } (this phone's Wi-Fi address, from Phone.lanNet) → { address, port, code } */
    @PluginMethod
    public void serve(PluginCall call) {
        String ip = privateIp(call.getString("address", ""));
        if (ip == null || !ownAddress(ip)) {
            call.reject("this phone has no private Wi-Fi address to lend from – join a Wi-Fi first");
            return;
        }
        stopServing("");
        ServerSocket ss;
        try {
            ss = new ServerSocket();
            ss.setReuseAddress(true);
            try {
                ss.bind(new InetSocketAddress(InetAddress.getByName(ip), PORT), 4);
            } catch (IOException e) {
                ss.close();
                ss = new ServerSocket();
                ss.bind(new InetSocketAddress(InetAddress.getByName(ip), 0), 4);
            }
            ss.setSoTimeout(60000);
        } catch (IOException e) {
            call.reject("could not open the port: " + e.getMessage());
            return;
        }
        synchronized (this) {
            server = ss;
            code = newCode();
            bad.set(0);
            lastAsked = System.currentTimeMillis();
        }
        final ServerSocket mine = ss;
        new Thread(() -> acceptLoop(mine), "lan-engine-accept").start();
        JSObject r = new JSObject();
        r.put("address", ip);
        r.put("port", ss.getLocalPort());
        r.put("code", code);
        call.resolve(r);
    }

    /** Turns lending off. */
    @PluginMethod
    public void unserve(PluginCall call) {
        stopServing("");
        call.resolve();
    }

    /** The image models this phone offers: { models: [{ id, name, … }] } (the app's choice, shown as is). */
    @PluginMethod
    public void offer(PluginCall call) {
        try {
            offered = call.getArray("models", new com.getcapacitor.JSArray());
        } catch (Exception e) {
            offered = new JSONArray();
        }
        call.resolve();
    }

    /** A step of the picture being made for the other phone: { rid, step, total } */
    @PluginMethod
    public void progress(PluginCall call) {
        LinkedBlockingQueue<String> q = answers.get(call.getString("rid", ""));
        if (q != null) {
            try {
                q.offer(new JSONObject().put("step", call.getInt("step", 0)).put("total", call.getInt("total", 0)).toString());
            } catch (Exception ignored) {
            }
        }
        call.resolve();
    }

    /** The answer for the other phone: { rid, png, width, height, seed, ms, model, where } or { rid, error } */
    @PluginMethod
    public void reply(PluginCall call) {
        LinkedBlockingQueue<String> q = answers.get(call.getString("rid", ""));
        if (q != null) {
            try {
                JSONObject o = new JSONObject().put("done", true);
                String err = call.getString("error", null);
                if (err != null) o.put("error", err.length() > 500 ? err.substring(0, 500) : err);
                else {
                    o.put("png", call.getString("png", ""));
                    for (String k : new String[] { "width", "height", "ms", "steps" }) o.put(k, call.getInt(k, 0));
                    o.put("cfg", call.getData().optDouble("cfg", 0));
                    o.put("sampler", call.getString("sampler", ""));
                    o.put("seed", call.getData().opt("seed"));
                    o.put("model", call.getString("model", ""));
                    o.put("where", call.getString("where", ""));
                }
                q.offer(o.toString());
            } catch (Exception ignored) {
            }
        }
        call.resolve();
    }

    private void stopServing(String why) {
        ServerSocket ss;
        synchronized (this) {
            ss = server;
            server = null;
            code = "";
        }
        if (ss == null) return;
        try {
            ss.close();
        } catch (IOException ignored) {
        }
        // a picture being waited for ends with an error line
        for (LinkedBlockingQueue<String> q : answers.values()) q.offer("{\"done\":true,\"error\":\"the other phone stopped lending its engine\"}");
        if (!why.isEmpty()) {
            JSObject e = new JSObject();
            e.put("why", why);
            notifyListeners("lanStopped", e);
        }
    }

    private void acceptLoop(ServerSocket ss) {
        while (!ss.isClosed()) {
            Socket s;
            if (System.currentTimeMillis() - lastAsked > IDLE_MS && !drawing.get() && server == ss) {
                stopServing("no picture was asked for in two hours");
                return;
            }
            try {
                s = ss.accept();
            } catch (SocketTimeoutException t) {
                continue;
            } catch (IOException e) {
                if (server == ss) stopServing("the Wi-Fi address went away");
                return;
            }
            if (!conns.tryAcquire()) {
                close(s);
                continue;
            }
            new Thread(() -> {
                try {
                    handle(s);
                } catch (Throwable ignored) {
                    // a request that breaks the parser (deep JSON, out of memory) ends this connection, not the app
                } finally {
                    close(s);
                    conns.release();
                }
            }, "lan-engine-conn").start();
        }
    }

    private static void close(Socket s) {
        try {
            s.close();
        } catch (IOException ignored) {
        }
    }

    private static void answer(OutputStream out, int status, String reason, String json) throws IOException {
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        String head = "HTTP/1.1 " + status + " " + reason + "\r\nContent-Type: application/json\r\nContent-Length: " + body.length + "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
        out.write(body);
        out.flush();
    }

    private void handle(Socket s) throws Exception {
        s.setSoTimeout(15000);
        InputStream in = s.getInputStream();
        OutputStream out = s.getOutputStream();
        // the request line and headers: 8 KB at most
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        long until = System.currentTimeMillis() + HEAD_MS; // the whole head in 10 s: one byte at a time does not hold a slot
        int c, n = 0, last4 = 0;
        boolean ended = false;
        while ((c = in.read()) >= 0) {
            head.write(c);
            if (++n > 8192 || System.currentTimeMillis() > until) return;
            last4 = (last4 << 8) | (c & 0xff);
            if (last4 == 0x0d0a0d0a) {
                ended = true;
                break;
            }
        }
        if (!ended) return;
        String[] lines = head.toString("ISO-8859-1").split("\r\n");
        if (lines.length == 0) return;
        String[] first = lines[0].split(" ");
        if (first.length < 2) return;
        String method = first[0], path = first[1];
        Map<String, String> hs = new HashMap<>();
        for (int i = 1; i < lines.length; i++) {
            int k = lines[i].indexOf(':');
            if (k > 0) hs.put(lines[i].substring(0, k).trim().toLowerCase(java.util.Locale.ROOT), lines[i].substring(k + 1).trim());
        }
        String have = code;
        String sent = hs.getOrDefault("x-chronicle-code", "").toUpperCase(java.util.Locale.ROOT).replace("-", "").replace(" ", "");
        if (have.isEmpty() || !MessageDigest.isEqual(have.getBytes(StandardCharsets.UTF_8), sent.getBytes(StandardCharsets.UTF_8))) {
            Thread.sleep(500);
            int b = bad.incrementAndGet();
            answer(out, 401, "Unauthorized", "{\"error\":\"wrong pairing code\"}");
            if (b >= MAX_BAD) stopServing("a wrong pairing code was sent " + MAX_BAD + " times");
            return;
        }
        int len = 0;
        try {
            len = Integer.parseInt(hs.getOrDefault("content-length", "0"));
        } catch (NumberFormatException ignored) {
        }
        if (len < 0 || len > MAX_REQUEST) {
            answer(out, 413, "Too Large", "{\"error\":\"too big\"}");
            return;
        }
        byte[] body = new byte[len];
        int got = 0;
        while (got < len) {
            if (System.currentTimeMillis() > until + HEAD_MS) return;
            int r = in.read(body, got, len - got);
            if (r < 0) return;
            got += r;
        }
        String from = s.getInetAddress().getHostAddress();
        if ("GET".equals(method) && "/v1/info".equals(path)) {
            answer(out, 200, "OK", new JSONObject().put("app", "Chronicle").put("v", 1).put("models", offered).toString());
        } else if ("POST".equals(method) && "/v1/cancel".equals(path)) {
            // only the picture the caller was given the id of (the first line of its answer)
            String rid = "";
            try {
                rid = new JSONObject(new String(body, StandardCharsets.UTF_8)).optString("rid", "");
            } catch (Exception ignored) {
            }
            if (!rid.isEmpty() && rid.equals(current)) {
                JSObject e = new JSObject();
                e.put("rid", rid);
                notifyListeners("lanCancel", e);
            }
            answer(out, 200, "OK", "{}");
        } else if ("POST".equals(method) && "/v1/generate".equals(path)) {
            generate(s, out, new String(body, StandardCharsets.UTF_8), from);
        } else {
            answer(out, 404, "Not Found", "{\"error\":\"not found\"}");
        }
    }

    private void generate(Socket s, OutputStream out, String body, String from) throws Exception {
        JSONObject req;
        if (tooDeep(body)) {
            answer(out, 400, "Bad Request", "{\"error\":\"not a request\"}");
            return;
        }
        try {
            req = new JSONObject(body);
        } catch (Exception e) {
            answer(out, 400, "Bad Request", "{\"error\":\"not JSON\"}");
            return;
        }
        if (!drawing.compareAndSet(false, true)) {
            answer(out, 503, "Busy", "{\"error\":\"the other phone is making a picture already – try again after it\"}");
            return;
        }
        String rid = "r" + Long.toHexString(rnd.nextLong());
        LinkedBlockingQueue<String> q = new LinkedBlockingQueue<>();
        answers.put(rid, q);
        current = rid;
        lastAsked = System.currentTimeMillis();
        try {
            out.write("HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1));
            out.write((new JSONObject().put("rid", rid).toString() + "\n").getBytes(StandardCharsets.UTF_8)); // for /v1/cancel
            out.flush();
            JSObject e = new JSObject();
            e.put("rid", rid);
            e.put("from", from);
            e.put("request", JSObject.fromJSONObject(req));
            notifyListeners("lanRequest", e);
            long until = System.currentTimeMillis() + 20 * 60_000L;
            while (true) {
                String line = q.poll(Math.max(1, until - System.currentTimeMillis()), TimeUnit.MILLISECONDS);
                if (line == null) line = "{\"done\":true,\"error\":\"the picture took too long\"}";
                try {
                    out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
                    out.flush();
                } catch (IOException gone) {
                    // the other phone went away: the picture is stopped
                    JSObject c = new JSObject();
                    c.put("rid", rid);
                    notifyListeners("lanCancel", c);
                    return;
                }
                if (new JSONObject(line).optBoolean("done")) return;
            }
        } finally {
            answers.remove(rid);
            current = "";
            drawing.set(false);
            lastAsked = System.currentTimeMillis();
        }
    }

    /** JSON nested deeper than 16: not a request (the parser would recurse on it until the stack ran out). */
    static boolean tooDeep(String t) {
        int d = 0;
        boolean str = false, esc = false;
        for (int i = 0; i < t.length(); i++) {
            char ch = t.charAt(i);
            if (str) {
                if (esc) esc = false;
                else if (ch == '\\') esc = true;
                else if (ch == '"') str = false;
            } else if (ch == '"') str = true;
            else if (ch == '{' || ch == '[') {
                if (++d > 16) return true;
            } else if (ch == '}' || ch == ']') d--;
        }
        return false;
    }

    @Override
    protected void handleOnPause() {
        // the app's screen makes the pictures: in the background it is frozen, so lending stops (decision 322 review)
        if (server != null) stopServing("the app went to the background");
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        stopServing("");
        super.handleOnDestroy();
    }

    // ---------- using another phone's engine ----------

    private static URL urlOf(PluginCall call, String path) throws Exception {
        String ip = privateIp(call.getString("host", ""));
        int port = call.getInt("port", PORT);
        if (ip == null) throw new IllegalArgumentException("only a private address on your Wi-Fi, like 192.168.1.20");
        if (port < 1 || port > 65535) throw new IllegalArgumentException("not a port");
        return new URL("http", ip, port, path);
    }

    private static HttpURLConnection open(URL u, String code, int readMs) throws IOException {
        HttpURLConnection c = (HttpURLConnection) u.openConnection(java.net.Proxy.NO_PROXY);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(5000);
        c.setReadTimeout(readMs);
        c.setRequestProperty("X-Chronicle-Code", code);
        c.setRequestProperty("Accept-Encoding", "identity");
        return c;
    }

    /** A line of the answer, 48 MB at most (a big picture in base64). */
    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) >= 0 && c != '\n') {
            b.write(c);
            if (b.size() > MAX_LINE) throw new IOException("the answer is too big");
        }
        if (c < 0 && b.size() == 0) return null;
        return b.toString("UTF-8");
    }

    private static String errorOf(HttpURLConnection c, int status) {
        try (InputStream e = c.getErrorStream()) {
            if (e != null) {
                String t = readLine(e);
                if (t != null) return new JSONObject(t).optString("error", "HTTP " + status);
            }
        } catch (Exception ignored) {
        }
        return "HTTP " + status;
    }

    /** { host, port, code } → { app, v, models } */
    @PluginMethod
    public void info(PluginCall call) {
        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                c = open(urlOf(call, "/v1/info"), call.getString("code", ""), 10000);
                int st = c.getResponseCode();
                if (st != 200) throw new IOException(st == 401 ? "the pairing code is not right" : errorOf(c, st));
                String t;
                try (InputStream in = c.getInputStream()) {
                    t = readLine(in);
                }
                if (t != null && tooDeep(t)) throw new IOException("that is not Chronicle lending its engine");
                JSONObject o = new JSONObject(t == null ? "{}" : t);
                if (!"Chronicle".equals(o.optString("app"))) throw new IOException("that is not Chronicle lending its engine");
                call.resolve(JSObject.fromJSONObject(o));
            } catch (Throwable e) {
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            } finally {
                if (c != null) c.disconnect();
            }
        }, "lan-engine-info").start();
    }

    /** { id, host, port, code, request } → the picture { png, width, height, seed, ms, model, where }; "remoteProgress" { id, step, total } */
    @PluginMethod
    public void generate(PluginCall call) {
        final String id = call.getString("id", "");
        JSObject req = call.getObject("request", new JSObject());
        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                c = open(urlOf(call, "/v1/generate"), call.getString("code", ""), 300000);
                asking.put(id, c);
                if (stopped.remove(id)) throw new InterruptedException("cancelled");
                byte[] body = req.toString().getBytes(StandardCharsets.UTF_8);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream o = c.getOutputStream()) {
                    o.write(body);
                }
                int st = c.getResponseCode();
                if (st != 200) throw new IOException(st == 401 ? "the pairing code is not right" : errorOf(c, st));
                try (InputStream in = c.getInputStream()) {
                    String line;
                    while ((line = readLine(in)) != null) {
                        if (line.isEmpty()) continue;
                        if (tooDeep(line)) throw new IOException("the other phone sent something that is not a picture");
                        JSONObject o = new JSONObject(line);
                        if (o.has("rid") && !o.has("step") && !o.has("done")) {
                            ridOf.put(id, o.optString("rid"));
                            continue;
                        }
                        if (o.optBoolean("done")) {
                            if (o.has("error")) throw new IOException(o.optString("error"));
                            call.resolve(JSObject.fromJSONObject(o));
                            return;
                        }
                        JSObject p = new JSObject();
                        p.put("id", id);
                        p.put("step", o.optInt("step"));
                        p.put("total", o.optInt("total"));
                        notifyListeners("remoteProgress", p);
                    }
                }
                throw new IOException("the other phone stopped answering");
            } catch (Throwable e) {
                // Stop pressed: the closed connection is not an error to show
                call.reject(stopped.remove(id) || e instanceof InterruptedException ? "cancelled" : e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            } finally {
                asking.remove(id);
                ridOf.remove(id);
                if (c != null) c.disconnect();
            }
        }, "lan-engine-generate").start();
    }

    /** { id, host, port, code }: stops the picture being made on the other phone. */
    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        stopped.add(id);
        String rid = ridOf.getOrDefault(id, "");
        HttpURLConnection was = asking.get(id);
        new Thread(() -> {
            if (was != null) was.disconnect();
            if (rid.isEmpty()) return; // not started there yet: closing the connection is enough
            HttpURLConnection c = null;
            try {
                byte[] b = new JSONObject().put("rid", rid).toString().getBytes(StandardCharsets.UTF_8);
                c = open(urlOf(call, "/v1/cancel"), call.getString("code", ""), 5000);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(b.length);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream o = c.getOutputStream()) {
                    o.write(b);
                }
                c.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (c != null) c.disconnect();
            }
        }, "lan-engine-cancel").start();
        call.resolve();
    }
}
