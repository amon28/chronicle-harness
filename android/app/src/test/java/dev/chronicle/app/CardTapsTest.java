package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Decision 746: one tap in a character site's screen is one card, and what came in is not lost when the app closes. */
public class CardTapsTest {
    private static final String AVERY = "https://avatars.charhub.io/avatars/ana/avery-12/chara_card_v2.png";
    private static final String BO = "https://avatars.charhub.io/avatars/ben/bo-7/chara_card_v2.png";
    private static final String PAGE = "https://chub.ai/characters/ana/avery-12";

    /** The screen, as ChubBrowserActivity drives CardTaps: what is handed to the app is in `in`. */
    private static class Screen {
        final CardTaps taps = new CardTaps();
        final List<String> in = new ArrayList<>(), said = new ArrayList<>();
        long now = 1000;
        int downloads = 0;

        void tap(String page) {
            taps.tapped();
            taps.armed(page, now);
        }

        /** → a download was started */
        boolean request(String url) {
            boolean go = taps.asked(url, now);
            if (go) downloads++;
            return go;
        }

        boolean link(String url) {
            boolean go = taps.start(url, now);
            if (go) downloads++;
            return go;
        }

        void came(String url, byte[] bytes) {
            taps.done(url, now);
            take(bytes, false);
        }

        void file(byte[] bytes) {
            take(bytes, true);
        }

        void take(byte[] bytes, boolean fromPage) {
            if (taps.fresh(bytes, now, fromPage)) in.add(new String(bytes, StandardCharsets.ISO_8859_1));
        }

        /** → tried again */
        boolean fails(String url) {
            CardTaps.Next n = taps.failed(url);
            if (n == CardTaps.Next.AGAIN) return link(url);
            if (n == CardTaps.Next.SAY) said.add("failed");
            return false;
        }
    }

    private static byte[] b(String s) {
        return s.getBytes(StandardCharsets.ISO_8859_1);
    }

    /** A PNG with a card in it; pixels: the rest of the picture. */
    static byte[] png(String card, String pixels) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] head = {(byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10};
        o.write(head, 0, 8);
        chunk(o, "IDAT", b(pixels));
        chunk(o, "tEXt", b("chara\0" + card));
        chunk(o, "IEND", new byte[0]);
        return o.toByteArray();
    }

    private static void chunk(ByteArrayOutputStream o, String type, byte[] data) {
        int n = data.length;
        o.write(n >> 24);
        o.write(n >> 16);
        o.write(n >> 8);
        o.write(n);
        o.write(b(type), 0, 4);
        o.write(data, 0, n);
        o.write(new byte[4], 0, 4);
    }

    @Test
    public void thePageAsksThreeTimesAndSavesAFileOfItsOwn() {
        Screen s = new Screen();
        s.tap(PAGE);
        assertTrue(s.request(AVERY + "?nocache=0.1")); // the page's fetch
        s.now += 300;
        assertFalse(s.request(AVERY + "?nocache=0.2")); // …once more, and a picture that loads
        assertFalse(s.request(AVERY));
        s.now += 700;
        s.file(png("AVERY", "as it is")); // blob:, through the DownloadListener
        s.now += 900;
        s.came(AVERY, png("AVERY", "packed anew"));
        assertEquals(1, s.in.size());
        assertEquals(1, s.downloads);
    }

    @Test
    public void aPlainLinkThatIsAlsoADownload() {
        Screen s = new Screen();
        s.tap(PAGE);
        assertTrue(s.link(AVERY)); // shouldOverrideUrlLoading
        assertFalse(s.request(AVERY));
        assertFalse(s.link(AVERY + "#x")); // the DownloadListener
        s.came(AVERY, b("avery"));
        assertFalse(s.link(AVERY)); // …late
        assertEquals(1, s.in.size());
    }

    @Test
    public void aRedirectToTheSamePicture() {
        Screen s = new Screen();
        s.tap(PAGE);
        assertTrue(s.link("https://chub.ai/download?id=12"));
        assertTrue(s.link(AVERY)); // another address: nobody can know yet
        s.came("https://chub.ai/download?id=12", png("AVERY", "1"));
        s.came(AVERY, png("AVERY", "1"));
        assertEquals(1, s.in.size());
    }

    @Test
    public void aDoubleTapIsOneAndTakesNoOtherPicture() {
        Screen s = new Screen();
        s.tap("https://chub.ai/search");
        s.now += 150;
        s.tap("https://chub.ai/search");
        assertTrue(s.request(AVERY));
        assertFalse(s.request(AVERY));
        assertFalse(s.request(BO)); // the second tap was for Avery too, not for the next picture
        s.came(AVERY, b("avery"));
        assertEquals(1, s.in.size());
    }

    @Test
    public void openingAnotherCharacterSoonAfterADownloadImportsNothing() {
        Screen s = new Screen();
        s.tap(PAGE);
        assertTrue(s.request(AVERY));
        s.now += 2000;
        assertFalse(s.request(BO)); // was imported before: armed for 6 seconds, for everything
        Screen t = new Screen();
        t.tap(PAGE);
        assertFalse(t.request(BO)); // a picture beside it came first…
        assertTrue(t.request(AVERY)); // …and does not take the tap away
        t.now += 7000;
        assertFalse(t.request("https://avatars.charhub.io/avatars/ana/avery-12/chara_card_v2.png?again"));
    }

    @Test
    public void twoCardsWithinASecondBothCome() {
        Screen s = new Screen();
        s.tap(PAGE);
        s.now += 400;
        s.tap("https://chub.ai/characters/ben/bo-7");
        assertTrue(s.request(BO));
        assertTrue(s.request(AVERY)); // the first one's request is the slower one
        s.came(BO, b("bo"));
        s.came(AVERY, b("avery"));
        s.file(b("bo"));
        assertEquals(Arrays.asList("bo", "avery"), s.in);
    }

    @Test
    public void aSlowDownloadAndTheOtherWayFirst() {
        Screen s = new Screen();
        s.tap(PAGE);
        assertTrue(s.request(AVERY));
        s.now += 1000;
        s.file(b("avery"));
        s.now += 13000;
        s.came(AVERY, b("avery"));
        assertEquals(1, s.in.size());
    }

    @Test
    public void theFirstWayFailsAndTheSecondIsGood() {
        Screen s = new Screen();
        s.tap(PAGE);
        assertTrue(s.request(AVERY));
        assertFalse(s.fails(AVERY)); // HTTP 403
        assertEquals(Arrays.asList("failed"), s.said);
        s.file(b("avery")); // the page's own file
        assertEquals(1, s.in.size());
        // the page asked twice, and the one that was started fails: the other one is done
        s.tap(PAGE);
        assertTrue(s.request(BO.replace("ben/bo-7", "ana/avery-12").replace("v2", "v3")));
        Screen t = new Screen();
        t.tap(PAGE);
        assertTrue(t.request(AVERY));
        assertFalse(t.link(AVERY));
        assertTrue(t.fails(AVERY));
        t.came(AVERY, b("avery"));
        assertEquals(1, t.in.size());
        // the card is there already by the other way: nothing about a failure
        Screen u = new Screen();
        u.tap(PAGE);
        assertTrue(u.request(AVERY));
        u.file(b("avery"));
        assertFalse(u.fails(AVERY));
        assertTrue(u.said.isEmpty());
        // and a page that is not a card is no reason to drop the card
        u.file(b("<html>sign in"));
        assertEquals(2, u.in.size());
    }

    @Test
    public void theSameCardWantedAgainLaterGoesToTheApp() {
        Screen s = new Screen();
        s.tap(PAGE);
        assertTrue(s.request(AVERY));
        s.came(AVERY, b("avery"));
        s.now += 8000;
        s.tap(PAGE);
        assertTrue(s.request(AVERY)); // the app says that it is there
        s.came(AVERY, b("avery"));
        assertEquals(2, s.in.size());
        // with TalkBack there is no touch: the time says it
        s.now += 20000;
        assertTrue(s.link(AVERY));
    }

    @Test
    public void aDownloadThatFailsIsSaidAlsoWhenAnotherCardCame() {
        Screen s = new Screen();
        s.tap(PAGE);
        assertTrue(s.request(AVERY)); // slow
        s.now += 2000;
        s.tap("https://chub.ai/characters/ben/bo-7");
        String bo = "https://avatars.charhub.io/avatars/ben/bo-7/chara_card_v2.png";
        assertTrue(s.request(bo));
        s.came(bo, b("bo"));
        s.fails(AVERY);
        assertEquals(Arrays.asList("failed"), s.said); // Avery is not there: it was lost without a word
    }

    @Test
    public void whoseTapAFileIs() {
        String bo = "https://chub.ai/characters/ben/bo-7";
        CardTaps t = new CardTaps();
        assertEquals(0, t.tapOf("", 500)); // no tap: the page began by itself
        t.armed(PAGE, 1000);
        assertEquals(1000, t.tapOf("ana/avery-12", 61000)); // its file a minute late
        t.armed(bo, 3000);
        assertEquals(1000, t.tapOf("ana/avery-12", 61000)); // …also when another one was tapped since
        assertEquals(3000, t.tapOf("ben/bo-7", 61000));
        assertEquals(3000, t.tapOf("", 61000)); // it does not say whose it is: the newest tap
        t.armed(PAGE, 21000);
        assertEquals(21000, t.tapOf("ana/avery-12", 61000)); // tapped again
        assertEquals(1000, t.tapOf("ana/avery-12", 20000));
        assertEquals(0, t.tapOf("", 21000 + CardTaps.WISH_MS + 1));
        String card = "{\"data\":{\"name\":\"Avery\",\"extensions\":{\"chub\":{\"full_path\":\"Ana\\/avery-12\"}}}}";
        assertEquals("ana/avery-12", CardTaps.whoseCard(b(card)));
        assertEquals("ana/avery-12", CardTaps.whoseCard(png(java.util.Base64.getEncoder().encodeToString(b(card)), "x")));
        for (byte[] x : new byte[][] {new byte[0], b("{"), png("%%%", "x"), png("", "x")}) assertEquals("", CardTaps.whoseCard(x));
    }

    @Test
    public void importThisPageTappedTwice() {
        CardTaps t = new CardTaps();
        assertTrue(t.page(PAGE, 1000));
        assertFalse(t.page(PAGE, 1200));
        assertTrue(t.page("https://chub.ai/characters/ben/bo-7", 1300));
        assertTrue(t.page(PAGE, 9000));
    }

    @Test
    public void namesAndDamagedPictures() {
        assertEquals("ana/avery-12", CardTaps.whosePage(PAGE + "?x=1"));
        assertEquals("ana/avery é", CardTaps.whosePicture("https://a.example/avatars/Ana/avery%20%C3%A9/chara_card_v2.png?x"));
        assertEquals("", CardTaps.whosePage("https://chub.ai/search"));
        assertEquals("https://x.example/a?id=1", CardTaps.key("https://x.example/a?id=1#top"));
        assertFalse(CardTaps.print(png("a", "x")).equals(CardTaps.print(png("b", "x"))));
        assertEquals(CardTaps.print(png("a", "x")), CardTaps.print(png("a", "yy")));
        byte[] whole = png("a", "x");
        for (int n = 0; n < whole.length; n++) CardTaps.print(Arrays.copyOf(whole, n));
        byte[] big = whole.clone();
        big[8] = (byte) 0xff; // a length that is a lie
        CardTaps.print(big);
        CardTaps.print(new byte[0]);
    }

    // ---------- the inbox ----------
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void whatCameInStaysUntilItIsStored() throws Exception {
        File dir = new File(tmp.getRoot(), "card-inbox");
        CardInbox box = new CardInbox(dir);
        assertTrue(box.left().isEmpty());
        String a = box.file(b("avery"), "../../a very/x.png", 5000, 4600);
        String l = box.link(PAGE, 4000);
        String c = box.file(b("bo"), "", 5000, 0);
        // the app was closed: another object, the same folder
        CardInbox next = new CardInbox(dir);
        List<CardInbox.Item> left = next.left();
        assertEquals(Arrays.asList(l, a, c), Arrays.asList(left.get(0).id, left.get(1).id, left.get(2).id));
        assertTrue(left.get(0).link);
        assertEquals(PAGE, new String(next.read(l), StandardCharsets.UTF_8));
        assertEquals(5000, left.get(1).at);
        assertEquals(Arrays.asList(4000L, 4600L, 0L), Arrays.asList(left.get(0).tap, left.get(1).tap, left.get(2).tap)); // whose tap it was is kept too
        assertArrayEquals(b("avery"), next.read(a));
        assertTrue(left.get(1).name, left.get(1).name.endsWith("x.png"));
        next.done(a);
        next.done(l);
        next.done(c);
        assertEquals(0, dir.list().length);
    }

    @Test
    public void namesFromThePageReachNothingElse() throws Exception {
        File dir = tmp.newFolder("card-inbox");
        File other = tmp.newFile("settings");
        CardInbox box = new CardInbox(dir);
        for (String id : new String[] {"../settings", "f-1-1-0-../../settings", "", null, "part-f-1-1-0-x", "f-1-1-n-../x", "f-1-1-x"}) {
            assertNull(CardInbox.item(id));
            box.done(id);
        }
        assertTrue(other.exists());
        StringBuilder n = new StringBuilder();
        for (int i = 0; i < 400; i++) n.append('é');
        assertTrue(CardInbox.item(box.file(b("x"), n + ".json", 1, 0)) != null);
        // a name of 90 Japanese letters is 270 bytes: no file can be called that
        String long1 = box.file(b("x"), n.toString().replace('é', '海') + ".png", 1, 0);
        assertTrue(long1.endsWith("海.png") && ("tries-" + long1).getBytes(StandardCharsets.UTF_8).length < 255);
    }

    @Test
    public void aFileThatClosesTheAppEachTimeIsGivenUp() throws Exception {
        File dir = tmp.newFolder("card-inbox");
        CardInbox box = new CardInbox(dir);
        box.file(b("bad"), "bad.png", 1, 0);
        try (FileOutputStream o = new FileOutputStream(new File(dir, "part-f-2-2-0-x.png"))) {
            o.write(1);
        }
        new File(dir, "part-f-2-2-0-x.png").setLastModified(1);
        // looking what is there is no try: only reading it for another import is
        for (int i = 0; i < 9; i++) assertEquals(1, box.left().size());
        for (int i = 0; i < CardInbox.TRIES; i++) for (CardInbox.Item it : box.left()) box.tried(it.id);
        assertEquals(0, box.left().size());
        assertEquals(0, dir.list().length);
    }
}
