package dev.chronicle.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * Read replies aloud (Android text-to-speech) and dictate messages (the system speech recognizer screen –
 * the app itself needs no microphone permission). The WebView can do neither on its own.
 */
@CapacitorPlugin(name = "Speech", permissions = { @com.getcapacitor.annotation.Permission(alias = "microphone", strings = { android.Manifest.permission.RECORD_AUDIO }) })
public class SpeechPlugin extends Plugin {
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private final List<Runnable> waiting = new ArrayList<>();
    private int session = 0;
    private volatile int asked = 0; // raised by speak and stop: words stopped while the engine still starts are not read (decision 722)
    private String engine = null; // null = the phone's default TTS engine

    /** Run r once a TTS engine is ready; switching engine (e.g. a voice-cloning app) restarts it. */
    private void withTts(String wantEngine, Runnable r) {
        if (tts != null && !Objects.equals(wantEngine, engine)) {
            dropClips("The voice was changed");
            tts.shutdown();
            tts = null;
            ttsReady = false;
        }
        engine = wantEngine;
        if (ttsReady) {
            r.run();
            return;
        }
        waiting.add(r);
        if (tts != null) return;
        tts = new TextToSpeech(getContext(), status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) {
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) {}
                    @Override public void onDone(String id) { if (clipDone(id, null)) return; if (id.endsWith(":last")) notifyDone(id, "done"); }
                    @Override public void onError(String id) { if (clipDone(id, "The voice could not say it")) return; notifyDone(id, "error"); }
                    @Override public void onStop(String id, boolean interrupted) { if (clipDone(id, "Stopped")) return; if (id.endsWith(":last")) notifyDone(id, "stopped"); }
                });
            }
            List<Runnable> run = new ArrayList<>(waiting);
            waiting.clear();
            for (Runnable x : run) x.run();
            // decision 509: an engine that did not start is let go, so the next call starts it again (and is told when it
            // fails) – it was kept, and every later speak() or voices() waited for a start that never came
            if (!ttsReady && tts != null) {
                try { tts.shutdown(); } catch (Exception ignored) { }
                tts = null;
            }
        }, wantEngine);
    }

    private void notifyDone(String id, String how) {
        JSObject e = new JSObject();
        e.put("id", id.split(":")[0]);
        e.put("how", how);
        notifyListeners("speechDone", e);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        float rate = call.getFloat("rate", 1f);
        float pitch = call.getFloat("pitch", 1f);
        String id = call.getString("id", String.valueOf(++session));
        String voiceName = call.getString("voice");
        final int mine = ++asked;
        withTts(call.getString("engine"), () -> {
            if (!ttsReady) {
                call.reject("Text-to-speech isn't available on this phone");
                return;
            }
            if (mine != asked) {
                call.resolve(new JSObject().put("id", id));
                notifyDone(id, "stopped");
                return;
            }
            tts.stop();
            tts.setSpeechRate(rate);
            tts.setPitch(pitch);
            // the character's own voice, or the engine's default (so one character's voice doesn't stick)
            Voice chosen = null;
            Set<Voice> all = tts.getVoices();
            if (voiceName != null && all != null) for (Voice v : all) if (v.getName().equals(voiceName)) chosen = v;
            if (chosen == null) chosen = tts.getDefaultVoice();
            if (chosen != null) tts.setVoice(chosen);
            // long text: split into chunks the engine accepts, queued one after another
            int max = Math.max(500, TextToSpeech.getMaxSpeechInputLength() - 100);
            List<String> parts = new ArrayList<>();
            String rest = text;
            while (rest.length() > max) {
                int cut = rest.lastIndexOf(". ", max);
                if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
                if (cut < max / 2) cut = max;
                parts.add(rest.substring(0, cut + 1));
                rest = rest.substring(cut + 1);
            }
            parts.add(rest);
            for (int i = 0; i < parts.size(); i++) {
                Bundle params = new Bundle();
                String uid = id + ":" + i + (i == parts.size() - 1 ? ":last" : "");
                tts.speak(parts.get(i), i == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, params, uid);
            }
            JSObject r = new JSObject();
            r.put("id", id);
            call.resolve(r);
        });
    }

    // ---------- a voice message (decision 568): what the voice says, as a sound file ----------
    private static final class Clip {
        final PluginCall call;
        final java.io.File part, file;
        Clip(PluginCall call, java.io.File part, java.io.File file) { this.call = call; this.part = part; this.file = file; }
    }
    private final java.util.Map<String, Clip> clips = new java.util.concurrent.ConcurrentHashMap<>();
    private static final int KEEP_CLIPS = 40;

    /** An utterance of a clip ended. → was it a clip's? */
    private boolean clipDone(String id, String error) {
        final Clip c = id == null ? null : clips.remove(id);
        if (c == null) return id != null && id.startsWith("clip-");
        if (error != null) {
            c.part.delete();
            c.call.reject(error);
        } else if (!c.part.renameTo(c.file)) c.call.reject("Could not keep the voice message");
        else new Thread(() -> giveClip(c.call, c.file)).start();
        return true;
    }

    private void dropClips(String why) {
        for (String id : new ArrayList<>(clips.keySet())) clipDone(id, why);
    }

    private void giveClip(PluginCall call, java.io.File f) {
        try {
            byte[] b = new byte[(int) f.length()];
            try (java.io.DataInputStream in = new java.io.DataInputStream(new java.io.FileInputStream(f))) { in.readFully(b); }
            f.setLastModified(System.currentTimeMillis());
            java.io.File[] all = f.getParentFile().listFiles((d, n) -> n.endsWith(".wav"));
            if (all != null && all.length > KEEP_CLIPS) {
                java.util.Arrays.sort(all, (x, y) -> Long.compare(x.lastModified(), y.lastModified()));
                for (int i = 0; i < all.length - KEEP_CLIPS; i++) all[i].delete();
            }
            JSObject r = new JSObject();
            r.put("data", android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Could not read the voice message: " + e.getMessage());
        }
    }

    /** { text, rate, voice, engine } → { data: base64 WAV }. The same words in the same voice come from the cache. */
    @PluginMethod
    public void clip(PluginCall call) {
        final String text = call.getString("text", "");
        final float rate = call.getFloat("rate", 1f);
        final String voiceName = call.getString("voice");
        final String want = call.getString("engine");
        if (text.trim().isEmpty() || text.length() > 3000) {
            call.reject(text.trim().isEmpty() ? "Nothing to say" : "Too long for a voice message");
            return;
        }
        final java.io.File dir = new java.io.File(getContext().getCacheDir(), "voice");
        final java.io.File file;
        try {
            byte[] h = java.security.MessageDigest.getInstance("SHA-256").digest((want + "\n" + voiceName + "\n" + rate + "\n" + text).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder s = new StringBuilder();
            for (int i = 0; i < 12; i++) s.append(String.format("%02x", h[i]));
            file = new java.io.File(dir, s + ".wav");
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
            return;
        }
        if (file.length() > 44) {
            new Thread(() -> giveClip(call, file)).start();
            return;
        }
        withTts(want, () -> {
            if (!ttsReady) {
                call.reject("Text-to-speech isn't available on this phone");
                return;
            }
            dir.mkdirs();
            String id = "clip-" + (++session);
            java.io.File part = new java.io.File(dir, id + ".part");
            tts.setSpeechRate(rate);
            tts.setPitch(1f);
            Voice chosen = null;
            Set<Voice> all = tts.getVoices();
            if (voiceName != null && all != null) for (Voice v : all) if (v.getName().equals(voiceName)) chosen = v;
            if (chosen == null) chosen = tts.getDefaultVoice();
            if (chosen != null) tts.setVoice(chosen);
            clips.put(id, new Clip(call, part, file));
            if (tts.synthesizeToFile(text, new Bundle(), part, id) != TextToSpeech.SUCCESS) clipDone(id, "This voice cannot make a voice message");
        });
    }

    /** Installed TTS engines and the voices of one engine (default: the phone's default engine). */
    @PluginMethod
    public void voices(PluginCall call) {
        String want = call.getString("engine");
        withTts(want, () -> {
            JSObject r = new JSObject();
            if (!ttsReady) {
                call.reject("That text-to-speech engine didn't start");
                return;
            }
            JSArray engines = new JSArray();
            for (TextToSpeech.EngineInfo e : tts.getEngines()) {
                JSObject o = new JSObject();
                o.put("name", e.name);
                o.put("label", e.label);
                engines.put(o);
            }
            r.put("engines", engines);
            r.put("defaultEngine", tts.getDefaultEngine());
            r.put("engine", want != null ? want : tts.getDefaultEngine());
            JSArray vs = new JSArray();
            Set<Voice> all = tts.getVoices();
            if (all != null) {
                for (Voice v : all) {
                    JSObject o = new JSObject();
                    o.put("name", v.getName());
                    o.put("lang", v.getLocale() != null ? v.getLocale().toLanguageTag() : "");
                    o.put("network", v.isNetworkConnectionRequired());
                    o.put("quality", v.getQuality());
                    vs.put(o);
                }
            }
            r.put("voices", vs);
            call.resolve(r);
        });
    }

    /** Android's "install voice data" screen (more voices for the engine), or the phone's text-to-speech settings. */
    @PluginMethod
    public void installVoices(PluginCall call) {
        try {
            Intent i = new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
        } catch (Exception e) {
            try {
                Intent i = new Intent("com.android.settings.TTS_SETTINGS");
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(i);
            } catch (Exception e2) {
                call.reject("Could not open the voice settings");
                return;
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        asked++;
        if (tts != null) tts.stop();
        call.resolve();
    }

    @PluginMethod
    public void listen(PluginCall call) {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, call.getString("prompt", "Speak your message"));
        String lang = call.getString("lang");
        if (lang != null && !lang.isEmpty()) i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        try {
            startActivityForResult(call, i, "onSpeechResult");
        } catch (ActivityNotFoundException e) {
            call.reject("No speech recognizer on this phone (install Google app / Speech Services)");
        }
    }

    @ActivityCallback
    private void onSpeechResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        String text = "";
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            ArrayList<String> m = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (m != null && !m.isEmpty()) text = m.get(0);
        }
        r.put("text", text);
        call.resolve(r);
    }

    // ---------- voice mode: listening inside the app (no dialog), with what is heard so far ----------
    private android.speech.SpeechRecognizer live;
    private final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());

    /** Ask for the microphone (only voice mode needs it; dictation uses the system screen). */
    @PluginMethod
    public void micPermission(PluginCall call) {
        if (getPermissionState("microphone") == com.getcapacitor.PermissionState.GRANTED) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        requestPermissionForAlias("microphone", call, "onMicPermission");
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void onMicPermission(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState("microphone") == com.getcapacitor.PermissionState.GRANTED);
        call.resolve(r);
    }

    /** Listen once in the app: events livePartial {text}, liveLevel {rms}, liveResult {text}, liveEnd {error}. */
    @PluginMethod
    public void startLive(PluginCall call) {
        if (getPermissionState("microphone") != com.getcapacitor.PermissionState.GRANTED) {
            call.reject("Microphone not allowed");
            return;
        }
        final String lang = call.getString("lang");
        final boolean offline = Boolean.TRUE.equals(call.getBoolean("offline", false));
        final long pause = Math.max(1000, Math.min(5000, call.getInt("pause", 1500)));
        main.post(() -> {
            try {
                if (!android.speech.SpeechRecognizer.isRecognitionAvailable(getContext())) {
                    call.reject("No speech recognizer on this phone (install Google app / Speech Services)");
                    return;
                }
                if (live != null) live.destroy();
                live = android.speech.SpeechRecognizer.createSpeechRecognizer(getContext());
                live.setRecognitionListener(new android.speech.RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle b) { notifyListeners("liveReady", new JSObject()); }
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rms) {
                        JSObject e = new JSObject();
                        e.put("rms", rms);
                        notifyListeners("liveLevel", e);
                    }
                    @Override public void onBufferReceived(byte[] b) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onError(int err) {
                        JSObject e = new JSObject();
                        e.put("error", err == android.speech.SpeechRecognizer.ERROR_NO_MATCH || err == android.speech.SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? "silence" : "error " + err);
                        notifyListeners("liveEnd", e);
                    }
                    @Override public void onResults(Bundle b) {
                        ArrayList<String> m = b.getStringArrayList(android.speech.SpeechRecognizer.RESULTS_RECOGNITION);
                        JSObject e = new JSObject();
                        e.put("text", m != null && !m.isEmpty() ? m.get(0) : "");
                        notifyListeners("liveResult", e);
                    }
                    @Override public void onPartialResults(Bundle b) {
                        ArrayList<String> m = b.getStringArrayList(android.speech.SpeechRecognizer.RESULTS_RECOGNITION);
                        if (m == null || m.isEmpty()) return;
                        JSObject e = new JSObject();
                        e.put("text", m.get(0));
                        notifyListeners("livePartial", e);
                    }
                    @Override public void onEvent(int t, Bundle b) {}
                });
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, pause);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, pause);
                if (lang != null && !lang.isEmpty()) i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                // the talk translator (decision 619): nothing said goes over the network unless it was allowed
                if (offline) i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
                live.startListening(i);
                call.resolve();
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    /** { on }: the screen does not go dark while the talk translator is open (decision 619). */
    @PluginMethod
    public void keepScreen(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            android.app.Activity a = getActivity();
            if (a == null) return;
            if (on) a.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else a.getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    /** Stop hearing, but let the recogniser hand over what it has: liveResult or liveEnd follows. */
    @PluginMethod
    public void finishLive(PluginCall call) {
        main.post(() -> {
            if (live != null) live.stopListening();
        });
        call.resolve();
    }

    @PluginMethod
    public void stopLive(PluginCall call) {
        main.post(() -> {
            if (live != null) {
                live.destroy();
                live = null;
            }
        });
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        dropClips("The app was closed");
        if (tts != null) tts.shutdown();
        if (live != null) live.destroy();
    }
}
