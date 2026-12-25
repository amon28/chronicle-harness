package dev.chronicle.app;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

/** Words that go up (decision 661), on a made-up voice of a known pitch. */
public class NeuLiftTest {
    private static final int R = NeuTts.RATE;

    /** A buzz at hz with a tenth of a second of silence at each whole second; the words "w0", "w1" … lie between. */
    private static float[] voice(int seconds, double hz) {
        final float[] x = new float[seconds * R];
        double phase = 0;
        for (int i = 0; i < x.length; i++) {
            phase += 2 * Math.PI * hz / R;
            final double t = (i % R) / (double) R, loud = Math.max(0, Math.min(1, Math.min(t - 0.1, 0.9 - t) * 20));
            for (int k = 1; k < 9; k++) x[i] += (float) (loud * 0.2 * Math.sin(k * phase) / k);
        }
        return x;
    }
    private static List<NeuLift.Word> words(int n) {
        final List<NeuLift.Word> out = new ArrayList<>();
        for (int i = 0; i < n; i++) out.add(new NeuLift.Word("W" + i + ",", i + 0.1, i + 0.9));
        return out;
    }
    /** Semitones over what it was, at a time. */
    private static double over(float[] pcm, double hz, double at) {
        return NeuMelody.track(pcm)[(int) Math.round(at * 50) - 1] - 12 * Math.log(hz / 100) / Math.log(2);
    }

    @Test public void theSyllableGoesUpAndTheRestStays() {
        for (double hz : new double[] { 110, 220, 330 }) for (double up : new double[] { 3, 6 }) {
            final float[] was = voice(3, hz), x = was.clone();
            assertEquals(1, NeuLift.apply(x, words(3), Arrays.asList(new NeuLift("w1", 0, 0.75, 0.3, up))));
            final String s = hz + " Hz, " + up;
            assertEquals(s, up, over(x, hz, 1.7), 0.4);
            assertEquals(s, 0, over(x, hz, 1.25), 0.2); // the word before the syllable
            assertArrayEquals(s, Arrays.copyOf(was, (int) (1.3 * R)), Arrays.copyOf(x, (int) (1.3 * R)), 0);
            assertArrayEquals(s, Arrays.copyOfRange(was, 2 * R, 3 * R), Arrays.copyOfRange(x, 2 * R, 3 * R), 0);
            float a = 0, b = 0;
            for (int i = 1; i < x.length; i++) {
                a = Math.max(a, Math.abs(was[i] - was[i - 1]));
                b = Math.max(b, Math.abs(x[i] - x[i - 1]));
            }
            assertTrue(s + ": a click, " + b + " after " + a, b < 1.35 * a);
        }
    }

    @Test public void whatIsNotFoundOrHasNoVoiceStays() {
        final float[] was = voice(2, 200), x = was.clone();
        assertEquals(0, NeuLift.apply(x, words(2), Arrays.asList(new NeuLift("other", 0, 0.5, 0.5, 4), new NeuLift("w1", 1, 0.5, 0.5, 4), new NeuLift("w1", 0, 0.5, 0.5, 0))));
        assertArrayEquals(was, x, 0);
        final float[] hiss = new float[2 * R];
        final java.util.Random r = new java.util.Random(1);
        for (int i = 0; i < hiss.length; i++) hiss[i] = (float) (0.1 * r.nextGaussian());
        final float[] h = hiss.clone();
        assertEquals(0, NeuLift.apply(h, words(2), Arrays.asList(new NeuLift("w1", 0, 0.5, 0.5, 4))));
        assertArrayEquals(hiss, h, 0);
        assertEquals(0, NeuLift.apply(new float[0], words(1), Arrays.asList(new NeuLift("w0", 0, -1, 1, 4))));
        // a word placed past the end of the sound
        assertEquals(0, NeuLift.apply(was.clone(), Arrays.asList(new NeuLift.Word("late", 5, 6)), Arrays.asList(new NeuLift("late", 0, 0.5, 0.5, 4))));
        assertEquals(1, NeuLift.apply(was.clone(), Arrays.asList(new NeuLift.Word("edge", 1.7, 2.4)), Arrays.asList(new NeuLift("edge", 0, -1, 1, 12))));
    }

    @Test public void findsAWordHoweverTheEngineCutsIt() {
        final List<NeuLift.Word> said = Arrays.asList(new NeuLift.Word("“Broad-daylight,", 0, 1.3), new NeuLift.Word("do", 2, 2.2), new NeuLift.Word("n’t", 2.2, 2.5), new NeuLift.Word("— daylight!", 3, 4));
        final NeuLift.Word first = new NeuLift("daylight", 0, 0, 1, 4).find(said);
        assertEquals(0.5, first.from, 1e-9);
        assertEquals(1.3, first.to, 1e-9);
        assertEquals(3, new NeuLift("daylight", 1, 0, 1, 4).find(said).from, 1e-9);
        assertNull(new NeuLift("daylight", 2, 0, 1, 4).find(said));
        assertEquals(2.5, new NeuLift("dont", 0, 0, 1, 4).find(said).to, 1e-9);
        assertNull(new NeuLift("day", 0, 0, 1, 4).find(said));
    }

    private static List<NeuLift.Word> spoken(String text) {
        final List<NeuLift.Word> out = new ArrayList<>();
        for (String w : text.split(" ")) out.add(new NeuLift.Word(w, out.size(), out.size() + 1));
        return out;
    }
    /** What is said can have the word more often than what is written (decision 662). */
    @Test public void theWordThatWasMeantGoesUp() {
        assertEquals(7, new NeuLift("dollars", 0, 0.3, 0.5, 4, 1, 0.87).find(spoken("It costs five dollars, that is five dollars.")).from, 0);
        assertEquals(5, new NeuLift("everyday", 0, 0.5, 0.5, 4, 1, 0.7).find(spoken("Every day I wear so everyday shoes.")).from, 0);
        assertEquals(3, new NeuLift("one", 0, 0.5, 0.5, 4, 1, 0.55).find(spoken("chapter one is one of many.")).from, 0);
        assertEquals(1, new NeuLift("one", 1, 0.5, 0.5, 4, 2, 0.9).find(spoken("one one")).from, 0);
        // said fewer times: only one that stands about there
        assertNull(new NeuLift("one", 0, 0.5, 0.5, 4, 2, 0.05).find(spoken("the first and then after that one")));
        // a year as the last word: the last of what it is said with
        final List<NeuLift.Word> year = spoken("I will see you on may third twenty twenty six.");
        assertEquals(9, new NeuLift("2026", 0, -1, 1, 4, 1, 0.95).find(year).from, 0);
        assertNull(new NeuLift("2026", 0, 0.5, 0.5, 4, 1, 0.95).find(year));
        assertNull(new NeuLift("2026", 0, -1, 1, 4, 1, 0.95).find(new ArrayList<>()));
    }

    /** 35 to 42 ms of sound: too short for one look at it. */
    @Test public void aVeryShortSoundHasNoMelody() {
        for (int n = 0; n < 1300; n++) NeuMelody.track(new float[n]);
    }

    @Test public void theWordsOfTheTakeThatIsKept() throws Exception {
        final NeuTakes t = new NeuTakes();
        final float[] steady = voice(2, 200);
        final float[] got = t.best(2, 2, (k, to) -> {
            to.word(("take" + k).getBytes(), 0.1, 0.9);
            to.audio(k == 0 ? new float[R] : steady);
        }, new NeuMelody(steady), 1, "Hello.", () -> 0, () -> true);
        assertEquals(got.length == steady.length ? "take1" : "take0", t.words.get(0).text);
        assertEquals(1, t.words.size());
        // a kept voice message is another one with other words to raise
        final double[] how = { 1, 1, 1, 1, 1, 1 };
        assertNotEquals(new NeuTalk.Piece("Hi", "a", how, 1).toString(), new NeuTalk.Piece("Hi", "a", how, 1, Arrays.asList(new NeuLift("hi", 0, 0.5, 1, 4))).toString());
    }
}
