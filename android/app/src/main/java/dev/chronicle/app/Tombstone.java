package dev.chronicle.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Where a native crash was (decision 562): Android 12+ keeps each one's record (a "tombstone", a protocol buffer –
 * ApplicationExitInfo.getTraceInputStream) with the calls the crashed thread was in, the abort message and the process's
 * last log lines. "It crashed in native code" says nothing of what; this does. Only the fields wanted are read
 * (AOSP's system/core/debuggerd/proto/tombstone.proto); anything else is passed over, and a broken record gives "".
 */
final class Tombstone {
    private Tombstone() {}

    static final int MAX = 8 << 20, FRAMES = 14, LINES = 30;

    /** One message's fields, walked in order. */
    private static final class Msg {
        final byte[] b;
        int at;
        final int end;
        int field;
        long num;
        int from, len; // a length-delimited field's bytes

        Msg(byte[] b, int at, int end) {
            this.b = b;
            this.at = at;
            this.end = end;
        }

        long varint() {
            long v = 0;
            for (int s = 0; s < 64; s += 7) {
                if (at >= end) throw new IllegalStateException("cut short");
                byte x = b[at++];
                v |= (long) (x & 0x7f) << s;
                if (x >= 0) return v;
            }
            throw new IllegalStateException("not a number");
        }

        boolean next() {
            if (at >= end) return false;
            long k = varint();
            field = (int) (k >>> 3);
            num = 0;
            from = len = 0;
            switch ((int) (k & 7)) {
                case 0: num = varint(); break;
                case 1: skip(8); break;
                case 2:
                    long n = varint();
                    if (n < 0 || n > end - at) throw new IllegalStateException("cut short");
                    from = at;
                    len = (int) n;
                    at += len;
                    break;
                case 5: skip(4); break;
                default: throw new IllegalStateException("not a record");
            }
            return true;
        }

        private void skip(int n) {
            if (n > end - at) throw new IllegalStateException("cut short");
            at += n;
        }

        String text() {
            return new String(b, from, len, StandardCharsets.UTF_8);
        }

        Msg in() {
            return new Msg(b, from, from + len);
        }
    }

    static String read(InputStream in) throws IOException {
        if (in == null) return "";
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0 && o.size() < MAX) o.write(buf, 0, n);
        return describe(o.toByteArray());
    }

    /** The signal, the abort message, the crashed thread's calls (a line each), and its last log lines about the engines. */
    static String describe(byte[] b) {
        try {
            long tid = -1;
            String signal = "", abort = "";
            List<Msg> threads = new ArrayList<>();
            List<String> logs = new ArrayList<>();
            Msg t = new Msg(b, 0, b.length);
            while (t.next()) {
                if (t.field == 6) tid = t.num;
                else if (t.field == 10) signal = signal(t.in());
                else if (t.field == 14) abort = t.text();
                else if (t.field == 16) threads.add(t.in());
                else if (t.field == 18) logs(t.in(), logs);
            }
            StringBuilder s = new StringBuilder(signal);
            if (!abort.trim().isEmpty()) s.append(s.length() > 0 ? "; " : "").append("abort: ").append(cut(abort.trim().replaceAll("\\s+", " "), 400));
            for (Msg e : threads) {
                long id = -1;
                Msg th = null;
                while (e.next()) {
                    if (e.field == 1) id = e.num;
                    else if (e.field == 2) th = e.in();
                }
                if (id == tid && th != null) thread(th, s);
            }
            if (!logs.isEmpty()) s.append("\nits last lines:");
            for (String l : logs.subList(Math.max(0, logs.size() - LINES), logs.size())) s.append("\n  ").append(l);
            return s.toString().trim();
        } catch (RuntimeException broken) {
            return "";
        }
    }

    private static String signal(Msg m) {
        String name = "", code = "";
        while (m.next()) {
            if (m.field == 2) name = m.text();
            else if (m.field == 4) code = m.text();
        }
        return code.isEmpty() || code.startsWith("SI_") ? name : name + " (" + code + ")";
    }

    private static void thread(Msg m, StringBuilder s) {
        int n = 0;
        StringBuilder frames = new StringBuilder();
        String name = "";
        while (m.next()) {
            if (m.field == 2) name = m.text();
            if (m.field != 4 || n >= FRAMES) continue;
            Msg f = m.in();
            String fn = "", file = "";
            long rel = 0;
            while (f.next()) {
                if (f.field == 1) rel = f.num;
                else if (f.field == 4) fn = f.text();
                else if (f.field == 6) file = f.text();
            }
            frames.append("\n  #").append(n++).append(' ').append(file.substring(file.lastIndexOf('/') + 1)).append(" +0x").append(Long.toHexString(rel)).append(fn.isEmpty() ? "" : " " + cut(fn, 160));
        }
        if (!name.isEmpty()) s.append(s.length() > 0 ? ", " : "").append("thread ").append(name);
        s.append(frames);
    }

    /** The lines of the engines and the GPU or NPU drivers; not the rest of what the app logged. */
    private static void logs(Msg m, List<String> out) {
        while (m.next()) {
            if (m.field != 2) continue;
            Msg l = m.in();
            String tag = "", text = "";
            while (l.next()) {
                if (l.field == 5) tag = l.text();
                else if (l.field == 6) text = l.text();
            }
            if (tag.matches("(?i).*(llama|chronicle|adreno|opencl|qnn|adsprpc|litert|tflite|libc|kgsl|gsl).*")) out.add(cut(tag + ": " + text.trim(), 300));
        }
    }

    private static String cut(String s, int n) {
        return s.length() > n ? s.substring(0, n) + "…" : s;
    }
}
