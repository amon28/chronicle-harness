package dev.chronicle.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

import androidx.annotation.RequiresApi;
import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;

/**
 * Live captions (decision 651): the sound other apps play, written as text in a box that floats over them. Android's
 * playback capture gives the sound (Android 10+, with its own question each time, and only of apps that allow it);
 * CaptionCutter cuts it at the pauses; Qwen3-ASR (asr_engine.cpp), kept loaded, writes each piece – and a first draft of
 * what is still being said. The sound stays in memory and on the phone, and is gone once it is written.
 *
 * One thread hears (it must never wait, or Android drops sound), one writes. The page asks CaptionPlugin how it goes.
 */
@RequiresApi(29)
public class CaptionService extends Service {
    static final int ID = 7341;
    static final String STOP = "dev.chronicle.app.CAPTIONS_STOP";
    /** More than this waiting to be written: the phone does not keep up, and the oldest is left out. */
    static final double MOST_BEHIND_S = 18;
    /** Nothing but zeros for this long while something plays: that app does not let its sound be captured. */
    static final long BLOCKED_MS = 5000;
    /** Nothing said for this long: the box is emptied. */
    static final long CLEAR_MS = 12000;

    static native long nativeOpen(String model, String mmproj, int threads, String[] why);

    static native byte[][] nativeHear(long h, float[] pcm, String language, String words);

    static native void nativeDrop(long h);

    static native void nativeStop(long h);

    static native void nativeClose(long h);

    // what the page reads (CaptionPlugin.status), kept after the captions end
    static final CaptionLines lines = new CaptionLines();
    static volatile CaptionService live = null;
    static volatile boolean wanted = false; // between start and stop, also while the service is on its way
    static volatile String phase = "off"; // off, loading, on, paused
    static volatile String ended = ""; // why the last ones ended, when it was not the user
    static volatile boolean blocked = false;
    static volatile double heardS = 0, soundS = 0, wroteS = 0, behindS = 0; // listened to, with sound in it, written
    static volatile long workMs = 0; // time spent writing wroteS
    static volatile int skipped = 0;
    // the page translates (decision 652): what the box shows of a line, and why no translation comes
    static volatile int mode = CaptionLines.SPOKEN;
    static volatile String problem = "";
    static volatile boolean keep = false; // the page saves the text (decision 654) …
    static volatile boolean kept = false; // … and has, to the end
    static volatile long began = 0; // which run it is

    private final Handler main = new Handler(Looper.getMainLooper());
    private MediaProjection projection;
    private CaptionBox box;
    private final Object lock = new Object(); // the desk and the engine's handle
    private final CaptionDesk desk = new CaptionDesk(MOST_BEHIND_S);
    private volatile long heardAt = 0; // samples taken in so far
    private volatile boolean stop = false, paused = false;
    private volatile boolean loaded = false;
    private volatile long lastText = 0;
    private volatile int showFrom = 0; // the lines before it were cleared from the box

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    static void reset() {
        lines.clear();
        ended = "";
        blocked = false;
        heardS = soundS = wroteS = behindS = 0;
        workMs = 0;
        skipped = 0;
        mode = CaptionLines.SPOKEN;
        problem = "";
        keep = kept = false;
    }

    /** The page is at work for them – translating, saving – and must not fall asleep behind the video (decision 654). */
    static boolean needsPage() {
        return Build.VERSION.SDK_INT >= 29 && live != null && (mode != CaptionLines.SPOKEN || keep);
    }

    private Notification note() {
        GenerationService.channels(this);
        PendingIntent end = PendingIntent.getService(this, ID, new Intent(this, CaptionService.class).setAction(STOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open = GenerationService.openApp(this, "chronicle://open", ID);
        return new NotificationCompat.Builder(this, GenerationService.CH_WORK)
                .setSmallIcon(R.drawable.ic_tile)
                .setContentTitle("Live captions")
                .setContentText("Writing what this phone plays – the sound stays on the phone")
                .setOngoing(true)
                .setSilent(true)
                .setContentIntent(open)
                .addAction(new NotificationCompat.Action.Builder(0, "Stop", end).build())
                .build();
    }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        if (i == null || STOP.equals(i.getAction())) {
            finish("");
            return START_NOT_STICKY;
        }
        if (live == this && projection != null) return START_NOT_STICKY; // running already
        live = this;
        try {
            // before the projection is taken: Android 14+ wants the service there first, and says so with an exception
            startForeground(ID, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            if (!wanted) { // stopped while it was on its way
                finish("");
                return START_NOT_STICKY;
            }
            Intent data = i.getParcelableExtra("data");
            MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            projection = data == null ? null : mpm.getMediaProjection(i.getIntExtra("code", Activity.RESULT_CANCELED), data);
            if (projection == null) throw new IllegalStateException("Android gave no access to the sound");
            projection.registerCallback(new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    finish("Android ended it – that happens when the screen is locked, or when you tap Stop in the status bar");
                }
            }, main);
            box = new CaptionBox(this, new CaptionBox.Does() {
                @Override
                public void close() {
                    finish("");
                }

                @Override
                public void pause(boolean on) {
                    paused = on;
                    phase = on ? "paused" : loaded ? "on" : "loading";
                    say();
                }
            });
            box.show();
        } catch (Exception e) {
            finish(why(e));
            return START_NOT_STICKY;
        }
        phase = "loading";
        MainActivity.keepJsAwake();
        say();
        final String model = i.getStringExtra("model"), mmproj = i.getStringExtra("mmproj"), folder = i.getStringExtra("folder");
        final String language = i.getStringExtra("language");
        final boolean drafts = i.getBooleanExtra("drafts", true);
        new Thread(() -> write(model, mmproj, folder, language, drafts), "caption-write").start();
        return START_NOT_STICKY;
    }

    /** scripts/captest on an emulator, where the engine cannot run: each piece is written as its length. Debug builds only. */
    static boolean pretend(Context c, String folder) {
        return "captions-test".equals(folder) && (c.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    static String why(Throwable e) {
        String m = e.getMessage();
        return m == null || m.isEmpty() ? e.getClass().getSimpleName() : m;
    }

    /** Ends them, from any thread; `reason` is empty when the user ended them. */
    void finish(String reason) {
        main.post(() -> {
            if (live == this) {
                live = null;
                wanted = false;
                ended = reason;
                phase = "off";
            }
            stop = true;
            synchronized (lock) {
                desk.clear();
                if (engine != 0) nativeStop(engine);
                lock.notifyAll();
            }
            if (box != null) box.hide();
            box = null;
            MediaProjection p = projection;
            projection = null;
            if (p != null) {
                try {
                    p.stop();
                } catch (Exception ignored) {
                }
            }
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            CaptionPlugin.changed();
            main.postDelayed(MainActivity::keepJsAwake, 5000); // it may sleep again, once the text is saved
        });
    }

    @Override
    public void onDestroy() {
        if (!stop) finish(live == this ? "Android closed the captions" : "");
        super.onDestroy();
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration c) {
        super.onConfigurationChanged(c);
        if (box != null) box.fit();
    }

    // ---------- hearing ----------

    /** 16 kHz mono as the engine wants it; a phone whose mixer will not give that gives 48 kHz, made smaller here. */
    private AudioRecord record(int[] rate) {
        AudioPlaybackCaptureConfiguration what = new AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build();
        RuntimeException last = null;
        for (int r : new int[] { CaptionCutter.RATE, 48000 }) {
            try {
                int least = AudioRecord.getMinBufferSize(r, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                AudioRecord a = new AudioRecord.Builder()
                        .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(r).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build())
                        .setBufferSizeInBytes(Math.max(least, r * 2)) // a second: the engine may keep the phone busy
                        .setAudioPlaybackCaptureConfig(what)
                        .build();
                if (a.getState() == AudioRecord.STATE_INITIALIZED) {
                    rate[0] = r;
                    return a;
                }
                a.release();
            } catch (UnsupportedOperationException | IllegalArgumentException e) {
                last = e;
            }
        }
        throw last != null ? last : new IllegalStateException("this phone would not start the sound capture");
    }

    private void hear(boolean drafts) {
        AudioRecord a = null;
        long resampler = 0;
        try {
            int[] rate = { 0 };
            a = record(rate);
            if (rate[0] != CaptionCutter.RATE) resampler = AsrPlugin.nativeResamplerInit(rate[0]);
            a.startRecording();
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            CaptionCutter cutter = new CaptionCutter();
            short[] in = new short[rate[0] / 10];
            float[] f = new float[in.length];
            long zeroSince = SystemClock.elapsedRealtime(), drafted = 0;
            boolean was = false;
            while (!stop) {
                int n = a.read(in, 0, in.length);
                if (n < 0) throw new IllegalStateException("the sound capture ended (" + n + ")");
                if (n == 0) continue;
                long now = SystemClock.elapsedRealtime();
                if (paused) {
                    if (!was) hand(cutter.rest());
                    was = true;
                    zeroSince = now;
                    continue;
                }
                was = false;
                boolean zero = true;
                for (int k = 0; k < n; k++) {
                    if (in[k] != 0) zero = false;
                    f[k] = in[k] / 32768f;
                }
                if (!zero) zeroSince = now;
                heardS += n / (double) rate[0];
                if (!zero) soundS += n / (double) rate[0];
                boolean b = now - zeroSince > BLOCKED_MS && am != null && am.isMusicActive();
                if (b != blocked) {
                    blocked = b;
                    say();
                }
                float[] x = f;
                int m = n;
                if (resampler != 0) {
                    x = AsrPlugin.nativeResample(resampler, f, n);
                    if (x == null) throw new IllegalStateException("the sound could not be converted");
                    m = x.length;
                }
                heardAt += m;
                for (CaptionCutter.Piece p : cutter.feed(x, m)) hand(p);
                CaptionCutter.Piece e = cutter.ending();
                if (e != null && quick()) {
                    synchronized (lock) {
                        if (desk.ending(e) && engine != 0) nativeDrop(engine);
                        lock.notifyAll();
                    }
                }
                // a draft of what is being said, a second apart, only when the writer has nothing better to do
                if (drafts && heardAt - drafted >= CaptionCutter.RATE && !cutter.silent()) {
                    drafted = heardAt;
                    CaptionCutter.Piece d = cutter.draft();
                    synchronized (lock) {
                        desk.look(quick() ? d : null);
                        lock.notifyAll();
                    }
                }
            }
        } catch (Throwable e) {
            if (!stop) finish(why(e));
        } finally {
            if (resampler != 0) AsrPlugin.nativeResamplerFree(resampler);
            if (a != null) {
                try {
                    a.stop();
                } catch (Exception ignored) {
                }
                a.release();
            }
        }
    }

    /** Drafts are extra work: only while the phone writes clearly faster than the sound plays. */
    private static boolean quick() {
        return wroteS < 8 || wroteS * 1000 > 1.5 * workMs;
    }

    private void hand(CaptionCutter.Piece p) {
        if (p == null) return;
        synchronized (lock) {
            if (desk.whole(p) && engine != 0) nativeDrop(engine);
            skipped = desk.skipped;
            lock.notifyAll();
        }
    }

    // ---------- writing ----------
    private long engine = 0; // under lock

    private void write(String model, String mmproj, String folder, String language, boolean drafts) {
        long h = 0;
        try {
            final boolean pretend = pretend(this, folder);
            if (!pretend) {
                String err = AsrPlugin.loadLib(this, getFilesDir());
                if (!err.isEmpty()) throw new Exception("the on-device engine is not in this build (" + err + ")");
                LlamaPlugin.noteSpeech(this, folder, "cpu"); // so that a crash is named in the error log
                String[] no = { "" };
                h = nativeOpen(model, mmproj, Math.max(2, LlamaPlugin.fastCores()), no);
                if (h == 0) throw new Exception(new JSONObject(no[0]).optString("error", "the speech model did not load"));
            }
            synchronized (lock) {
                engine = h;
            }
            if (stop) return;
            loaded = true;
            phase = paused ? "paused" : "on";
            say();
            new Thread(() -> hear(drafts), "caption-hear").start();
            while (!stop) {
                CaptionDesk.Job job;
                synchronized (lock) {
                    while (!stop && desk.empty()) {
                        lock.wait(1000);
                        if (lastText > 0 && SystemClock.elapsedRealtime() - lastText > CLEAR_MS && desk.empty()) {
                            lastText = 0;
                            showFrom = lines.count();
                            say();
                        }
                    }
                    if (stop) return;
                    job = desk.next();
                    if (job == null) continue;
                }
                final CaptionCutter.Piece p = job.piece;
                final boolean whole = job.whole;
                String[] words = job.said; // written while the pause was still going on
                if (words == null) {
                    long t0 = SystemClock.elapsedRealtime();
                    byte[][] said = pretend ? new byte[][] { new byte[0], ("Piece of " + p.seconds() + " s.").getBytes(StandardCharsets.UTF_8), new byte[0] } : nativeHear(h, p.pcm, language, "");
                    if (stop) return;
                    if (said != null) {
                        String bad = new String(said[2], StandardCharsets.UTF_8);
                        if (!bad.isEmpty()) throw new Exception(new JSONObject(bad).optString("error", "the speech engine failed"));
                        workMs += SystemClock.elapsedRealtime() - t0;
                        wroteS += p.seconds();
                        words = new String[] { new String(said[0], StandardCharsets.UTF_8), new String(said[1], StandardCharsets.UTF_8) };
                    }
                }
                boolean news = true;
                if (!whole) synchronized (lock) {
                    news = desk.drafted(p, words); // not when it was dropped, or its finished piece is there already
                }
                if (words == null || !news) continue;
                String text = words[1];
                double from = p.start / (double) CaptionCutter.RATE, to = from + p.seconds();
                if (whole) lines.add(from, to, words[0], text, p.goesOn);
                else if (drafts) lines.draft(text);
                behindS = heardAt / (double) CaptionCutter.RATE - to;
                if (!CaptionLines.clean(text).isEmpty()) lastText = SystemClock.elapsedRealtime();
                say();
            }
        } catch (Throwable e) {
            if (!stop) finish(why(e));
        } finally {
            synchronized (lock) {
                engine = 0;
            }
            if (h != 0) nativeClose(h);
            LlamaPlugin.speechDone(this);
        }
    }

    /** The box and the page show how it is now. */
    private void say() {
        main.post(() -> {
            CaptionBox b = box;
            if (b != null) {
                b.text(lines.rows(mode == CaptionLines.BOTH ? 2 : 3, showFrom, mode));
                b.state(
                    paused ? "Paused"
                        : !loaded ? "Loading the speech model…"
                        : blocked ? "No sound gets through – this app may not allow it, or the volume is off"
                        : mode != CaptionLines.SPOKEN && !problem.isEmpty() ? problem
                        : lastText == 0 ? "Listening…"
                        : CaptionLines.behind(behindS));
            }
            CaptionPlugin.changed();
        });
    }

    /** What the page did changed what the box shows. A translation keeps the box from being emptied under it. */
    static void shown(boolean words) {
        CaptionService s = live;
        if (s == null) return;
        if (words && s.lastText > 0) s.lastText = SystemClock.elapsedRealtime();
        s.say();
    }

    static void end(Context c) {
        wanted = false;
        CaptionService s = live;
        if (s != null) s.finish("");
    }
}
