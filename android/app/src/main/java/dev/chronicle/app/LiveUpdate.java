package dev.chronicle.app;

import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import java.util.Collections;

/**
 * Android 16's Live Update (decision 610): the ongoing notification asks to be shown in the status bar too, with a few
 * words and – when the page knows one – a real progress. It is the same one notification; older Androids get the
 * notification they always got.
 */
final class LiveUpdate {
    static final int CHIP = 7; // Android shows a text of up to seven characters whole
    private static final int SCALE = 1000;

    private LiveUpdate() {}

    /** Can this phone show it, and is it allowed for the app (Android's notification settings)? */
    static boolean on(Context ctx) {
        try {
            return Build.VERSION.SDK_INT >= 36 && NotificationManagerCompat.from(ctx).canPostPromotedNotifications();
        } catch (RuntimeException | LinkageError e) {
            return false; // a phone whose Android 16 has it not (yet)
        }
    }

    /** What the page asked for: { words, done, of } – of 0: no progress is known. */
    static void put(Intent i, String words, double done, double of) {
        i.putExtra("short", words);
        i.putExtra("progress", part(done, of));
    }

    static void ask(NotificationCompat.Builder b, int sdk, String words, int part) {
        if (sdk < 36) return;
        b.setRequestPromotedOngoing(true);
        String chip = chip(words);
        if (!chip.isEmpty()) b.setShortCriticalText(chip);
        if (part >= 0) {
            b.setStyle(new NotificationCompat.ProgressStyle()
                .setProgressSegments(Collections.singletonList(new NotificationCompat.ProgressStyle.Segment(SCALE)))
                .setProgress(part));
        }
    }

    /** The words for the status bar; nothing rather than half a word. */
    static String chip(String words) {
        String s = words == null ? "" : words.trim();
        return s.length() <= CHIP ? s : "";
    }

    /** How far, in thousandths (a download has more bytes than an int holds); -1 when it is not known. */
    static int part(double done, double of) {
        if (!(of > 0) || !(done >= 0)) return -1;
        return (int) Math.min(SCALE, Math.floor(done / of * SCALE));
    }
}
