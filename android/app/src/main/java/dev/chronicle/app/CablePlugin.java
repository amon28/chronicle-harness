package dev.chronicle.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * The USB cable to a computer (decision 693). JS: state() → { connected, adb, nets: ["rndis0 192.168.42.129"] } and the event
 * "usb" with the same when the cable is plugged in or pulled, or USB tethering starts · scan({ ports }) → { found: [{ host,
 * port }] }, on the USB network only · relay({ keys, session, used, limit }) → { port, used }, relayStop(), relayInfo() · events
 * "relayEnded" { why }, "relayData" { full, session, used, limit } (mobile data, bytes) · the quick-settings tile:
 * tile({ on, computer }) says what it shows, tileWanted() → { on }, addTile(), event "tile" { what }.
 */
@CapacitorPlugin(name = "Cable")
public class CablePlugin extends Plugin {
    private static final String USB_STATE = "android.hardware.usb.action.USB_STATE";
    private static final String TETHER = "android.net.conn.TETHER_STATE_CHANGED";

    private static final int LIMIT_MS = 20000;
    private static volatile CablePlugin instance;

    private final CableRelay relay = new CableRelay(new CableRelay.Page() {
        @Override
        public void ended(String why) {
            JSObject e = new JSObject();
            e.put("why", why);
            notifyListeners("relayEnded", e);
        }

        @Override
        public void data(boolean full, String session, long used, long limit) {
            JSObject e = new JSObject();
            e.put("full", full);
            e.put("session", session);
            e.put("used", used);
            e.put("limit", limit);
            notifyListeners("relayData", e, true); // kept for a page that is slow to listen
            if (full) atLimit(session);
        }

        @Override
        public long read(String session) {
            android.content.SharedPreferences sp = stored();
            return session.equals(sp.getString("session", "")) ? sp.getLong("used", 0) : 0;
        }

        @Override
        public void write(String session, long used) {
            stored().edit().putString("session", session).putLong("used", used).apply();
        }

        private android.content.SharedPreferences stored() {
            return getContext().getSharedPreferences("cable-data", Context.MODE_PRIVATE);
        }
    });

    /** The page tells the computer and ends the relay. When it does not, the relay ends here: the computer sees that and puts its setting back too. */
    private void atLimit(String session) {
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            if (!relay.running() || !relay.meter.full() || !relay.meter.session().equals(session)) return;
            relay.stop();
            JSObject e = new JSObject();
            e.put("why", "the mobile data limit is reached");
            notifyListeners("relayEnded", e);
        }, LIMIT_MS);
    }
    private BroadcastReceiver receiver;
    private volatile boolean connected = false, adb = false;

    @Override
    public void load() {
        instance = this;
        android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        relay.way = (s) -> CableWay.of(cm, s.getLocalAddress());
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                read(i);
                notifyListeners("usb", now());
            }
        };
        try {
            // both are kept by Android: the last one comes at once. Tethering is told by Android's network program, which is not
            // "system" for a receiver that is not exported. Whoever sends it: it only makes the app look at its own networks
            ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(USB_STATE), ContextCompat.RECEIVER_NOT_EXPORTED);
            ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(TETHER), ContextCompat.RECEIVER_EXPORTED);
        } catch (RuntimeException e) {
            receiver = null; // the app then looks when it is asked
        }
    }

    private void read(Intent i) {
        if (i == null || !USB_STATE.equals(i.getAction())) return;
        // a charger is not "connected": only a computer that talks to the phone is
        connected = i.getBooleanExtra("connected", false);
        adb = connected && i.getBooleanExtra("adb", false);
    }

    private JSObject now() {
        JSObject r = new JSObject();
        r.put("connected", connected);
        r.put("adb", adb);
        JSArray nets = new JSArray();
        for (CableNet.Own o : usbNets()) nets.put(o.name + " " + o.address.getHostAddress());
        r.put("nets", nets);
        return r;
    }

    private static List<CableNet.Own> usbNets() {
        List<CableNet.Own> out = new ArrayList<>();
        for (CableNet.Own o : CableNet.own()) if (CableNet.isUsb(o.name) && o.address.getAddress().length == 4 && o.address.isSiteLocalAddress()) out.add(o);
        return out;
    }

    @PluginMethod
    public void state(PluginCall call) {
        try {
            read(ContextCompat.registerReceiver(getContext(), null, new IntentFilter(USB_STATE), ContextCompat.RECEIVER_NOT_EXPORTED));
        } catch (RuntimeException ignored) {
            // what the last event said
        }
        call.resolve(now());
    }

    /** The hosts on the phone's USB network that answer at one of these ports. Who they are, the page asks them. */
    @PluginMethod
    public void scan(PluginCall call) {
        List<Integer> ports = new ArrayList<>();
        JSArray want = call.getArray("ports", new JSArray());
        for (int i = 0; i < want.length() && ports.size() < 6; i++) {
            int p = want.optInt(i, 0);
            if (p > 0 && p < 65536 && !ports.contains(p)) ports.add(p);
        }
        new Thread(() -> {
            JSArray found = new JSArray();
            ExecutorService pool = Executors.newFixedThreadPool(48);
            for (CableNet.Own net : usbNets()) {
                for (byte[] host : CableNet.hosts(net)) {
                    for (int port : ports) {
                        pool.execute(() -> {
                            try (Socket s = new Socket()) {
                                s.bind(new InetSocketAddress(net.address, 0)); // out by the cable, whatever else the phone is on
                                InetAddress to = InetAddress.getByAddress(host);
                                s.connect(new InetSocketAddress(to, port), 500);
                                JSObject f = new JSObject();
                                f.put("host", to.getHostAddress());
                                f.put("port", port);
                                synchronized (found) {
                                    if (found.length() < 8) found.put(f);
                                }
                            } catch (Exception ignored) {
                                // nobody there
                            }
                        });
                    }
                }
            }
            pool.shutdown();
            try {
                pool.awaitTermination(20, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {
            }
            pool.shutdownNow();
            JSObject r = new JSObject();
            synchronized (found) {
                r.put("found", found);
            }
            call.resolve(r);
        }, "cable-scan").start();
    }

    @PluginMethod
    public void relay(PluginCall call) {
        try {
            List<String> keys = new ArrayList<>();
            JSArray k = call.getArray("keys", new JSArray());
            for (int i = 0; i < k.length(); i++) keys.add(k.optString(i, ""));
            JSObject r = new JSObject();
            relay.meter.set(call.getString("session", ""), Args.whole(call, "used", 0L), Args.whole(call, "limit", 0L));
            r.put("port", relay.start(keys));
            r.put("used", relay.meter.used());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("could not open the relay: " + e.getMessage());
        }
    }

    @PluginMethod
    public void relayStop(PluginCall call) {
        relay.stop();
        call.resolve();
    }

    @PluginMethod
    public void relayInfo(PluginCall call) {
        JSObject r = new JSObject();
        r.put("on", relay.running());
        r.put("open", relay.open());
        r.put("passed", relay.passed.get());
        r.put("refused", relay.refused.get());
        r.put("bytes", relay.bytes.get());
        r.put("session", relay.meter.session());
        r.put("used", relay.meter.used());
        r.put("mobile", CableWay.of((android.net.ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE), null).getAsBoolean());
        r.put("log", relay.log());
        call.resolve(r);
    }

    // ---- the quick-settings tile (decision 701)

    /** A word from the tile to the page. false = no page is there. */
    static boolean tile(String what) {
        CablePlugin p = instance;
        if (p == null || p.getBridge() == null || p.getBridge().getWebView() == null) return false;
        JSObject e = new JSObject();
        e.put("what", what);
        p.notifyListeners("tile", e);
        return true;
    }

    /** Off: the page tells the computer first. A page that says nothing: the relay ends here, and the computer sees that. */
    static void tileOff() {
        final CablePlugin p = instance;
        final int before = CableTile.words;
        if (!tile("off")) return;
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            if (CableTile.words != before || !p.relay.running()) return;
            p.relay.stop();
            CableTile.on = false;
            CableTileService.changed();
        }, 8000);
    }

    /** Android's word: a computer is on the cable. */
    static boolean onCable(Context c) {
        try {
            Intent i = ContextCompat.registerReceiver(c.getApplicationContext(), null, new IntentFilter(USB_STATE), ContextCompat.RECEIVER_NOT_EXPORTED);
            return i != null && i.getBooleanExtra("connected", false);
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** What the tile shows. */
    @PluginMethod
    public void tile(PluginCall call) {
        CableTile.say(Boolean.TRUE.equals(call.getBoolean("on", false)), Boolean.TRUE.equals(call.getBoolean("computer", false)));
        CableTileService.changed();
        call.resolve();
    }

    /** The tile was tapped to switch it on while no page could hear it: told once. */
    @PluginMethod
    public void tileWanted(PluginCall call) {
        JSObject r = new JSObject();
        r.put("on", CableTile.take(android.os.SystemClock.elapsedRealtime()));
        call.resolve(r);
    }

    /** Android's own question whether to add the tile (13+). → { added, byHand }: by hand where it cannot ask */
    @PluginMethod
    public void addTile(PluginCall call) {
        Context c = getContext();
        if (android.os.Build.VERSION.SDK_INT < 33) {
            call.resolve(new JSObject().put("added", false).put("byHand", true));
            return;
        }
        try {
            c.getSystemService(android.app.StatusBarManager.class).requestAddTileService(CableTileService.name(c), c.getString(R.string.tile_cable), android.graphics.drawable.Icon.createWithResource(c, R.drawable.ic_cable), c.getMainExecutor(), (r) -> {
                boolean added = r == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED || r == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED;
                call.resolve(new JSObject().put("added", added).put("byHand", r != android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_NOT_ADDED && !added));
            });
        } catch (Exception e) {
            call.resolve(new JSObject().put("added", false).put("byHand", true));
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) {
            instance = null;
            CableTile.gone();
            CableTileService.changed();
        }
        relay.stop();
        if (receiver != null) {
            try {
                getContext().unregisterReceiver(receiver);
            } catch (RuntimeException ignored) {
            }
            receiver = null;
        }
        super.handleOnDestroy();
    }
}
