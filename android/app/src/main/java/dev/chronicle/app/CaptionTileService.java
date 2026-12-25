package dev.chronicle.app;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

import androidx.annotation.RequiresApi;

/** Quick-settings tile "Live captions" (decision 654): a tap starts them over the app in front, another ends them. */
@RequiresApi(29)
public class CaptionTileService extends TileService {
    private void show(boolean on) {
        Tile t = getQsTile();
        if (t == null) return;
        t.setState(on ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        t.updateTile();
    }

    @Override
    public void onTileAdded() {
        CaptionStart.tile(this, true);
        CaptionPlugin.changed();
    }

    @Override
    public void onTileRemoved() {
        CaptionStart.tile(this, false);
        CaptionPlugin.changed();
    }

    @Override
    public void onStartListening() {
        CaptionStart.tile(this, true); // it was there before the app could notice
        show(CaptionService.wanted);
    }

    @Override
    public void onClick() {
        if (CaptionService.wanted) {
            CaptionService.end(this);
            show(false);
        } else if (isLocked()) unlockAndRun(this::ask); // (Android ends a capture when the phone is locked)
        else ask();
    }

    private void ask() {
        Intent i = new Intent(this, CaptionStartActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, CaptionService.ID, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        else startActivityAndCollapse(i);
    }
}
