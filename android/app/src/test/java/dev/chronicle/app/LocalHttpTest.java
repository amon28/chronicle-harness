package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Test;

/** Decision 620: the port for programs in the app's Linux, with real sockets. */
public class LocalHttpTest {
    private static final String KEY = "chr-0123456789abcdef0123456789abcdef";
    private final LinkedBlockingQueue<String[]> asked = new LinkedBlockingQueue<>();
    private final LinkedBlockingQueue<String> gone = new LinkedBlockingQueue<>();
    private final LocalHttp http = new LocalHttp(new LocalHttp.Page() {
        @Override
        public void request(String rid, String method, String path, String body) {
            asked.add(new String[] { rid, method, path, body });
        }

        @Override
        public void gone(String rid) {
            gone.add(rid);
        }

        @Override
        public void closed(String why) {}
    }, 1500, 600);

    @After
    public void off() {
        http.stop();
    }

    private Socket ask(int port, String head, String body) throws IOException {
        Socket s = new Socket(InetAddress.getByName("127.0.0.1"), port);
        s.setSoTimeout(8000);
        s.getOutputStream().write((head + "\r\n\r\n" + body).getBytes(StandardCharsets.UTF_8));
        s.getOutputStream().flush();
        return s;
    }

    private static String all(Socket s) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        InputStream in = s.getInputStream();
        byte[] buf = new byte[4096];
        for (int n; (n = in.read(buf)) > 0;) b.write(buf, 0, n);
        return b.toString("UTF-8");
    }

    private static String post(int port, String body) {
        return "POST /v1/chat/completions HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nAuthorization: Bearer " + KEY + "\r\nContent-Length: " + body.getBytes(StandardCharsets.UTF_8).length;
    }

    @Test
    public void answersInPiecesAndWhole() throws Exception {
        int port = http.start(22030, KEY);
        Socket s = ask(port, post(port, "{\"a\":\"ü\"}"), "{\"a\":\"ü\"}");
        String[] q = asked.poll(5, TimeUnit.SECONDS);
        assertEquals("POST", q[1]);
        assertEquals("/v1/chat/completions", q[2]);
        assertEquals("{\"a\":\"ü\"}", q[3]);
        assertTrue(http.send(q[0], 200, "text/event-stream", "data: 1\n\n", 0, false));
        Thread.sleep(1600); // quiet: a sign of life
        assertTrue(http.send(q[0], 0, "", "data: [DONE]\n\n", 0, false));
        assertTrue(http.send(q[0], 0, "", "", 0, true));
        String a = all(s);
        assertTrue(a, a.startsWith("HTTP/1.1 200 OK\r\n"));
        assertTrue(a, a.contains("data: 1\n\n: waiting\n\n"));
        assertTrue(a, a.endsWith("data: [DONE]\n\n"));
        assertFalse(http.send(q[0], 0, "", "late", 0, false));
        assertNull(gone.poll(100, TimeUnit.MILLISECONDS));

        s = ask(port, "GET /v1/models?x=1 HTTP/1.1\r\nHost: localhost:" + port + "\r\nAuthorization: bearer " + KEY, "");
        q = asked.poll(5, TimeUnit.SECONDS);
        assertEquals("/v1/models", q[2]);
        http.send(q[0], 503, "application/json", "{}", 5, true);
        a = all(s);
        assertTrue(a, a.contains("Content-Length: 2\r\n") && a.contains("Retry-After: 5\r\n") && a.endsWith("\r\n\r\n{}"));
    }

    @Test
    public void refusesWithoutTheKeyAndFromWebPages() throws Exception {
        int port = http.start(22030, KEY);
        String big = "x".repeat(300000); // the answer comes back though the body was not read
        String a = all(ask(port, post(port, big).replace(KEY, "chr-wrong"), big));
        assertTrue(a, a.startsWith("HTTP/1.1 401 ") && a.contains("invalid_api_key") && a.contains("x-should-retry: false"));
        assertTrue(all(ask(port, "GET /v1/models HTTP/1.1\r\nHost: 127.0.0.1", "")).startsWith("HTTP/1.1 401 "));
        assertTrue(all(ask(port, post(port, "{}") + "\r\nOrigin: https://example.com", "{}")).startsWith("HTTP/1.1 403 "));
        assertTrue(all(ask(port, post(port, "{}").replace("127.0.0.1", "example.com"), "{}")).startsWith("HTTP/1.1 403 "));
        assertTrue(all(ask(port, post(port, "").replace("Content-Length: 0", "Content-Length: 99999999"), "")).startsWith("HTTP/1.1 413 "));
        assertNull(asked.poll(100, TimeUnit.MILLISECONDS));
        assertTrue(LocalHttp.ownHost("LOCALHOST:18434"));
        assertFalse(LocalHttp.ownHost("127.0.0.1.example.com"));
        assertFalse(LocalHttp.ownHost(null));
    }

    @Test
    public void takesABodyInChunksAndWaitsToBeAsked() throws Exception {
        int port = http.start(22030, KEY);
        String head = "POST /v1/chat/completions HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer " + KEY + "\r\nTransfer-Encoding: chunked\r\nExpect: 100-continue";
        Socket s = ask(port, head, "4\r\n{\"a\"\r\n3;x=y\r\n:1}\r\n0\r\n\r\n");
        String[] q = asked.poll(5, TimeUnit.SECONDS);
        assertEquals("{\"a\":1}", q[3]);
        http.send(q[0], 200, "application/json", "ok", 0, true);
        String a = all(s);
        assertTrue(a, a.startsWith("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK"));
    }

    @Test
    public void saysWhenTheProgramIsGoneAndWhenTheAppSleeps() throws Exception {
        int port = http.start(22030, KEY);
        Socket s = ask(port, post(port, "{}"), "{}");
        String[] q = asked.poll(5, TimeUnit.SECONDS);
        http.send(q[0], 0, "", "", 0, false); // seen, the model is still loading
        s.close();
        assertEquals(q[0], gone.poll(5, TimeUnit.SECONDS));

        s = ask(port, post(port, "{}"), "{}"); // the page never says that it has it
        String a = all(s);
        assertTrue(a, a.startsWith("HTTP/1.1 503 ") && a.contains("app_asleep"));
        assertEquals(asked.poll(5, TimeUnit.SECONDS)[0], gone.poll(5, TimeUnit.SECONDS)); // so that it does not answer for nobody once it wakes (decision 621)
    }

    @Test
    public void switchedOffEndsWhatRuns() throws Exception {
        int port = http.start(22030, KEY);
        Socket s = ask(port, post(port, "{}"), "{}");
        Socket t = ask(port, post(port, "{}"), "{}");
        String[] q = asked.poll(5, TimeUnit.SECONDS), r = asked.poll(5, TimeUnit.SECONDS);
        http.send(q[0], 200, "text/event-stream", "data: 1\n\n", 0, false);
        http.send(r[0], 0, "", "", 0, false);
        Thread.sleep(300);
        http.stop();
        String a = all(s), b = all(t);
        if (a.contains("503")) { // which of the two was asked first is not said
            String x = a;
            a = b;
            b = x;
        }
        assertTrue(a, a.contains("data: 1\n\ndata: {\"error\""));
        assertTrue(b, b.startsWith("HTTP/1.1 503 ") && b.contains("switched_off"));
        assertFalse(http.running());
        try (Socket again = new Socket("127.0.0.1", port)) {
            org.junit.Assert.fail("still open");
        } catch (IOException expected) {
            assertNotNull(expected);
        }
    }

    @Test
    public void onlyOnThisPhoneAndAnotherPortWhenTaken() throws Exception {
        try (ServerSocket other = new ServerSocket()) {
            other.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 22031));
            int port = http.start(22031, KEY);
            assertNotEquals(22031, port);
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces()))
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a.isLoopbackAddress() || !(a instanceof java.net.Inet4Address)) continue;
                    try (Socket s = new Socket()) {
                        s.connect(new InetSocketAddress(a, port), 1000);
                        org.junit.Assert.fail("reached on " + a);
                    } catch (IOException expected) {
                        assertNotNull(expected);
                    }
                }
        }
        try {
            http.start(22032, "short");
            org.junit.Assert.fail("a key that short");
        } catch (IOException expected) {
            assertNotNull(expected);
        }
    }
}
