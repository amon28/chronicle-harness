package dev.chronicle.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.provider.DocumentsContract;
import android.net.Uri;
import android.util.Base64;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;

/**
 * A folder on the phone the user chose with Android's folder picker (Storage Access Framework). The grant is
 * persistent, so the app can list/read/write/delete inside that one folder – and nothing outside it.
 */
@CapacitorPlugin(name = "Folder")
public class FolderPlugin extends Plugin {

    /** Old contents of files that are being written over (SafeWrite). */
    private File oldOnes() {
        return new File(getContext().getFilesDir(), "folder-old");
    }

    @Override
    public void load() {
        long began = System.currentTimeMillis();
        SafeWrite.pageStarted();
        // the page that sent them is gone. Not closed on this thread: it draws the screen, and a connection is not closed there
        java.util.List<FileSender> gone = new java.util.ArrayList<>();
        for (String id : SENDING.keySet()) {
            FileSender s = SENDING.remove(id);
            if (s != null) gone.add(s);
        }
        for (ZipCheck c : CHECKING.values()) c.stopped = true;
        if (!gone.isEmpty()) new Thread(() -> gone.forEach(FileSender::close), "send-file").start();
        new Thread(() -> {
            BigBytes.clear(getContext());
            clearExports(began);
            SafeWrite.recover(getContext().getContentResolver(), oldOnes());
        }, "folder-old").start();
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, i, "onPicked");
    }

    @ActivityCallback
    private void onPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject()); // cancelled
            return;
        }
        Uri uri = result.getData().getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception ignored) {
        }
        DocumentFile d = DocumentFile.fromTreeUri(getContext(), uri);
        JSObject r = new JSObject();
        r.put("uri", uri.toString());
        r.put("name", d != null && d.getName() != null ? d.getName() : "folder");
        call.resolve(r);
    }

    // ---------- what is on its way out of the app ----------

    /** Exports this process is at: when only the page starts again, theirs is not taken away. */
    private static final java.util.Set<File> BUSY = java.util.concurrent.ConcurrentHashMap.newKeySet();

    /** The page puts a big file here in pieces, then saveCached saves it. In cache/share, whose old files ModelStorePlugin clears too. */
    private File toSaveDir() {
        return new File(getContext().getCacheDir(), "share/save");
    }

    /** One note for each file being made in Downloads: its address. */
    private File notesDir() {
        return new File(getContext().getFilesDir(), "downloads-begun");
    }

    private static File[] in(File dir) {
        File[] all = dir.listFiles();
        return all == null ? new File[0] : all;
    }

    /** What an app that was closed in the middle left behind, and what was shared over an hour ago. */
    private void clearExports(long began) {
        for (File note : in(notesDir())) {
            if (BUSY.contains(note)) continue;
            try { // no app shows an unfinished file, but it takes room (Android itself waits a week). Only an unfinished one: when
                // the battery ran out just after a save, a note that was deleted can be there again
                getContext().getContentResolver().delete(Uri.parse(new String(java.nio.file.Files.readAllBytes(note.toPath()))), android.provider.MediaStore.MediaColumns.IS_PENDING + "=1", null);
            } catch (Exception ignored) {
                // already gone, or the note is not whole
            }
            note.delete();
        }
        for (File f : in(toSaveDir())) if (!BUSY.contains(f) && f.lastModified() < began) f.delete();
        for (File f : in(toSaveDir().getParentFile())) if (f.isFile() && ModelStorePlugin.shareLeft(f.getName(), f.lastModified(), began)) f.delete();
    }

    /** A new file in Download/Chronicle. → its address. When it fails, or the app is closed meanwhile, nothing of it stays. */
    private Uri intoDownloads(String name, String mime, SafeWrite.Contents what) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        if (android.os.Build.VERSION.SDK_INT < 29) throw new Exception("Saving to Downloads needs Android 10 or newer");
        android.content.ContentValues v = new android.content.ContentValues();
        v.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, mime);
        v.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS + "/Chronicle");
        v.put(android.provider.MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = cr.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) throw new Exception("Android did not give a place to save it");
        File note = new File(notesDir(), java.util.UUID.randomUUID().toString());
        BUSY.add(note);
        try {
            try {
                note.getParentFile().mkdirs();
                java.nio.file.Files.write(note.toPath(), uri.toString().getBytes());
            } catch (java.io.IOException ignored) {
                // only a start after the app was closed asks for it: no reason to fail
            }
            try (OutputStream out = cr.openOutputStream(uri, "wt")) {
                if (out == null) throw new Exception("could not open the file for writing");
                what.into(out);
            }
            note.delete(); // before the file counts as finished: a start must never take a finished one away
            android.content.ContentValues done = new android.content.ContentValues();
            done.put(android.provider.MediaStore.MediaColumns.IS_PENDING, 0);
            cr.update(uri, done, null, null);
            return uri;
        } catch (Throwable e) { // also no memory left
            try {
                cr.delete(uri, null, null); // no half-written, pending entry left in Downloads
                note.delete();
            } catch (RuntimeException later) {
                e.addSuppressed(later); // Android does not answer: the next start does it
            }
            throw e;
        } finally {
            BUSY.remove(note);
        }
    }

    /** What a file in Downloads is called: Android adds " (1)" to a taken name. */
    private String nameIn(Uri uri, String name) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { android.provider.MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (RuntimeException ignored) {
            // it is saved all the same
        }
        return name;
    }

    /** All of `src`, a megabyte at a time; done[0] says how much, and so does "exportProgress" { done, total }. */
    private SafeWrite.Contents all(File src, long total, long[] done) {
        return (out) -> {
            long told = 0;
            try (InputStream in = new java.io.FileInputStream(src)) {
                byte[] buf = new byte[1 << 20];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    done[0] += n;
                    if (done[0] - told >= 8L << 20 || done[0] == total) {
                        told = done[0];
                        JSObject pr = new JSObject();
                        pr.put("done", done[0]);
                        pr.put("total", total);
                        notifyListeners("exportProgress", pr);
                    }
                }
            }
            // cut short meanwhile: the page would take it for not saved, with the old file gone
            if (done[0] < total) throw new Exception("the file became shorter while it was being saved (" + done[0] + " of " + total + " bytes)");
        };
    }

    /**
     * A file the page has put into cache/share/save in pieces (as one message a big one does not fit into the app's memory):
     * into Download/Chronicle, or with how "as" where the user says, on Android's own "save to" screen (any folder, Drive…).
     * The one in the cache is gone after it, however it ends.
     * path: in the app's cache. → as saveToDownloads; "as": { saved, name }
     */
    @PluginMethod
    public void saveCached(PluginCall call) {
        File src;
        try {
            src = toSave(call);
        } catch (Exception e) {
            call.reject("Could not save: " + SafeWrite.why(e));
            return;
        }
        BUSY.add(src);
        if ("as".equals(call.getString("how"))) {
            try {
                askWhere(call);
            } catch (RuntimeException e) { // no app on the phone answers that
                letGo(src);
                call.reject("Could not save: " + SafeWrite.why(e));
            }
            return;
        }
        new Thread(() -> {
            try {
                String name = call.getString("name", "file");
                call.resolve(downloaded(intoDownloads(name, call.getString("mime", "application/octet-stream"), all(src, wholeOf(call, src), new long[1])), name));
            } catch (Throwable e) {
                call.reject("Could not save to Downloads: " + SafeWrite.why(e));
            } finally {
                letGo(src);
            }
        }, "save-cached").start();
    }

    /** The file a saveCached call names. Nothing but a file directly in cache/share/save is ever read, or deleted after it. */
    private File toSave(PluginCall call) throws Exception {
        File f = new File(getContext().getCacheDir(), call.getString("path", "")).getCanonicalFile();
        if (!toSaveDir().getCanonicalFile().equals(f.getParentFile())) throw new Exception("not a file to be saved");
        return new File(toSaveDir(), f.getName()); // (as clearExports sees it)
    }

    /** How long it has to be: as long as the page says it made it. */
    private static long wholeOf(PluginCall call, File src) throws Exception {
        if (!src.isFile()) throw new Exception("the file is not in the app's cache any more – try again");
        long size = Args.whole(call, "size", src.length());
        if (src.length() != size) throw new Exception("only " + src.length() + " of " + size + " bytes are in the app's cache – try again");
        return size;
    }

    private static void letGo(File src) {
        src.delete();
        BUSY.remove(src);
    }

    private JSObject downloaded(Uri uri, String name) {
        JSObject r = new JSObject();
        r.put("name", nameIn(uri, name));
        r.put("folder", "Download/Chronicle");
        r.put("uri", uri.toString());
        return r;
    }

    /**
     * A file into the phone's Downloads (Download/Chronicle), where the Files app and every other app find it. Android 10+
     * needs no permission for that. → { name (as saved: Android adds " (1)" to a taken name), folder }
     */
    @PluginMethod
    public void saveToDownloads(PluginCall call) {
        String name = call.getString("name", "file");
        String mime = call.getString("mime", "application/octet-stream");
        String data = call.getString("data", "");
        if (android.os.Build.VERSION.SDK_INT < 29) {
            call.reject("Saving to Downloads needs Android 10 or newer – use Save as… instead");
            return;
        }
        try {
            call.resolve(downloaded(intoDownloads(name, mime, SafeWrite.of(Base64.decode(data, Base64.DEFAULT))), name));
        } catch (Throwable e) {
            call.reject("Could not save to Downloads: " + SafeWrite.why(e));
        }
    }

    /**
     * While that screen is open, the whole call is kept in the app's saved state, twice (Bridge.saveInstanceState), and
     * Android ends an app with about 1 MB of that. So the call never carries the file itself.
     */
    private void askWhere(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(call.getString("mime", "application/octet-stream"));
        i.putExtra(Intent.EXTRA_TITLE, call.getString("name", "file"));
        startActivityForResult(call, i, "onSaveAs");
    }

    @ActivityCallback
    private void onSaveAs(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            letGo(new File(toSaveDir(), new File(call.getString("path", "")).getName()));
            JSObject r = new JSObject();
            r.put("saved", false);
            call.resolve(r); // cancelled
            return;
        }
        Uri uri = result.getData().getData();
        new Thread(() -> copySaveAs(call, uri), "save-as").start(); // not on the screen's thread: a big file froze the app
    }

    /** From the cache to where the user said. It may be a file that was there already: that is written over as in a picked folder. */
    private void copySaveAs(PluginCall call, Uri uri) {
        ContentResolver cr = getContext().getContentResolver();
        DocumentFile d = DocumentFile.fromSingleUri(getContext(), uri);
        long old = d.length();
        boolean there = true;
        if (old <= 0) try (InputStream in = cr.openInputStream(uri)) {
            there = in == null || in.read() >= 0; // a provider that does not say how long it is
        } catch (Exception ignored) {
            // it cannot be read, so it may be an old one: not touched then (SafeWrite), and never deleted
        }
        File src = null;
        try {
            src = toSave(call);
            long size = wholeOf(call, src);
            if (there) hold(cr, uri, true);
            put(d, there, false, null, old, size, all(src, size, new long[1]));
            if (there) hold(cr, uri, false); // (after an error a later start may still need it)
            JSObject r = new JSObject();
            r.put("saved", true);
            r.put("name", d.getName() != null ? d.getName() : call.getString("name", "file"));
            call.resolve(r);
        } catch (Throwable e) {
            if (!there) d.delete(); // Android made an empty file for it
            call.reject("Could not save: " + SafeWrite.why(e));
        } finally {
            if (src != null) letGo(src);
        }
    }

    /** May the app still write there when it starts again? It must, to put the old contents back (SafeWrite.recover). */
    private static void hold(ContentResolver cr, Uri uri, boolean on) {
        int both = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        try {
            if (on) cr.takePersistableUriPermission(uri, both);
            else cr.releasePersistableUriPermission(uri, both);
        } catch (Exception ignored) {
            // an app that does not give that: the old contents only come back at once
        }
    }

    private DocumentFile root(PluginCall call) {
        String u = call.getString("uri", "");
        if (u.isEmpty()) return null;
        try {
            return DocumentFile.fromTreeUri(getContext(), Uri.parse(u));
        } catch (Exception e) {
            return null;
        }
    }

    private static String[] parts(String path) {
        if (path == null) return new String[0];
        String p = path.replace('\\', '/');
        java.util.ArrayList<String> out = new java.util.ArrayList<>();
        for (String s : p.split("/")) if (!s.isEmpty() && !s.equals(".") && !s.equals("..")) out.add(s);
        return out.toArray(new String[0]);
    }

    private DocumentFile find(DocumentFile root, String path) {
        DocumentFile cur = root;
        for (String s : parts(path)) {
            if (cur == null) return null;
            cur = child(cur, s);
        }
        return cur;
    }

    /**
     * What is called `name` in this folder, or null – with one query. findFile asks the provider for the name of every
     * file beside it, one by one: seconds in a folder with thousands of pictures (decision 606). Never on the thread the
     * native calls share.
     */
    private DocumentFile child(DocumentFile dir, String name) {
        return child(dir, name, new long[1]);
    }

    /** …and its size in size[0], as the provider says (0: unknown). */
    private DocumentFile child(DocumentFile dir, String name, long[] size) {
        try {
            Uri at = dir.getUri();
            final String[] hit = { null };
            if (children(at, DocumentsContract.getDocumentId(at), (id, n, isDir, bytes, mtime) -> {
                if (hit[0] != null || !name.equals(n)) return;
                hit[0] = id;
                size[0] = bytes;
            })) return hit[0] == null ? null : DocumentFile.fromTreeUri(getContext(), DocumentsContract.buildDocumentUriUsingTree(at, hit[0]));
        } catch (Exception ignored) {
        }
        return dir.findFile(name); // a provider that does not answer the one query
    }

    /** The file a call names; null when there is none – never thrown: on a thread of its own that closes the app. */
    private DocumentFile fileOf(PluginCall call) {
        try {
            DocumentFile root = root(call);
            DocumentFile f = root == null ? null : find(root, call.getString("path", ""));
            return f != null && f.isFile() ? f : null;
        } catch (Exception e) {
            return null;
        }
    }

    private void addEntries(DocumentFile dir, String prefix, boolean recursive, JSArray out, int[] budget) {
        DocumentFile[] kids = dir.listFiles();
        if (kids == null) return;
        for (DocumentFile k : kids) {
            if (budget[0] <= 0) return;
            String name = k.getName() == null ? "?" : k.getName();
            String rel = prefix.isEmpty() ? name : prefix + "/" + name;
            JSObject o = new JSObject();
            o.put("path", rel);
            o.put("name", name);
            o.put("isDir", k.isDirectory());
            o.put("size", k.isDirectory() ? 0 : k.length());
            o.put("mtime", k.lastModified());
            out.put(o);
            budget[0]--;
            if (recursive && k.isDirectory()) addEntries(k, rel, true, out, budget);
        }
    }

    /**
     * The real directory behind a SAF tree, when the app can read it directly. That is what lets the
     * built-in Linux bind the folder instead of copying it. Returns {} when there is no such path
     * (Android does not always expose one) - the app then mirrors the folder, hash by hash.
     */
    @PluginMethod
    public void localPath(PluginCall call) {
        new Thread(() -> {
            JSObject r = new JSObject();
            try {
                android.net.Uri uri = Uri.parse(call.getString("uri", ""));
                String docId = null;
                try {
                    docId = android.provider.DocumentsContract.getTreeDocumentId(uri);
                } catch (Exception ignored) {
                }
                String path = null;
                if (docId != null) {
                    int c = docId.indexOf(':');
                    String type = c > 0 ? docId.substring(0, c) : "";
                    String rel = c > 0 ? docId.substring(c + 1) : docId;
                    if ("primary".equals(type)) path = new File(android.os.Environment.getExternalStorageDirectory(), rel).getPath();
                    else if ("raw".equals(type)) path = rel;
                    else if (!type.isEmpty()) path = "/storage/" + type + "/" + rel;
                }
                String sub = call.getString("path", "");
                if (path != null && sub != null && !sub.isEmpty()) path = new File(path, sub).getPath();
                File f = path == null ? null : new File(path);
                if (f != null && f.isDirectory() && f.canRead() && f.list() != null && reallyReadable(call, f)) r.put("path", f.getAbsolutePath());
            } catch (Exception ignored) {
            }
            call.resolve(r);
        }).start();
    }

    /**
     * The folder as a path is only worth binding into Linux when the app can really use it there. With scoped storage
     * a shared folder can list as empty, or list files the app may not open – then the shell saw an empty /phone and
     * the assistant went hunting. Every name Android's picker sees must be in the path's listing, and the first file
     * must open.
     */
    private boolean reallyReadable(PluginCall call, File f) {
        try {
            DocumentFile dir = find(root(call), call.getString("path", ""));
            if (dir == null) return false;
            java.util.HashSet<String> here = new java.util.HashSet<>();
            String[] names = f.list();
            if (names == null) return false;
            java.util.Collections.addAll(here, names);
            DocumentFile[] kids = dir.listFiles();
            File sample = null;
            for (int i = 0; kids != null && i < kids.length && i < 200; i++) {
                String n = kids[i].getName();
                if (n == null) continue;
                if (!here.contains(n)) return false;
                if (sample == null && kids[i].isFile()) sample = new File(f, n);
            }
            if (sample != null) {
                try (InputStream in = new java.io.FileInputStream(sample)) {
                    in.read();
                }
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Only in a chat's own folder, or its copy of the phone folder. */
    static boolean copyPlace(File base, File dest) {
        for (String side : new String[] { "/phone/", "/work/" }) {
            String in = base.getPath() + side;
            if (dest.getPath().startsWith(in) && dest.getPath().indexOf('/', in.length()) > 0) return true;
        }
        return false;
    }

    static final String HALF = ".chronicle-copy"; // shellfs.js HALF: never taken for a file of the chat
    static final long LEAVE_FREE = 200L << 20; // a phone that is full to the last byte does not work well

    /** Why a file of this size is not copied; null when there is room (a size the folder does not tell is tried). */
    static String noRoom(long size, long free) {
        if (size <= 0 || free - size >= LEAVE_FREE) return null;
        return "there is not enough room on the phone: the file has " + mb(size) + ", and " + mb(Math.max(0, free)) + " are free (" + mb(LEAVE_FREE) + " are left free). Nothing was copied";
    }

    private static String mb(long n) {
        return n >= 1L << 30 ? String.format(java.util.Locale.ROOT, "%.1f GB", n / (double) (1L << 30)) : (n >> 20) + " MB";
    }

    /**
     * One file of the linked folder streamed into the shell's copy of it (files/shell/phone/<chat>/…), or into the chat's own
     * folder (files/shell/work/<chat>/…, which Claude Code, Codex and Antigravity see too: decision 734), for a file too big
     * to go through the app's memory – a video for ffmpeg. Nothing is written when there is not enough room for all of it. Written to a temporary name and then renamed, so the shell
     * never sees half a file. Progress: "copyProgress" { done, total }. → { bytes }
     */
    @PluginMethod
    public void copyIntoShell(PluginCall call) {
        new Thread(() -> {
            File tmp = null;
            try {
                DocumentFile root = root(call);
                if (root == null) throw new Exception("That folder isn't available any more – link it again");
                DocumentFile src = find(root, call.getString("path", ""));
                if (src == null || !src.isFile()) throw new Exception("No such file: " + call.getString("path", ""));
                File base = new File(getContext().getFilesDir(), "shell").getCanonicalFile();
                File dest = new File(base, call.getString("dest", "").replaceFirst("^/+", "")).getCanonicalFile();
                if (!copyPlace(base, dest)) throw new Exception("not a place for it");
                File dir = dest.getParentFile();
                if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new Exception("could not make " + dir.getName());
                // a name of this call's own: two copies at once never write the same half (review of 734)
                boolean own = dest.getName().endsWith(HALF); // the app gave one, and puts it in place itself
                if (own && !dest.createNewFile()) throw new Exception("another copy has that name");
                tmp = own ? dest : new File(dir, "." + java.util.UUID.randomUUID() + HALF);
                long total = src.length(), done = 0, told = 0;
                String full = noRoom(total, base.getUsableSpace());
                if (full != null) throw new Exception(full);
                try (InputStream in = getContext().getContentResolver().openInputStream(src.getUri()); OutputStream out = new java.io.FileOutputStream(tmp)) {
                    if (in == null) throw new Exception("could not open the file");
                    byte[] buf = new byte[1 << 20];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        if (done - told >= 8L << 20) {
                            told = done;
                            JSObject pr = new JSObject();
                            pr.put("done", done);
                            pr.put("total", total);
                            notifyListeners("copyProgress", pr);
                        }
                    }
                }
                if (total > 0 && done != total) throw new Exception("only " + done + " of " + total + " bytes could be read");
                if (!own && !tmp.renameTo(dest)) throw new Exception("could not put it in place");
                JSObject r = new JSObject();
                r.put("bytes", done);
                call.resolve(r);
            } catch (Exception e) {
                if (tmp != null) tmp.delete();
                call.reject("Could not copy it into Linux: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void list(PluginCall call) {
        DocumentFile root = root(call);
        if (root == null) {
            call.reject("That folder isn't available any more – link it again");
            return;
        }
        String path = call.getString("path", "");
        boolean recursive = Boolean.TRUE.equals(call.getBoolean("recursive", false));
        int max = call.getInt("max", 1000);
        // on a thread of its own: every plugin call of the app waits on the one plugin thread, and a big folder listed
        // there held up every other chat's file and shell calls (decision 259)
        new Thread(() -> {
            JSArray out = new JSArray();
            String prefix = String.join("/", parts(path));
            boolean fast = false;
            boolean[] partly = { false };
            try {
                Uri tree = Uri.parse(call.getString("uri", ""));
                String dirId = findDocId(tree, DocumentsContract.getTreeDocumentId(tree), path);
                if (dirId == null) {
                    call.reject("No such folder: " + path);
                    return;
                }
                fast = fastEntries(tree, dirId, prefix, recursive, out, new int[]{max}, partly);
            } catch (Exception e) {
                fast = false;
            }
            if (!fast) {
                // a provider that does not answer the one-query listing: the slower way, one entry at a time
                out = new JSArray();
                partly[0] = true; // (a folder that does not answer looks empty there)
                DocumentFile dir = find(root, path);
                if (dir == null || !dir.isDirectory()) {
                    call.reject("No such folder: " + path);
                    return;
                }
                addEntries(dir, prefix, recursive, out, new int[]{max});
            }
            JSObject r = new JSObject();
            r.put("entries", out);
            if (partly[0]) r.put("incomplete", true); // what is missing in it may still be there
            call.resolve(r);
        }).start();
    }

    // One query per folder gives every child's name, type, size and time together: DocumentFile asks the provider
    // again for each of those, per entry (five or six round trips each), and findFile lists and names all siblings for
    // every step of a path (decision 259).
    private static final String[] COLS = {
        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_MIME_TYPE,
        DocumentsContract.Document.COLUMN_SIZE,
        DocumentsContract.Document.COLUMN_LAST_MODIFIED,
    };

    private interface Child {
        void on(String id, String name, boolean dir, long size, long mtime);
    }

    private boolean children(Uri tree, String docId, Child each) {
        return children(tree, docId, each, null);
    }

    /** The children of a folder, one query. → false when the provider could not answer it. partly: set when it has more to come (a cloud's folder). */
    private boolean children(Uri tree, String docId, Child each, boolean[] partly) {
        Uri u = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        try (Cursor c = getContext().getContentResolver().query(u, COLS, null, null, null)) {
            if (c == null) return false;
            android.os.Bundle extra = c.getExtras();
            if (partly != null && extra != null && (extra.getBoolean(DocumentsContract.EXTRA_LOADING) || extra.getString(DocumentsContract.EXTRA_ERROR) != null)) partly[0] = true;
            while (c.moveToNext()) {
                boolean dir = DocumentsContract.Document.MIME_TYPE_DIR.equals(c.getString(2));
                each.on(c.getString(0), c.getString(1), dir, c.isNull(3) ? 0 : c.getLong(3), c.isNull(4) ? 0 : c.getLong(4));
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** The document id of a folder inside the tree, by its path; null when there is none. */
    private String findDocId(Uri tree, String rootId, String path) throws Exception {
        String cur = rootId;
        for (String s : parts(path)) {
            final String[] hit = { null };
            if (!children(tree, cur, (id, name, dir, size, mtime) -> {
                if (hit[0] == null && dir && s.equals(name)) hit[0] = id;
            })) throw new Exception("no listing");
            if (hit[0] == null) return null;
            cur = hit[0];
        }
        return cur;
    }

    private boolean fastEntries(Uri tree, String docId, String prefix, boolean recursive, JSArray out, int[] budget, boolean[] partly) {
        java.util.ArrayList<String[]> dirs = new java.util.ArrayList<>();
        boolean ok = children(tree, docId, (id, name, dir, size, mtime) -> {
            if (budget[0] <= 0) return;
            String n = name == null ? "?" : name;
            String rel = prefix.isEmpty() ? n : prefix + "/" + n;
            JSObject o = new JSObject();
            o.put("path", rel);
            o.put("name", n);
            o.put("isDir", dir);
            o.put("size", dir ? 0 : size);
            o.put("mtime", mtime);
            out.put(o);
            budget[0]--;
            if (recursive && dir) dirs.add(new String[] { id, rel });
        }, partly);
        if (!ok) return false;
        for (String[] d : dirs) {
            if (budget[0] <= 0) break;
            if (!fastEntries(tree, d[0], d[1], true, out, budget, partly)) return false;
        }
        return true;
    }

    @PluginMethod
    public void read(PluginCall call) {
        new Thread(() -> { // the look for it too (decision 606)
            DocumentFile f = fileOf(call);
            if (f == null) {
                call.reject("No such file: " + call.getString("path", ""));
                return;
            }
            long max = Args.whole(call, "maxBytes", 25L * 1024 * 1024); // (getLong ignores a size under 2 GB: it arrives as an Integer)
            if (f.length() > max) {
                call.reject("That file is too big (" + (f.length() / 1024 / 1024) + " MB)");
                return;
            }
            BigBytes bo = new BigBytes(getContext()); // a big file is handed over as a file path, not base64
            try (InputStream in = getContext().getContentResolver().openInputStream(f.getUri())) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                JSObject r = new JSObject();
                bo.into(r);
                r.put("size", bo.size());
                call.resolve(r);
            } catch (Exception e) {
                bo.drop();
                call.reject("Couldn't read it: " + e.getMessage());
            }
        }).start();
    }

    // ---------- a file on its way to a computer, in pieces (decision 735, src/pcsend.js) ----------

    private static final java.util.Map<String, FileSender> SENDING = new java.util.concurrent.ConcurrentHashMap<>();

    private static void stopSending(String id) {
        FileSender s = id == null ? null : SENDING.remove(id);
        if (s != null) s.close();
    }

    private interface Sending {
        void with(FileSender s, JSObject answer) throws Exception;
    }

    /** One step of a file being sent, on a thread of its own. */
    private void sending(PluginCall call, Sending step) {
        new Thread(() -> {
            try {
                FileSender s = SENDING.get(call.getString("id", ""));
                if (s == null) throw new Exception("Stopped");
                JSObject r = new JSObject();
                step.with(s, r);
                call.resolve(r);
            } catch (Throwable e) { // also no memory left
                call.reject(SafeWrite.why(e), e instanceof Metered ? "METERED" : null);
            }
        }, "send-file").start();
    }

    private static final class Metered extends Exception {
        Metered() {
            super("only mobile data, or another network that is paid by use, is there");
        }
    }

    /** Would sending now go over mobile data, or a Wi-Fi that is marked as metered? As for downloads (DownloadNet). */
    boolean metered() {
        return new DownloadNet(getContext(), (w) -> {}).look() == DownloadNet.METERED;
    }

    @PluginMethod
    public void sendNet(PluginCall call) {
        new Thread(() -> {
            JSObject r = new JSObject();
            r.put("metered", metered());
            call.resolve(r);
        }, "send-file").start();
    }

    /** A file of the linked folder, opened to be sent. → { id, size, mtime } (-1: its app does not say) */
    @PluginMethod
    public void sendOpen(PluginCall call) {
        new Thread(() -> {
            try {
                DocumentFile f = fileOf(call);
                if (f == null) throw new Exception("no such file: " + call.getString("path", ""));
                Uri uri = f.getUri();
                ContentResolver cr = getContext().getContentResolver();
                FileSender s = new FileSender(new FileSender.Source() {
                    @Override
                    public InputStream open() throws Exception {
                        return cr.openInputStream(uri);
                    }

                    @Override
                    public long[] now() {
                        long[] at = { -1, -1 };
                        try (Cursor c = cr.query(uri, new String[] { DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED }, null, null, null)) {
                            if (c != null && c.moveToFirst()) for (int i = 0; i < 2; i++) if (!c.isNull(i)) at[i] = c.getLong(i);
                        }
                        return at;
                    }
                });
                String id = java.util.UUID.randomUUID().toString();
                SENDING.put(id, s);
                JSObject r = new JSObject();
                r.put("id", id);
                r.put("size", s.size());
                call.resolve(r);
            } catch (Throwable e) {
                call.reject(SafeWrite.why(e));
            }
        }, "send-file").start();
    }

    /** { id, most } → the next piece is read and waits here: { length, sha256 }, or at the end { done, size, sha256 } of the whole file. */
    @PluginMethod
    public void sendNext(PluginCall call) {
        sending(call, (s, r) -> {
            int n = s.next((int) Args.whole(call, "most", 1L << 20));
            r.put("length", n);
            r.put("done", n == 0);
            if (n == 0) r.put("size", s.read());
            r.put("sha256", n == 0 ? s.sum() : s.pieceSum());
        });
    }

    /** { id, most } → { data: base64 }: the end of a backup zip with its list of files, '' when there is none to be had (decision 740). */
    @PluginMethod
    public void sendTail(PluginCall call) {
        sending(call, (s, r) -> r.put("data", Base64.encodeToString(s.tail((int) Args.whole(call, "most", 4L << 20)), Base64.NO_WRAP)));
    }

    /** { id, length } → { sha256 }: the next bytes are read and counted, and not sent: the computer may have them. */
    @PluginMethod
    public void sendSkim(PluginCall call) {
        sending(call, (s, r) -> r.put("sha256", s.skim(Args.whole(call, "length", 0L))));
    }

    /** { id, at, length } → { length, sha256 }: it has not: a part of what was read already waits here to be sent. */
    @PluginMethod
    public void sendAgain(PluginCall call) {
        sending(call, (s, r) -> {
            r.put("length", s.again(Args.whole(call, "at", 0L), (int) Args.whole(call, "length", 0L)));
            r.put("sha256", s.pieceSum());
        });
    }

    /** { id, from, length } → { sha256 } of that part of the piece that waits here: a slow line gets it in smaller parts. */
    @PluginMethod
    public void sendPart(PluginCall call) {
        sending(call, (s, r) -> r.put("sha256", s.partSum((int) Args.whole(call, "from", 0L), (int) Args.whole(call, "length", 0L))));
    }

    /** { id, url, headers, timeoutMs, free, from, length: a part of the piece (0: all of it) } → { status, headers, body }. free: not over mobile data – code METERED then. */
    @PluginMethod
    public void sendPost(PluginCall call) {
        sending(call, (s, r) -> {
            if (Boolean.TRUE.equals(call.getBoolean("free", false)) && metered()) throw new Metered();
            java.util.Map<String, String> headers = new java.util.HashMap<>();
            JSObject given = call.getObject("headers", new JSObject());
            for (java.util.Iterator<String> k = given.keys(); k.hasNext(); ) {
                String name = k.next();
                headers.put(name, given.getString(name));
            }
            FileSender.Answer a = s.post(call.getString("url", ""), headers, (int) Args.whole(call, "timeoutMs", 120_000L), (int) Args.whole(call, "from", 0L), (int) Args.whole(call, "length", 0L));
            JSObject h = new JSObject();
            for (java.util.Map.Entry<String, String> e : a.headers.entrySet()) h.put(e.getKey(), e.getValue());
            r.put("status", a.status);
            r.put("headers", h);
            r.put("body", a.body);
        });
    }

    /** The piece under way took too long: its connection is ended, and it can be sent again. */
    @PluginMethod
    public void sendCancel(PluginCall call) {
        FileSender s = SENDING.get(call.getString("id", ""));
        if (s != null) new Thread(s::cancel, "send-file").start(); // (closing a connection is not done on the thread the calls share)
        call.resolve();
    }

    @PluginMethod
    public void sendClose(PluginCall call) {
        String id = call.getString("id", "");
        new Thread(() -> stopSending(id), "send-file").start();
        call.resolve();
    }

    @PluginMethod
    public void write(PluginCall call) {
        DocumentFile root = root(call);
        String[] segs = parts(call.getString("path", ""));
        if (root == null || segs.length == 0) {
            call.reject("Folder or file name missing");
            return;
        }
        final byte[] bytes = Base64.decode(call.getString("base64", ""), Base64.DEFAULT);
        final boolean append = call.getBoolean("append", false); // big files arrive in pieces: the first one replaces the file, the rest are added
        // how long it is with all its pieces: said with the first one, where the page knows it
        final long whole = append ? 0 : Args.whole(call, "size", 0L);
        // only those say it at all (openPhoneWriter); what they are called, also when the folder does not answer
        final String named = call.getString("uri") + "\n" + String.join("/", segs), pieces = call.getData().has("append") ? named : null;
        new Thread(() -> {
            // one at a time from the look for it on: of two that make the same new file, the one that fails took the other's away
            synchronized (SafeWrite.lock(named)) {
                writeNow(call, root, segs, SafeWrite.of(bytes), bytes.length, append, pieces, whole);
            }
        }).start();
    }

    /**
     * As write() with append, of a new file that is made in pieces – but what comes is parts (decision 740): { b64 } are bytes from the
     * page; { at, entry, len, method, plain, crc, sha } are bytes of the file `from` in the same folder, copied here and proved
     * (OldPieces). An error with code OLD: that file is not what the page took it for; the new one is of no use then.
     */
    @PluginMethod
    public void writeParts(PluginCall call) {
        DocumentFile root = root(call);
        String[] segs = parts(call.getString("path", "")), from = parts(call.getString("from", ""));
        JSArray list = call.getArray("parts");
        if (root == null || segs.length == 0 || from.length == 0 || list == null || java.util.Arrays.equals(segs, from)) {
            call.reject("Folder or file name missing");
            return;
        }
        final boolean append = Boolean.TRUE.equals(call.getBoolean("append", false));
        final String named = call.getString("uri") + "\n" + String.join("/", segs);
        new Thread(() -> {
            synchronized (SafeWrite.lock(named)) {
                long length = 0;
                for (int i = 0; i < list.length(); i++) length += list.optJSONObject(i) == null ? 0 : list.optJSONObject(i).optLong("len");
                writeNow(call, root, segs, (out) -> {
                    DocumentFile old = find(root, String.join("/", from));
                    if (old == null || !old.isFile()) throw new OldPieces.Bad("the last backup is not there any more");
                    try (OldPieces pieces = new OldPieces(() -> getContext().getContentResolver().openInputStream(old.getUri()))) {
                        for (int i = 0; i < list.length(); i++) {
                            org.json.JSONObject o = list.getJSONObject(i);
                            if (o.has("b64")) {
                                out.write(Base64.decode(o.getString("b64"), Base64.DEFAULT));
                                continue;
                            }
                            OldPieces.Part p = new OldPieces.Part();
                            p.at = o.optLong("at", -1); // (none or a wrong one: copy() refuses it)
                            p.len = o.optLong("len", -1);
                            p.plain = o.optLong("plain", -1);
                            p.entry = o.optBoolean("entry");
                            p.method = o.getInt("method");
                            p.crc = o.optLong("crc", -1);
                            p.sha = o.getString("sha");
                            pieces.copy(p, out);
                        }
                    }
                }, length, append, named, 0);
            }
        }, "write-parts").start();
    }

    /** A part of a file of the folder: { uri, path, offset, length: at most 4 MB } → { data: base64, size: of the whole file }. Not for one that its app only gives from the start on. */
    @PluginMethod
    public void readAt(PluginCall call) {
        new Thread(() -> {
            try {
                Uri f = toRead(call);
                long[] size = new long[1];
                byte[] b = OldPieces.at(() -> getContext().getContentResolver().openInputStream(f), Args.whole(call, "offset", 0L), (int) Math.min(4L << 20, Math.max(0, Args.whole(call, "length", 0L))), size);
                JSObject r = new JSObject();
                r.put("data", Base64.encodeToString(b, Base64.NO_WRAP));
                r.put("size", size[0]);
                call.resolve(r);
            } catch (Throwable e) { // also no memory left
                unread(call, e);
            }
        }, "read-at").start();
    }

    /** Files picked to be looked into, for as long as the app runs: only those are read by their address. */
    private static final java.util.Set<String> PICKED = java.util.concurrent.ConcurrentHashMap.newKeySet();

    /** What readAt and checkZip read: a file of the folder, { uri, path }, or a picked one, { file }. */
    private Uri toRead(PluginCall call) throws Exception {
        String file = call.getString("file", "");
        if (!file.isEmpty()) {
            if (!PICKED.contains(file)) throw new Exception("not a picked file");
            return Uri.parse(file);
        }
        DocumentFile f = fileOf(call);
        if (f == null) throw new Exception("no such file: " + call.getString("path", ""));
        // near: only from the phone's own storage and its cards; a cloud's app may fetch gigabytes for it first
        if (Boolean.TRUE.equals(call.getBoolean("near", false)) && !"com.android.externalstorage.documents".equals(f.getUri().getAuthority())) throw new OldPieces.Far("it is not in the phone's own storage");
        return f.getUri();
    }

    /** code FAR: it cannot be read where it is, which says nothing about the file; any other error: the reading failed. */
    private static void unread(PluginCall call, Throwable e) {
        call.reject("Could not read the file: " + SafeWrite.why(e), e instanceof OldPieces.Far ? "FAR" : null);
    }

    /** A backup you pick to have it checked (decision 741): nothing is copied, it is read where it is. → { file, name, size (-1: not said) }, or {} */
    @PluginMethod
    public void pickToCheck(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(call, i, "onPickedToCheck");
    }

    @ActivityCallback
    private void onPickedToCheck(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (uri == null) {
            call.resolve(new JSObject()); // cancelled
            return;
        }
        new Thread(() -> call.resolve(picked(uri)), "check-zip").start();
    }

    JSObject picked(Uri uri) {
        PICKED.add(uri.toString());
        JSObject r = new JSObject();
        r.put("file", uri.toString());
        r.put("name", "");
        r.put("size", -1);
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { android.provider.OpenableColumns.SIZE, android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                if (!c.isNull(0)) r.put("size", c.getLong(0));
                if (!c.isNull(1)) r.put("name", c.getString(1));
            }
        } catch (RuntimeException ignored) {
            // its app does not say
        }
        return r;
    }

    private static final java.util.Map<String, ZipCheck> CHECKING = new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * Reads a zip of the folder to its end (ZipCheck): nothing is written, or kept. { uri, path, id } → { whole, entries, size,
     * badCount, bad: [{ name, why }], why }. Rejected when it cannot be read (unread), or was stopped: that says nothing about the file.
     * Progress: "checkProgress" { id, done, total }.
     */
    @PluginMethod
    public void checkZip(PluginCall call) {
        String id = call.getString("id", "");
        new Thread(() -> {
            try {
                Uri f = toRead(call);
                call.resolve(checked(id, () -> getContext().getContentResolver().openInputStream(f)));
            } catch (Throwable e) {
                unread(call, e);
            } finally {
                CHECKING.remove(id);
            }
        }, "check-zip").start();
    }

    private JSObject checked(String id, OldPieces.Source src) throws Exception {
        try (InputStream in = src.open()) {
            long[] told = { 0 };
            ZipCheck c = new ZipCheck(OldPieces.placed(in), (done, total) -> {
                if (done - told[0] < 32L << 20) return;
                told[0] = done;
                JSObject pr = new JSObject();
                pr.put("id", id);
                pr.put("done", done);
                pr.put("total", total);
                notifyListeners("checkProgress", pr);
            });
            CHECKING.put(id, c);
            c.run();
            JSObject r = new JSObject();
            JSArray bad = new JSArray();
            for (ZipCheck.Bad b : c.bad) bad.put(new JSObject().put("name", b.name).put("why", b.why));
            r.put("whole", c.whole());
            r.put("entries", c.entries);
            r.put("size", c.size);
            r.put("bad", bad);
            r.put("badCount", c.badCount);
            if (c.why != null) r.put("why", c.why);
            return r;
        }
    }

    @PluginMethod
    public void checkStop(PluginCall call) {
        ZipCheck c = CHECKING.get(call.getString("id", ""));
        if (c != null) c.stopped = true;
        call.resolve();
    }

    private void writeNow(PluginCall call, DocumentFile root, String[] segs, SafeWrite.Contents what, long length, boolean append, String pieces, long whole) {
        try {
            DocumentFile dir = root;
            for (int i = 0; i < segs.length - 1; i++) {
                DocumentFile next = child(dir, segs[i]);
                if (next == null) next = dir.createDirectory(segs[i]);
                if (next == null || !next.isDirectory()) throw new Exception("Can't create folder " + segs[i]);
                dir = next;
            }
            String name = segs[segs.length - 1];
            long[] size = new long[1];
            DocumentFile f = child(dir, name, size);
            boolean existed = f != null;
            if (f != null && f.isDirectory()) throw new Exception(name + " is a folder");
            if (f == null && append) throw new Exception(name + " is not there any more"); // never the end of a file as a file of its own
            if (f == null) {
                String ext = MimeTypeMap.getFileExtensionFromUrl("x." + name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT));
                String mime = name.contains(".") ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) : null;
                f = dir.createFile(mime == null ? "application/octet-stream" : mime, name);
            }
            if (f == null) throw new Exception("Couldn't create " + name);
            put(f, existed, append, pieces, size[0], Math.max(length, whole), what);
            JSObject r = new JSObject();
            r.put("existed", existed);
            r.put("name", existed ? name : f.getName()); // a new one's name is the provider's choice
            call.resolve(r);
        } catch (Throwable e) { // also no memory left
            call.reject("Couldn't write: " + SafeWrite.why(e) + (append ? SafeWrite.undo(getContext().getContentResolver(), pieces, length) : ""), e instanceof OldPieces.Bad || e.getCause() instanceof OldPieces.Bad ? "OLD" : null);
        }
    }

    /** Writes into a file of the picked folder. When it fails, an old file is as it was, and a new one is gone. */
    private void put(DocumentFile f, boolean existed, boolean append, String pieces, long size, long next, SafeWrite.Contents what) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        if (existed && append) {
            SafeWrite.piece(cr, f.getUri(), next, what);
            return;
        }
        if (existed) {
            SafeWrite.over(cr, oldOnes(), f.getUri(), size, next, pieces, what);
            return;
        }
        SafeWrite.forget(pieces);
        SafeWrite.gone(oldOnes(), f.getUri());
        SafeWrite.starts(f.getUri(), pieces);
        try (OutputStream out = cr.openOutputStream(f.getUri(), "wt")) {
            if (out == null) throw new Exception("could not open the file for writing");
            what.into(out);
        } catch (Throwable e) {
            f.delete();
            throw e;
        }
    }

    /**
     * A file from the Linux shell's disk, streamed straight into the linked folder (uri + path) or into
     * Download/Chronicle – never through the app's memory, so a 500 MB recording is fine. `guest` is the file's
     * real path inside Linux (links already resolved by the shell); it must stay inside the Linux root, the
     * app's sign-in folder there is refused, and so is a private key. Progress: "exportProgress" { done, total }.
     * → { name, folder, bytes }
     */
    /**
     * A file the user picks (a backup), copied whole into the app's own cache, so it can then be read in exact pieces
     * with readCached (decision 220). Reading a big picked file through the WebView in slices could land on the wrong
     * bytes; a plain file in the app's storage cannot. → { path, size, name } or {} when cancelled.
     */
    @PluginMethod
    public void pickToCache(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(call, i, "onPickedToCache");
    }

    /** There is no room for a picked file (decision 751); its message is a whole one. */
    static final class NoRoom extends Exception {
        NoRoom(String why) {
            super(why);
        }
    }

    /**
     * Before a backup is copied into the app: does it fit? A size or a free number that is not known is no reason (0 or less).
     * fresh: the app is empty, so all that is in the file is written once more, about as big as it is in the file.
     */
    static void roomToRead(long size, long free, boolean fresh) throws NoRoom {
        if (size <= 0 || free <= 0) return;
        long need = size + (fresh ? size / 10 * 9 : 0) + (48L << 20) + Math.min(size, 40L << 20);
        if (free >= need) return;
        throw new NoRoom("There is not enough room on the phone for this file. Nothing was changed.\n\nFree: " + mb(free) + "\nNeeded: about " + mb(need) + ". The file has " + mb(size) + (fresh ? ": it is copied into the app first, and then what is in it is saved." : " and is copied into the app first.")
                + "\n\nWhat to do: make " + mb(need - free + (1 << 20)) + " more room, then try again. Settings › Storage shows what can go.");
    }

    /** The room there is where `at` is; 0: Android does not say. */
    long free(File at) {
        return at.getUsableSpace();
    }

    /** On the way: the file is bigger than was said, or nobody said how big it is. It stops before the phone is full to its last byte (decision 767). */
    private void stillRoom(long done, long total, File at) throws NoRoom {
        long free = done > total ? free(at) : 0;
        if (free > 0 && free < 48L << 20) throw new NoRoom("There is not enough room on the phone for this file. Nothing was changed.\n\n" + mb(done) + " of it came, and then only " + mb(free) + " were free.\n\nWhat to do: make more room, then try again. Settings › Storage shows what can go.");
    }

    /** A picked file's name for the chat's folder: no path, never hidden, its end kept. 240 bytes, where a Japanese letter takes three (decision 767): 255 fit, and " (2)" may follow. */
    static String plain(String name) {
        String n = name.replaceAll("[\\\\/\\x00-\\x1f]", "_").replaceAll("^\\.+", "_").trim();
        while (n.codePointCount(0, n.length()) > 120 || n.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 240) n = n.substring(n.offsetByCodePoints(0, 1));
        n = n.replaceAll("^\\.+", "_").trim(); // (cut in front of a dot)
        return n.isEmpty() ? "file" : n;
    }

    private static void notRead(PluginCall call, Exception e) {
        if (e instanceof NoRoom) call.reject(e.getMessage(), "NOROOM");
        else call.reject("Could not read the file: " + e.getMessage());
    }

    private File importDir() {
        return new File(getContext().getCacheDir(), "import");
    }

    @ActivityCallback
    private void onPickedToCache(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject()); // cancelled
            return;
        }
        final Uri uri = result.getData().getData();
        new Thread(() -> {
            File dest = null;
            try {
                ContentResolver cr = getContext().getContentResolver();
                String name = "backup.zip";
                long total = -1;
                try (android.database.Cursor c = cr.query(uri, new String[] { android.provider.OpenableColumns.SIZE, android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        if (!c.isNull(0)) total = c.getLong(0);
                        if (!c.isNull(1)) name = c.getString(1);
                    }
                }
                File dir = importDir();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete(); // one picked file at a time
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("no room in the app's cache");
                roomToRead(total, dir.getUsableSpace(), Boolean.TRUE.equals(call.getBoolean("fresh", false)));
                dest = new File(dir, "picked.bin");
                long done = 0, told = 0;
                try (InputStream in = cr.openInputStream(uri); OutputStream out = new java.io.FileOutputStream(dest)) {
                    if (in == null) throw new Exception("could not open the file");
                    byte[] buf = new byte[1 << 20];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        if (done - told >= 16L << 20) {
                            stillRoom(done, total, dir);
                            told = done;
                            JSObject pr = new JSObject();
                            pr.put("done", done);
                            pr.put("total", total);
                            notifyListeners("pickProgress", pr);
                        }
                    }
                }
                if (total > 0 && done != total) throw new Exception("only " + done + " of " + total + " bytes could be read");
                JSObject r = new JSObject();
                r.put("path", dest.getAbsolutePath());
                r.put("size", done);
                r.put("name", name);
                call.resolve(r);
            } catch (Exception e) {
                if (dest != null) dest.delete();
                notRead(call, e);
            }
        }).start();
    }

    /**
     * A file in the linked folder (the automatic backups' folder) copied into the app's cache, to be read in pieces with
     * readCached like a picked file (decision 277): "Merge newest backup" read the whole zip into memory and refused one
     * over 500 MB. Progress: "pickProgress" { done, total }. → { path, size, name }
     */
    @PluginMethod
    public void copyToCache(final PluginCall call) {
        new Thread(() -> { // the look for it too (decision 606)
            DocumentFile f = fileOf(call);
            if (f == null) {
                call.reject("No such file: " + call.getString("path", ""));
                return;
            }
            File dest = null;
            try {
                long total = f.length();
                File dir = importDir();
                File[] old = dir.listFiles();
                if (old != null) for (File o : old) o.delete(); // one file at a time
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("no room in the app's cache");
                roomToRead(total, dir.getUsableSpace(), Boolean.TRUE.equals(call.getBoolean("fresh", false)));
                dest = new File(dir, "picked.bin");
                long done = 0, told = 0;
                try (InputStream in = getContext().getContentResolver().openInputStream(f.getUri()); OutputStream out = new java.io.FileOutputStream(dest)) {
                    if (in == null) throw new Exception("could not open the file");
                    byte[] buf = new byte[1 << 20];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        if (done - told >= 16L << 20) {
                            stillRoom(done, total, dir);
                            told = done;
                            JSObject pr = new JSObject();
                            pr.put("done", done);
                            pr.put("total", total);
                            notifyListeners("pickProgress", pr);
                        }
                    }
                }
                if (total > 0 && done != total) throw new Exception("only " + done + " of " + total + " bytes could be read");
                JSObject r = new JSObject();
                r.put("path", dest.getAbsolutePath());
                r.put("size", done);
                r.put("name", f.getName());
                call.resolve(r);
            } catch (Exception e) {
                if (dest != null) dest.delete();
                notRead(call, e);
            }
        }).start();
    }

    /** length bytes from offset of the file pickToCache made (at most 8 MB at a time). → { data: base64 } */
    @PluginMethod
    public void readCached(final PluginCall call) {
        new Thread(() -> {
            try {
                File f = new File(call.getString("path", "")).getCanonicalFile();
                if (!f.getPath().startsWith(importDir().getCanonicalPath() + "/")) throw new Exception("not a picked file");
                long off = Args.whole(call, "offset", 0L);
                int len = (int) Math.min(8L << 20, Math.max(0, Args.whole(call, "length", 0L)));
                byte[] buf = new byte[len];
                int got = 0;
                try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(f, "r")) {
                    raf.seek(off);
                    while (got < len) {
                        int n = raf.read(buf, got, len - got);
                        if (n < 0) break;
                        got += n;
                    }
                }
                JSObject r = new JSObject();
                r.put("data", Base64.encodeToString(buf, 0, got, Base64.NO_WRAP));
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Could not read the file: " + e.getMessage());
            }
        }).start();
    }

    /** The copy pickToCache made is not needed any more. */
    @PluginMethod
    public void dropCached(PluginCall call) {
        File[] old = importDir().listFiles();
        if (old != null) for (File f : old) f.delete();
        call.resolve();
    }

    /** A cloud file can stop half-way without an error: fewer bytes than its provider said. 0 or less: it did not say. */
    private static void whole(long done, long total) throws Exception {
        if (total > 0 && done < total) throw new Exception("only " + done + " of " + total + " bytes could be read");
    }

    /**
     * A file the user picks on the phone (Android's file picker), streamed into Linux at `guest` – only under
     * /var/tmp/chronicle-move/, where "Import Linux home" unpacks it (decision 218). Never through the app's memory: a
     * home folder can be gigabytes. Progress: "importProgress" { done, total }. → { bytes, name } or {} when cancelled.
     */
    @PluginMethod
    public void pickIntoLinux(PluginCall call) {
        String guest = call.getString("guest", "");
        if (!guest.startsWith("/var/tmp/chronicle-move/") || guest.contains("..")) {
            call.reject("not a place for an import");
            return;
        }
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(call, i, "onPickedIntoLinux");
    }

    @ActivityCallback
    private void onPickedIntoLinux(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject()); // cancelled
            return;
        }
        final Uri uri = result.getData().getData();
        new Thread(() -> {
            File dest = null;
            try {
                File base = ShellPlugin.rootfsOf(getContext()).getCanonicalFile();
                dest = new File(base, call.getString("guest", "").replaceFirst("^/+", "")).getCanonicalFile();
                if (!dest.getPath().startsWith(base.getPath() + "/var/tmp/chronicle-move/")) throw new Exception("not a place for an import");
                File dir = dest.getParentFile();
                if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new Exception("Linux is not set up (no /var/tmp)");
                ContentResolver cr = getContext().getContentResolver();
                long total = -1;
                String name = "file";
                try (android.database.Cursor c = cr.query(uri, new String[] { android.provider.OpenableColumns.SIZE, android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        if (!c.isNull(0)) total = c.getLong(0);
                        if (!c.isNull(1)) name = c.getString(1);
                    }
                }
                roomToRead(total, free(dir), false);
                long done = 0, told = 0;
                try (InputStream in = cr.openInputStream(uri); OutputStream out = new java.io.FileOutputStream(dest)) {
                    if (in == null) throw new Exception("could not open the file");
                    byte[] buf = new byte[1 << 20];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        if (done - told >= 8L << 20) {
                            stillRoom(done, total, dir);
                            told = done;
                            JSObject pr = new JSObject();
                            pr.put("done", done);
                            pr.put("total", total);
                            notifyListeners("importProgress", pr);
                        }
                    }
                }
                whole(done, total);
                JSObject r = new JSObject();
                r.put("bytes", done);
                r.put("name", name);
                call.resolve(r);
            } catch (Throwable e) {
                if (dest != null) dest.delete();
                call.reject("Could not bring the file into Linux: " + e.getMessage());
            }
        }).start();
    }

    /**
     * A file the user picks (any size: a video, an archive), streamed into a chat's folder in the app's shell storage
     * (decision 249) – `dir` like "work/<chat>/uploads", which the chat's Linux sees as /workspace/uploads. Never
     * through the app's memory. An existing name gets " (2)", " (3)"… Progress: "importProgress" { done, total }.
     * → { name, size } or {} when cancelled.
     */
    @PluginMethod
    public void pickIntoChat(PluginCall call) {
        String dir = call.getString("dir", "");
        if (!dir.startsWith("work/") || dir.contains("..")) {
            call.reject("not a place for it");
            return;
        }
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        String type = call.getString("type", "*/*");
        i.setType(type == null || type.isEmpty() ? "*/*" : type);
        startActivityForResult(call, i, "onPickedIntoChat");
    }

    @ActivityCallback
    private void onPickedIntoChat(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject()); // cancelled
            return;
        }
        final Uri uri = result.getData().getData();
        new Thread(() -> {
            File dest = null;
            try {
                File base = new File(getContext().getFilesDir(), "shell").getCanonicalFile();
                File dir = new File(base, call.getString("dir", "").replaceFirst("^/+", "")).getCanonicalFile();
                if (!dir.getPath().startsWith(base.getPath() + "/work/")) throw new Exception("not a place for it");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("could not make the folder");
                ContentResolver cr = getContext().getContentResolver();
                long total = -1;
                String name = "file";
                try (android.database.Cursor c = cr.query(uri, new String[] { android.provider.OpenableColumns.SIZE, android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        if (!c.isNull(0)) total = c.getLong(0);
                        if (!c.isNull(1)) name = c.getString(1);
                    }
                }
                name = plain(name);
                dest = new File(dir, name);
                int dot = name.lastIndexOf('.');
                String stem = dot > 0 ? name.substring(0, dot) : name, ext = dot > 0 ? name.substring(dot) : "";
                for (int k = 2; dest.exists() && k < 1000; k++) dest = new File(dir, stem + " (" + k + ")" + ext);
                roomToRead(total, free(dir), false);
                long done = 0, told = 0;
                try (InputStream in = cr.openInputStream(uri); OutputStream out = new java.io.FileOutputStream(dest)) {
                    if (in == null) throw new Exception("could not open the file");
                    byte[] buf = new byte[1 << 20];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        if (done - told >= 4L << 20) {
                            stillRoom(done, total, dir);
                            told = done;
                            JSObject pr = new JSObject();
                            pr.put("done", done);
                            pr.put("total", total);
                            notifyListeners("importProgress", pr);
                        }
                    }
                }
                whole(done, total);
                JSObject r = new JSObject();
                r.put("name", dest.getName());
                r.put("size", done);
                call.resolve(r);
            } catch (Throwable e) {
                if (dest != null) dest.delete();
                call.reject("Could not put the file in the chat's folder: " + e.getMessage());
            }
        }).start();
    }

    /**
     * "Attach a file or image" (decision 262): one picker for any file, several at once. A file up to `inline` bytes comes
     * back to the app (base64, or as a cache file) and is attached as before; a bigger one is copied into the chat's folder in Linux (`dir`),
     * never through the app's memory. → { files: [{ name, size, mime, data | path } | { name, size, mime, copied: true }] }
     */
    @PluginMethod
    public void pickForChat(PluginCall call) {
        String dir = call.getString("dir", "");
        if (!dir.startsWith("work/") || dir.contains("..")) {
            call.reject("not a place for it");
            return;
        }
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        // decision 567: the photo picker (the gallery's albums, Google Photos); it answers like the file picker, and on
        // a phone without one it is the file picker for pictures and videos
        if (Boolean.TRUE.equals(call.getBoolean("photos", false))) {
            i = new androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia(20).createIntent(
                getContext(),
                new androidx.activity.result.PickVisualMediaRequest.Builder().setMediaType(androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageAndVideo.INSTANCE).build());
        }
        startActivityForResult(call, i, "onPickedForChat");
    }

    @ActivityCallback
    private void onPickedForChat(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        java.util.ArrayList<Uri> uris = new java.util.ArrayList<>();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            if (data.getClipData() != null) for (int k = 0; k < data.getClipData().getItemCount(); k++) uris.add(data.getClipData().getItemAt(k).getUri());
            else if (data.getData() != null) uris.add(data.getData());
        }
        if (uris.isEmpty()) {
            JSObject r = new JSObject();
            r.put("files", new JSArray());
            call.resolve(r); // cancelled
            return;
        }
        final long inline = Args.whole(call, "inline", 10L * 1024 * 1024);
        new Thread(() -> {
            JSArray out = new JSArray();
            java.util.ArrayList<File> made = new java.util.ArrayList<>();
            try {
                File base = new File(getContext().getFilesDir(), "shell").getCanonicalFile();
                File dir = new File(base, call.getString("dir", "").replaceFirst("^/+", "")).getCanonicalFile();
                if (!dir.getPath().startsWith(base.getPath() + "/work/")) throw new Exception("not a place for it");
                ContentResolver cr = getContext().getContentResolver();
                long sent = 0; // in the answer itself
                for (Uri uri : uris) {
                    long total = -1;
                    String name = "file";
                    try (android.database.Cursor c = cr.query(uri, new String[] { android.provider.OpenableColumns.SIZE, android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                        if (c != null && c.moveToFirst()) {
                            if (!c.isNull(0)) total = c.getLong(0);
                            if (!c.isNull(1)) name = c.getString(1);
                        }
                    }
                    name = plain(name);
                    String mime = cr.getType(uri);
                    JSObject o = new JSObject();
                    o.put("mime", mime == null ? "" : mime);
                    // small enough: its bytes, to be attached like any picked file (a picture stays a picture)
                    if (total >= 0 && total <= inline) {
                        // past a few MB together they go as files (decision 767): the picker takes 20 photos, as one text 270 MB
                        final long left = Math.max(0, BigBytes.INLINE_MAX - sent);
                        if (total > left) roomToRead(total, free(getContext().getFilesDir()), false);
                        for (File f : made) f.setLastModified(System.currentTimeMillis()); // (a cloud can be slow, and after 15 minutes the first ones would be swept)
                        BigBytes buf = new BigBytes(getContext(), left);
                        try (InputStream in = cr.openInputStream(uri)) {
                            if (in == null) throw new Exception("could not open " + name);
                            byte[] b = new byte[1 << 16];
                            int n;
                            while ((n = in.read(b)) > 0) {
                                buf.write(b, 0, n);
                                if (buf.size() > inline) break;
                            }
                            if (buf.size() <= inline) whole(buf.size(), total);
                        } catch (Throwable e) {
                            buf.drop();
                            throw e;
                        }
                        if (buf.size() <= inline) {
                            JSObject bytes = new JSObject();
                            buf.into(bytes);
                            o.put("name", name);
                            o.put("size", buf.size());
                            if (bytes.has("path")) {
                                o.put("path", bytes.getString("path"));
                                made.add(new File(bytes.getString("path")));
                            } else {
                                o.put("data", bytes.getString("base64"));
                                sent += buf.size();
                            }
                            out.put(o);
                            continue;
                        }
                        buf.drop();
                    }
                    // bigger (or of unknown size): copied into the chat's folder, a megabyte at a time
                    if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("could not make the folder");
                    roomToRead(total, free(dir), false);
                    File dest = new File(dir, name);
                    int dot = name.lastIndexOf('.');
                    String stem = dot > 0 ? name.substring(0, dot) : name, ext = dot > 0 ? name.substring(dot) : "";
                    for (int k = 2; dest.exists() && k < 1000; k++) dest = new File(dir, stem + " (" + k + ")" + ext);
                    made.add(dest);
                    long done = 0, told = 0;
                    try (InputStream in = cr.openInputStream(uri); OutputStream os = new java.io.FileOutputStream(dest)) {
                        if (in == null) throw new Exception("could not open " + name);
                        byte[] b = new byte[1 << 20];
                        int n;
                        while ((n = in.read(b)) > 0) {
                            os.write(b, 0, n);
                            done += n;
                            if (done - told >= 4L << 20) {
                                stillRoom(done, total, dir);
                                told = done;
                                JSObject pr = new JSObject();
                                pr.put("done", done);
                                pr.put("total", total);
                                pr.put("name", name);
                                notifyListeners("importProgress", pr);
                            }
                        }
                    }
                    whole(done, total);
                    o.put("name", dest.getName());
                    o.put("size", done);
                    o.put("copied", true);
                    out.put(o);
                }
                JSObject r = new JSObject();
                r.put("files", out);
                call.resolve(r);
            } catch (Throwable e) { // (no memory left is no Exception)
                for (File f : made) f.delete(); // none is attached then
                call.reject("Could not attach it: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void exportLinuxFile(PluginCall call) {
        final String guest = call.getString("guest", "");
        final String uriStr = call.getString("uri", "");
        final String path = call.getString("path", "");
        new Thread(() -> {
            // as in write: one at a time of the same file (each one in Downloads is a new one)
            synchronized (uriStr.isEmpty() ? new Object() : SafeWrite.lock(uriStr + "\n" + String.join("/", parts(path)))) {
                export(call, guest, uriStr, path);
            }
        }).start();
    }

    private void export(PluginCall call, String guest, String uriStr, String path) {
        try {
            // "linux": a path in the root filesystem; "shell": a chat's /workspace or /phone copy, which are
            // bound in from the app's own storage (shell/work/<chat>, shell/phone/<chat>) – nothing else
            boolean shellSide = "shell".equals(call.getString("base", "linux"));
            File base = (shellSide ? new File(getContext().getFilesDir(), "shell") : ShellPlugin.rootfsOf(getContext())).getCanonicalFile();
            File src = new File(base, guest.replaceFirst("^/+", "")).getCanonicalFile();
            String b = base.getPath() + "/";
            if (guest.isEmpty() || !src.getPath().startsWith(b)) throw new Exception("not a file inside Linux");
            String inside = "/" + src.getPath().substring(b.length());
            if (shellSide && !(inside.startsWith("/work/") || inside.startsWith("/phone/"))) throw new Exception("not a file inside Linux");
            if (!shellSide && (inside.equals("/root/.config/chronicle") || inside.startsWith("/root/.config/chronicle/"))) throw new Exception("the app's sign-in folder is never exported");
            if (!src.isFile()) throw new Exception("not a file: " + inside);
            if (PrivateKeys.in(src)) throw new Exception("a private key is never exported");
            String name = call.getString("name", src.getName());
            String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT) : "";
            String mime = call.getString("mime", null);
            if (mime == null || mime.isEmpty()) mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (mime == null) mime = "application/octet-stream";
            String folder;
            DocumentFile into = null; // in the picked folder; else a new file in Downloads
            boolean existed = false;
            long[] size = new long[1];
            if (!uriStr.isEmpty()) {
                DocumentFile dir = DocumentFile.fromTreeUri(getContext(), Uri.parse(uriStr));
                String[] segs = parts(path.isEmpty() ? name : path);
                if (dir == null || segs.length == 0) throw new Exception("Folder or file name missing");
                for (int i = 0; i < segs.length - 1; i++) {
                    DocumentFile next = child(dir, segs[i]);
                    if (next == null) next = dir.createDirectory(segs[i]);
                    if (next == null || !next.isDirectory()) throw new Exception("Can't create folder " + segs[i]);
                    dir = next;
                }
                String fn = segs[segs.length - 1];
                into = child(dir, fn, size);
                existed = into != null;
                if (existed && into.isDirectory()) throw new Exception(fn + " is a folder");
                if (!existed) into = dir.createFile(mime, fn);
                if (into == null) throw new Exception("Couldn't create " + fn);
                folder = dir.getName() == null ? "the phone folder" : dir.getName();
                name = existed ? fn : into.getName();
            } else {
                folder = "Download/Chronicle";
            }
            long total = src.length();
            long[] done = new long[1];
            SafeWrite.Contents what = all(src, total, done);
            if (into != null) put(into, existed, false, null, size[0], total, what);
            else name = nameIn(intoDownloads(name, mime, what), name);
            JSObject r = new JSObject();
            r.put("name", name);
            r.put("folder", folder);
            r.put("bytes", done[0]);
            r.put("existed", existed);
            call.resolve(r);
        } catch (Throwable e) { // also no memory left
            call.reject("Could not save it: " + SafeWrite.why(e));
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        new Thread(() -> {
            try {
                DocumentFile root = root(call);
                DocumentFile f = root == null ? null : find(root, call.getString("path", ""));
                if (f == null || parts(call.getString("path", "")).length == 0) {
                    call.reject("No such file or folder");
                    return;
                }
                // the page takes back a file it could not finish writing (openPhoneWriter): the old one is there again
                boolean cut = Boolean.TRUE.equals(call.getBoolean("unfinished", false));
                if (cut ? SafeWrite.giveUp(getContext().getContentResolver(), f.getUri()) : SafeWrite.undone(f.getUri())) {
                    call.resolve(new JSObject().put("ok", true));
                    return;
                }
                // a folder only when it is empty: DocumentFile.delete() would take everything in it along
                // – and only when its app says so: listFiles() shows one that does not answer as empty (decision 768), and
                // isDirectory() one whose kind is not said as no folder
                if (!f.isFile()) {
                    int[] kids = { 0 };
                    boolean[] partly = { false };
                    boolean said = children(Uri.parse(call.getString("uri", "")), DocumentsContract.getDocumentId(f.getUri()), (id, name, dir, size, mtime) -> kids[0]++, partly);
                    if (kids[0] > 0) {
                        call.reject("The folder is not empty", "NOT_EMPTY");
                        return;
                    }
                    if (!said || partly[0]) {
                        call.reject("Not deleted: the folder's app does not say what is in it now – try again later");
                        return;
                    }
                }
                // refused (a read-only or cloud folder, a file in use): an error, not "ok": false that no caller looked at (477)
                if (!f.delete()) {
                    call.reject("Android could not delete it (the folder's app refused)");
                    return;
                }
                SafeWrite.gone(oldOnes(), f.getUri());
                call.resolve(new JSObject().put("ok", true));
            } catch (Exception e) {
                call.reject("Could not delete it: " + e.getMessage());
            }
        }).start();
    }

    /**
     * The page has read a big answer that came as a file (BigBytes): delete it now instead of at the 15-minute sweep.
     * Only a file directly in cache/bridge is ever deleted, whatever path the page sends.
     */
    @PluginMethod
    public void releaseBytes(PluginCall call) {
        try {
            File f = new File(call.getString("path", "")).getCanonicalFile();
            File d = BigBytes.dir(getContext()).getCanonicalFile();
            if (d.equals(f.getParentFile()) && f.isFile()) //noinspection ResultOfMethodCallIgnored
                f.delete();
        } catch (Exception ignored) {
            // a path that cannot be resolved is not one of ours
        }
        call.resolve();
    }

    @PluginMethod
    public void exists(PluginCall call) {
        new Thread(() -> {
            try {
                DocumentFile root = root(call);
                DocumentFile f = root == null ? null : find(root, call.getString("path", ""));
                JSObject r = new JSObject();
                r.put("exists", f != null);
                r.put("isDir", f != null && f.isDirectory());
                r.put("size", f != null && f.isFile() ? f.length() : 0);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Could not look for it: " + e.getMessage());
            }
        }).start();
    }
}
