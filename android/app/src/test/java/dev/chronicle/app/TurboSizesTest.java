package dev.chronicle.app;

import static org.junit.Assert.assertEquals;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Random;
import java.util.TreeSet;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Decision 357: an Anima Turbo build's sizes, from the graph names its context binaries keep as text. */
public class TurboSizesTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static byte[] bin(String... names) {
        // binary around the names, as a context binary has: lengths, zeros, other strings
        StringBuilder s = new StringBuilder("\u0000\u0001QNN\u0000");
        for (String n : names) s.append("\u0009\u0000\u0000\u0000").append(n).append('\u0000');
        return s.toString().getBytes(StandardCharsets.ISO_8859_1);
    }

    private static TreeSet<String> found(byte[] b, int piece) {
        TurboSizes.Finder f = new TurboSizes.Finder();
        for (int i = 0; i < b.length; i += piece) f.feed(b, i, Math.min(piece, b.length - i));
        f.end();
        return f.found;
    }

    @Test
    public void findsEveryGraphName() {
        byte[] b = bin("s512x512", "s384x672", "s1024x1024", "x_out", "/s768x768");
        assertEquals(new TreeSet<>(Arrays.asList("1024x1024", "384x672", "512x512", "768x768")), found(b, b.length));
    }

    @Test
    public void aNameSplitAcrossTwoReadsIsStillFound() {
        byte[] b = bin("s1024x1024", "s576x1024");
        for (int piece = 1; piece < 12; piece++) assertEquals(new TreeSet<>(Arrays.asList("1024x1024", "576x1024")), found(b, piece));
    }

    @Test
    public void aNameAtTheVeryEndIsFound() {
        assertEquals(new TreeSet<>(Arrays.asList("768x768")), found("\u0000s768x768".getBytes(StandardCharsets.ISO_8859_1), 3));
    }

    @Test
    public void partsOfLongerWordsAndOddSizesAreNot() {
        byte[] b = bin("lora_s512x512", "s512x512_out", "as768x768", "s100x100", "s4096x4096", "s770x768", "s12x34", "s51x512");
        assertEquals(new TreeSet<String>(), found(b, b.length));
    }

    @Test
    public void onlySizesEveryFileNamesCount() throws Exception {
        File part0 = tmp.newFile("part0.bin"), part3 = tmp.newFile("part3.bin"), dec = tmp.newFile("dec.bin");
        byte[] noise = new byte[3 << 20];
        new Random(7).nextBytes(noise);
        try (FileOutputStream o = new FileOutputStream(part0)) {
            o.write(bin("s768x768", "s1024x1024", "s512x512", "s576x1024"));
            o.write(noise);
        }
        try (FileOutputStream o = new FileOutputStream(dec)) {
            o.write(noise, 0, 1000);
            o.write(bin("s512x512", "s1024x1024", "s768x768"));
        }
        try (FileOutputStream o = new FileOutputStream(part3)) {
            o.write(bin("s768x768", "s512x512", "s1024x1024", "s576x1024"));
        }
        // smallest first; 576x1024 has no decoder graph, so the engine could not finish it
        assertEquals(Arrays.asList("512x512", "768x768", "1024x1024"), TurboSizes.of(() -> false, part0, part3, dec));
        // a piece without 1024x1024: not offered
        File part1 = tmp.newFile("part1.bin");
        try (FileOutputStream o = new FileOutputStream(part1)) {
            o.write(bin("s768x768", "s512x512"));
        }
        assertEquals(Arrays.asList("512x512", "768x768"), TurboSizes.of(() -> false, part0, part1, part3, dec));
        assertEquals(Arrays.asList(), TurboSizes.of(() -> false, part0, new File(tmp.getRoot(), "none.bin")));
    }
}
