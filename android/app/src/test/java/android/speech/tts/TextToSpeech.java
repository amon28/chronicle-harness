package android.speech.tts;

import android.content.Context;
import android.os.Bundle;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** Android's text-to-speech for tests on a computer: it starts when the test says so (started), and keeps what it was told. */
public class TextToSpeech {
    public static final int SUCCESS = 0, ERROR = -1, QUEUE_FLUSH = 0, QUEUE_ADD = 1;

    public interface OnInitListener { void onInit(int status); }

    public static class Engine { public static final String ACTION_INSTALL_TTS_DATA = "android.speech.tts.engine.INSTALL_TTS_DATA"; }

    public static class EngineInfo { public String name, label; }

    /** The newest one made. */
    public static TextToSpeech last;
    public final List<String> log = new ArrayList<>(); // "speak <words>", "stop", "shutdown", in order
    private final OnInitListener on;

    public TextToSpeech(Context c, OnInitListener on, String engine) {
        this.on = on;
        last = this;
    }

    public void started(int status) { on.onInit(status); }
    public int speak(CharSequence text, int how, Bundle b, String id) { log.add("speak " + text); return SUCCESS; }
    public int synthesizeToFile(CharSequence text, Bundle b, File f, String id) { log.add("file " + text); return SUCCESS; }
    public int stop() { log.add("stop"); return SUCCESS; }
    public void shutdown() { log.add("shutdown"); }
    public int setSpeechRate(float r) { return SUCCESS; }
    public int setPitch(float p) { return SUCCESS; }
    public int setVoice(Voice v) { return SUCCESS; }
    public Voice getDefaultVoice() { return null; }
    public Set<Voice> getVoices() { return null; }
    public List<EngineInfo> getEngines() { return new ArrayList<>(); }
    public String getDefaultEngine() { return "phone"; }
    public int setOnUtteranceProgressListener(UtteranceProgressListener l) { return SUCCESS; }
    public static int getMaxSpeechInputLength() { return 4000; }
}
