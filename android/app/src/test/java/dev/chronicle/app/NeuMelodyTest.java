package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.function.DoubleUnaryOperator;

/** Picking the take whose melody is closest to the person's (decision 659), on made-up voices whose pitch is known. */
public class NeuMelodyTest {
    /** Something like a voice: a buzz with weaker overtones at the pitch asked for (Hz by second), a breath of noise, a pause each second. */
    private static float[] voice(double seconds, DoubleUnaryOperator hz) {
        float[] x = new float[(int) (seconds * NeuTts.RATE)];
        Random r = new Random(1);
        double phase = 0;
        for (int i = 0; i < x.length; i++) {
            double t = (double) i / NeuTts.RATE;
            phase += 2 * Math.PI * hz.applyAsDouble(t) / NeuTts.RATE;
            double s = 0;
            for (int k = 1; k <= 12; k++) s += Math.sin(k * phase) / (k == 1 ? 3 : k); // the first one weak, as on a telephone
            x[i] = (float) ((t % 1 < 0.85 ? 0.2 * s : 0) + 0.004 * r.nextGaussian());
        }
        return x;
    }
    private static NeuMelody of(double hz, double semitones) { return new NeuMelody(voice(4, t -> hz * Math.pow(2, semitones / 2 * Math.sin(2 * Math.PI * t * 0.9) / 12))); }

    @Test
    public void hearsThePitchOfLowAndHighVoices() {
        for (double hz : new double[] { 85, 120, 210, 330 }) {
            NeuMelody m = of(hz, 0);
            assertEquals(12 * Math.log(hz / 100) / Math.log(2), m.middle, 0.2);
            assertTrue(hz + ": " + m.spread, m.spread < 0.3);
            assertEquals(0, m.breaks, 0.01);
            assertTrue(m.voiced > 2.8 && m.voiced < 3.7);
        }
        assertTrue(of(200, 8).spread > 6);
        assertTrue(of(200, 8).moves > 2 * of(200, 2).moves);
        assertTrue(new NeuMelody(voice(2, t -> 150 + 60 * t)).end > 2);
    }

    @Test
    public void silenceAndNoiseHaveNoMelody() {
        assertEquals(0, new NeuMelody(new float[NeuTts.RATE]).voiced, 0);
        assertEquals(0, new NeuMelody(new float[10]).voiced, 0);
        float[] n = new float[NeuTts.RATE * 2];
        Random r = new Random(2);
        for (int i = 0; i < n.length; i++) n[i] = (float) (0.1 * r.nextGaussian());
        assertTrue(new NeuMelody(n).voiced < 0.1);
        assertEquals(100, new NeuMelody(n).from(of(200, 5), 1, "Hello."), 0);
    }

    @Test
    public void theOneThatSpeaksLikeThePersonIsCloser() {
        NeuMelody person = of(200, 6);
        double same = of(205, 5.5).from(person, 1, "Hello?");
        assertTrue(same < of(200, 1).from(person, 1, "Hello?")); // flat
        assertTrue(same < of(200, 14).from(person, 1, "Hello?")); // sings
        assertTrue(same < of(120, 6).from(person, 1, "Hello?")); // someone else
        assertEquals(0, of(200, 6).from(new NeuMelody(new float[0]), 1, "Hello?"), 0.1); // no recording to go by
        // asked to be livelier than the recording, a wider one is the closer one
        assertTrue(of(200, 9).from(person, 2.5, "Hello?") < of(200, 6).from(person, 2.5, "Hello?"));
        // a plain sentence does not end like a question
        NeuMelody up = new NeuMelody(voice(1.8, t -> t < 1.4 ? 200 : 260)), down = new NeuMelody(voice(1.8, t -> t < 1.4 ? 200 : 160));
        assertTrue(up.from(person, 1, "It is late.”") > up.from(person, 1, "Is it late?") + 1);
        assertEquals(down.from(person, 1, "It is late."), down.from(person, 1, "Is it late?"), 1e-9);
    }

    @Test
    public void keepsTheBestTake() throws Exception {
        NeuMelody person = of(200, 6);
        float[][] takes = { voice(2, t -> 200), voice(2, t -> 200 * Math.pow(2, 3 * Math.sin(6 * t) / 12)), voice(2, t -> 90) };
        NeuTakes t = new NeuTakes();
        NeuTakes.Take make = (k, to) -> NeuTakes.hand(takes[k], to);
        assertArrayEquals(takes[1], t.best(3, 1, make, person, 1, "Hello?", () -> 1000, () -> true), 0);
        assertEquals(3, t.made);
        // no time for a second one: the first
        assertArrayEquals(takes[0], t.best(3, 1, make, person, 1, "Hello?", () -> -1, () -> true), 0);
        assertEquals(1, t.made);
        // but two in any case where that is asked for
        assertArrayEquals(takes[1], t.best(3, 2, make, person, 1, "Hello?", () -> -1, () -> true), 0);
        assertEquals(2, t.made);
        // stopped meanwhile: nothing, and no other is begun
        int[] begun = { 0 };
        assertNull(t.best(3, 2, (k, to) -> begun[0]++, person, 1, "Hello?", () -> 1000, () -> begun[0] < 1));
        assertEquals(1, begun[0]);
        // handed on whole, in short bits, and no more after a stop
        List<float[]> bits = new ArrayList<>();
        NeuTakes.hand(takes[1], bits::add);
        assertArrayEquals(takes[1], NeuTakes.joined(bits), 0);
        bits.clear();
        NeuTakes.hand(takes[1], (b) -> { bits.add(b); return false; });
        assertEquals(1, bits.size());
    }
}
