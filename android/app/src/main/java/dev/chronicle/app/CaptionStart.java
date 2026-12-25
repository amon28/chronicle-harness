package dev.chronicle.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.provider.Settings;

import androidx.annotation.RequiresApi;

import java.io.File;

/**
 * How live captions start, for their page and for the quick-settings tile (decision 654): what was chosen last, whether
 * they can start without the page, and the start itself once Android has given its yes.
 */
@RequiresApi(29)
class CaptionStart {
    final String folder, language;
    final boolean drafts, keep; // keep: the page saves the text
    final int mode;

    CaptionStart(String folder, String language, boolean drafts, int mode, boolean keep) {
        this.folder = folder == null ? "" : folder;
        this.language = language == null ? "" : language;
        this.drafts = drafts;
        this.mode = mode == CaptionLines.TRANSLATED || mode == CaptionLines.BOTH ? mode : CaptionLines.SPOKEN;
        this.keep = keep;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("captions", Context.MODE_PRIVATE);
    }

    /** What the page has chosen now, for the tile. */
    void remember(Context c) {
        prefs(c).edit().putString("folder", folder).putString("language", language).putBoolean("drafts", drafts).putInt("mode", mode).putBoolean("keep", keep).apply();
    }

    static CaptionStart last(Context c) {
        SharedPreferences p = prefs(c);
        return new CaptionStart(p.getString("folder", ""), p.getString("language", ""), p.getBoolean("drafts", true), p.getInt("mode", CaptionLines.SPOKEN), p.getBoolean("keep", false));
    }

    static void tile(Context c, boolean there) {
        if (tile(c) != there) prefs(c).edit().putBoolean("tile", there).apply();
    }

    static boolean tile(Context c) {
        return prefs(c).getBoolean("tile", false);
    }

    /** The page translates and keeps the text: without it, only the words as spoken come. */
    boolean needsPage() {
        return mode != CaptionLines.SPOKEN || keep;
    }

    private File[] files(Context c) throws Exception {
        File dir = ModelStorePlugin.inDir(c, folder);
        return new File[] { new File(dir, "model.gguf"), new File(dir, "mmproj.gguf") };
    }

    /** Nothing is missing that only the page can explain: the speech model, the box over other apps. */
    boolean ready(Context c) {
        if (folder.isEmpty() || !Settings.canDrawOverlays(c)) return false;
        if (CaptionService.pretend(c, folder)) return true;
        try {
            File[] f = files(c);
            return f[0].isFile() && f[1].isFile();
        } catch (Exception e) {
            return false;
        }
    }

    /** Android's own question, each time: may this app see the screen and hear what plays. Only the sound is taken. */
    static Intent question(Context c) {
        MediaProjectionManager m = (MediaProjectionManager) c.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        // the whole phone, not one app: captions go on when you change from one app to another
        return Build.VERSION.SDK_INT >= 34 ? m.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay()) : m.createScreenCaptureIntent();
    }

    /** Android said yes (code, data). → '' or why they cannot start */
    String begin(Context c, int code, Intent data) {
        try {
            File[] f = files(c);
            if (!ready(c)) throw new Exception("the speech model is not downloaded");
            Intent i = new Intent(c, CaptionService.class);
            i.putExtra("code", code);
            i.putExtra("data", data);
            i.putExtra("folder", folder);
            i.putExtra("model", f[0].getAbsolutePath());
            i.putExtra("mmproj", f[1].getAbsolutePath());
            i.putExtra("language", language);
            i.putExtra("drafts", drafts);
            CaptionService.reset();
            CaptionService.mode = mode;
            CaptionService.keep = keep;
            CaptionService.began = System.currentTimeMillis();
            CaptionService.wanted = true;
            CaptionService.phase = "loading";
            androidx.core.content.ContextCompat.startForegroundService(c, i);
            return "";
        } catch (Exception e) {
            CaptionService.wanted = false;
            CaptionService.phase = "off";
            return CaptionService.why(e);
        }
    }
}
