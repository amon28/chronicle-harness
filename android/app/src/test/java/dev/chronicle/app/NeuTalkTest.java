package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** The on-device voice's speaking (decision 655), without the engine and the phone's speaker. */
public class NeuTalkTest {
    private static List<NeuTalk.Piece> said(String... words) {
        List<NeuTalk.Piece> out = new ArrayList<>();
        for (String w : words) out.add(new NeuTalk.Piece(w, "amelia", new double[] { 1, 1, 1, 1, 1, 1 }, 1));
        return out;
    }

    /** Keeps what it is given; can be held up like a real speaker. */
    private static class Ear implements NeuTalk.Out {
        final List<Float> heard = Collections.synchronizedList(new ArrayList<>());
        volatile boolean drained = false, stopped = false;
        long slow = 0;
        @Override public void write(float[] pcm) throws Exception {
            if (slow > 0) for (int i = 0; i < slow && !stopped; i++) Thread.sleep(1);
            if (!stopped) heard.add(pcm[0]);
        }
        @Override public void drain() { drained = true; }
        @Override public void stop() { stopped = true; }
    }

    @Test(timeout = 5000)
    public void saysThePiecesInOrderAndSkipsWhatHasNoWord() throws Exception {
        List<String> made = new ArrayList<>();
        Ear ear = new Ear();
        NeuTalk t = new NeuTalk((p, to) -> {
            made.add(p.text);
            for (int i = 0; i < 3; i++) assertTrue(to.audio(new float[] { made.size() * 10 + i, 0 }));
        }, ear);
        assertEquals("done", t.run(said("One.", "…", "***", "Two.")));
        assertEquals(Arrays.asList("One.", "Two."), made);
        assertEquals(Arrays.asList(10f, 11f, 12f, 20f, 21f, 22f), ear.heard);
        assertTrue(ear.drained);
        assertEquals(12, t.samples);
        assertTrue(t.firstMs >= 0);
    }

    @Test(timeout = 5000)
    public void nothingToSayIsDone() throws Exception {
        Ear ear = new Ear();
        NeuTalk t = new NeuTalk((p, to) -> { throw new IOException("asked for nothing"); }, ear);
        assertEquals("done", t.run(said("…", "")));
        assertEquals(-1, t.firstMs);
        assertFalse(ear.drained);
    }

    @Test(timeout = 5000)
    public void aStopEndsTheMakingAndTheHearing() throws Exception {
        CountDownLatch begun = new CountDownLatch(1);
        Ear ear = new Ear();
        ear.slow = 4000;
        int[] made = { 0 };
        NeuTalk t = new NeuTalk((p, to) -> {
            while (to.audio(new float[] { 1 })) {
                made[0]++;
                begun.countDown();
                Thread.sleep(1);
            }
        }, ear);
        new Thread(() -> {
            try {
                begun.await(2, TimeUnit.SECONDS);
                Thread.sleep(20);
            } catch (InterruptedException ignored) { }
            t.stop();
        }).start();
        assertEquals("stopped", t.run(said("One.", "Two.")));
        assertTrue(made[0] < 1000);
        assertFalse(ear.drained);
    }

    @Test(timeout = 5000)
    public void whatWasMadeBeforeAFailureIsStillHeard() throws Exception {
        Ear ear = new Ear();
        NeuTalk t = new NeuTalk((p, to) -> {
            if (p.text.startsWith("Two")) throw new IOException("the voice engine failed");
            to.audio(new float[] { 7 });
        }, ear);
        String why = null;
        try {
            t.run(said("One.", "Two."));
        } catch (IOException e) {
            why = e.getMessage();
        }
        assertEquals("the voice engine failed", why);
        assertEquals(Collections.singletonList(7f), ear.heard);
        assertTrue(t.firstMs >= 0);
    }

    @Test(timeout = 5000)
    public void aSpeakerThatFailsEndsTheMaking() throws Exception {
        NeuTalk t = new NeuTalk((p, to) -> { while (to.audio(new float[] { 1 })) Thread.sleep(1); }, new Ear() {
            @Override public void write(float[] pcm) throws Exception { throw new IOException("the phone could not play it"); }
        });
        String why = null;
        try {
            t.run(said("One.", "Two."));
        } catch (IOException e) {
            why = e.getMessage();
        }
        assertEquals("the phone could not play it", why);
    }

    /** A long text is not all made at once: the next piece waits until less is waiting to be heard – and never stops within one. */
    @Test(timeout = 5000)
    public void makesOnlySoFarAhead() throws Exception {
        List<String> made = Collections.synchronizedList(new ArrayList<>());
        CountDownLatch go = new CountDownLatch(1);
        Ear ear = new Ear() {
            @Override public void write(float[] pcm) throws Exception {
                go.await();
                super.write(pcm);
            }
        };
        NeuTalk t = new NeuTalk((p, to) -> {
            made.add(p.text);
            to.audio(new float[NeuTalk.AHEAD]);
            to.audio(new float[1]);
        }, ear);
        Thread run = new Thread(() -> { try { t.run(said("a", "b", "c", "d")); } catch (Exception ignored) { } });
        run.start();
        Thread.sleep(150);
        assertTrue("made " + made, made.size() <= 2);
        go.countDown();
        run.join();
        assertEquals(4, made.size());
    }

    @Test
    public void writesAWavFileThePageCanRead() {
        byte[] w = NeuTalk.wav(Arrays.asList(new float[] { 0, 1 }, new float[] { -1, 2 }));
        assertEquals(44 + 8, w.length);
        assertEquals("RIFF", new String(w, 0, 4));
        assertEquals(24000, (w[24] & 255) | (w[25] & 255) << 8);
        assertArrayEquals(new byte[] { 0, 0, (byte) 0xff, 0x7f, 1, (byte) 0x80, (byte) 0xff, 0x7f }, Arrays.copyOfRange(w, 44, 52));
    }

    @Test
    public void soundFromThePageAndBackAgain() {
        byte[] b = { 0, 0, 0, 0x40, 0, (byte) 0x80 };
        assertArrayEquals(new float[] { 0, 0.5f, -1 }, NeuTalk.pcm16(b), 0);
        byte[] w = NeuTalk.wav(Collections.singletonList(NeuTalk.pcm16(b)), 48000);
        assertEquals(50, w.length);
        assertEquals(48000, (w[24] & 255) | (w[25] & 255) << 8);
    }

    @Test
    public void aClonedVoiceIsNeverAnotherFile() {
        assertTrue(NeuVoicePlugin.ownId("my-k3j2h1g0"));
        for (String bad : new String[] { "amelia", "my-", "my-../../x", "my-ABCDEFG", "my-abcdef/x", null }) assertFalse(String.valueOf(bad), NeuVoicePlugin.ownId(bad));
    }

    @Test
    public void knowsTheFilesByTheirNames() {
        assertEquals(NeuVoicePlugin.BACKBONE, NeuVoicePlugin.known("neutts-backbone-q8_0.gguf"));
        assertEquals(NeuVoicePlugin.DECODER, NeuVoicePlugin.known("neutts-decoder-q8_0 (1).gguf"));
        assertEquals(NeuVoicePlugin.ENCODER, NeuVoicePlugin.known("neutts-voice-encoder-q8_0.gguf")); // cloning (decision 656)
        assertNull(NeuVoicePlugin.known("gemma-4.gguf"));
        assertNull(NeuVoicePlugin.known(null));
    }

    /** A voice message is kept by its pieces: another voice, another way or other words are another message (decision 658). */
    @Test
    public void aPieceIsKnownByAllThatShapesIt() {
        double[] own = { 1, 1, 1, 1, 1, 1 }, slow = { 1, 1, 1, 0.8, 1, 1 };
        String a = said("One.").toString();
        assertEquals(a, said("One.").toString());
        for (NeuTalk.Piece p : Arrays.asList(new NeuTalk.Piece("One.", "oscar", own, 1), new NeuTalk.Piece("One.", "amelia", slow, 1), new NeuTalk.Piece("Two.", "amelia", own, 1), new NeuTalk.Piece("One.", "amelia", own, 4))) assertFalse(a.equals(Collections.singletonList(p).toString()));
    }

    /** Time for more takes: some patience before the first sound, then while there is something to hear (decision 659). */
    @Test(timeout = 5000)
    public void thereIsRoomWhileSomethingIsHeard() throws Exception {
        Ear ear = new Ear();
        ear.slow = 300;
        long[] room = new long[3];
        NeuTalk[] t = new NeuTalk[1];
        t[0] = new NeuTalk((p, to) -> {
            room[0] = t[0].room();
            for (int i = 0; i < 5; i++) to.audio(new float[NeuTts.RATE]);
            room[1] = t[0].room();
            t[0].stop();
            room[2] = t[0].room();
        }, ear, 2500);
        t[0].run(said("One."));
        assertTrue(room[0] > 2000 && room[0] <= 2500);
        assertTrue("" + room[1], room[1] >= 3200 && room[1] <= 4000);
        assertEquals(0, room[2]);
        assertFalse(t[0].on());
    }

    /** Only what is made whole is made ahead, and not after the end of what is heard: it would be waited for (decision 662). */
    @Test(timeout = 5000)
    public void whatCanBeHeardWhileItIsMadeIsNotMadeAhead() throws Exception {
        final List<NeuLift> up = java.util.Collections.singletonList(new NeuLift("word", 0, 0.5, 0.5, 4));
        final NeuTalk.Piece plain = new NeuTalk.Piece("Plain.", "a", new double[6], 1), takes = new NeuTalk.Piece("Takes.", "a", new double[6], 4), lift = new NeuTalk.Piece("A word.", "a", new double[6], 1, up);
        final Object[][] all = { { java.util.Arrays.asList(plain, takes), "" }, { java.util.Arrays.asList(new NeuTalk.Piece("…", "a", new double[6], 4), takes, lift, plain, takes), "Takes.A word." }, { java.util.Arrays.asList(takes, takes, takes, takes, takes, takes, takes), "Takes.Takes.Takes.Takes.Takes." } };
        for (Object[] x : all) {
            final StringBuilder made = new StringBuilder();
            final Ear ear = new Ear();
            ear.slow = 300;
            final NeuTalk t = new NeuTalk((p, to) -> { for (int i = 0; i < 3; i++) to.audio(new float[NeuTts.RATE]); }, ear);
            @SuppressWarnings("unchecked") final List<NeuTalk.Piece> next = (List<NeuTalk.Piece>) x[0];
            t.meanwhile = () -> t.ahead(next, (p) -> {
                made.append(p.text);
                return NeuTts.RATE;
            });
            t.run(said("One."));
            assertEquals(x[1], made.toString());
        }
        // the second one would begin after the last word was heard
        final int[] n = { 0 };
        final NeuTalk t = new NeuTalk((p, to) -> to.audio(new float[NeuTts.RATE / 10]), new Ear());
        t.meanwhile = () -> {
            t.ahead(java.util.Arrays.asList(takes, takes), (p) -> {
                n[0]++;
                while (t.room() > 0) Thread.sleep(5);
                return NeuTts.RATE;
            });
        };
        t.run(said("One."));
        assertTrue("" + n[0], n[0] <= 1);
    }

    /** What is said next is got ready while the rest is heard, and not after a stop or a failure (decision 660). */
    @Test(timeout = 5000)
    public void whatComesNextIsMadeWhileTheRestIsHeard() throws Exception {
        Ear ear = new Ear();
        ear.slow = 200;
        NeuTalk t = new NeuTalk((p, to) -> to.audio(new float[NeuTts.RATE]), ear);
        long[] room = { -1 };
        boolean[] heard = { true };
        t.meanwhile = () -> {
            room[0] = t.room();
            heard[0] = ear.drained;
        };
        assertEquals("done", t.run(said("One.", "Two.", "Three.")));
        assertTrue("" + room[0], room[0] >= 1600);
        assertFalse(heard[0]);
        assertTrue(ear.drained);
        for (boolean fails : new boolean[] { true, false }) {
            int[] times = { 0 };
            NeuTalk[] u = new NeuTalk[1];
            u[0] = new NeuTalk((p, to) -> {
                if (fails) throw new IOException("no");
                u[0].stop();
            }, new Ear());
            u[0].meanwhile = () -> times[0]++;
            try {
                assertEquals("stopped", u[0].run(said("One.")));
            } catch (IOException e) {
                assertTrue(fails);
            }
            assertEquals(0, times[0]);
        }
    }
}
