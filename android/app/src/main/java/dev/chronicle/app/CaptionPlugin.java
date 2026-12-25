package dev.chronicle.app;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Live captions (decision 651), the page's side of CaptionService.
 *
 * JS: status() → { supported, overlay, phase, ended, blocked, heard, sound, wrote, workMs, behind, skipped, count } ·
 * lines({ from }) → { first, count, lines: [{ n, start, end, language, text, out, of }] } · translation({ mode, problem }) ·
 * translated({ n, of, out }) → { taken } · allowOverlay() → { overlay } (opens
 * Android's page for it) · start({ folder, language, drafts, mode, keep }) → { started, reason? } · remember({ the same }) · asked() ·
 * back() · addTile() → { added, byHand } · kept({ began }) · stop() · event "captions" (a
 * status) whenever something changed.
 */
@CapacitorPlugin(name = "Captions", permissions = { @Permission(strings = { android.Manifest.permission.RECORD_AUDIO }, alias = "sound") })
public class CaptionPlugin extends Plugin {
    private static volatile CaptionPlugin page = null;

    @Override
    public void load() {
        page = this;
    }

    static void changed() {
        CaptionPlugin p = page;
        if (p != null) p.notifyListeners("captions", p.now());
    }

    static boolean supported() {
        return Build.VERSION.SDK_INT >= 29;
    }

    private boolean overlay() {
        return Settings.canDrawOverlays(getContext());
    }

    private JSObject now() {
        JSObject r = new JSObject();
        r.put("supported", supported());
        if (!supported()) return r;
        r.put("overlay", overlay());
        r.put("phase", CaptionService.phase);
        r.put("ended", CaptionService.ended);
        r.put("blocked", CaptionService.blocked);
        r.put("heard", CaptionService.heardS);
        r.put("sound", CaptionService.soundS);
        r.put("wrote", CaptionService.wroteS);
        r.put("workMs", CaptionService.workMs);
        r.put("behind", CaptionService.behindS);
        r.put("skipped", CaptionService.skipped);
        r.put("count", CaptionService.lines.count());
        r.put("mode", CaptionService.mode);
        r.put("began", CaptionService.began);
        r.put("kept", CaptionService.kept);
        r.put("tile", CaptionStart.tile(getContext()));
        return r;
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(now());
    }

    @PluginMethod
    public void lines(PluginCall call) {
        JSObject r = new JSObject();
        JSArray a = new JSArray();
        if (supported()) {
            CaptionLines all = CaptionService.lines;
            int from = Math.max(all.first(), call.getInt("from", 0)), to = all.count();
            for (int n = from; n < to; n++) {
                CaptionLines.Line l = all.line(n);
                if (l == null) continue;
                JSObject o = new JSObject();
                o.put("n", n);
                o.put("start", l.start);
                o.put("end", l.end);
                o.put("language", l.language);
                o.put("text", l.text);
                o.put("out", l.out);
                o.put("of", l.of);
                a.put(o);
            }
            r.put("first", all.first());
            r.put("count", to);
        }
        r.put("lines", a);
        call.resolve(r);
    }

    @PluginMethod
    public void allowOverlay(PluginCall call) {
        if (overlay()) {
            call.resolve(new JSObject().put("overlay", true));
            return;
        }
        Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getContext().getPackageName()));
        try {
            startActivityForResult(call, i, "overlayAnswered");
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("This phone has no page for “Display over other apps”");
        }
    }

    @ActivityCallback
    private void overlayAnswered(PluginCall call, ActivityResult result) {
        if (call != null) call.resolve(new JSObject().put("overlay", overlay()));
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!supported()) call.reject("Live captions need Android 10 or newer");
        else if (!overlay()) no(call, "Chronicle may not display over other apps yet");
        else if (CaptionService.wanted) no(call, "They are running already");
        else if (getPermissionState("sound") != PermissionState.GRANTED) requestPermissionForAlias("sound", call, "soundAnswered");
        else ask(call);
    }

    private static void no(PluginCall call, String why) {
        call.resolve(new JSObject().put("started", false).put("reason", why));
    }

    @PermissionCallback
    private void soundAnswered(PluginCall call) {
        if (getPermissionState("sound") == PermissionState.GRANTED) ask(call);
        else no(call, NO_SOUND);
    }
    static final String NO_SOUND = "Android counts what other apps play as a recording: without the microphone permission it gives no sound (the microphone itself is not used)";

    /** Android's own question, each time: may this app see the screen and hear what plays. Only the sound is taken. */
    private void ask(PluginCall call) {
        startActivityForResult(call, CaptionStart.question(getContext()), "captureAnswered");
    }

    @ActivityCallback
    private void captureAnswered(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            no(call, "");
            return;
        }
        String why = chosen(call).begin(getContext(), result.getResultCode(), result.getData());
        if (why.isEmpty()) call.resolve(new JSObject().put("started", true));
        else no(call, why);
    }

    private static CaptionStart chosen(PluginCall call) {
        return new CaptionStart(call.getString("folder", ""), call.getString("language", ""), call.getBoolean("drafts", true), mode(call), call.getBoolean("keep", false));
    }

    // ---------- the quick-settings tile (decision 654) ----------
    /** Set by the tile in this process, never by a link: the page may start them itself, once. */
    static volatile boolean asked = false;

    static boolean open() {
        return page != null;
    }

    /** What the tile starts with: the choices on the page as they are now. */
    @PluginMethod
    public void remember(PluginCall call) {
        if (supported()) chosen(call).remember(getContext());
        call.resolve();
    }

    /** Did the tile open the app to have them started? True once. */
    @PluginMethod
    public void asked(PluginCall call) {
        boolean yes = asked;
        asked = false;
        call.resolve(new JSObject().put("asked", yes));
    }

    /** They run, and the tile had opened the app only for that: back to the video. */
    @PluginMethod
    public void back(PluginCall call) {
        getActivity().runOnUiThread(() -> getActivity().moveTaskToBack(true));
        call.resolve();
    }

    /** Android's own question whether to add the tile (13+). → { added, byHand }: by hand where it cannot ask */
    @PluginMethod
    public void addTile(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33) {
            call.resolve(new JSObject().put("added", false).put("byHand", true));
            return;
        }
        Context c = getContext();
        try {
            c.getSystemService(android.app.StatusBarManager.class).requestAddTileService(new ComponentName(c, CaptionTileService.class), c.getString(R.string.tile_captions),
                Icon.createWithResource(c, R.drawable.ic_captions), c.getMainExecutor(), (r) -> {
                    boolean added = r == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED || r == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED;
                    if (added) CaptionStart.tile(c, true);
                    call.resolve(new JSObject().put("added", added).put("byHand", r != android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_NOT_ADDED && !added));
                });
        } catch (Exception e) {
            call.resolve(new JSObject().put("added", false).put("byHand", true));
        }
    }

    /** The page has the whole text of this run saved (or will not save it): it is not saved again when the app is opened anew. */
    @PluginMethod
    public void kept(PluginCall call) {
        if (supported() && Args.whole(call, "began", 0L) == CaptionService.began) CaptionService.kept = true;
        call.resolve();
    }

    private static int mode(PluginCall call) {
        return new CaptionStart("", "", true, call.getInt("mode", CaptionLines.SPOKEN), false).mode;
    }

    /** What the box shows from now on (decision 652), and in its small line why no translation comes ('' = it does). */
    @PluginMethod
    public void translation(PluginCall call) {
        if (supported()) {
            CaptionService.mode = mode(call);
            CaptionService.keep = call.getBoolean("keep", CaptionService.keep);
            MainActivity.keepJsAwake();
            String p = call.getString("problem", "");
            CaptionService.problem = p.length() > 160 ? p.substring(0, 160) : p;
            CaptionService.shown(false);
        }
        call.resolve();
    }

    @PluginMethod
    public void translated(PluginCall call) {
        boolean ok = supported() && CaptionService.lines.translated(call.getInt("n", -1), call.getString("of", ""), call.getString("out", ""));
        if (ok) CaptionService.shown(true);
        call.resolve(new JSObject().put("taken", ok));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (supported()) CaptionService.end(getContext());
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (page == this) {
            page = null;
            // the page made the translations; opened again, it goes on with them
            if (supported() && CaptionService.mode != CaptionLines.SPOKEN) {
                CaptionService.problem = "No translation: Chronicle was closed. Open it to go on";
                CaptionService.shown(false);
            }
        }
    }
}
