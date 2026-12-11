package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.nio.charset.StandardCharsets;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Decision 462: the card reader tool sends only read commands, and reads the card's own figures right. */
public class UsbCardTest {
    @Test
    public void onlyReadCommandsAreAllowed() throws Exception {
        assertTrue(UsbCard.allowed(UsbCard.inquiry()));
        assertTrue(UsbCard.allowed(UsbCard.testUnitReady()));
        assertTrue(UsbCard.allowed(UsbCard.requestSense()));
        assertTrue(UsbCard.allowed(UsbCard.readCapacity()));
        assertTrue(UsbCard.allowed(UsbCard.read10(0, 1)));
        // writing, formatting, erasing, changing the card's settings, syncing, any vendor command: never
        int[] refused = { 0x2a /* WRITE(10) */, 0x0a /* WRITE(6) */, 0x8a /* WRITE(16) */, 0xaa /* WRITE(12) */, 0x04 /* FORMAT UNIT */, 0x19 /* ERASE */,
                0x15 /* MODE SELECT */, 0x55, 0x35 /* SYNCHRONIZE CACHE */, 0x42 /* UNMAP */, 0x2e /* WRITE AND VERIFY */, 0x41 /* WRITE SAME */, 0x1b /* START STOP */,
                0xc0, 0xff };
        for (int op : refused) {
            byte[] c = new byte[10];
            c[0] = (byte) op;
            assertFalse("opcode " + op, UsbCard.allowed(c));
            byte[] c6 = new byte[6];
            c6[0] = (byte) op;
            assertFalse("opcode " + op + " (6)", UsbCard.allowed(c6));
            try {
                UsbCard.cbw(1, 0, 0, c);
                fail("a wrapper was built for opcode " + op);
            } catch (IllegalArgumentException expected) {
            }
        }
        // a read command of the wrong length is not one of the commands built here
        assertFalse(UsbCard.allowed(new byte[] { 0x28, 0, 0, 0, 0, 0 }));
        assertFalse(UsbCard.allowed(new byte[0]));
        assertFalse(UsbCard.allowed(null));
    }

    @Test
    public void theWrapperAsksForDataFromTheReader() {
        byte[] w = UsbCard.cbw(7, 512, 1, UsbCard.read10(0x01020304L, 2));
        assertEquals(31, w.length);
        assertEquals(0x43425355L, UsbCard.le32(w, 0));
        assertEquals(7, UsbCard.le32(w, 4));
        assertEquals(512, UsbCard.le32(w, 8));
        assertEquals((byte) 0x80, w[12]); // from the reader to the phone
        assertEquals(1, w[13]);
        assertEquals(10, w[14]);
        assertEquals(0x28, w[15]);
        assertEquals(0x01, w[17]);
        assertEquals(0x04, w[20]);
        assertEquals(2, w[23]);
        byte[] s = new byte[13];
        UsbCard.putLe32(s, 0, 0x53425355L);
        UsbCard.putLe32(s, 4, 7);
        assertEquals(0, UsbCard.cswStatus(s, 13, 7));
        assertEquals(-1, UsbCard.cswStatus(s, 13, 8)); // another command's answer
        s[12] = 1;
        assertEquals(1, UsbCard.cswStatus(s, 13, 7));
        assertEquals(-1, UsbCard.cswStatus(s, 12, 7));
    }

    @Test
    public void readsAreBounded() {
        for (long[] bad : new long[][] { { -1, 1 }, { 0, 0 }, { 0, UsbCard.MAX_READ_SECTORS + 1 }, { 0x100000000L, 1 } }) {
            try {
                UsbCard.read10(bad[0], (int) bad[1]);
                fail("read " + bad[0] + " × " + bad[1]);
            } catch (IllegalArgumentException expected) {
            }
        }
    }

    /** A 256 GB card's exFAT boot sector as a camera formats it: 128 KB clusters, serial 45BD-0DF3. */
    static byte[] exfat() {
        byte[] s = new byte[512];
        System.arraycopy("EXFAT   ".getBytes(StandardCharsets.US_ASCII), 0, s, 3, 8);
        UsbCard.putLe32(s, 64, 32768);
        UsbCard.putLe32(s, 72, 500105216L);
        UsbCard.putLe32(s, 80, 16384);
        UsbCard.putLe32(s, 84, 15360);
        UsbCard.putLe32(s, 88, 32768);
        UsbCard.putLe32(s, 92, 1953408);
        UsbCard.putLe32(s, 96, 4);
        UsbCard.putLe32(s, 100, 0x45BD0DF3L);
        s[104] = 0;
        s[105] = 1;
        s[106] = 2; // dirty: not unmounted cleanly
        s[108] = 9;
        s[109] = 8;
        s[110] = 1;
        s[112] = 37;
        s[510] = 0x55;
        s[511] = (byte) 0xaa;
        return s;
    }

    @Test
    public void exfatsOwnFigures() throws Exception {
        JSONObject o = UsbCard.parseBoot(exfat());
        assertEquals("exFAT", o.getString("fs"));
        assertEquals(131072, o.getLong("clusterSize"));
        assertEquals(512, o.getInt("bytesPerSector"));
        assertEquals(256, o.getInt("sectorsPerCluster"));
        assertEquals("45BD-0DF3", o.getString("serial"));
        assertEquals("1.0", o.getString("revision"));
        assertTrue(o.getBoolean("dirty"));
        assertFalse(o.getBoolean("mediaFailure"));
        assertEquals(37, o.getInt("percentInUse"));
        assertEquals(1953408, o.getLong("clusters"));
        assertEquals(32768 + 2 * 256, o.getLong("rootSector"));
        // the label lives in the root folder: a volume-label entry (0x83) after the bitmap's (0x81)
        byte[] dir = new byte[512];
        dir[0] = (byte) 0x81;
        dir[32] = (byte) 0x83;
        dir[33] = 5;
        byte[] name = "SD256".getBytes(StandardCharsets.UTF_16LE);
        System.arraycopy(name, 0, dir, 34, name.length);
        assertEquals("SD256", UsbCard.exfatLabel(dir));
        assertEquals("", UsbCard.exfatLabel(new byte[512]));
    }

    @Test
    public void fat32AndTheTables() throws Exception {
        byte[] f = new byte[512];
        UsbCard.putLe32(f, 11, 512);
        f[13] = 64;
        f[14] = 32;
        f[16] = 2;
        UsbCard.putLe32(f, 32, 62333952L);
        UsbCard.putLe32(f, 36, 7600);
        UsbCard.putLe32(f, 44, 2);
        UsbCard.putLe32(f, 67, 0x1234ABCDL);
        System.arraycopy("CAMERA     ".getBytes(StandardCharsets.US_ASCII), 0, f, 71, 11);
        System.arraycopy("FAT32   ".getBytes(StandardCharsets.US_ASCII), 0, f, 82, 8);
        JSONObject o = UsbCard.parseBoot(f);
        assertEquals("FAT32", o.getString("fs"));
        assertEquals(32768, o.getLong("clusterSize"));
        assertEquals("1234-ABCD", o.getString("serial"));
        assertEquals("CAMERA", o.getString("label"));
        // an MBR with one exFAT partition at 32768
        byte[] m = new byte[512];
        m[446 + 4] = 0x07;
        UsbCard.putLe32(m, 446 + 8, 32768);
        UsbCard.putLe32(m, 446 + 12, 500105216L);
        m[510] = 0x55;
        m[511] = (byte) 0xaa;
        JSONObject t = UsbCard.parseMbr(m);
        JSONArray p = t.getJSONArray("partitions");
        assertEquals(1, p.length());
        assertEquals(32768, p.getJSONObject(0).getLong("start"));
        assertEquals("exFAT or NTFS", p.getJSONObject(0).getString("typeName"));
        // a protective MBR: the GUID table is read instead
        m[446 + 4] = (byte) 0xee;
        assertTrue(UsbCard.parseMbr(m).optBoolean("gpt"));
        // a card formatted without a table: sector 0 is the boot sector
        assertTrue(UsbCard.parseMbr(exfat()).optBoolean("whole"));
        assertTrue(UsbCard.parseMbr(new byte[512]).optBoolean("none"));
        // a GUID table's header and one entry
        byte[] h = new byte[512];
        System.arraycopy("EFI PART".getBytes(StandardCharsets.US_ASCII), 0, h, 0, 8);
        UsbCard.putLe32(h, 72, 2);
        UsbCard.putLe32(h, 80, 128);
        UsbCard.putLe32(h, 84, 128);
        long[] g = UsbCard.gptHeader(h);
        assertEquals(2, g[0]);
        assertEquals(128, g[1]);
        assertNull(UsbCard.gptHeader(new byte[512]));
        byte[] e = new byte[256];
        e[0] = 1;
        UsbCard.putLe32(e, 32, 2048);
        UsbCard.putLe32(e, 40, 4095);
        byte[] n = "data".getBytes(StandardCharsets.UTF_16LE);
        System.arraycopy(n, 0, e, 56, n.length);
        JSONArray ge = UsbCard.gptEntries(e, 128, 2);
        assertEquals(1, ge.length());
        assertEquals("data", ge.getJSONObject(0).getString("name"));
        assertEquals(2048, ge.getJSONObject(0).getLong("sectors"));
    }

    @Test
    public void sizeAndWhyNot() throws Exception {
        byte[] c = { 0x1d, (byte) 0xcf, (byte) 0xff, (byte) 0xff, 0, 0, 2, 0 };
        JSONObject o = UsbCard.parseCapacity(c);
        assertEquals(0x1dd00000L, o.getLong("sectors"));
        assertEquals(512, o.getLong("sectorSize"));
        assertEquals(0x1dd00000L * 512, o.getLong("bytes"));
        byte[] sense = new byte[18];
        sense[2] = 2;
        sense[12] = 0x3a;
        assertEquals("no card in the reader", UsbCard.senseWords(sense));
        byte[] inq = new byte[36];
        inq[1] = (byte) 0x80;
        System.arraycopy("Generic STORAGE DEVICE  1.00".getBytes(StandardCharsets.US_ASCII), 0, inq, 8, 28);
        JSONObject i = UsbCard.parseInquiry(inq);
        assertEquals("Generic", i.getString("vendor"));
        assertEquals("STORAGE DEVICE", i.getString("product"));
        assertEquals("1.00", i.getString("revision"));
        assertTrue(i.getBoolean("removable"));
    }
}
