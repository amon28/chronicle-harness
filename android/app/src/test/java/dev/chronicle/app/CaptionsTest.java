package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** Decision 651: live captions – where the sound is cut, the lines it becomes, and the box kept on the screen. */
public class CaptionsTest {
    private static final int R = CaptionCutter.RATE;

    /** Seconds of a sound of this level (a buzz that is never quite the same twice). */
    private static float[] sound(double s, float level) {
        float[] p = new float[(int) (s * R)];
        for (int i = 0; i < p.length; i++) p[i] = level * (float) (Math.sin(i * 0.13) + 0.4 * Math.sin(i * 0.031));
        return p;
    }

    private static float[] join(float[]... parts) {
        int n = 0;
        for (float[] p : parts) n += p.length;
        float[] out = new float[n];
        int at = 0;
        for (float[] p : parts) {
            System.arraycopy(p, 0, out, at, p.length);
            at += p.length;
        }
        return out;
    }

    /** Fed in the 100 ms parts the phone gives. */
    private static List<CaptionCutter.Piece> run(CaptionCutter c, float[] pcm) {
        List<CaptionCutter.Piece> out = new ArrayList<>();
        for (int i = 0; i < pcm.length; i += 1600) {
            int n = Math.min(1600, pcm.length - i);
            float[] part = new float[1600];
            System.arraycopy(pcm, i, part, 0, n);
            out.addAll(c.feed(part, n));
        }
        return out;
    }

    @Test
    public void aPauseEndsAPiece() {
        CaptionCutter c = new CaptionCutter();
        List<CaptionCutter.Piece> p = run(c, join(sound(1, 0), sound(2, 0.2f), sound(1, 0), sound(1.5, 0.2f), sound(1, 0)));
        assertEquals(2, p.size());
        assertEquals(1.0, p.get(0).start / (double) R, 0.3); // a little of what was before it is kept
        assertTrue(p.get(0).start <= R);
        assertEquals(2.4, p.get(0).seconds(), 0.2);
        assertEquals(4.0, p.get(1).start / (double) R, 0.3);
        assertFalse(p.get(0).goesOn);
        assertNull(c.rest());
    }

    @Test
    public void talkWithoutAPauseIsCutAtItsQuietestMoment() {
        // a dip at 4.6 s of a piece that would go on for 9
        List<CaptionCutter.Piece> p = run(new CaptionCutter(), join(sound(4.6, 0.2f), sound(0.2, 0.03f), sound(4.4, 0.2f), sound(1, 0)));
        assertEquals(2, p.size());
        assertTrue(p.get(0).goesOn);
        assertEquals(4.7, p.get(0).seconds(), 0.15);
        assertEquals(p.get(0).start + p.get(0).pcm.length, p.get(1).start); // nothing lost, nothing twice
        assertFalse(p.get(1).goesOn);
    }

    @Test
    public void noPieceIsLongerThanSixSeconds() {
        double all = 0;
        for (CaptionCutter.Piece p : run(new CaptionCutter(), sound(60, 0.15f))) {
            assertTrue(p.seconds() <= 6.01);
            all += p.seconds();
        }
        assertTrue(all > 53);
    }

    @Test
    public void silenceAndClicksAreNotWritten() {
        assertEquals(0, run(new CaptionCutter(), sound(20, 0)).size());
        assertEquals(0, run(new CaptionCutter(), join(sound(2, 0), sound(0.08, 0.3f), sound(3, 0))).size());
    }

    @Test
    public void quietMusicUnderTheWordsDoesNotJoinThem() {
        float[] all = join(sound(3, 0), sound(2, 0.25f), sound(0.7, 0), sound(2, 0.25f), sound(1.2, 0));
        float[] music = sound(all.length / (double) R, 0.004f);
        for (int i = 0; i < all.length; i++) all[i] += music[Math.min(i, music.length - 1)];
        int two = 0;
        for (CaptionCutter.Piece p : run(new CaptionCutter(), all)) if (CaptionCutter.rms(p.pcm, 0, p.pcm.length) > 0.05f) two++;
        assertEquals(2, two);
    }

    @Test
    public void aDraftIsThereBeforeTheSentenceEnds() {
        CaptionCutter c = new CaptionCutter();
        assertNull(c.draft());
        run(c, join(sound(0.5, 0), sound(2, 0.2f)));
        CaptionCutter.Piece d = c.draft();
        assertNotNull(d);
        assertEquals(2.2, d.seconds(), 0.2);
        assertEquals(1, run(c, sound(1, 0)).size()); // looking did not take it
        assertNull(c.draft());
    }

    @Test
    public void whatIsWrittenEarlyInAPauseIsTheFinishedPiece() { // decision 653
        CaptionCutter c = new CaptionCutter();
        run(c, join(sound(0.5, 0), sound(2, 0.2f)));
        assertNull(c.ending());
        assertFalse(c.silent());
        assertEquals(0, run(c, sound(0.3, 0)).size()); // not a pause yet
        CaptionCutter.Piece e = c.ending();
        assertNotNull(e);
        assertTrue(c.silent());
        assertNull(c.ending()); // once
        List<CaptionCutter.Piece> p = run(c, sound(0.4, 0));
        assertEquals(1, p.size());
        assertTrue(CaptionDesk.same(e, p.get(0)));
        assertArrayEquals(e.pcm, p.get(0).pcm, 0);
        // the talk goes on after a breath: it was a draft like any other
        run(c, join(sound(0.6, 0), sound(1, 0.2f), sound(0.3, 0)));
        CaptionCutter.Piece breath = c.ending();
        assertNotNull(breath);
        p = run(c, join(sound(1, 0.2f), sound(0.6, 0)));
        assertEquals(1, p.size());
        assertFalse(CaptionDesk.same(breath, p.get(0)));
    }

    private static CaptionCutter.Piece piece(double start, double seconds) {
        return new CaptionCutter.Piece((long) (start * R), new float[(int) (seconds * R)], false);
    }

    @Test
    public void theFinishedPieceGoesFirst() {
        CaptionDesk d = new CaptionDesk(18);
        assertNull(d.next());
        CaptionCutter.Piece look = piece(1, 2), end = piece(1, 3);
        d.look(look);
        assertFalse(d.next().whole);
        assertTrue(d.ending(end)); // the look being written is in the way
        assertFalse(d.drafted(look, null)); // so it was dropped
        CaptionDesk.Job j = d.next();
        assertTrue(j.piece == end && !j.whole && j.said == null);
        // the pause proved long enough while it was written: the same sound is not written twice
        assertFalse(d.whole(piece(1, 3)));
        assertFalse(d.drafted(end, new String[] { "Japanese", "雨だ" }));
        j = d.next();
        assertTrue(j.whole);
        assertEquals("雨だ", j.said[1]);
        assertTrue(d.empty());
        // or it went on: what was written is a draft, and the longer piece is written anew
        d.ending(piece(5, 2));
        j = d.next();
        assertTrue(d.drafted(j.piece, new String[] { "", "x" }));
        assertFalse(d.whole(piece(5, 4)));
        assertNull(d.next().said);
    }

    @Test
    public void aPhoneThatDoesNotKeepUpLeavesTheOldestOut() {
        CaptionDesk d = new CaptionDesk(18);
        for (int i = 0; i < 5; i++) d.whole(piece(i * 6, 6));
        assertEquals(2, d.skipped);
        assertEquals(12L * R, d.next().piece.start);
        d.look(piece(30, 1)); // no drafts while something waits
        assertTrue(d.next().whole);
        assertTrue(d.next().whole);
        assertNull(d.next());
    }

    @Test
    public void pausingKeepsTheWordsSoFar() {
        CaptionCutter c = new CaptionCutter();
        run(c, join(sound(0.5, 0), sound(1, 0.2f)));
        assertEquals(1.2, c.rest().seconds(), 0.15);
        assertNull(c.rest());
    }

    @Test
    public void aSentenceCutInTheMiddleIsOneLine() {
        CaptionLines l = new CaptionLines();
        assertEquals(0, l.add(0, 5, "English", "we were on our way", true));
        assertEquals(0, l.add(5, 8, "English", "to the station.", false));
        assertEquals(1, l.add(9, 11, "English", "Then it rained.", false));
        assertEquals("we were on our way to the station.", l.line(0).text);
        assertEquals(8, l.line(0).end, 0);
        l.draft("And we");
        assertEquals("[we were on our way to the station., Then it rained., (And we)]", l.rows(3, 0, 0).toString());
        assertEquals("[(And we)]", l.rows(3, 2, 0).toString()); // the box was cleared after the second
        l.add(12, 13, "English", "And we ran.", false);
        assertEquals("[And we ran.]", l.rows(1, 0, 0).toString()); // the finished line takes the draft's place
        assertEquals("电车来了", CaptionLines.join("电车", "来了"));
        assertEquals("駅に着いた。雨だ", CaptionLines.join("駅に着いた。", "雨だ"));
    }

    @Test
    public void musicMarksAreNoLine() {
        CaptionLines l = new CaptionLines();
        assertEquals(-1, l.add(0, 3, "", " … ♪ 。", false));
        assertEquals(0, l.count());
        l.draft("...");
        assertEquals("[]", l.rows(3, 0, 0).toString());
    }

    @Test
    public void aTranslationTakesTheLinesPlace() { // decision 652
        CaptionLines l = new CaptionLines();
        l.add(0, 4, "Japanese", "駅に", true);
        assertEquals("[(駅に)]", l.rows(3, 0, 1).toString()); // waits, dimmer
        assertTrue(l.translated(0, "駅に", "To the station"));
        assertEquals("[To the station]", l.rows(3, 0, 1).toString());
        assertEquals("[(駅に), To the station]", l.rows(3, 0, 2).toString());
        assertEquals("[駅に]", l.rows(3, 0, 0).toString());
        // the line grew: the old translation stays until the new one is there, and a late one does not come back
        l.add(4, 6, "Japanese", "着いた。", false);
        assertEquals("[To the station]", l.rows(3, 0, 1).toString());
        assertTrue(l.translated(0, "駅に着いた。", "We got to the station."));
        assertFalse(l.translated(0, "駅に", "To the station"));
        assertEquals("[We got to the station.]", l.rows(3, 0, 1).toString());
        // of another run, of no line, or empty: not taken
        assertFalse(l.translated(0, "something else", "x"));
        assertFalse(l.translated(7, "駅に", "x"));
        assertFalse(l.translated(0, "駅に着いた。", " "));
        // said in that language already: once, bright
        l.add(7, 8, "English", "Hello.", false);
        assertTrue(l.translated(1, "Hello.", "Hello."));
        assertEquals("[(駅に着いた。), We got to the station., Hello.]", l.rows(3, 0, 2).toString());
    }

    @Test
    public void theOldestLinesGoAndTheNumbersStay() {
        CaptionLines l = new CaptionLines();
        for (int i = 0; i < CaptionLines.KEEP + 5; i++) l.add(i, i + 1, "", "line " + i, false);
        assertEquals(CaptionLines.KEEP + 5, l.count());
        assertEquals(5, l.first());
        assertNull(l.line(4));
        assertEquals("line 5", l.line(5).text);
    }

    @Test
    public void theBoxStaysOnTheScreen() {
        assertArrayEquals(new int[] { 100, 200, 600, 300 }, CaptionBox.inside(100, 200, 600, 300, 1080, 2400, 210, 92));
        assertArrayEquals(new int[] { 480, 2100, 600, 300 }, CaptionBox.inside(900, 9000, 600, 300, 1080, 2400, 210, 92));
        assertArrayEquals(new int[] { 0, 0, 1080, 92 }, CaptionBox.inside(-50, -5, 4000, 10, 1080, 2400, 210, 92));
    }
}
