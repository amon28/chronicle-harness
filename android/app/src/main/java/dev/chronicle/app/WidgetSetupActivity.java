package dev.chronicle.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.os.Bundle;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * "What should it show?" – when the content widget is placed, and when you change it (hold it, then the pencil;
 * decision 616). A plain Android list: the app itself need not start for it.
 */
public class WidgetSetupActivity extends Activity {
    private int id = AppWidgetManager.INVALID_APPWIDGET_ID;

    private static JSONObject choice(String kind, String cid, String name) {
        JSONObject o = new JSONObject();
        try {
            o.put("kind", kind);
            o.put("id", cid);
            o.put("name", name);
        } catch (Exception ignored) {
        }
        return o;
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }
        String picked = InfoWidget.takePending(this); // chosen in the app's settings a moment ago: not asked twice
        if (picked != null) {
            take(picked);
            return;
        }
        final List<JSONObject> all = new ArrayList<>();
        final List<String> labels = new ArrayList<>();
        all.add(choice("task", "", ""));
        labels.add("The next scheduled task");
        all.add(choice("unread", "", ""));
        labels.add("Chats with a new reply");
        try {
            JSONArray names = new JSONArray(InfoWidget.prefs(this).getString("names", "[]"));
            for (int i = 0; i < names.length(); i++) {
                JSONObject n = names.getJSONObject(i);
                all.add(choice("char", n.optString("id"), n.optString("name")));
                labels.add(n.optString("name") + " and their last line");
            }
        } catch (Exception ignored) {
        }
        new AlertDialog.Builder(this)
                .setTitle("What should it show?")
                .setItems(labels.toArray(new String[0]), (d, i) -> take(all.get(i).toString()))
                .setOnCancelListener(d -> finish())
                .show();
    }

    private void take(String chosen) {
        InfoWidget.prefs(this).edit().putString("w" + id, chosen).apply();
        InfoWidget.draw(this, id);
        WidgetsPlugin.changed();
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
        finish();
    }
}
