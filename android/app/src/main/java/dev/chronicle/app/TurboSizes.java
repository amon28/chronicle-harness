package dev.chronicle.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;

/**
 * Decision 357: the picture sizes an Anima Turbo build holds, read at import. Its drawing pieces and decoder hold one
 * graph per size, named s<W>x<H> (s768x768…), and a context binary keeps those names as plain text – as
 * scripts/novaanime/pack_for_phone.py checks them. A size counts when all four pieces and dec.bin name it: the engine
 * loads that graph from each for a picture (pipeline.cpp useSize). The published build holds six; one made at home may
 * hold 1024 × 1024.
 * Decision 369: a build with LoRA slots also holds l<W>x<H> beside a size's plain graph (scripts/novaanime/
 * build_lora_slots.sh) – that size takes LoRAs when all four drawing pieces name it (the decoder is the plain one).
 */
final class TurboSizes {
    private TurboSizes() {}

    /**
     * The sizes ("768x768"…) every one of these files names, smallest first; empty when one cannot be read. Stops with
     * InterruptedException once `stop` says so (checked every 4 MB: the import's Cancel – 357 review).
     */
    static List<String> of(java.util.function.BooleanSupplier stop, File... files) throws InterruptedException {
        try {
            TreeSet<String> a = null;
            for (File f : files) {
                TreeSet<String> b = in(f, stop);
                if (a == null) a = b;
                else a.retainAll(b);
            }
            List<String> out = a == null ? new ArrayList<>() : new ArrayList<>(a);
            out.sort((x, y) -> {
                int ax = area(x), ay = area(y);
                return ax != ay ? Integer.compare(ax, ay) : x.compareTo(y);
            });
            return out;
        } catch (IOException e) {
            return new ArrayList<>();
        }
    }

    private static int area(String s) {
        int x = s.indexOf('x');
        return Integer.parseInt(s.substring(0, x)) * Integer.parseInt(s.substring(x + 1));
    }

    /** Decision 369: the sizes, and those of them with LoRA slots in all four drawing pieces. */
    static final class Scan {
        final List<String> sizes, loraSizes;

        Scan(List<String> sizes, List<String> loraSizes) {
            this.sizes = sizes;
            this.loraSizes = loraSizes;
        }
    }

    /** The pieces' and the decoder's sizes, and the pieces' LoRA sizes, in one read of each file. */
    static Scan scan(java.util.function.BooleanSupplier stop, File[] pieces, File dec) throws InterruptedException {
        try {
            TreeSet<String> all = null, slots = null;
            for (File f : pieces) {
                Finder fd = finder(f, stop);
                if (all == null) {
                    all = fd.found;
                    slots = fd.slots;
                } else {
                    all.retainAll(fd.found);
                    slots.retainAll(fd.slots);
                }
            }
            if (all == null) return new Scan(new ArrayList<>(), new ArrayList<>());
            all.retainAll(finder(dec, stop).found);
            slots.retainAll(all);
            return new Scan(sorted(all), sorted(slots));
        } catch (IOException e) {
            return new Scan(new ArrayList<>(), new ArrayList<>());
        }
    }

    private static List<String> sorted(TreeSet<String> a) {
        List<String> out = new ArrayList<>(a);
        out.sort((x, y) -> {
            int ax = area(x), ay = area(y);
            return ax != ay ? Integer.compare(ax, ay) : x.compareTo(y);
        });
        return out;
    }

    static TreeSet<String> in(File f, java.util.function.BooleanSupplier stop) throws IOException, InterruptedException {
        return finder(f, stop).found;
    }

    private static Finder finder(File f, java.util.function.BooleanSupplier stop) throws IOException, InterruptedException {
        Finder fd = new Finder();
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[1 << 22];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (stop.getAsBoolean()) throw new InterruptedException("cancelled");
                fd.feed(buf, 0, n);
            }
        }
        fd.end();
        return fd;
    }

    /**
     * Finds s<W>x<H> (and l<W>x<H>, decision 369) standing alone (no letter, digit or _ either side) with 3–4 digits a side, each side a multiple of
     * 16 (the drawing model's patch) from 256 to 2048. Fed in pieces: a name split across two of them is still found.
     */
    static final class Finder {
        final TreeSet<String> found = new TreeSet<>(), slots = new TreeSet<>();
        // 0 waiting for 's' or 'l', 1 width digits, 2 height digits
        private int state = 0, w = 0, h = 0, wd = 0, hd = 0;
        private boolean slot = false;
        private boolean prevWord = false;

        void feed(byte[] b, int off, int len) {
            for (int i = off; i < off + len; i++) step(b[i] & 0xff);
        }

        void end() {
            step(0);
        }

        private static boolean word(int c) {
            return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_';
        }

        private void step(int c) {
            boolean digit = c >= '0' && c <= '9';
            if (state == 1) {
                if (digit && wd < 4) {
                    w = w * 10 + (c - '0');
                    wd++;
                    prevWord = true;
                    return;
                }
                if (c == 'x' && wd >= 3) {
                    state = 2;
                    prevWord = true;
                    return;
                }
                state = 0;
            } else if (state == 2) {
                if (digit && hd < 4) {
                    h = h * 10 + (c - '0');
                    hd++;
                    prevWord = true;
                    return;
                }
                if (hd >= 3 && !word(c) && ok(w) && ok(h)) (slot ? slots : found).add(w + "x" + h);
                state = 0;
            }
            if ((c == 's' || c == 'l') && !prevWord) {
                state = 1;
                slot = c == 'l';
                w = h = wd = hd = 0;
            }
            prevWord = word(c);
        }

        private static boolean ok(int v) {
            return v >= 256 && v <= 2048 && v % 16 == 0;
        }
    }
}
