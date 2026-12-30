package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The one port the app opens to the Wi-Fi (decision 322): nothing without the pairing code, no request that holds or
 * breaks it, and one that is over leaves the place free.
 */
public class LanEngineTest {
    private static final String CODE = "ABCDE23456";
    private ServerSocket server;
    private Lent lent;

    /** The plugin with the events it would send the page kept here. */
    private static final class Lent extends LanEnginePlugin {
        final BlockingQueue<String> events = new LinkedBlockingQueue<>();

        @Override
        protected void notifyListeners(String name, JSObject data) {
            events.add(name + " " + data);
        }

        /** The next event's data; its name must be this. */
        JSONObject next(String name) throws Exception {
            String e = events.poll(10, TimeUnit.SECONDS);
            assertTrue(name + " expected, got " + e, e != null && e.startsWith(name + " "));
            return new JSONObject(e.substring(name.length() + 1));
        }
    }

    private void field(String name, Object v) throws Exception {
        Field f = LanEnginePlugin.class.getDeclaredField(name);
        f.setAccessible(true);
        f.set(lent, v);
    }

    /** As serve() leaves it, but on this computer's own loopback: serve() itself takes only a Wi-Fi address. */
    @Before
    public void up() throws Exception {
        lent = new Lent();
        server = new ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"));
        field("server", server);
        field("code", CODE);
        field("lastAsked", System.currentTimeMillis());
        field("offered", new JSONArray("[{\"id\":\"anima\"}]"));
        Method loop = LanEnginePlugin.class.getDeclaredMethod("acceptLoop", ServerSocket.class);
        loop.setAccessible(true);
        Thread t = new Thread(() -> {
            try {
                loop.invoke(lent, server);
            } catch (Exception ignored) {
                // the test sees that nobody answers
            }
        });
        t.setDaemon(true);
        t.start();
    }

    @After
    public void down() throws Exception {
        server.close();
    }

    private Socket send(String raw) throws Exception {
        Socket s = new Socket("127.0.0.1", server.getLocalPort());
        s.setSoTimeout(10000);
        s.getOutputStream().write(raw.getBytes(StandardCharsets.ISO_8859_1));
        s.getOutputStream().flush();
        return s;
    }

    private static String request(String line, String code, String body) {
        return line + " HTTP/1.1\r\nHost: x\r\n" + (code == null ? "" : "X-Chronicle-Code: " + code + "\r\n") + "Content-Length: " + body.length() + "\r\n\r\n" + body;
    }

    /** The whole answer; "" when the connection was just closed. */
    private String ask(String raw) throws Exception {
        try (Socket s = send(raw)) {
            StringBuilder b = new StringBuilder();
            BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            for (int c; (c = in.read()) >= 0; ) b.append((char) c);
            return b.toString();
        } catch (SocketException reset) { // closed with unread bytes
            return "";
        }
    }

    private static String status(String answer) {
        return answer.isEmpty() ? "" : answer.split(" ")[1];
    }

    @Test
    public void theRightCodeInAnySpellingGetsTheModels() throws Exception {
        for (String c : new String[] { CODE, "abcde-23456", "ABC DE2 3456" }) {
            String a = ask(request("GET /v1/info", c, ""));
            assertEquals(c, "200", status(a));
            assertTrue(a, a.contains("[{\"id\":\"anima\"}]"));
        }
        assertEquals("404", status(ask(request("GET /v1/other", CODE, ""))));
    }

    @Test
    public void nothingWithoutTheCode() throws Exception {
        for (String c : new String[] { null, "", "ABCDE2345", CODE + "7" }) {
            for (String line : new String[] { "GET /v1/info", "POST /v1/generate" }) {
                String a = ask(request(line, c, "{}"));
                assertEquals(c + " " + line, "401", status(a));
                assertFalse(a, a.contains("anima"));
            }
        }
        assertTrue("the page heard of a request without the code", lent.events.isEmpty());
    }

    @Test
    public void tenWrongCodesEndIt() throws Exception {
        for (int i = 0; i < 9; i++) ask(request("GET /v1/info", "WRONG" + i, ""));
        assertEquals("nine: still there", "200", status(ask(request("GET /v1/info", CODE, ""))));
        assertEquals("401", status(ask(request("GET /v1/info", "WRONG", ""))));
        assertTrue(lent.next("lanStopped").getString("why").contains("10 times"));
        assertTrue(server.isClosed());
    }

    @Test
    public void anEmptyCodeNeverOpensALentThatIsOver() throws Exception {
        field("code", ""); // stopped, with a connection already taken
        assertEquals("401", status(ask(request("GET /v1/info", "", ""))));
        assertEquals("401", status(ask(request("GET /v1/info", null, ""))));
    }

    @Test
    public void brokenRequestsDoNotUseUpThePlaces() throws Exception {
        StringBuilder deep = new StringBuilder("{\"a\":"), many = new StringBuilder("GET / HTTP/1.1\r\n");
        for (int i = 0; i < 20000; i++) deep.append('[');
        for (int i = 0; i < 9000; i++) many.append('x');
        // more than the four places there are, each broken in its own way
        assertEquals("", ask(many.toString()));
        assertEquals("413", status(ask("POST /v1/generate HTTP/1.1\r\nX-Chronicle-Code: " + CODE + "\r\nContent-Length: 99999999\r\n\r\n")));
        assertEquals("413", status(ask("POST /v1/generate HTTP/1.1\r\nX-Chronicle-Code: " + CODE + "\r\nContent-Length: -1\r\n\r\n")));
        assertEquals("400", status(ask(request("POST /v1/generate", CODE, deep.toString()))));
        assertEquals("400", status(ask(request("POST /v1/generate", CODE, "not json"))));
        assertEquals("", ask("\r\n\r\n"));
        assertEquals("", ask("GET\r\n\r\n"));
        send("GET /v1/info HT").close(); // gone in the middle of the head
        send(request("POST /v1/generate", CODE, "0123456789").replace("6789", "")).close(); // and of the body
        assertEquals("200", status(ask(request("GET /v1/info", CODE, ""))));
        assertTrue(lent.events.isEmpty());
    }

    private void tell(boolean end, Object... args) {
        OnPc.Call c = new OnPc.Call(args);
        if (end) lent.reply(c);
        else lent.progress(c);
    }

    @Test
    public void onePictureAtATimeStepByStep() throws Exception {
        try (Socket s = send(request("POST /v1/generate", CODE, "{\"prompt\":\"a cat\"}"))) {
            BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            JSONObject e = lent.next("lanRequest");
            String rid = e.getString("rid");
            assertEquals("a cat", e.getJSONObject("request").getString("prompt"));
            assertEquals("503", status(ask(request("POST /v1/generate", CODE, "{}"))));
            assertEquals("a cancel for another picture", "200", status(ask(request("POST /v1/cancel", CODE, "{\"rid\":\"r1\"}"))));
            assertTrue(lent.events.isEmpty());
            tell(false, "rid", rid, "step", 1, "total", 8);
            tell(true, "rid", rid, "png", "cGlj", "width", 1024, "seed", 7);
            for (String l = in.readLine(); !l.isEmpty(); l = in.readLine()) assertFalse(l.startsWith("HTTP/1.1 5"));
            assertEquals(rid, new JSONObject(in.readLine()).getString("rid"));
            assertEquals(1, new JSONObject(in.readLine()).getInt("step"));
            JSONObject done = new JSONObject(in.readLine());
            assertEquals("cGlj", done.getString("png"));
            assertEquals(1024, done.getInt("width"));
            assertEquals(null, in.readLine());
        }
        next(true); // the place is free again
    }

    /** Another picture can be asked for; with end, it is answered too. */
    private void next(boolean end) throws Exception {
        long until = System.currentTimeMillis() + 5000;
        while (true) {
            try (Socket s = send(request("POST /v1/generate", CODE, "{}"))) {
                String e = lent.events.poll(200, TimeUnit.MILLISECONDS);
                if (e == null) {
                    assertTrue("the place was never freed", System.currentTimeMillis() < until);
                    continue;
                }
                assertTrue(e, e.startsWith("lanRequest "));
                if (end) tell(true, "rid", new JSONObject(e.substring(11)).getString("rid"), "error", "no");
                return;
            }
        }
    }

    @Test
    public void aPhoneThatWentAwayStopsItsPicture() throws Exception {
        Socket s = send(request("POST /v1/generate", CODE, "{}"));
        String rid = lent.next("lanRequest").getString("rid");
        s.setSoLinger(true, 0); // out of the Wi-Fi: no goodbye
        s.close();
        String e = null;
        for (int i = 0; i < 100 && e == null; i++) { // seen when the next step cannot be sent
            tell(false, "rid", rid, "step", i, "total", 100);
            e = lent.events.poll(50, TimeUnit.MILLISECONDS);
        }
        assertEquals("lanCancel " + new JSONObject().put("rid", rid), e);
        next(true);
    }

    @Test
    public void switchingItOffTellsThePhoneThatWaits() throws Exception {
        try (Socket s = send(request("POST /v1/generate", CODE, "{}"))) {
            lent.next("lanRequest");
            lent.unserve(new OnPc.Call());
            BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            String l, last = "";
            while ((l = in.readLine()) != null) last = l;
            assertTrue(last, new JSONObject(last).getString("error").contains("stopped lending"));
        }
        assertTrue(server.isClosed());
    }

    @Test
    public void onlyPrivateAddressesAreAsked() {
        for (String ok : new String[] { "10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.1.20" }) assertEquals(ok, LanEnginePlugin.privateIp(ok));
        for (String no : new String[] { "8.8.8.8", "127.0.0.1", "169.254.169.254", "172.15.0.1", "172.32.0.1", "192.169.0.1", "10.0.0.256", "10.0.0", "10.0.0.1.evil.com", "10.0.0.1:80", "", null, "localhost" })
            assertEquals(no, null, LanEnginePlugin.privateIp(no));
        assertEquals("the address asked is the one checked", "10.0.0.8", LanEnginePlugin.privateIp("010.0.0.08"));
    }
}
