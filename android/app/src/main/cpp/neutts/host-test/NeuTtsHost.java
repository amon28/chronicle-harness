package dev.chronicle.app;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** The bridge to the voice engine on a computer (scripts/test-neutts-host.sh, decision 655). */
public class NeuTtsHost {
    static byte[] b(String s) { return s.getBytes(StandardCharsets.UTF_8); }
    static void is(Object got, Object want) { if (!String.valueOf(got).equals(String.valueOf(want))) throw new AssertionError("got " + got + ", not " + want); }
    interface Try { void run() throws Exception; }
    static String error(Try t) { try { t.run(); return "none"; } catch (Exception e) { return e.getClass().getSimpleName() + ": " + e.getMessage(); } }

    public static void main(String[] a) throws Exception {
        if (!NeuTts.available()) throw new AssertionError("not loaded");
        is(NeuTts.version(), "fake");
        is(error(() -> NeuTts.open(b("bad"), b("d"), b("x"), 0)), "IOException: bad file ??? no");
        final long m = NeuTts.open(b("ok"), b("d"), b("x"), 0), v = NeuTts.voice(m, b("f"), b("t"), b("en"));
        List<Integer> got = new ArrayList<>();
        NeuTts.speak(m, v, b("é😀"), b("en"), 0, (p) -> got.add((int) p[0]));
        is(got, "[195, 169, 240, 159, 152, 128]"); // UTF-8, the emoji too
        List<String> words = new ArrayList<>();
        NeuTts.speak(m, v, b("Gut, größer 😀"), b("de"), 0, new NeuTts.Sink() {
            @Override public boolean audio(float[] pcm) { return true; }
            @Override public void word(byte[] text, double from, double to) { words.add(new String(text, StandardCharsets.UTF_8) + from + "-" + to); }
        });
        is(words, "[Gut,0.0-0.5, größer1.0-1.5, 😀2.0-2.5]");
        is(error(() -> NeuTts.speak(m, v, b("a b"), b("en"), 0, new NeuTts.Sink() {
            @Override public boolean audio(float[] pcm) { throw new AssertionError("asked again after a failure"); }
            @Override public void word(byte[] text, double from, double to) { throw new IllegalStateException("from word"); }
        })), "IllegalStateException: from word");
        int[] n = { 0 };
        NeuTts.speak(m, v, b("abcdef"), b("en"), 0, (p) -> ++n[0] < 3);
        is(n[0], 3);
        is(error(() -> NeuTts.speak(m, v, b("fail"), b("en"), 0, (p) -> true)), "IOException: nothing to say in the text");
        is(error(() -> NeuTts.speak(m, v, b("abc"), b("en"), 0, (p) -> { throw new IllegalStateException("from java"); })), "IllegalStateException: from java");
        NeuTts.tune(m, new double[] { 2, 1.5, 3, 4, 5, 6 });
        is(error(() -> NeuTts.tune(m, new double[3])).startsWith("ArrayIndexOutOfBoundsException"), true);
        got.clear();
        NeuTts.speak(m, v, b("tuned"), b("en"), 77, (p) -> got.add((int) p[0]) && got.add((int) p[1]));
        is(got, "[654317, 77]");
        java.nio.file.Path f = java.nio.file.Files.createTempFile("voice", ".mtv");
        is(NeuTts.create(m, b("e"), new float[] { 0, 0.5f, -0.25f }, 24000, b("¡Hola!"), b("es"), b(f.toString())), 32);
        is(new String(java.nio.file.Files.readAllBytes(f), StandardCharsets.UTF_8), "¡Hola!|es|24000|3|-0.25");
        java.nio.file.Files.delete(f);
        is(error(() -> NeuTts.create(m, b("e"), new float[2], 24000, b("a"), b("en"), b(f.toString()))), "IOException: the recording is too short");
        for (int i = 0; i < 200000; i++) NeuTts.speak(m, v, b("abc"), b("en"), 0, (p) -> true); // no references kept
        is(java.util.Arrays.toString(NeuTts.sound(v)), "[0.5, -0.5, 0.25]");
        NeuTts.closeVoice(v);
        NeuTts.close(m);
        System.out.println("the voice bridge works");
    }
}
