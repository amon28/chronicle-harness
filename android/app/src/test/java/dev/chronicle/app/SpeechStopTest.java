package dev.chronicle.app;

import static org.junit.Assert.assertEquals;

import android.content.Context;
import android.speech.tts.TextToSpeech;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.junit.After;
import org.junit.Test;

/** Decision 722: Stop while Android's text-to-speech still starts (a second or more, after the app was opened). */
public class SpeechStopTest {
    private final OnPc.App app = new OnPc.App();
    private final List<String> said = new ArrayList<>();
    private final SpeechPlugin p = new SpeechPlugin() {
        @Override public Context getContext() { return app; }
        @Override protected void notifyListeners(String event, JSObject d) { said.add(event + " " + d.optString("id") + " " + d.optString("how")); }
    };

    public SpeechStopTest() throws IOException {}

    @After
    public void clean() { app.remove(); }

    private OnPc.Call speak(String id, String text) {
        OnPc.Call c = new OnPc.Call("id", id, "text", text);
        p.speak(c);
        return c;
    }

    private static List<String> spoken() {
        List<String> l = new ArrayList<>(TextToSpeech.last.log);
        l.removeIf(x -> !x.startsWith("speak"));
        return l;
    }

    @Test
    public void whatWasStoppedBeforeTheVoiceWasThereIsNotRead() throws Exception {
        OnPc.Call a = speak("a", "Hello");
        p.stop(new OnPc.Call());
        TextToSpeech.last.started(TextToSpeech.SUCCESS);
        assertEquals("nothing is read", List.of(), spoken());
        assertEquals("the page hears that it is over", "a", a.answer().optString("id"));
        assertEquals(List.of("speechDone a stopped"), said);
        // and the next words are read as ever
        assertEquals("", speak("b", "Again").error());
        assertEquals(List.of("speak Again"), spoken());
    }

    @Test
    public void askedAnewWhileItStartsOnlyTheNewWordsAreRead() throws Exception {
        speak("a", "Old");
        p.stop(new OnPc.Call());
        speak("b", "New");
        TextToSpeech.last.started(TextToSpeech.SUCCESS);
        assertEquals(List.of("speak New"), spoken());
    }

    @Test
    public void theListOfVoicesAskedMeanwhileStillComes() throws Exception {
        OnPc.Call v = new OnPc.Call();
        p.voices(v);
        p.stop(new OnPc.Call());
        TextToSpeech.last.started(TextToSpeech.SUCCESS);
        assertEquals("", v.error());
    }
}
