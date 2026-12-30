package dev.chronicle.app;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.PlaybackParams;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * NeuTTS Mini 1 (decision 655): replies read aloud by a voice made on this phone. The engine (NeuTts.java) comes with the
 * app; its two model files do not – Neuphonic gives them out on Hugging Face to people who accept its terms there, so the
 * user downloads them and picks them here. Nothing said leaves the phone.
 *
 * Everything touches the engine on one thread. The model is let go after a few minutes without a word (about 200 MB).
 */
@CapacitorPlugin(name = "NeuVoice")
public class NeuVoicePlugin extends Plugin {
    static final String FOLDER = "neutts-mini-1";
    static final String BACKBONE = "neutts-backbone-q8_0.gguf", DECODER = "neutts-decoder-q8_0.gguf", ENCODER = "neutts-voice-encoder-q8_0.gguf";
    private static final long IDLE_MS = 5 * 60000, FOCUS_MS = 1500;
    private static final int KEEP_CLIPS = 40;

    private final ScheduledExecutorService work = new ScheduledThreadPoolExecutor(1, (r) -> new Thread(() -> {
        // the engine's own threads take this over: before what runs in the background, not before the screen
        Process.setThreadPriority(Process.THREAD_PRIORITY_DISPLAY);
        r.run();
    }, "neutts"), new ThreadPoolExecutor.DiscardPolicy()); // asked for after the end: dropped (decision 722)
    private final Handler main = new Handler(Looper.getMainLooper());
    // only on the work thread
    private long model = 0;
    private final Map<String, Long> voices = new HashMap<>();
    /** How the person of each voice speaks (decision 659). */
    private final Map<String, NeuMelody> melodies = new HashMap<>();
    /** The most takes made for a piece of what is said now. */
    private int takes = 0;
    /** Words that were to go up in what is being said, and those that did (decision 661). */
    private int lifts = 0, lifted = 0;
    private JSONObject said = null; // voices.json: what each voice's recording says, and its language
    private ScheduledFuture<?> idle = null;
    // what is being said now
    private final Object lock = new Object();
    private String sayId = null;
    private NeuTalk talk = null;
    private Speaker speaker = null;

    private File file(String name) { return new File(ModelStorePlugin.inDir(getContext(), FOLDER), name); }
    private boolean ready() { return file(BACKBONE).isFile() && file(DECODER).isFile(); }
    private static byte[] utf8(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    /** → { engine: it is in this build, version, backbone, decoder: the files are there, ready } */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        boolean e = NeuTts.available();
        r.put("engine", e);
        if (e) r.put("version", NeuTts.version());
        r.put("backbone", file(BACKBONE).isFile());
        r.put("decoder", file(DECODER).isFile());
        r.put("ready", e && ready());
        r.put("encoder", file(ENCODER).isFile()); // only making a voice needs it
        r.put("bytes", file(BACKBONE).length() + file(DECODER).length() + file(ENCODER).length());
        r.put("mine", mine());
        call.resolve(r);
    }

    // ---------- the engine, on the work thread ----------
    /** The word lists and the voices, which the engine reads as files: out of the app's assets, once per app version. */
    private File data() throws Exception {
        File dir = new File(getContext().getFilesDir(), "neutts");
        File done = new File(dir, ".app-" + getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).lastUpdateTime);
        if (!done.isFile()) {
            File[] old = dir.listFiles((d, n) -> n.startsWith(".app-"));
            if (old != null) for (File f : old) f.delete();
            copyAssets("neutts", dir);
            if (!done.createNewFile() && !done.isFile()) throw new IOException("no room for the voices");
        }
        return dir;
    }

    private void copyAssets(String from, File to) throws IOException {
        String[] in = getContext().getAssets().list(from);
        if (in == null || in.length == 0) {
            try (InputStream i = getContext().getAssets().open(from); OutputStream o = new FileOutputStream(to)) { pipe(i, o, null); }
            return;
        }
        if (!to.isDirectory() && !to.mkdirs()) throw new IOException("no room for the voices");
        for (String n : in) copyAssets(from + "/" + n, new File(to, n));
    }

    private interface Moved { void at(long bytes); }
    private static long pipe(InputStream i, OutputStream o, Moved m) throws IOException {
        byte[] b = new byte[1 << 16];
        long n = 0;
        for (int k; (k = i.read(b)) > 0; ) {
            o.write(b, 0, k);
            n += k;
            if (m != null) m.at(n);
        }
        return n;
    }

    /** → milliseconds the model took to load, 0 when it was there. */
    private long loadModel() throws Exception {
        if (!NeuTts.available()) throw new IOException("this build has no NeuTTS engine");
        if (!ready()) {
            letGo();
            throw new IOException("NeuTTS’s model files are not on this phone");
        }
        if (model != 0) return 0;
        long t = System.nanoTime();
        File d = data();
        said = new JSONObject(new String(Files.readAllBytes(new File(d, "voices/voices.json").toPath()), StandardCharsets.UTF_8));
        model = NeuTts.open(utf8(file(BACKBONE).getPath()), utf8(file(DECODER).getPath()), utf8(new File(d, "data").getPath()), 0);
        return (System.nanoTime() - t) / 1000000;
    }

    private long voice(String name) throws Exception {
        Long v = voices.get(name);
        if (v != null) return v;
        boolean own = ownId(name);
        JSONObject o = own ? readMine(name) : said.optJSONObject(name);
        if (o == null) throw new IOException(own ? "that cloned voice is no longer on this phone" : "NeuTTS has no voice “" + name + "”");
        long h = NeuTts.voice(model, utf8((own ? mineFile(name, ".mtv") : new File(data(), "voices/" + name + ".mtv")).getPath()), utf8(o.getString("transcript")), utf8(o.getString("language")));
        voices.put(name, h);
        return h;
    }

    private void letGo() {
        for (long v : voices.values()) NeuTts.closeVoice(v);
        voices.clear();
        melodies.clear();
        ready.clear();
        if (model != 0) NeuTts.close(model);
        model = 0;
    }

    private void used() {
        if (idle != null) idle.cancel(false);
        idle = work.schedule(this::letGo, IDLE_MS, TimeUnit.MILLISECONDS);
    }

    /** { voice }: the model is loaded before the first word is needed (a conversation begins). */
    @PluginMethod
    public void warm(PluginCall call) {
        final String name = call.getString("voice", "");
        work.execute(() -> {
            try {
                loadModel();
                voice(name);
                call.resolve();
            } catch (Throwable e) {
                call.reject(why(e));
            } finally {
                used(); // also after a failure: else it stays loaded
            }
        });
    }

    // ---------- saying it ----------
    private static List<NeuTalk.Piece> pieces(PluginCall call) throws Exception { return pieces(call.getArray("pieces", new JSArray()), call.getString("voice", "")); }
    private static List<NeuTalk.Piece> pieces(JSONArray a, String voice) throws Exception {
        List<NeuTalk.Piece> out = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) {
            JSONObject p = a.getJSONObject(i);
            final String[] names = { "live", "rhythm", "like", "pace", "pauses", "detail" }; // NeuTts.tune's order
            final double[] how = new double[names.length];
            for (int k = 0; k < how.length; k++) how[k] = p.optDouble(names[k], 1);
            out.add(new NeuTalk.Piece(p.getString("text"), p.optString("voice", voice), how, Math.max(1, Math.min(8, p.optInt("takes", 1))), lifts(p.optJSONArray("lifts"))));
        }
        return out;
    }
    private static List<NeuLift> lifts(JSONArray a) throws Exception {
        final List<NeuLift> out = new ArrayList<>();
        for (int i = 0; a != null && i < a.length(); i++) {
            final JSONObject l = a.getJSONObject(i);
            out.add(new NeuLift(l.getString("word"), l.optInt("nth"), l.optDouble("at", -1), l.optDouble("wide", 1), l.optDouble("up", 4), l.optInt("of"), l.optDouble("near", 0)));
        }
        return out;
    }
    /** One piece, by the model that is loaded, heard as it is made. */
    private void speak(NeuTalk.Piece p, byte[] lang, long seed, NeuTts.Sink to) throws Exception {
        final long v = voice(p.voice);
        NeuTts.tune(model, p.how);
        NeuTts.speak(model, v, utf8(p.text), lang, seed, to);
    }
    /** A piece made whole, unheard: its sound, how many takes, the words that were to go up and those that did. */
    private static final class Made {
        final float[] pcm;
        final int takes, lifts, lifted;
        Made(float[] pcm, int takes, int lifts, int lifted) {
            this.pcm = pcm;
            this.takes = takes;
            this.lifts = lifts;
            this.lifted = lifted;
        }
    }
    /** The best of its takes, or null when it is no longer wanted. sure: so many in any case. */
    private Made best(NeuTalk.Piece p, byte[] lang, int sure, java.util.function.LongSupplier seed, java.util.function.LongSupplier room, java.util.function.BooleanSupplier on) throws Exception {
        final long v = voice(p.voice);
        NeuMelody person = melodies.get(p.voice);
        if (person == null) {
            float[] pcm = {};
            try { pcm = NeuTts.sound(v); } catch (IOException e) { /* nothing to go by: the take without cracks is kept */ }
            melodies.put(p.voice, person = new NeuMelody(pcm));
        }
        NeuTts.tune(model, p.how);
        final NeuTakes t = new NeuTakes();
        final float[] best = t.best(p.takes, sure, (k, sink) -> NeuTts.speak(model, v, utf8(p.text), lang, seed.getAsLong(), sink), person, p.how[0], p.text, room, on);
        return best == null ? null : new Made(best, t.made, p.lifts.size(), NeuLift.apply(best, t.words, p.lifts));
    }
    /** Made ahead, while what is before it was heard (decision 660): the language and the piece → its sound. */
    private final Map<String, Made> ready = new HashMap<>();

    /**
     * { id, pieces: [{ text, voice, live, rhythm, like, pace, pauses, detail, takes, lifts?: [{ word, nth, of, near, at, wide, up }] }], voice, lang, rate,
     * patience: ms the first words may be waited for, next?: { pieces, lang }, said after this } → events neuHeld { id } (another app or a call took the sound; it was stopped) and
     * neuDone { id, how: done | stopped | error, message?, loadMs, firstMs, makeMs, soundMs }.
     */
    @PluginMethod
    public void say(PluginCall call) {
        final String id = call.getString("id", "");
        final String lang = call.getString("lang", "en");
        final float rate = Math.max(0.5f, Math.min(2.5f, call.getFloat("rate", 1f)));
        final long patience = Math.max(0, Math.min(10000, call.getInt("patience", 0)));
        final List<NeuTalk.Piece> words, next;
        final JSObject after = call.getObject("next", new JSObject());
        try {
            words = pieces(call);
            next = after.has("pieces") ? pieces(after.getJSONArray("pieces"), "") : new ArrayList<>();
        } catch (Exception e) {
            call.reject(why(e));
            return;
        }
        halt(null);
        synchronized (lock) { sayId = id; }
        call.resolve();
        work.execute(() -> {
            JSObject r = new JSObject();
            r.put("id", id);
            String how = "stopped";
            NeuTalk t = null;
            try {
                if (mine(id)) {
                    final long loaded = loadModel();
                    r.put("loadMs", loaded);
                    final byte[] l = utf8(lang);
                    final Speaker s = new Speaker(rate);
                    // another seed for each piece, as a person never says two the same way (decision 657)
                    takes = lifts = lifted = 0;
                    final NeuTalk[] me = new NeuTalk[1];
                    t = me[0] = new NeuTalk((p, sink) -> {
                        final java.util.concurrent.ThreadLocalRandom any = java.util.concurrent.ThreadLocalRandom.current();
                        final boolean first = me[0].firstMs < 0;
                        Made m = ready.remove(lang + p);
                        if (m == null && p.lifts.isEmpty() && (p.streams() || first && patience == 0)) {
                            speak(p, l, any.nextLong(), sink);
                            takes = Math.max(takes, 1);
                            return;
                        }
                        if (m == null) m = best(p, l, first && patience > 0 ? 2 : 1, any::nextLong, me[0]::room, me[0]::on);
                        if (m == null) return;
                        takes = Math.max(takes, m.takes);
                        lifts += m.lifts;
                        lifted += m.lifted;
                        NeuTakes.hand(m.pcm, sink);
                    }, s, patience);
                    t.meanwhile = () -> {
                        ready.clear();
                        final String to = after.optString("lang", lang);
                        me[0].ahead(next, (p) -> {
                            final Made m = best(p, utf8(to), 1, () -> java.util.concurrent.ThreadLocalRandom.current().nextLong(), me[0]::room, me[0]::on);
                            if (m == null) return 0;
                            ready.put(to + p, m);
                            return m.pcm.length;
                        });
                    };
                    boolean go;
                    synchronized (lock) {
                        go = id.equals(sayId);
                        if (go) {
                            talk = t;
                            speaker = s;
                            if (away) s.hold(true); // a call is on: said when it is over
                        }
                    }
                    try {
                        if (go) {
                            main.post(this::takeSound);
                            how = t.run(words);
                        }
                    } finally {
                        s.close();
                    }
                }
            } catch (Throwable e) {
                how = "error";
                r.put("message", why(e));
            }
            synchronized (lock) {
                if (id.equals(sayId)) sayId = null;
                if (talk == t) {
                    talk = null;
                    speaker = null;
                }
            }
            if (t != null) {
                r.put("firstMs", t.firstMs);
                r.put("takes", takes);
                r.put("lifts", lifts);
                r.put("lifted", lifted);
                r.put("makeMs", t.makeMs);
                r.put("soundMs", t.samples * 1000 / NeuTts.RATE);
            }
            r.put("how", how);
            used();
            main.postDelayed(this::giveSound, FOCUS_MS); // the next sentence comes at once: another app's music does not come up between
            notifyListeners("neuDone", r);
        });
    }

    private boolean mine(String id) {
        synchronized (lock) { return id.equals(sayId); }
    }

    /** Ends what is being said, or only `id`. */
    private void halt(String id) {
        NeuTalk t;
        synchronized (lock) {
            if (id != null && !id.equals(sayId)) return;
            sayId = null;
            t = talk;
        }
        if (t != null) t.stop();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        halt(call.getString("id"));
        call.resolve();
    }


    /**
     * { pieces, voice, lang, take, keep }, as for say → { data: base64 WAV }: a voice message, kept so the same words are not made twice.
     * take: another try, which sounds different; keep false: the app keeps the sound itself (decision 664).
     */
    @PluginMethod
    public void clip(PluginCall call) {
        final String lang = call.getString("lang", "en");
        final int take = call.getInt("take", 0);
        final boolean keep = Boolean.TRUE.equals(call.getBoolean("keep", true));
        work.execute(() -> {
            try {
                final List<NeuTalk.Piece> words = pieces(call);
                words.removeIf((p) -> !NeuTalk.sayable(p.text));
                File dir = new File(getContext().getCacheDir(), "voice");
                byte[] h = java.security.MessageDigest.getInstance("SHA-256").digest(utf8("neutts 658\n" + lang + "\n" + words + (take > 0 ? "\ntake " + take : "")));
                StringBuilder s = new StringBuilder("neu-");
                for (int i = 0; i < 12; i++) s.append(String.format("%02x", h[i]));
                File f = new File(dir, s + ".wav");
                if (keep && f.length() > 44) {
                    f.setLastModified(System.currentTimeMillis());
                    given(call, Files.readAllBytes(f.toPath()));
                } else if (words.isEmpty()) throw new IOException("Nothing to say");
                else clipOn(call, words, utf8(lang), java.nio.ByteBuffer.wrap(h).getLong(), new ArrayList<>(), keep ? f : null);
            } catch (Throwable e) {
                call.reject(why(e));
            }
        });
    }
    /** The next piece of a voice message; then the ones after it, behind what came in meanwhile: reading aloud does not wait for a whole message (decision 662). */
    private void clipOn(PluginCall call, List<NeuTalk.Piece> words, byte[] lang, long seed, List<float[]> done, File f) {
        try {
            final java.util.function.BooleanSupplier on = () -> { synchronized (lock) { return sayId == null; } };
            if (on.getAsBoolean()) {
                loadModel();
                final NeuTalk.Piece p = words.get(done.size());
                final long[] s = { seed + 100L * done.size() }; // the same words are said the same way
                float[] pcm = null;
                if (p.streams()) {
                    final List<float[]> bits = new ArrayList<>();
                    speak(p, lang, s[0], (x) -> on.getAsBoolean() && bits.add(x));
                    if (on.getAsBoolean()) pcm = NeuTakes.joined(bits);
                } else {
                    final Made m = best(p, lang, p.takes, () -> s[0]++, () -> Long.MAX_VALUE, on);
                    if (m != null) pcm = m.pcm;
                }
                if (pcm != null) done.add(pcm); // else something is read aloud now: again after it
            }
            if (done.size() < words.size()) {
                work.execute(() -> clipOn(call, words, lang, seed, done, f));
                return;
            }
            final byte[] wav = NeuTalk.wav(done);
            if (f == null) {
                given(call, wav);
                return;
            }
            final File dir = f.getParentFile();
            dir.mkdirs();
            final File part = new File(dir, f.getName() + ".part");
            Files.write(part.toPath(), wav);
            part.renameTo(f);
            final File[] all = dir.listFiles((d, n) -> n.startsWith("neu-") && n.endsWith(".wav"));
            if (all != null && all.length > KEEP_CLIPS) {
                java.util.Arrays.sort(all, (x, y) -> Long.compare(x.lastModified(), y.lastModified()));
                for (int i = 0; i < all.length - KEEP_CLIPS; i++) all[i].delete();
            }
            given(call, wav);
        } catch (Throwable e) {
            call.reject(why(e));
        } finally {
            used();
        }
    }
    private static void given(PluginCall call, byte[] wav) {
        final JSObject r = new JSObject();
        r.put("data", Base64.encodeToString(wav, Base64.NO_WRAP));
        call.resolve(r);
    }

    private static String why(Throwable e) { return e.getMessage() == null ? String.valueOf(e) : e.getMessage(); }

    // ---------- the phone's speaker ----------
    private static final class Speaker implements NeuTalk.Out {
        private final AudioTrack track;
        private final int room; // frames in its buffer
        private volatile boolean off = false;
        private volatile boolean held = false;
        private long written = 0;

        Speaker(float rate) {
            AudioFormat f = new AudioFormat.Builder().setSampleRate(NeuTts.RATE).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build();
            int least = AudioTrack.getMinBufferSize(NeuTts.RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT);
            // a quarter of a second, more when it is played faster
            int bytes = Math.max((int) Math.ceil(least * Math.max(1f, rate)), (int) (NeuTts.RATE * Math.max(1f, rate))) / 4 * 4;
            track = new AudioTrack.Builder()
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setAudioFormat(f).setBufferSizeInBytes(bytes).setTransferMode(AudioTrack.MODE_STREAM).build();
            room = track.getBufferSizeInFrames();
            // Android waits for a full buffer before the first sound; a tenth of it will do
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) track.setStartThresholdInFrames(Math.max(1, room / 10));
            if (Math.abs(rate - 1f) > 0.01f) track.setPlaybackParams(new PlaybackParams().setSpeed(rate).setPitch(1f));
            track.play();
        }

        @Override
        public void write(float[] pcm) throws Exception {
            for (int at = 0; at < pcm.length && !off; ) {
                while (held && !off) Thread.sleep(30);
                // in small steps: a stop, or a hold, is noticed between them
                int n = track.write(pcm, at, Math.min(1200, pcm.length - at), AudioTrack.WRITE_BLOCKING);
                if (off) return;
                if (n < 0) throw new IOException("the phone could not play it (" + n + ")");
                if (n == 0) Thread.sleep(10); // paused with a full buffer
                at += n;
                written += n;
            }
        }

        /** As much silence as the buffer holds: once that is in, the last word is out. */
        @Override
        public void drain() throws Exception {
            final long words = written;
            write(new float[room]);
            for (int i = 0; i < 100 && !off && (held || (track.getPlaybackHeadPosition() & 0xffffffffL) < words); i++) {
                if (held) i = 0;
                Thread.sleep(10);
            }
        }

        void hold(boolean on) {
            if (off) return;
            held = on;
            try {
                if (on) track.pause();
                else track.play();
            } catch (IllegalStateException ignored) { }
        }

        @Override
        public void stop() {
            off = true;
            try {
                track.pause();
                track.flush();
            } catch (IllegalStateException ignored) { }
        }

        /** Once nobody writes any more. */
        void close() {
            stop();
            track.release();
        }
    }

    // ---------- the sound is shared with other apps (main thread) ----------
    private AudioFocusRequest focus = null;
    private boolean focused = false;
    private volatile boolean away = false; // another app has the sound for a moment (a call): also for what begins now
    private BroadcastReceiver unplugged = null;

    private void takeSound() {
        if (focused) return;
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (focus == null) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setOnAudioFocusChangeListener((change) -> {
                        if (change == AudioManager.AUDIOFOCUS_LOSS) taken();
                        else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) hold(true);
                        else if (change == AudioManager.AUDIOFOCUS_GAIN) hold(false);
                    }, main).build();
        }
        focused = am.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        if (!focused) { // a call is on
            taken();
            return;
        }
        if (unplugged == null) {
            unplugged = new BroadcastReceiver() {
                @Override public void onReceive(Context c, Intent i) { taken(); } // the headphones were pulled out: not on into the room
            };
            androidx.core.content.ContextCompat.registerReceiver(getContext(), unplugged, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED);
        }
    }

    private void hold(boolean on) {
        synchronized (lock) {
            away = on;
            if (speaker != null) speaker.hold(on);
        }
    }

    private void taken() {
        focused = away = false;
        final String id;
        synchronized (lock) { id = sayId; }
        if (id == null) return;
        JSObject e = new JSObject();
        e.put("id", id);
        notifyListeners("neuHeld", e); // before the end of it, so the page knows why it ends
        halt(id);
    }

    private void giveSound() {
        synchronized (lock) { if (sayId != null) return; }
        if (focus != null) ((AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE)).abandonAudioFocusRequest(focus);
        focused = away = false;
        if (unplugged != null) getContext().unregisterReceiver(unplugged);
        unplugged = null;
    }

    // ---------- voices made from a recording (decision 656): in the app's own files, away from the model's ----------
    private static final int LONGEST = 20; // seconds, the library's own limit

    static boolean ownId(String id) { return id != null && id.matches("my-[a-z0-9]{6,20}"); }
    private File mineFile(String id, String end) { return new File(new File(getContext().getFilesDir(), "neutts-mine"), id + end); }

    private JSONObject readMine(String id) {
        try {
            return mineFile(id, ".mtv").isFile() ? new JSONObject(new String(Files.readAllBytes(mineFile(id, ".json").toPath()), StandardCharsets.UTF_8)) : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** [{ id, label, language, at, manner, of }], the newest first. of: the voice it is another manner of (decision 658), or "". */
    private JSArray mine() {
        List<JSONObject> all = new ArrayList<>();
        File[] in = new File(getContext().getFilesDir(), "neutts-mine").listFiles((d, n) -> n.endsWith(".json"));
        if (in != null) for (File f : in) {
            String id = f.getName().substring(0, f.getName().length() - 5);
            JSONObject o = ownId(id) ? readMine(id) : null;
            if (o == null) continue;
            JSObject r = new JSObject();
            r.put("id", id);
            r.put("label", o.optString("label"));
            r.put("language", o.optString("language"));
            r.put("at", o.optLong("at"));
            r.put("manner", o.optString("manner"));
            r.put("of", o.optString("of"));
            all.add(r);
        }
        all.sort((a, b) -> Long.compare(b.optLong("at"), a.optLong("at")));
        JSArray out = new JSArray();
        for (JSONObject o : all) out.put(o);
        return out;
    }

    /** { id, label, lang, said, data: base64 of 16-bit samples, rate, manner?, of?: another voice's id } → { warnings }. The recording itself is not kept. */
    @PluginMethod
    public void makeVoice(PluginCall call) {
        final String id = call.getString("id", ""), label = call.getString("label", ""), lang = call.getString("lang", "en"), words = call.getString("said", "").trim();
        final String manner = call.getString("manner", ""), of = call.getString("of", "");
        final int rate = call.getInt("rate", NeuTts.RATE);
        if (!ownId(id) || words.isEmpty() || !(of.isEmpty() || ownId(of))) {
            call.reject("What is said in the recording is missing");
            return;
        }
        halt(null);
        work.execute(() -> {
            File part = mineFile(id, ".part");
            try {
                if (!file(ENCODER).isFile()) throw new IOException("the file for cloning is not on this phone");
                float[] pcm = NeuTalk.pcm16(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
                if (pcm.length > (LONGEST + 1) * rate) throw new IOException("the recording is longer than " + LONGEST + " seconds");
                loadModel();
                File dir = part.getParentFile();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no room for the voice");
                int warnings = NeuTts.create(model, utf8(file(ENCODER).getPath()), pcm, rate, utf8(words), utf8(lang), utf8(part.getPath()));
                // spoken in later with the same words: they belong to the voice
                Files.write(mineFile(id, ".json").toPath(), utf8(new JSONObject().put("label", label).put("language", lang).put("transcript", words).put("at", System.currentTimeMillis()).put("manner", manner).put("of", of).toString()));
                if (!part.renameTo(mineFile(id, ".mtv"))) throw new IOException("no room for the voice");
                try {
                    voice(id); // it opens
                } catch (Exception e) {
                    mineFile(id, ".mtv").delete();
                    throw e;
                }
                JSObject r = new JSObject();
                r.put("warnings", warnings);
                call.resolve(r);
            } catch (Throwable e) {
                part.delete();
                mineFile(id, ".json").delete();
                call.reject(why(e));
            } finally {
                used();
            }
        });
    }

    /** { id }: a cloned voice goes, and what was made with it for voice messages. */
    @PluginMethod
    public void dropVoice(PluginCall call) {
        final String id = call.getString("id", "");
        if (!ownId(id)) {
            call.reject("no such voice");
            return;
        }
        halt(null);
        work.execute(() -> {
            melodies.remove(id);
            ready.clear();
            Long v = voices.remove(id);
            if (v != null) NeuTts.closeVoice(v);
            boolean gone = !mineFile(id, ".mtv").exists() || mineFile(id, ".mtv").delete();
            mineFile(id, ".json").delete();
            File[] clips = new File(getContext().getCacheDir(), "voice").listFiles((d, n) -> n.startsWith("neu-"));
            if (clips != null) for (File f : clips) f.delete();
            if (gone) call.resolve();
            else call.reject("The voice could not be deleted");
        });
    }

    /** { data, rate } → { path }: the recording as a file the speech model can read; {} deletes it. */
    @PluginMethod
    public void cloneFile(PluginCall call) {
        File f = new File(getContext().getCacheDir(), "neutts-clone.wav");
        String data = call.getString("data");
        try {
            JSObject r = new JSObject();
            if (data == null) f.delete();
            else {
                Files.write(f.toPath(), NeuTalk.wav(java.util.Collections.singletonList(NeuTalk.pcm16(Base64.decode(data, Base64.DEFAULT))), call.getInt("rate", NeuTts.RATE)));
                r.put("path", f.getPath());
            }
            call.resolve(r);
        } catch (Exception e) {
            f.delete();
            call.reject(why(e));
        }
    }

    // ---------- the microphone, for a voice (the page asked for the permission before) ----------
    private volatile Recording recording = null;

    private final class Recording extends Thread {
        static final int HZ = 48000;
        private final android.media.AudioRecord mic;
        private final java.io.ByteArrayOutputStream kept = new java.io.ByteArrayOutputStream(HZ * 2 * 8);
        private volatile boolean on = true;

        private final int most;

        @android.annotation.SuppressLint("MissingPermission")
        Recording(int seconds) throws IOException {
            super("neutts-mic");
            most = seconds;
            int least = android.media.AudioRecord.getMinBufferSize(HZ, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            // the source without the phone's own noise filter and level control, which would become part of the voice
            mic = new android.media.AudioRecord(android.media.MediaRecorder.AudioSource.VOICE_RECOGNITION, HZ, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(least, HZ));
            if (mic.getState() != android.media.AudioRecord.STATE_INITIALIZED) {
                mic.release();
                throw new IOException("The microphone could not be used");
            }
        }

        @Override
        public void run() {
            byte[] b = new byte[HZ / 10 * 2];
            try {
                mic.startRecording();
                while (on && kept.size() < most * HZ * 2) {
                    int n = mic.read(b, 0, b.length);
                    if (n <= 0) break;
                    synchronized (kept) { kept.write(b, 0, n); }
                    int top = 0;
                    for (int i = 0; i + 1 < n; i += 2) top = Math.max(top, Math.abs((short) ((b[i] & 255) | b[i + 1] << 8)));
                    JSObject e = new JSObject();
                    e.put("level", top / 32768.0);
                    e.put("seconds", kept.size() / 2.0 / HZ);
                    notifyListeners("neuMic", e);
                }
            } catch (IllegalStateException ignored) {
                // taken by another app: what there is so far is kept
            } finally {
                try { mic.stop(); } catch (IllegalStateException ignored) { }
                mic.release();
            }
            if (on) notifyListeners("neuMicFull", new JSObject()); // it ended by itself
        }

        byte[] end() throws InterruptedException {
            on = false;
            join(2000);
            synchronized (kept) { return kept.toByteArray(); }
        }
    }

    @PluginMethod
    public void recordStart(PluginCall call) {
        halt(null);
        try {
            if (recording != null) recording.end();
            Recording r = new Recording(Math.min(300, Math.max(1, call.getInt("seconds", LONGEST))));
            recording = r;
            r.start();
            call.resolve();
        } catch (Exception e) {
            recording = null;
            call.reject(why(e));
        }
    }

    /** → { data: base64 of 16-bit samples, rate }; { drop: true } → nothing. */
    @PluginMethod
    public void recordStop(PluginCall call) {
        Recording r = recording;
        recording = null;
        try {
            byte[] b = r == null ? new byte[0] : r.end();
            JSObject o = new JSObject();
            if (!call.getBoolean("drop", false)) {
                o.put("data", Base64.encodeToString(b, Base64.NO_WRAP));
                o.put("rate", Recording.HZ);
            }
            call.resolve(o);
        } catch (Exception e) {
            call.reject(why(e));
        }
    }

    // ---------- the model files, which the user downloads ----------
    /** Which of the two a picked file is, by its name ("neutts-decoder-q8_0 (1).gguf" is one too); null: neither. */
    static String known(String name) {
        String n = name == null ? "" : name.toLowerCase(java.util.Locale.ROOT);
        if (!n.contains("neutts") || !n.endsWith(".gguf")) return null;
        if (n.contains("encoder")) return ENCODER;
        return n.contains("backbone") ? BACKBONE : n.contains("decoder") ? DECODER : null;
    }

    /** The phone's file picker, for one or both files. → { added: [names], other: [names it does not need] }, {} when nothing was picked */
    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, i, "onFiles");
    }

    @ActivityCallback
    private void onFiles(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent d = result.getData();
        final List<Uri> picked = new ArrayList<>();
        if (result.getResultCode() == Activity.RESULT_OK && d != null) {
            if (d.getClipData() != null) for (int i = 0; i < d.getClipData().getItemCount(); i++) picked.add(d.getClipData().getItemAt(i).getUri());
            else if (d.getData() != null) picked.add(d.getData());
        }
        if (picked.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        work.execute(() -> {
            JSArray added = new JSArray(), other = new JSArray();
            List<File> fresh = new ArrayList<>();
            File coming = null;
            try {
                ContentResolver cr = getContext().getContentResolver();
                File dir = ModelStorePlugin.inDir(getContext(), FOLDER);
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no room in the models folder");
                for (Uri u : picked) {
                    long[] size = { -1 };
                    String name = LocalDreamPlugin.displayName(cr, u, size);
                    String as = known(name);
                    if (as == null) {
                        other.put(name);
                        continue;
                    }
                    // under a name nothing uses until it is whole (decision 606)
                    coming = new File(dir, "." + as + LocalDreamPlugin.IMPORTING);
                    final long[] told = { 0 };
                    long n;
                    try (InputStream in = cr.openInputStream(u); OutputStream o = new FileOutputStream(coming)) {
                        if (in == null) throw new IOException("could not open " + name);
                        n = pipe(in, o, (at) -> {
                            if (at - told[0] < 2000000) return;
                            told[0] = at;
                            JSObject e = new JSObject();
                            e.put("name", as);
                            e.put("done", at);
                            e.put("total", size[0]);
                            notifyListeners("neuImport", e);
                        });
                    }
                    if (size[0] > 0 && n != size[0]) throw new IOException("only " + n + " of " + size[0] + " bytes of " + name + " could be read");
                    byte[] head = new byte[4];
                    try (InputStream in = Files.newInputStream(coming.toPath())) { if (in.read(head) != 4 || !"GGUF".equals(new String(head, StandardCharsets.US_ASCII))) throw new IOException(name + " is not a model file – was the download finished?"); }
                    letGo(); // it has the old one open
                    File to = file(as);
                    if (!coming.renameTo(to)) throw new IOException("could not keep " + name);
                    coming = null;
                    fresh.add(to);
                    added.put(as);
                }
                // both there: tried at once, so a broken file is found now and not at the first word
                if (!fresh.isEmpty() && ready() && NeuTts.available()) {
                    loadModel();
                    used();
                }
                JSObject r = new JSObject();
                r.put("added", added);
                r.put("other", other);
                call.resolve(r);
            } catch (Throwable e) {
                if (coming != null) coming.delete();
                for (File f : fresh) f.delete();
                call.reject(why(e));
            }
        });
    }

    /** The files go from the phone. */
    @PluginMethod
    public void forget(PluginCall call) {
        halt(null);
        work.execute(() -> {
            letGo();
            file(BACKBONE).delete();
            file(DECODER).delete();
            file(ENCODER).delete(); // the voices made with it stay: they are of use again with the other two
            ModelStorePlugin.inDir(getContext(), FOLDER).delete();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        halt(null);
        Recording r = recording;
        recording = null;
        if (r != null) r.on = false;
        work.execute(() -> {
            if (idle != null) idle.cancel(false);
            letGo();
        });
        work.shutdown();
        giveSound();
    }
}
