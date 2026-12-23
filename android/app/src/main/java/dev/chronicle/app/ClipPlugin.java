package dev.chronicle.app;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.net.Uri;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import androidx.core.content.FileProvider;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

/** Pictures on the phone's clipboard (copied from Photos, Gboard's clipboard, a browser, a screenshot preview…). */
@CapacitorPlugin(name = "Clip")
public class ClipPlugin extends Plugin {
    /** A copied picture in the share folder; ModelStorePlugin keeps those for a day. */
    static final String COPIED = "clip-";

    private ClipboardManager cm() {
        return (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
    }

    @PluginMethod
    public void hasImage(PluginCall call) {
        JSObject r = new JSObject();
        boolean has = false;
        long stamp = 0;
        try {
            ClipboardManager m = cm();
            if (m != null && m.hasPrimaryClip()) {
                ClipDescription d = m.getPrimaryClipDescription();
                if (d != null) {
                    for (int i = 0; i < d.getMimeTypeCount(); i++) if (d.getMimeType(i).startsWith("image/")) has = true;
                    if (android.os.Build.VERSION.SDK_INT >= 26) stamp = d.getTimestamp();
                }
            }
        } catch (Exception ignored) {
        }
        r.put("has", has);
        r.put("stamp", stamp);
        call.resolve(r);
    }

    @PluginMethod
    public void readImages(PluginCall call) {
        new Thread(() -> {
            JSArray out = new JSArray();
            try {
                ClipData clip = cm().getPrimaryClip();
                if (clip != null) {
                    for (int i = 0; i < clip.getItemCount() && out.length() < 4; i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u == null) continue;
                        String mime = getContext().getContentResolver().getType(u);
                        if (mime == null || !mime.startsWith("image/")) continue;
                        if (!ShareTargetPlugin.foreignContent(getContext(), u) && !ownCopy(u)) continue;
                        try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
                            ByteArrayOutputStream bo = new ByteArrayOutputStream();
                            byte[] buf = new byte[65536];
                            int n;
                            while ((n = in.read(buf)) > 0) {
                                bo.write(buf, 0, n);
                                if (bo.size() > 15 * 1024 * 1024) throw new Exception("too big");
                            }
                            JSObject o = new JSObject();
                            o.put("mime", mime);
                            o.put("base64", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));
                            out.put(o);
                        } catch (Exception ignored) {
                        }
                    }
                }
            } catch (Exception e) {
                call.reject("Couldn't read the clipboard: " + e.getMessage());
                return;
            }
            JSObject r = new JSObject();
            r.put("images", out);
            call.resolve(r);
        }).start();
    }

    /** The file name a copied picture gets: letters, digits, dots, dashes and underscores, a picture's ending. */
    static String copyName(String name) {
        String n = name == null ? "" : name.replaceAll(".*/", "").replaceAll("[^A-Za-z0-9._-]", "_");
        if (!n.matches("(?i).+\\.(png|jpe?g|gif|webp)")) n = "picture.png";
        if (n.length() > 80) n = n.substring(n.length() - 80);
        return COPIED + n;
    }

    /** A picture this app put on the clipboard (copyImage): its own share folder, so it may be pasted back in. */
    private boolean ownCopy(Uri u) {
        return u != null && "content".equals(u.getScheme()) && (getContext().getPackageName() + ".fileprovider").equals(u.getAuthority())
                && u.getPath() != null && u.getPath().startsWith("/share/" + COPIED) && !u.getPath().contains("..");
    }

    /**
     * Put a picture on the clipboard (decision 364): written to the share folder (the only place, with the updater's,
     * the app hands files out from) and given to the clipboard as a content link, which Android lets the pasting app
     * read. The last copy replaces the one before.
     */
    @PluginMethod
    public void copyImage(PluginCall call) {
        String b64 = call.getString("base64", "");
        String name = copyName(call.getString("name", "picture.png"));
        new Thread(() -> {
            try {
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                if (bytes.length == 0) throw new Exception("no picture");
                File dir = new File(getContext().getCacheDir(), "share");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("no room to keep it");
                File[] old = dir.listFiles((d, n) -> n.startsWith(COPIED));
                if (old != null) for (File f : old) f.delete();
                File out = new File(dir, name);
                try (FileOutputStream fo = new FileOutputStream(out)) {
                    fo.write(bytes);
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
                ClipData clip = ClipData.newUri(getContext().getContentResolver(), "Picture", uri);
                getActivity().runOnUiThread(() -> {
                    try {
                        cm().setPrimaryClip(clip);
                        call.resolve();
                    } catch (Exception e) {
                        call.reject(e.getMessage() == null ? "the clipboard refused it" : e.getMessage());
                    }
                });
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "could not copy it" : e.getMessage());
            }
        }).start();
    }
}
