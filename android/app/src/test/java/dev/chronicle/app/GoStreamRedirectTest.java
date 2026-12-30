package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

import com.getcapacitor.JSObject;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * Decision 723: a POST to an MCP server that has moved. With "manual" the page gets the answer as it is and decides itself.
 * (The computer's HttpURLConnection, not Android's: what this shows is the plugin's own part.)
 */
public class GoStreamRedirectTest {
    private static final String BODY = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\"}";
    private final List<String> requests = new CopyOnWriteArrayList<>(); // "POST /mcp <body>"
    private final BlockingQueue<Object[]> events = new LinkedBlockingQueue<>();
    private final Locale locale = Locale.getDefault();
    private volatile String answer;
    private ServerSocket server;
    private GoStreamPlugin plugin;

    @Before
    public void up() throws IOException {
        server = new ServerSocket(0, 50, InetAddress.getLoopbackAddress());
        Thread t = new Thread(() -> {
            while (!server.isClosed()) {
                try (Socket s = server.accept()) {
                    s.setSoTimeout(5000);
                    BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.ISO_8859_1));
                    String first = in.readLine();
                    if (first == null) continue;
                    int n = 0;
                    for (String h = in.readLine(); h != null && !h.isEmpty(); h = in.readLine()) if (h.toLowerCase(Locale.ROOT).startsWith("content-length:")) n = Integer.parseInt(h.substring(15).trim());
                    StringBuilder b = new StringBuilder();
                    while (b.length() < n) b.append((char) in.read());
                    requests.add(first.replace(" HTTP/1.1", "") + " " + b);
                    s.getOutputStream().write((answer + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                } catch (IOException ignored) {
                    // closed, or the next one
                }
            }
        });
        t.setDaemon(true);
        t.start();
        plugin = new GoStreamPlugin() {
            @Override
            protected void notifyListeners(String event, JSObject data) {
                events.add(new Object[] { event, data });
            }
        };
    }

    @After
    public void down() throws IOException {
        Locale.setDefault(locale);
        server.close();
    }

    private JSObject post() throws Exception {
        JSObject headers = new JSObject();
        headers.put("Content-Type", "application/json");
        plugin.start(new OnPc.Call("id", "r", "url", "http://127.0.0.1:" + server.getLocalPort() + "/mcp", "body", BODY, "headers", headers, "manual", true));
        JSObject response = null;
        for (;;) {
            Object[] e = events.poll(10, TimeUnit.SECONDS);
            assertNotNull("no answer", e);
            if (e[0].equals("response")) response = (JSObject) e[1];
            if (e[0].equals("error")) throw new AssertionError(e[1].toString());
            if (e[0].equals("done")) return response;
        }
    }

    @Test
    public void aRedirectReachesThePageAndTheBodyIsSentOnce() throws Exception {
        for (int status : new int[] { 301, 302, 303, 307, 308 }) {
            requests.clear();
            answer = "HTTP/1.1 " + status + " Moved\r\nLocation: /mcp/\r\nContent-Length: 0";
            JSObject r = post();
            assertEquals(status, r.getInt("status"));
            assertEquals("/mcp/", r.getJSONObject("headers").getString("location"));
            assertEquals(List.of("POST /mcp " + BODY), requests);
        }
    }

    @Test
    public void aHeaderKeepsItsNameOnATurkishPhone() throws Exception {
        Locale.setDefault(new Locale("tr", "TR")); // "I".toLowerCase() is "ı" there
        answer = "HTTP/1.1 200 OK\r\nMCP-SESSION-ID: S1\r\nContent-Length: 0";
        assertEquals("S1", post().getJSONObject("headers").optString("mcp-session-id"));
    }
}
