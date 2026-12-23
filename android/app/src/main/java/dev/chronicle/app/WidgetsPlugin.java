package dev.chronicle.app;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/** The page's side of the content widget (decision 616): src/app/widgets-ui.js hands over what InfoWidget shows. */
@CapacitorPlugin(name = "Widgets")
public class WidgetsPlugin extends Plugin {
    private static WidgetsPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    /** A widget was placed, changed or removed: the page sends what it needs now. */
    static void changed() {
        WidgetsPlugin p = instance;
        if (p != null) p.notifyListeners("changed", new JSObject());
    }

    /** → { shown: [{ kind, id }] }: only what is on the home screen is handed over, nothing else. */
    @PluginMethod
    public void state(PluginCall call) {
        Context c = getContext();
        JSArray shown = new JSArray();
        for (int id : InfoWidget.ids(c)) {
            JSONObject o = InfoWidget.json(InfoWidget.prefs(c).getString("w" + id, null));
            JSObject x = new JSObject();
            x.put("kind", o == null ? "task" : o.optString("kind", "task"));
            x.put("id", o == null ? "" : o.optString("id"));
            shown.put(x);
        }
        JSObject r = new JSObject();
        r.put("shown", shown);
        call.resolve(r);
    }

    /** { data, names: [{ id, name }] }: the content, and the characters the chooser offers. */
    @PluginMethod
    public void put(PluginCall call) {
        Context c = getContext();
        JSObject data = call.getObject("data", new JSObject());
        JSArray names = call.getArray("names", new JSArray());
        InfoWidget.prefs(c).edit().putString("data", data.toString()).putString("names", names.toString()).apply();
        InfoWidget.refresh(c);
        call.resolve();
    }

    /** { kind, id, name }: ask the launcher to add a widget that shows this ("quick": the New chat one). */
    @PluginMethod
    public void pin(PluginCall call) {
        Context c = getContext();
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        String kind = call.getString("kind", "task");
        JSObject r = new JSObject();
        if (!m.isRequestPinAppWidgetSupported()) {
            r.put("asked", false);
            call.resolve(r);
            return;
        }
        boolean quick = "quick".equals(kind);
        if (!quick) {
            JSObject o = new JSObject();
            o.put("kind", kind);
            o.put("id", call.getString("id", ""));
            o.put("name", call.getString("name", ""));
            InfoWidget.prefs(c).edit().putString("pending", o.toString()).putLong("pendingAt", System.currentTimeMillis()).apply();
        }
        r.put("asked", m.requestPinAppWidget(new ComponentName(c, quick ? QuickWidget.class : InfoWidget.class), null, null));
        call.resolve(r);
    }
}
