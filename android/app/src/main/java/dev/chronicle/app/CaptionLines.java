package dev.chronicle.app;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Live captions (decision 651): the lines heard so far, and what the floating box shows. A piece that was cut because
 * the talk went on without a pause is joined to the line before it. The draft is what is being said now; the finished
 * line replaces it.
 */
class CaptionLines {
    static final int KEEP = 1500; // an evening of videos: the oldest go

    static class Line {
        final double start;
        double end;
        String language;
        String text;
        boolean open; // the next piece belongs to it
        String out = ""; // the translation (decision 652) …
        String of = ""; // … and the words it was made from: the line may have grown since

        Line(double start, double end, String language, String text, boolean open) {
            this.start = start;
            this.end = end;
            this.language = language;
            this.text = text;
            this.open = open;
        }
    }

    private final List<Line> lines = new ArrayList<>();
    private String draft = "";
    private int gone = 0; // lines dropped from the front, so a line's number stays its own

    synchronized void clear() {
        lines.clear();
        draft = "";
        gone = 0;
    }

    /** A finished piece. → the number of the line it is in, or −1 when nothing was said in it. */
    synchronized int add(double start, double end, String language, String text, boolean goesOn) {
        draft = "";
        String t = clean(text);
        Line last = lines.isEmpty() ? null : lines.get(lines.size() - 1);
        if (t.isEmpty()) {
            if (last != null && !goesOn) last.open = false;
            return -1;
        }
        // cut in the middle of the talk: one line, up to about three sentences
        if (last != null && last.open && last.text.length() < 180) {
            last.text = join(last.text, t);
            last.end = end;
            last.open = goesOn;
            if (!language.isEmpty()) last.language = language;
            return gone + lines.size() - 1;
        }
        if (last != null) last.open = false;
        lines.add(new Line(start, end, language, t, goesOn));
        while (lines.size() > KEEP) {
            lines.remove(0);
            gone++;
        }
        return gone + lines.size() - 1;
    }

    synchronized void draft(String text) {
        draft = clean(text);
    }

    synchronized Line line(int number) {
        int i = number - gone;
        return i >= 0 && i < lines.size() ? lines.get(i) : null;
    }

    synchronized int count() {
        return gone + lines.size();
    }

    synchronized int first() {
        return gone;
    }

    /** What the box shows of each line: the words as spoken, their translation, or one under the other (decision 652). */
    static final int SPOKEN = 0, TRANSLATED = 1, BOTH = 2;

    /** A row of the box; dim: not finished, or only there to go with the row under it. */
    static class Row {
        final String text;
        final boolean dim;

        Row(String text, boolean dim) {
            this.text = text;
            this.dim = dim;
        }

        @Override
        public String toString() {
            return dim ? "(" + text + ")" : text;
        }
    }

    /**
     * A line's translation, made from the words `of`. One that is of another run, or of words that are no longer there,
     * is not taken. → was it
     */
    synchronized boolean translated(int number, String of, String out) {
        Line l = line(number);
        String t = out == null ? "" : out.trim();
        if (l == null || of == null || of.isEmpty() || t.isEmpty() || !l.text.startsWith(of) || of.length() < l.of.length()) return false;
        l.of = of;
        l.out = t;
        return true;
    }

    /** The rows of the box: the last lines, none before line `from`, then the draft. A line waits as it was spoken, dimmer. */
    synchronized List<Row> rows(int most, int from, int mode) {
        List<Row> r = new ArrayList<>();
        for (int i = Math.max(Math.max(0, from - gone), lines.size() - most); i < lines.size(); i++) {
            Line l = lines.get(i);
            boolean had = mode != SPOKEN && !l.out.isEmpty(), same = had && l.out.equals(l.of); // (said in that language already)
            if (mode == SPOKEN) r.add(new Row(l.text, false));
            else if (same) r.add(new Row(l.text, !l.of.equals(l.text)));
            else {
                if (!had || mode == BOTH) r.add(new Row(l.text, true));
                if (had) r.add(new Row(l.out, false));
            }
        }
        if (!draft.isEmpty()) r.add(new Row(draft, true));
        return r;
    }

    /** A model that hears music or noise writes marks and nothing else (“…”, “。”, “♪”): that is no line. */
    static String clean(String text) {
        String t = text == null ? "" : text.replaceAll("\\s+", " ").trim();
        for (int i = 0; i < t.length(); ) {
            int c = t.codePointAt(i);
            if (Character.isLetterOrDigit(c)) return t;
            i += Character.charCount(c);
        }
        return "";
    }

    /** Two halves of one sentence: a space between them in a language that uses spaces. */
    static String join(String a, String b) {
        char end = a.charAt(a.length() - 1);
        int c = b.codePointAt(0);
        boolean spaces = !wide(a.codePointBefore(a.length())) && !wide(c) && end != '。' && end != '、';
        return a + (spaces ? " " : "") + b;
    }

    /** Chinese, Japanese, Thai: written without spaces. */
    static boolean wide(int c) {
        Character.UnicodeScript s = Character.UnicodeScript.of(c);
        return s == Character.UnicodeScript.HAN || s == Character.UnicodeScript.HIRAGANA || s == Character.UnicodeScript.KATAKANA || s == Character.UnicodeScript.THAI;
    }

    /** "2.4 s behind", for the box's small line. */
    static String behind(double s) {
        return String.format(Locale.ROOT, "%.1f s behind", Math.max(0, s));
    }
}
