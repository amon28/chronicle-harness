package dev.chronicle.app;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Decision 746: one tap in a character site's screen is one card. A tap can bring the same card in several ways: the
 * page fetches the card picture (caught in shouldInterceptRequest), it makes a file of it and saves that (blob:, the
 * DownloadListener), or the button is a plain link (shouldOverrideUrlLoading). This keeps count of what is on its way
 * and of what came; no Android types, so it is tested as it is. A card that differs in one byte of its text goes on to
 * the page, which compares the cards themselves (samecard.js).
 */
final class CardTaps {
    static final long ARMED_MS = 6000;
    /** A tap with TalkBack has no touch: after this long, the same card is a new wish. */
    static final long SAME_MS = 15000;

    /** A download failed: another way asked for the same file meanwhile, so try again; the card is there by another way, say nothing; or say it. */
    enum Next { AGAIN, QUIET, SAY }

    private static final class Arm {
        final long at;
        final String who; // the character of the page it was tapped on, "" in a list
        String key; // the picture that took it
        Arm(long at, String who) {
            this.at = at;
            this.who = who;
        }
    }

    private static final class Way {
        int tap;
        long at;
        boolean running = true, asked;
    }

    /** The page can take this long to bring the file of a tap. Later, it is no longer said to be that tap's. */
    static final long WISH_MS = 600000;

    private final List<Arm> arms = new ArrayList<>();
    private final List<Arm> wishes = new ArrayList<>(); // the taps on Download, the newest last: arms go after 6 s, a slow file still belongs to its tap
    private final Map<String, Way> ways = new HashMap<>();
    private final Map<String, Way> came = new HashMap<>();
    private int tap = 0;
    private int lastCame = -1; // the tap of the last file the page itself gave (a download of its own address says nothing about another one)
    private String lastPage = "";
    private long lastPageAt = 0;

    /** A finger left the page: what starts from now on belongs to a new tap. */
    synchronized void tapped() {
        tap++;
    }

    /** A Download / PNG button was tapped on this page. One tap, one picture. */
    synchronized void armed(String page, long now) {
        Arm a = new Arm(now, whosePage(page));
        arms.add(a);
        wishes.add(a);
        if (wishes.size() > 50) wishes.remove(0);
    }

    /**
     * When the button was tapped that brought this file: the newest tap on this character's page, else the newest tap; 0 when
     * there was none (the page began by itself, or a site whose buttons are not known). who: "ana/avery-1", or "".
     */
    synchronized long tapOf(String who, long now) {
        long any = 0;
        for (int i = wishes.size() - 1; i >= 0; i--) {
            Arm a = wishes.get(i);
            if (now - a.at > WISH_MS || a.at > now) continue;
            if (!who.isEmpty() && a.who.equals(who)) return a.at;
            if (any == 0) any = a.at;
        }
        return any;
    }

    /** The page itself asks for a card picture. Is it the one that was tapped, and not on its way already? Then download it. */
    synchronized boolean asked(String url, long now) {
        for (Iterator<Arm> i = arms.iterator(); i.hasNext();) if (now - i.next().at >= ARMED_MS) i.remove();
        String key = key(url), who = whosePicture(url);
        boolean had = false;
        for (Arm a : arms) if (key.equals(a.key)) had = true;
        Arm free = null;
        for (Arm a : arms)
            if (a.key == null && (a.who.isEmpty() || who.isEmpty() || a.who.equals(who))) {
                free = a;
                break;
            }
        if (free != null) free.key = key; // (a double tap: the second one is for the same picture, not for the next one the page loads)
        if (had) {
            Way w = ways.get(key);
            if (w != null && w.running) w.asked = true;
            return false;
        }
        return free != null && start(url, now);
    }

    /** Something wants to download this address. false: it is on its way, or this very tap has brought it. */
    synchronized boolean start(String url, long now) {
        String key = key(url);
        Way w = ways.get(key);
        if (w != null && w.running) {
            w.asked = true;
            return false;
        }
        if (w != null && w.tap == tap && now - w.at < SAME_MS) return false;
        w = new Way();
        w.tap = tap;
        w.at = now;
        ways.put(key, w);
        return true;
    }

    synchronized void done(String url, long now) {
        Way w = ways.get(key(url));
        if (w == null) return;
        w.running = false;
        w.at = now;
    }

    synchronized Next failed(String url) {
        String key = key(url);
        Way w = ways.remove(key);
        for (Arm a : arms) if (key.equals(a.key)) a.key = null; // the page may ask again
        if (w == null) return Next.SAY;
        if (w.asked) return Next.AGAIN;
        return lastCame >= w.tap ? Next.QUIET : Next.SAY;
    }

    /** A file is here, by whichever way. false: this tap has brought this very card already. */
    synchronized boolean fresh(byte[] bytes, long now, boolean fromPage) {
        String print = print(bytes);
        Way w = came.get(print);
        if (w != null && w.tap == tap && now - w.at < SAME_MS) return false;
        w = new Way();
        w.tap = tap;
        w.at = now;
        came.put(print, w);
        if (fromPage) lastCame = tap;
        return true;
    }

    /** "Import this page": a double tap is one. */
    synchronized boolean page(String url, long now) {
        if (url.equals(lastPage) && now - lastPageAt < 3000) return false;
        lastPage = url;
        lastPageAt = now;
        return true;
    }

    // ---------- names ----------
    private static final Pattern PAGE = Pattern.compile("^https?://[^/]+/characters/([^/?#]+/[^/?#]+)");
    private static final Pattern PICTURE = Pattern.compile("^https?://[^/]+/(?:[^?#]*/)?([^/?#]+/[^/?#]+)/chara_card[^/?#]*\\.png", Pattern.CASE_INSENSITIVE);

    private static String found(Pattern p, String url) {
        Matcher m = p.matcher(url == null ? "" : url);
        if (!m.find()) return "";
        String s = m.group(1);
        try {
            s = java.net.URLDecoder.decode(s.replace("+", "%2B"), "UTF-8");
        } catch (Exception ignored) {
        }
        return s.toLowerCase(Locale.ROOT);
    }

    static String whosePage(String url) {
        return found(PAGE, url);
    }

    static String whosePicture(String url) {
        return found(PICTURE, url);
    }

    /** One file: a card picture is the same with another "?nocache=…" behind it. */
    static String key(String url) {
        String u = url == null ? "" : url;
        int h = u.indexOf('#');
        if (h >= 0) u = u.substring(0, h);
        int q = u.indexOf('?');
        return q >= 0 && !whosePicture(u).isEmpty() ? u.substring(0, q) : u;
    }

    /** What a file says, as a hash: of a PNG the card inside it (the picture around it may be packed anew), else all of it. */
    static String print(byte[] b) {
        try {
            MessageDigest d = MessageDigest.getInstance("SHA-256");
            if (!cardText(b, d)) d.update(b);
            StringBuilder s = new StringBuilder();
            for (byte x : d.digest()) s.append(String.format(Locale.ROOT, "%02x", x));
            return s.toString();
        } catch (Exception e) {
            return "len" + b.length + ":" + java.util.Arrays.hashCode(b);
        }
    }

    private static final Pattern FULL_PATH = Pattern.compile("\"full_path\"\\s*:\\s*\"([^\"]{3,300})\"");

    /** Whose card a file says it is ("ana/avery-1"), or "": Chub writes its page into it. */
    static String whoseCard(byte[] b) {
        try {
            String s = b.length > 0 && b[0] == '{' ? new String(b, StandardCharsets.UTF_8) : "";
            for (String t : texts(b)) s += new String(Base64.getMimeDecoder().decode(t.substring(t.lastIndexOf(0) + 1)), StandardCharsets.UTF_8);
            Matcher m = FULL_PATH.matcher(s);
            return m.find() ? m.group(1).replace("\\/", "/").toLowerCase(Locale.ROOT) : "";
        } catch (Exception e) {
            return "";
        }
    }

    private static boolean cardText(byte[] b, MessageDigest d) {
        List<String> all = texts(b);
        for (String t : all) d.update(t.getBytes(StandardCharsets.ISO_8859_1));
        return !all.isEmpty();
    }

    /** The card's texts in a PNG, as they stand there: "chara" or "ccv3", a zero, the card in base64. */
    private static List<String> texts(byte[] b) {
        List<String> out = new ArrayList<>();
        if (b.length < 8 || (b[0] & 0xff) != 0x89 || b[1] != 'P' || b[2] != 'N' || b[3] != 'G') return out;
        for (long at = 8; at + 12 <= b.length;) {
            int i = (int) at;
            long len = ((b[i] & 0xffL) << 24) | ((b[i + 1] & 0xffL) << 16) | ((b[i + 2] & 0xffL) << 8) | (b[i + 3] & 0xffL);
            if (at + 12 + len > b.length) break;
            String type = new String(b, i + 4, 4, StandardCharsets.ISO_8859_1);
            if (type.equals("tEXt") || type.equals("iTXt")) {
                String key = new String(b, i + 8, (int) Math.min(6, len), StandardCharsets.ISO_8859_1).toLowerCase(Locale.ROOT);
                if (key.startsWith("chara\0") || key.startsWith("ccv3\0")) out.add(new String(b, i + 8, (int) len, StandardCharsets.ISO_8859_1));
            }
            if (type.equals("IEND")) break;
            at += 12 + len;
        }
        return out;
    }
}
