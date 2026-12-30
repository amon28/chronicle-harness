package dev.chronicle.app;

import android.content.Intent;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.ArrayList;

/** Opens the Chub browser screen and returns what was downloaded (as base64) or the page links to import. */
@CapacitorPlugin(name = "ChubBrowser")
public class ChubBrowserPlugin extends Plugin {

    /** The plugin while a browser screen is open and the app listens for items as they come (open with live: true). */
    private static volatile ChubBrowserPlugin live;
    private static volatile ChubBrowserPlugin loaded;

    @Override
    public void load() {
        loaded = this;
    }

    private CardInbox inbox() {
        return new CardInbox(new File(getContext().getFilesDir(), "card-inbox"));
    }

    /** One item of the inbox as the page gets it: { id, at, tap, name, base64 } or { id, at, tap, link } (tap: when it was tapped, 0: not known). */
    private JSObject item(String id) throws Exception {
        CardInbox.Item it = CardInbox.item(id);
        if (it == null) throw new Exception("no such download");
        byte[] b = inbox().read(id);
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("at", it.at);
        o.put("tap", it.tap);
        if (it.link) o.put("link", new String(b, java.nio.charset.StandardCharsets.UTF_8));
        else {
            o.put("name", it.name);
            o.put("base64", Base64.encodeToString(b, Base64.NO_WRAP));
        }
        return o;
    }

    /** Something that lies in the inbox, sent to the app now. false when the app is not listening (then it goes back on close). */
    static boolean deliver(String id) {
        ChubBrowserPlugin p = live;
        if (p == null) return false;
        try {
            p.notifyListeners("item", p.item(id));
            return true; // it stays in the inbox until the app says it is stored (decision 746)
        } catch (Exception e) {
            return false;
        }
    }

    /** A download that ended after its screen was closed lies in the inbox. */
    static void late() {
        ChubBrowserPlugin p = loaded;
        if (p != null) p.notifyListeners("left", new JSObject());
    }

    /** What came in and was never stored: { items: [{ id, at, name | link }] }, without the files themselves. */
    @PluginMethod
    public void pending(PluginCall call) {
        JSArray items = new JSArray();
        for (CardInbox.Item it : inbox().left()) {
            try {
                JSObject o;
                if (it.link) o = item(it.id);
                else {
                    o = new JSObject();
                    o.put("id", it.id);
                    o.put("at", it.at);
                    o.put("tap", it.tap);
                    o.put("name", it.name);
                }
                items.put(o);
            } catch (Exception ignored) {
            }
        }
        JSObject r = new JSObject();
        r.put("items", items);
        call.resolve(r);
    }

    @PluginMethod
    public void read(PluginCall call) {
        try {
            inbox().tried(call.getString("id", "")); // (only what is left over comes this way; asking what is there does not count)
            call.resolve(item(call.getString("id", "")));
        } catch (Exception e) {
            call.reject("That download is gone");
        }
    }

    /** Stored, or answered: the inbox need not keep it. */
    @PluginMethod
    public void done(PluginCall call) {
        inbox().done(call.getString("id", ""));
        call.resolve();
    }

    /** The app's answer about an item (imported, failed), shown in the open browser screen's message bar. */
    @PluginMethod
    public void status(PluginCall call) {
        ChubBrowserActivity a = ChubBrowserActivity.current;
        String t = call.getString("text", "");
        if (a != null && !t.isEmpty()) a.toast(t);
        call.resolve();
    }

    @PluginMethod
    public void open(PluginCall call) {
        live = call.getBoolean("live", false) ? this : null;
        Intent i = new Intent(getContext(), ChubBrowserActivity.class);
        String url = call.getString("url");
        if (url != null && !url.isEmpty()) i.putExtra("url", url);
        i.putExtra("site", call.getString("site", "chub"));
        startActivityForResult(call, i, "onBrowserResult");
    }

    @ActivityCallback
    private void onBrowserResult(PluginCall call, ActivityResult result) {
        live = null;
        if (call == null) return;
        JSArray items = new JSArray();
        Intent d = result.getData();
        if (d != null) {
            ArrayList<String> ids = d.getStringArrayListExtra("items");
            if (ids != null) {
                for (String id : ids) {
                    try {
                        items.put(item(id));
                    } catch (Exception ignored) {
                    }
                }
            }
        }
        JSObject r = new JSObject();
        r.put("items", items);
        call.resolve(r);
    }
}
