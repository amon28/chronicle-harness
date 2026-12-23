package dev.chronicle.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The phone's own models for programs in the app's Linux (decision 620): opens LocalHttp's port on 127.0.0.1 while the
 * switch is on. JS: serve({ port, key }) → { port } · unserve() · send({ rid, status?, type?, text?, retryAfter?, end? })
 * → { there }, with events "apiRequest" { rid, method, path, body }, "apiGone" { rid }, "apiClosed" { why }.
 */
@CapacitorPlugin(name = "LocalApi")
public class LocalApiPlugin extends Plugin {
    private final LocalHttp http = new LocalHttp(new LocalHttp.Page() {
        @Override
        public void request(String rid, String method, String path, String body) {
            JSObject e = new JSObject();
            e.put("rid", rid);
            e.put("method", method);
            e.put("path", path);
            e.put("body", body);
            notifyListeners("apiRequest", e);
        }

        @Override
        public void gone(String rid) {
            JSObject e = new JSObject();
            e.put("rid", rid);
            notifyListeners("apiGone", e);
        }

        @Override
        public void closed(String why) {
            JSObject e = new JSObject();
            e.put("why", why);
            notifyListeners("apiClosed", e);
        }
    });

    @PluginMethod
    public void serve(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("port", http.start(call.getInt("port", 18434), call.getString("key", "")));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("could not open the port: " + e.getMessage());
        }
    }

    @PluginMethod
    public void unserve(PluginCall call) {
        http.stop();
        call.resolve();
    }

    @PluginMethod
    public void send(PluginCall call) {
        boolean there = http.send(call.getString("rid", ""), call.getInt("status", 0), call.getString("type", ""), call.getString("text", ""), call.getInt("retryAfter", 0), Boolean.TRUE.equals(call.getBoolean("end", false)));
        JSObject r = new JSObject();
        r.put("there", there);
        call.resolve(r);
    }

    @Override
    protected void handleOnDestroy() {
        http.stop();
        super.handleOnDestroy();
    }
}
