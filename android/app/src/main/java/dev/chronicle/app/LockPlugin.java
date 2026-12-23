package dev.chronicle.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The page's side of the app lock and the locked chats (decision 610): AppLock decides and asks. */
@CapacitorPlugin(name = "Lock")
public class LockPlugin extends Plugin {
    private static LockPlugin instance;
    private static boolean told;

    @Override
    public void load() {
        instance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    /** The app was locked or unlocked: the page is told when that changed. */
    static void changed() {
        LockPlugin p = instance;
        boolean locked = AppLock.locked();
        if (p == null || locked == told) return;
        told = locked;
        JSObject o = new JSObject();
        o.put("locked", locked);
        p.notifyListeners("lock", o);
    }

    private JSObject now() {
        JSObject r = new JSObject();
        r.put("possible", AppLock.possible(getContext()));
        r.put("on", AppLock.rule.on());
        r.put("after", AppLock.rule.afterMs());
        r.put("secret", AppLock.secret());
        r.put("locked", AppLock.locked());
        return r;
    }

    @PluginMethod
    public void state(PluginCall call) {
        // on the thread that locks and unlocks, and noted as told: a page that hears "locked" here waits for the event
        getBridge().executeOnMainThread(() -> {
            told = AppLock.locked();
            call.resolve(now());
        });
    }

    /** { on, after, secret }: what is left out stays. Switching the lock on or off asks for the prompt first. */
    @PluginMethod
    public void set(PluginCall call) {
        final boolean on = call.getBoolean("on", AppLock.rule.on());
        final long after = call.getInt("after", (int) AppLock.rule.afterMs());
        final boolean secret = call.getBoolean("secret", AppLock.secret());
        if (on == AppLock.rule.on()) {
            AppLock.save(getContext(), on, after, secret);
            call.resolve(now());
            return;
        }
        if (on && !AppLock.possible(getContext())) {
            call.reject("This phone has no screen lock. Set a PIN, a pattern or a password in Android's settings first (Security), then switch this on.", "NO_SCREEN_LOCK");
            return;
        }
        getBridge().executeOnMainThread(() -> AppLock.ask(getActivity(), on ? "Switch the app lock on" : "Switch the app lock off", (ok, why) -> {
            if (!ok) {
                call.reject(why, "NOT_PASSED");
                return;
            }
            AppLock.save(getContext(), on, after, secret);
            call.resolve(now());
        }));
    }

    /** { title, within }: the prompt, unless it was passed that many milliseconds ago. → { ok, why } */
    @PluginMethod
    public void ask(PluginCall call) {
        final String title = call.getString("title", "Chronicle");
        final int within = call.getInt("within", 0);
        getBridge().executeOnMainThread(() -> {
            if (within > 0 && !AppLock.locked() && AppLock.rule.justPassed(android.os.SystemClock.elapsedRealtime(), within)) {
                answer(call, true, "");
                return;
            }
            AppLock.ask(getActivity(), title, (ok, why) -> answer(call, ok, why));
        });
    }

    private static void answer(PluginCall call, boolean ok, String why) {
        JSObject r = new JSObject();
        r.put("ok", ok);
        r.put("why", why);
        call.resolve(r);
    }

    /** { open }: a locked chat is on the screen now, or no longer. */
    @PluginMethod
    public void chat(PluginCall call) {
        AppLock.chat(Boolean.TRUE.equals(call.getBoolean("open", false)));
        call.resolve();
    }
}
