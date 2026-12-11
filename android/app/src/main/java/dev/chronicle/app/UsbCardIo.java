package dev.chronicle.app;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Decision 462: a USB card reader on the phone, read with the USB host API – read only. Every command goes through
 * {@link #command}, which sends only what {@link UsbCard#cbw} builds: the read commands UsbCard allows, data always from
 * the reader. Taking the reader detaches Android's own driver, so the card leaves Android's storage until the reader is
 * plugged in again; the tool asks before it does that.
 */
final class UsbCardIo implements AutoCloseable {
    static final String ACTION = "dev.chronicle.app.USB_CARD_PERMISSION";
    private static final int CHUNK = 16384; // what one bulk transfer takes on older Androids

    private final UsbDeviceConnection conn;
    private final UsbInterface intf;
    private final UsbEndpoint in, out;
    private int tag = 1;

    /** The mass-storage interface that speaks SCSI over bulk-only transport (class 8, subclass 6, protocol 0x50). */
    static UsbInterface bot(UsbDevice d) {
        for (int i = 0; i < d.getInterfaceCount(); i++) {
            UsbInterface f = d.getInterface(i);
            if (f.getInterfaceClass() == UsbConstants.USB_CLASS_MASS_STORAGE && f.getInterfaceSubclass() == 6 && f.getInterfaceProtocol() == 0x50) return f;
        }
        return null;
    }

    static List<UsbDevice> readers(UsbManager um) {
        List<UsbDevice> out = new ArrayList<>();
        if (um == null) return out;
        for (UsbDevice d : um.getDeviceList().values()) if (bot(d) != null) out.add(d);
        return out;
    }

    /** What Android says of a reader without opening it (no serial number: that needs it opened, and is not needed). */
    static JSONObject describe(UsbManager um, UsbDevice d) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("device", d.getDeviceName());
        o.put("vendorId", String.format("%04x", d.getVendorId()));
        o.put("productId", String.format("%04x", d.getProductId()));
        try {
            if (d.getManufacturerName() != null) o.put("manufacturer", d.getManufacturerName());
            if (d.getProductName() != null) o.put("product", d.getProductName());
        } catch (SecurityException ignored) {
        }
        o.put("allowed", um.hasPermission(d));
        return o;
    }

    /** Android's own question, "Allow Chronicle to access …?" – the first time only. Waits up to a minute. */
    static boolean permission(Context ctx, UsbManager um, UsbDevice d) throws InterruptedException {
        if (um.hasPermission(d)) return true;
        final CountDownLatch done = new CountDownLatch(1);
        final AtomicBoolean granted = new AtomicBoolean(false);
        BroadcastReceiver r = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                if (!ACTION.equals(i.getAction())) return;
                granted.set(i.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false));
                done.countDown();
            }
        };
        ContextCompat.registerReceiver(ctx, r, new IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED);
        try {
            Intent it = new Intent(ACTION).setPackage(ctx.getPackageName());
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 0x5bc, it, Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            um.requestPermission(d, pi);
            done.await(60, TimeUnit.SECONDS);
        } finally {
            try {
                ctx.unregisterReceiver(r);
            } catch (Exception ignored) {
            }
        }
        return granted.get() || um.hasPermission(d);
    }

    UsbCardIo(UsbManager um, UsbDevice d) throws IOException {
        intf = bot(d);
        if (intf == null) throw new IOException("this USB device is not a card reader or USB drive Chronicle can read");
        UsbEndpoint i = null, o = null;
        for (int k = 0; k < intf.getEndpointCount(); k++) {
            UsbEndpoint e = intf.getEndpoint(k);
            if (e.getType() != UsbConstants.USB_ENDPOINT_XFER_BULK) continue;
            if (e.getDirection() == UsbConstants.USB_DIR_IN) i = e;
            else o = e;
        }
        if (i == null || o == null) throw new IOException("the reader has no bulk endpoints");
        in = i;
        out = o;
        conn = um.openDevice(d);
        if (conn == null) throw new IOException("Android did not open the reader");
        // force: Android's own driver lets go of it, and the card leaves Android's storage until it is plugged in again
        if (!conn.claimInterface(intf, true)) {
            conn.close();
            throw new IOException("Android did not let go of the reader");
        }
    }

    /** The highest logical unit (a reader with two slots has two), from the class request GET MAX LUN; 0 if it has none. */
    int maxLun() {
        byte[] b = new byte[1];
        int n = conn.controlTransfer(0xa1, 0xfe, 0, intf.getId(), b, 1, 1000);
        return n == 1 ? Math.min(b[0] & 0xff, 7) : 0;
    }

    /** A SCSI failure, with what the reader said in REQUEST SENSE. */
    static final class Failed extends IOException {
        Failed(String m) {
            super(m);
        }
    }

    /** One read command; its data (at most length bytes). Failed when the reader says the command failed. */
    byte[] command(int lun, byte[] cdb, int length) throws IOException {
        final int t = tag++;
        final byte[] w = UsbCard.cbw(t, length, lun, cdb); // refuses anything but the read commands
        if (conn.bulkTransfer(out, w, w.length, 5000) != w.length) throw new IOException("the reader did not take the command");
        byte[] data = new byte[length];
        int got = 0;
        boolean stalled = false;
        while (got < length) {
            int want = Math.min(CHUNK, length - got);
            int n;
            if (Build.VERSION.SDK_INT >= 28) n = conn.bulkTransfer(in, data, got, want, 15000);
            else {
                byte[] tmp = new byte[want];
                n = conn.bulkTransfer(in, tmp, want, 15000);
                if (n > 0) System.arraycopy(tmp, 0, data, got, n);
            }
            if (n < 0) {
                stalled = true;
                break;
            }
            got += n;
            if (n < want) break;
        }
        if (stalled) clearHalt(in);
        byte[] s = new byte[13];
        int n = conn.bulkTransfer(in, s, 13, 5000);
        if (n < 0) {
            clearHalt(in);
            n = conn.bulkTransfer(in, s, 13, 5000);
        }
        int status = UsbCard.cswStatus(s, n, t);
        if (status == 0) return Arrays.copyOf(data, got);
        if (status == 1) throw new Failed("the command failed");
        throw new IOException(status == 2 ? "the reader lost track of the command (phase error)" : "the reader's answer made no sense");
    }

    private void clearHalt(UsbEndpoint e) {
        conn.controlTransfer(0x02, 0x01, 0, e.getAddress(), null, 0, 1000); // CLEAR_FEATURE(ENDPOINT_HALT)
    }

    /** Why the last command failed, in words. */
    String sense(int lun) {
        try {
            return UsbCard.senseWords(command(lun, UsbCard.requestSense(), 18));
        } catch (IOException e) {
            return "";
        }
    }

    /** "" when a card is in and ready, else why not (a fresh card is asked a few times). */
    String ready(int lun) {
        String why = "";
        for (int k = 0; k < 6; k++) {
            try {
                command(lun, UsbCard.testUnitReady(), 0);
                return "";
            } catch (Failed f) {
                why = sense(lun);
                if (why.equals("no card in the reader")) return why;
            } catch (IOException e) {
                return e.getMessage();
            }
            try {
                Thread.sleep(300);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return "stopped";
            }
        }
        return why.isEmpty() ? "the card did not get ready" : why;
    }

    byte[] read(int lun, long lba, int count, int sectorSize) throws IOException {
        try {
            return command(lun, UsbCard.read10(lba, count), count * sectorSize);
        } catch (Failed f) {
            String why = sense(lun);
            throw new IOException("sector " + lba + " could not be read" + (why.isEmpty() ? "" : ": " + why));
        }
    }

    /** Everything the reader and the card say about themselves, slot by slot: make, size, partitions, file systems. */
    JSONObject inspect() throws IOException, JSONException {
        JSONObject r = new JSONObject();
        JSONArray slots = new JSONArray();
        int luns = maxLun();
        for (int lun = 0; lun <= luns; lun++) {
            JSONObject slot = new JSONObject();
            slot.put("lun", lun);
            try {
                slot.put("inquiry", UsbCard.parseInquiry(command(lun, UsbCard.inquiry(), 36)));
            } catch (Failed f) {
                slot.put("inquiry", new JSONObject());
            }
            String why = ready(lun);
            if (!why.isEmpty()) {
                slot.put("card", false);
                slot.put("why", why);
                slots.put(slot);
                continue;
            }
            slot.put("card", true);
            JSONObject cap;
            try {
                cap = UsbCard.parseCapacity(command(lun, UsbCard.readCapacity(), 8));
            } catch (Failed f) {
                slot.put("why", "its size could not be read: " + sense(lun));
                slots.put(slot);
                continue;
            }
            slot.put("capacity", cap);
            int ss = (int) cap.optLong("sectorSize", 512);
            if (ss < 512 || ss > 4096) ss = 512;
            byte[] s0 = read(lun, 0, 1, ss);
            JSONObject table = UsbCard.parseMbr(s0);
            JSONArray parts = table.getJSONArray("partitions");
            if (table.optBoolean("gpt")) {
                long[] h = UsbCard.gptHeader(read(lun, 1, 1, ss));
                if (h != null) {
                    int n = (int) Math.min(h[1], 128), size = (int) h[2];
                    int secs = (int) Math.min(UsbCard.MAX_READ_SECTORS, ((long) n * size + ss - 1) / ss);
                    parts = UsbCard.gptEntries(read(lun, h[0], Math.max(1, secs), ss), size, n);
                    table.put("partitions", parts);
                }
            }
            if (table.optBoolean("whole")) {
                JSONObject p = new JSONObject();
                p.put("index", 0);
                p.put("start", 0);
                p.put("sectors", cap.optLong("sectors", 0));
                parts.put(p);
            }
            for (int i = 0; i < parts.length(); i++) {
                JSONObject p = parts.getJSONObject(i);
                long start = p.optLong("start", 0);
                try {
                    JSONObject fs = UsbCard.parseBoot(start == 0 ? s0 : read(lun, start, 1, ss));
                    if ("exFAT".equals(fs.optString("fs")) && fs.has("rootSector")) {
                        int spc = fs.optInt("sectorsPerCluster", 1);
                        String label = UsbCard.exfatLabel(read(lun, start + fs.optLong("rootSector", 0), Math.max(1, Math.min(spc, 16)), ss));
                        if (!label.isEmpty()) fs.put("label", label);
                    }
                    p.put("fileSystem", fs);
                } catch (IOException e) {
                    p.put("fileSystem", new JSONObject().put("error", e.getMessage()));
                }
            }
            slot.put("table", table);
            slots.put(slot);
        }
        r.put("slots", slots);
        return r;
    }

    @Override
    public void close() {
        try {
            conn.releaseInterface(intf);
        } catch (Exception ignored) {
        }
        conn.close();
    }
}
