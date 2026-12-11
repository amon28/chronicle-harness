package dev.chronicle.app;

import java.nio.charset.StandardCharsets;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Decision 462: a USB card reader read as raw storage – read only. What goes to the reader is built here, and only these
 * commands are ever built or sent: TEST UNIT READY and REQUEST SENSE (is a card in, why a command failed), INQUIRY (its
 * make and model), READ CAPACITY (how big), READ(10) (sectors). Every one moves data from the reader to the phone; no
 * command that writes, formats, erases or changes the card exists here, and {@link #allowed} refuses anything else
 * before it is sent. The rest reads what came back: the partition table and the file system's own boot sector.
 * No Android classes, so UsbCardTest checks all of it off the phone.
 */
final class UsbCard {
    private UsbCard() {}

    static final int TEST_UNIT_READY = 0x00, REQUEST_SENSE = 0x03, INQUIRY = 0x12, READ_CAPACITY_10 = 0x25, READ_10 = 0x28;
    /** The most sectors one read asks for (64 KB of 512-byte sectors). */
    static final int MAX_READ_SECTORS = 128;

    /** Only the read commands above, each with the length it is built with. */
    static boolean allowed(byte[] cdb) {
        if (cdb == null || cdb.length == 0) return false;
        switch (cdb[0] & 0xff) {
            case TEST_UNIT_READY:
            case REQUEST_SENSE:
            case INQUIRY:
                return cdb.length == 6;
            case READ_CAPACITY_10:
            case READ_10:
                return cdb.length == 10;
            default:
                return false;
        }
    }

    static byte[] testUnitReady() {
        return new byte[6];
    }

    static byte[] requestSense() {
        return new byte[] { REQUEST_SENSE, 0, 0, 0, 18, 0 };
    }

    static byte[] inquiry() {
        return new byte[] { INQUIRY, 0, 0, 0, 36, 0 };
    }

    static byte[] readCapacity() {
        byte[] c = new byte[10];
        c[0] = READ_CAPACITY_10;
        return c;
    }

    static byte[] read10(long lba, int count) {
        if (lba < 0 || lba > 0xffffffffL) throw new IllegalArgumentException("sector " + lba + " is past what READ(10) reaches");
        if (count < 1 || count > MAX_READ_SECTORS) throw new IllegalArgumentException("1 to " + MAX_READ_SECTORS + " sectors at a time");
        byte[] c = new byte[10];
        c[0] = READ_10;
        c[2] = (byte) (lba >>> 24);
        c[3] = (byte) (lba >>> 16);
        c[4] = (byte) (lba >>> 8);
        c[5] = (byte) lba;
        c[7] = (byte) (count >>> 8);
        c[8] = (byte) count;
        return c;
    }

    /**
     * The bulk-only transport's command block wrapper (31 bytes) for one of the commands above, data always from the
     * reader to the phone. Anything {@link #allowed} refuses is refused here too, so nothing else can be sent.
     */
    static byte[] cbw(int tag, int dataLength, int lun, byte[] cdb) {
        if (!allowed(cdb)) throw new IllegalArgumentException("not a read command – refused");
        byte[] w = new byte[31];
        putLe32(w, 0, 0x43425355); // "USBC"
        putLe32(w, 4, tag);
        putLe32(w, 8, dataLength);
        w[12] = (byte) 0x80; // from the reader
        w[13] = (byte) (lun & 0x0f);
        w[14] = (byte) cdb.length;
        System.arraycopy(cdb, 0, w, 15, cdb.length);
        return w;
    }

    /** The command status wrapper's status (0 passed, 1 failed, 2 phase error), or -1 when it is not one for this tag. */
    static int cswStatus(byte[] s, int n, int tag) {
        if (s == null || n < 13 || le32(s, 0) != 0x53425355 || le32(s, 4) != tag) return -1; // "USBS"
        return s[12] & 0xff;
    }

    // ---------- what came back ----------

    static JSONObject parseInquiry(byte[] d) throws JSONException {
        JSONObject o = new JSONObject();
        if (d == null || d.length < 36) return o;
        o.put("vendor", ascii(d, 8, 8));
        o.put("product", ascii(d, 16, 16));
        o.put("revision", ascii(d, 32, 4));
        o.put("removable", (d[1] & 0x80) != 0);
        return o;
    }

    /** { sectors, sectorSize, bytes } from READ CAPACITY(10); sectors is -1 past 2 TB (the reply's all-ones). */
    static JSONObject parseCapacity(byte[] d) throws JSONException {
        JSONObject o = new JSONObject();
        if (d == null || d.length < 8) return o;
        long last = be32(d, 0);
        long size = be32(d, 4);
        o.put("sectorSize", size);
        if (last == 0xffffffffL) {
            o.put("sectors", -1);
            return o;
        }
        o.put("sectors", last + 1);
        o.put("bytes", (last + 1) * size);
        return o;
    }

    /** The sense key and codes of REQUEST SENSE, in words where it is a common one ("no card in the reader"). */
    static String senseWords(byte[] d) {
        if (d == null || d.length < 14) return "";
        int key = d[2] & 0x0f, asc = d[12] & 0xff, ascq = d[13] & 0xff;
        if (key == 2 && asc == 0x3a) return "no card in the reader";
        if (key == 2 && asc == 0x04) return "the card is not ready yet";
        if (key == 6 && asc == 0x28) return "the card was just put in";
        if (key == 3) return "the card could not be read there (medium error " + hex2(asc) + "/" + hex2(ascq) + ")";
        if (key == 5) return "the reader did not take the command (" + hex2(asc) + "/" + hex2(ascq) + ")";
        return "sense key " + key + ", " + hex2(asc) + "/" + hex2(ascq);
    }

    /** Which file system a boot sector is, or "" when it is none of the ones read here. */
    static String fsOf(byte[] s) {
        if (s == null || s.length < 512) return "";
        if (ascii(s, 3, 8).equals("EXFAT")) return "exFAT";
        if (ascii(s, 3, 8).equals("NTFS")) return "NTFS";
        if (ascii(s, 82, 8).equals("FAT32")) return "FAT32";
        if (ascii(s, 54, 8).startsWith("FAT1")) return ascii(s, 54, 8);
        return "";
    }

    /**
     * A boot sector's own figures: the cluster size, the volume serial (as Android names the card's folder,
     * "45BD-0DF3"), the label where the boot sector holds it, and the layout. exFAT keeps its label in the root
     * folder: rootSector says where (from the volume's start), for {@link #exfatLabel}.
     */
    static JSONObject parseBoot(byte[] s) throws JSONException {
        JSONObject o = new JSONObject();
        String fs = fsOf(s);
        o.put("fs", fs);
        if (fs.isEmpty()) return o;
        if (fs.equals("exFAT")) {
            int bps = 1 << (s[108] & 0xff), spc = 1 << (s[109] & 0xff);
            long heap = le32(s, 88), root = le32(s, 96);
            o.put("bytesPerSector", bps);
            o.put("sectorsPerCluster", spc);
            o.put("clusterSize", (long) bps * spc);
            o.put("partitionOffset", le64(s, 64));
            o.put("volumeSectors", le64(s, 72));
            o.put("fatOffset", le32(s, 80));
            o.put("fatSectors", le32(s, 84));
            o.put("clusterHeapOffset", heap);
            o.put("clusters", le32(s, 92));
            o.put("rootCluster", root);
            o.put("serial", serial(le32(s, 100)));
            o.put("revision", (s[105] & 0xff) + "." + (s[104] & 0xff));
            int flags = le16(s, 106);
            o.put("dirty", (flags & 2) != 0);
            o.put("mediaFailure", (flags & 4) != 0);
            o.put("fats", s[110] & 0xff);
            int pct = s[112] & 0xff;
            if (pct <= 100) o.put("percentInUse", pct);
            o.put("rootSector", heap + (root - 2) * spc);
            return o;
        }
        int bps = le16(s, 11), spc = s[13] & 0xff;
        o.put("bytesPerSector", bps);
        if (fs.equals("NTFS")) {
            // a value over 0x80 is a power of two below one sector per cluster's bytes: 2^(256 - value) bytes
            long cluster = spc > 0x80 ? 1L << (256 - spc) : (long) bps * spc;
            o.put("clusterSize", cluster);
            o.put("volumeSectors", le64(s, 40));
            o.put("serial", String.format("%016X", le64(s, 72)));
            return o;
        }
        o.put("sectorsPerCluster", spc);
        o.put("clusterSize", (long) bps * spc);
        o.put("reservedSectors", le16(s, 14));
        o.put("fats", s[16] & 0xff);
        long total = le16(s, 19);
        if (total == 0) total = le32(s, 32);
        o.put("volumeSectors", total);
        boolean f32 = fs.equals("FAT32");
        o.put("fatSectors", f32 ? le32(s, 36) : le16(s, 22));
        if (f32) o.put("rootCluster", le32(s, 44));
        o.put("serial", serial(le32(s, f32 ? 67 : 39)));
        String label = ascii(s, f32 ? 71 : 43, 11);
        if (!label.isEmpty() && !label.equals("NO NAME")) o.put("label", label);
        return o;
    }

    /** An exFAT volume's label from its root folder's first sectors ("" when it has none). */
    static String exfatLabel(byte[] dir) {
        if (dir == null) return "";
        for (int at = 0; at + 32 <= dir.length; at += 32) {
            int type = dir[at] & 0xff;
            if (type == 0) break; // the end of the folder
            if (type != 0x83) continue;
            int n = Math.min(11, dir[at + 1] & 0xff);
            return new String(dir, at + 2, n * 2, StandardCharsets.UTF_16LE);
        }
        return "";
    }

    /**
     * The partitions sector 0 lists: an MBR's four entries ({ index, type, typeName, start, sectors }), or
     * { gpt: true } when it is the protective MBR of a GUID table, or { whole: true } when sector 0 is itself a boot
     * sector (a card formatted without a table).
     */
    static JSONObject parseMbr(byte[] s) throws JSONException {
        JSONObject o = new JSONObject();
        JSONArray parts = new JSONArray();
        o.put("partitions", parts);
        if (s == null || s.length < 512) return o;
        if (!fsOf(s).isEmpty()) {
            o.put("whole", true);
            return o;
        }
        if ((s[510] & 0xff) != 0x55 || (s[511] & 0xff) != 0xaa) {
            o.put("none", true);
            return o;
        }
        for (int i = 0; i < 4; i++) {
            int at = 446 + 16 * i, type = s[at + 4] & 0xff;
            long start = le32(s, at + 8), n = le32(s, at + 12);
            if (type == 0 || n == 0) continue;
            if (type == 0xee) {
                o.put("gpt", true);
                return o;
            }
            JSONObject p = new JSONObject();
            p.put("index", i + 1);
            p.put("type", type);
            p.put("typeName", mbrType(type));
            p.put("start", start);
            p.put("sectors", n);
            p.put("active", (s[at] & 0x80) != 0);
            parts.put(p);
        }
        return o;
    }

    /** A GUID table's header (LBA 1): where its entries are, how many and how long, or null when it is not one. */
    static long[] gptHeader(byte[] s) {
        if (s == null || s.length < 92 || !ascii(s, 0, 8).equals("EFI PART")) return null;
        return new long[] { le64(s, 72), le32(s, 80), le32(s, 84) };
    }

    /** GUID table entries in these bytes: { index, name, start, sectors, typeGuid }. */
    static JSONArray gptEntries(byte[] s, int entrySize, int count) throws JSONException {
        JSONArray out = new JSONArray();
        if (s == null || entrySize < 128) return out;
        for (int i = 0; i < count && (i + 1) * entrySize <= s.length; i++) {
            int at = i * entrySize;
            boolean empty = true;
            for (int k = 0; k < 16; k++) if (s[at + k] != 0) empty = false;
            if (empty) continue;
            long first = le64(s, at + 32), last = le64(s, at + 40);
            JSONObject p = new JSONObject();
            p.put("index", i + 1);
            String name = new String(s, at + 56, 72, StandardCharsets.UTF_16LE);
            int z = name.indexOf('\0');
            p.put("name", z >= 0 ? name.substring(0, z) : name);
            p.put("start", first);
            p.put("sectors", last - first + 1);
            p.put("typeGuid", guid(s, at));
            out.put(p);
        }
        return out;
    }

    static String mbrType(int t) {
        switch (t) {
            case 0x07: return "exFAT or NTFS";
            case 0x0b: return "FAT32";
            case 0x0c: return "FAT32 (LBA)";
            case 0x01: return "FAT12";
            case 0x04: case 0x06: case 0x0e: return "FAT16";
            case 0x83: return "Linux";
            case 0x82: return "Linux swap";
            case 0x05: case 0x0f: return "extended";
            default: return "type " + hex2(t);
        }
    }

    // ---------- bytes ----------

    static String serial(long v) {
        return String.format("%04X-%04X", (v >>> 16) & 0xffff, v & 0xffff);
    }

    static String guid(byte[] s, int at) {
        return String.format("%08X-%04X-%04X-%02X%02X-%02X%02X%02X%02X%02X%02X", le32(s, at), le16(s, at + 4), le16(s, at + 6), s[at + 8], s[at + 9], s[at + 10], s[at + 11], s[at + 12], s[at + 13], s[at + 14], s[at + 15]);
    }

    static String ascii(byte[] s, int at, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = at; i < at + n && i < s.length; i++) {
            int c = s[i] & 0xff;
            b.append(c >= 0x20 && c < 0x7f ? (char) c : ' ');
        }
        return b.toString().trim();
    }

    static String hex2(int v) {
        return String.format("%02X", v & 0xff);
    }

    static int le16(byte[] s, int at) {
        return (s[at] & 0xff) | (s[at + 1] & 0xff) << 8;
    }

    static long le32(byte[] s, int at) {
        return (s[at] & 0xffL) | (s[at + 1] & 0xffL) << 8 | (s[at + 2] & 0xffL) << 16 | (s[at + 3] & 0xffL) << 24;
    }

    static long le64(byte[] s, int at) {
        return le32(s, at) | le32(s, at + 4) << 32;
    }

    static long be32(byte[] s, int at) {
        return (s[at] & 0xffL) << 24 | (s[at + 1] & 0xffL) << 16 | (s[at + 2] & 0xffL) << 8 | (s[at + 3] & 0xffL);
    }

    static void putLe32(byte[] w, int at, long v) {
        w[at] = (byte) v;
        w[at + 1] = (byte) (v >>> 8);
        w[at + 2] = (byte) (v >>> 16);
        w[at + 3] = (byte) (v >>> 24);
    }
}
