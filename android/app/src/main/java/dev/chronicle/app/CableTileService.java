package dev.chronicle.app;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

import java.lang.ref.WeakReference;

/** Quick-settings tile "Share internet over the cable" (decision 701): the switch in Connections, one tap away. The page does the work. */
public class CableTileService extends TileService {
    private static final int ID = 4207;
    private static final int SERVICE_MS = 5000, ANSWER_MS = 1200, NO_WORD_MS = 10000;
    private static volatile WeakReference<CableTileService> open = new WeakReference<>(null);
    private static final Handler ui = new Handler(Looper.getMainLooper());

    /** The page said something new: a tile in view shows it. (Android asks again each time the panel is opened.) */
    static void changed() {
        ui.post(() -> {
            CableTileService t = open.get();
            if (t != null) t.show();
        });
    }

    private void show() {
        Tile t = getQsTile();
        if (t == null) return;
        CableTile.Look l = CableTile.look(CablePlugin.onCable(this));
        String words = getString(l == CableTile.Look.ON ? R.string.tile_on : l == CableTile.Look.OFF ? R.string.tile_off : l == CableTile.Look.STARTING ? R.string.tile_starting : R.string.tile_nobody);
        t.setState(l == CableTile.Look.ON ? Tile.STATE_ACTIVE : l == CableTile.Look.NOBODY ? Tile.STATE_UNAVAILABLE : Tile.STATE_INACTIVE);
        t.setLabel(getString(Build.VERSION.SDK_INT < 29 && l == CableTile.Look.NOBODY ? R.string.tile_nobody : R.string.tile_cable));
        if (Build.VERSION.SDK_INT >= 29) t.setSubtitle(words);
        if (Build.VERSION.SDK_INT >= 30) t.setStateDescription(words);
        t.updateTile();
    }

    @Override
    public void onStartListening() {
        open = new WeakReference<>(this);
        show();
        final int before = CableTile.words;
        CablePlugin.tile("look");
        ui.postDelayed(() -> { // the page says what it knows at once; asleep, it says nothing
            if (CableTile.words != before) return;
            CableTile.silent = true;
            changed();
        }, ANSWER_MS);
    }

    @Override
    public void onStopListening() {
        if (open.get() == this) open = new WeakReference<>(null);
    }

    @Override
    public void onClick() {
        CableTile.Look l = CableTile.look(CablePlugin.onCable(this));
        if (l == CableTile.Look.ON) {
            CablePlugin.tileOff();
            return;
        }
        if (l != CableTile.Look.OFF) return;
        if (isLocked()) unlockAndRun(this::on);
        else on();
    }

    /** With the app in the background Android must allow its protection first: without it, the app would be frozen and the computer left without internet. */
    private void on() {
        if (CableTile.starting) return;
        if (!CableTile.told || CableTile.silent) {
            openApp();
            return;
        }
        if (GenerationService.running) {
            if (!CablePlugin.tile("on")) openApp();
            return;
        }
        final long since = System.currentTimeMillis();
        try {
            GenerationService.begin(this, new Intent(this, GenerationService.class).putExtra("title", getString(R.string.tile_cable)).putExtra("text", getString(R.string.tile_starting)).putExtra("stop", true));
        } catch (RuntimeException e) { // not from the background
            openApp();
            return;
        }
        CableTile.starting = true;
        show();
        ui.postDelayed(() -> begun(since), 200);
    }

    private void begun(long since) {
        boolean ended = GenerationService.lastStopAt >= since;
        if (!GenerationService.running && !ended && System.currentTimeMillis() - since < SERVICE_MS) {
            ui.postDelayed(() -> begun(since), 200);
            return;
        }
        CableTile.starting = false;
        changed();
        if (!GenerationService.running) {
            // refused, or never there: the app must be in front. Ended by its Stop: that is what you want now
            if (!ended || GenerationService.lastStop.startsWith("refused")) openApp();
            return;
        }
        final int before = CableTile.words;
        final Context app = getApplicationContext();
        if (!CablePlugin.tile("on-began")) {
            GenerationService.end(app);
            openApp();
            return;
        }
        ui.postDelayed(() -> {
            if (CableTile.words == before) GenerationService.end(app); // no word from the page: nothing is shared
        }, NO_WORD_MS);
    }

    private void openApp() {
        CableTile.want(SystemClock.elapsedRealtime());
        CablePlugin.tile("wanted"); // a page that is there takes it at once
        Intent i = new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try {
            if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, ID, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            else startActivityAndCollapse(i);
        } catch (RuntimeException ignored) {
            // the panel is closed already: the tap waits a minute for the app to be opened
        }
    }

    static ComponentName name(Context c) {
        return new ComponentName(c, CableTileService.class);
    }
}
