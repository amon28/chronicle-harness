package dev.chronicle.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Reading aloud outside the app (decision 616): the media notification with back / pause / forward / stop, the keys on
 * headphones, the sound shared fairly with calls and other players, and a processor that stays awake with the screen
 * off. What is read, and by which voice, is the page's business (src/app/reader-ui.js); this only shows it and passes
 * the buttons on (event "control").
 *
 * No service of its own: GenerationService runs meanwhile (the page asks for it), started while the app is on screen.
 * Android 17 lets an app play sound in the background with any foreground service that is not a "short" one and was
 * started from the screen; the mediaPlayback type is not needed for it.
 */
@CapacitorPlugin(name = "Reader")
public class ReaderPlugin extends Plugin {
    private static final String CHANNEL = "reading";
    private static final int ID = 4103;
    private static final String ACTION = "dev.chronicle.app.READER";
    /** A piece takes well under a minute to say, and each one renews it: a page that died does not keep the phone awake. */
    private static final long AWAKE_MS = 5 * 60000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private MediaSession session;
    private AudioFocusRequest focus;
    private boolean focused = false;
    private boolean ducked = false; // paused by a call or a short sound of another app
    private boolean own = false; // the page plays the piece itself (an online voice)
    private PowerManager.WakeLock awake;
    private BroadcastReceiver receiver;

    private void control(String what) {
        JSObject e = new JSObject();
        e.put("what", what);
        notifyListeners("control", e);
    }

    /**
     * own: the page itself plays this piece (an online voice). The WebView then asks for the sound itself, so it is not
     * asked for here: each would take it from the other, and reading paused at every first word.
     * { title, text, uri, playing, own } → { focus: false when another app will not give up the sound (a call) }
     */
    @PluginMethod
    public void show(PluginCall call) {
        final String title = call.getString("title", "Chronicle");
        final String text = call.getString("text", "");
        final String uri = call.getString("uri", "chronicle://open");
        final boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", true));
        final boolean itself = Boolean.TRUE.equals(call.getBoolean("own", false));
        main.post(() -> {
            JSObject r = new JSObject();
            own = itself;
            try {
                boolean fresh = session == null;
                if (fresh) begin();
                boolean ok = !playing || own || takeFocus();
                r.put("focus", ok);
                stayAwake(playing && ok);
                session.setMetadata(new MediaMetadata.Builder()
                        .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                        .putString(MediaMetadata.METADATA_KEY_ARTIST, text)
                        .build());
                long can = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP;
                session.setPlaybackState(new PlaybackState.Builder()
                        .setActions(can)
                        .addCustomAction("stop", "Stop reading", android.R.drawable.ic_menu_close_clear_cancel)
                        .setState(playing && ok ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
                        .build());
                notification(title, text, uri, playing && ok);
                if (fresh && !own) silence();
                call.resolve(r);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void hide(PluginCall call) {
        main.post(() -> {
            end();
            call.resolve();
        });
    }

    private void begin() {
        Context ctx = getContext();
        session = new MediaSession(ctx, "Chronicle reading");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { control("play"); }
            @Override public void onPause() { control("pause"); }
            @Override public void onSkipToNext() { control("next"); }
            @Override public void onSkipToPrevious() { control("prev"); }
            @Override public void onStop() { control("stop"); }
            @Override public void onCustomAction(String action, android.os.Bundle extras) { if ("stop".equals(action)) control("stop"); }
        }, main);
        session.setActive(true);
        // the notification's buttons (Android 12 and older; newer ones use the session itself), and headphones pulled out
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(i.getAction())) control("pause");
                else if (i.getStringExtra("what") != null) control(i.getStringExtra("what"));
            }
        };
        IntentFilter f = new IntentFilter(ACTION);
        f.addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        ContextCompat.registerReceiver(ctx, receiver, f, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private void end() {
        stayAwake(false);
        if (receiver != null) {
            try {
                getContext().unregisterReceiver(receiver);
            } catch (Exception ignored) {
            }
            receiver = null;
        }
        if (focus != null) ((AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE)).abandonAudioFocusRequest(focus);
        focused = false;
        ducked = false;
        if (session != null) {
            session.setActive(false);
            session.release();
            session = null;
        }
        getContext().getSystemService(NotificationManager.class).cancel(ID);
    }

    private AudioAttributes speech() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    }

    /** Music pauses while it reads, and it pauses for a call – words said quietly under something else are lost. */
    private boolean takeFocus() {
        if (focused) return true;
        if (focus == null) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(speech())
                    .setWillPauseWhenDucked(true)
                    .setOnAudioFocusChangeListener((change) -> {
                        if (change == AudioManager.AUDIOFOCUS_LOSS) {
                            focused = false;
                            ducked = false;
                            if (!own) control("pause");
                        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                            ducked = !own;
                            if (!own) control("hold");
                        } else if (change == AudioManager.AUDIOFOCUS_GAIN && ducked) {
                            ducked = false;
                            control("unhold");
                        }
                    }, main)
                    .build();
        }
        focused = ((AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE)).requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        return focused;
    }

    private void stayAwake(boolean on) {
        if (awake == null) {
            if (!on) return;
            awake = ((PowerManager) getContext().getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "chronicle:reading");
            awake.setReferenceCounted(false);
        }
        if (on) awake.acquire(AWAKE_MS);
        else if (awake.isHeld()) awake.release();
    }

    /**
     * Half a second of silence from this app. Android sends the headphone keys to the app that last played a sound itself
     * – and the phone's voice plays in the voice app, not here.
     */
    private void silence() {
        try {
            int rate = 16000;
            byte[] quiet = new byte[rate]; // 16-bit: half a second
            final AudioTrack t = new AudioTrack.Builder()
                    .setAudioAttributes(speech())
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(quiet.length)
                    .build();
            t.write(quiet, 0, quiet.length);
            t.play();
            main.postDelayed(t::release, 1000);
        } catch (Exception ignored) {
            // the keys may then go to the last music app; the notification works all the same
        }
    }

    private Notification.Action button(int icon, String label, String what, int req) {
        Intent i = new Intent(ACTION).setPackage(getContext().getPackageName()).putExtra("what", what);
        PendingIntent p = PendingIntent.getBroadcast(getContext(), ID * 10 + req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(Icon.createWithResource(getContext(), icon), label, p).build();
    }

    private void notification(String title, String text, String uri, boolean playing) {
        Context ctx = getContext();
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Reading aloud", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Pause, skip and stop while a chat is read to you");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
        Notification.Builder b = new Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_tile)
                .setContentTitle(title)
                .setContentText(text)
                .setOnlyAlertOnce(true)
                .setOngoing(playing)
                .setShowWhen(false)
                .setContentIntent(GenerationService.openApp(ctx, uri, ID))
                .setDeleteIntent(PendingIntent.getBroadcast(ctx, ID * 10 + 9, new Intent(ACTION).setPackage(ctx.getPackageName()).putExtra("what", "stop"), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
                .addAction(button(android.R.drawable.ic_media_previous, "Back", "prev", 1))
                .addAction(playing ? button(android.R.drawable.ic_media_pause, "Pause", "pause", 2) : button(android.R.drawable.ic_media_play, "Play", "play", 3))
                .addAction(button(android.R.drawable.ic_media_next, "Forward", "next", 4))
                .addAction(button(android.R.drawable.ic_menu_close_clear_cancel, "Stop", "stop", 5))
                .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        try {
            nm.notify(ID, b.build());
        } catch (SecurityException ignored) {
            // notifications not allowed: headphones and the bar in the app still work
        }
    }

    @Override
    protected void handleOnDestroy() {
        end();
    }
}
