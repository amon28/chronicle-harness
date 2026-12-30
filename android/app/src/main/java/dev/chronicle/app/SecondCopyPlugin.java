package dev.chronicle.app;

import android.os.StatFs;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The second copy of the chats (decision 758, secondcopy.js): files in the app's own folder that Android puts in no backup and no other app can read.
 * One call after another, in the order they come: a chat you delete is never written back by a write asked for before.
 *
 * JS: SecondCopy.list() → { files: [{ name, size }], free, total, installed } · put({ name, data, least }) → { free, total } (code NOROOM) · get({ name }) → { data } · remove({ keys?, names? })
 */
@CapacitorPlugin(name = "SecondCopy")
public class SecondCopyPlugin extends Plugin {
    private static final ExecutorService line = Executors.newSingleThreadExecutor((r) -> { // static: a screen made anew goes on behind the last one's calls
        Thread t = new Thread(r, "second-copy");
        t.setPriority(Thread.MIN_PRIORITY);
        return t;
    });

    private interface Work {
        void run(File dir) throws Exception;
    }

    private void go(PluginCall call, Work w) {
        line.execute(() -> {
            try {
                w.run(new File(getContext().getNoBackupFilesDir(), "secondcopy"));
            } catch (CopyFiles.NoRoom e) {
                call.reject(e.getMessage(), "NOROOM");
            } catch (Throwable e) { // also no memory left
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        });
    }

    private long free() {
        try {
            return new StatFs(getContext().getFilesDir().getPath()).getAvailableBytes();
        } catch (Exception e) {
            return -1;
        }
    }

    private JSObject room() {
        JSObject r = new JSObject();
        r.put("free", free());
        try {
            r.put("total", new StatFs(getContext().getFilesDir().getPath()).getTotalBytes());
        } catch (Exception e) {
            r.put("total", 0);
        }
        return r;
    }

    @PluginMethod
    public void list(PluginCall call) {
        go(call, (dir) -> {
            CopyFiles.tidy(dir);
            JSArray l = new JSArray();
            for (File f : CopyFiles.read(dir)) l.put(new JSObject().put("name", f.getName()).put("size", f.length()));
            long installed = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).lastUpdateTime; // (another version of the app was here since, one that leaves no marks?)
            call.resolve(room().put("files", l).put("installed", installed));
        });
    }

    @PluginMethod
    public void put(PluginCall call) {
        String name = call.getString("name", ""), data = call.getString("data", "");
        long least = Args.whole(call, "least", 0);
        go(call, (dir) -> {
            CopyFiles.put(dir, name, Base64.decode(data, Base64.DEFAULT), least, this::free);
            call.resolve(room());
        });
    }

    @PluginMethod
    public void get(PluginCall call) {
        String name = call.getString("name", "");
        go(call, (dir) -> call.resolve(new JSObject().put("data", Base64.encodeToString(CopyFiles.get(dir, name), Base64.NO_WRAP))));
    }

    @PluginMethod
    public void remove(PluginCall call) {
        List<String> keys = texts(call.getArray("keys")), names = texts(call.getArray("names"));
        go(call, (dir) -> {
            int left = CopyFiles.remove(dir, keys, names);
            if (left > 0) call.reject(left + " files could not be deleted");
            else call.resolve(room());
        });
    }

    private static List<String> texts(JSArray a) {
        try {
            return a == null ? new ArrayList<>() : a.toList();
        } catch (JSONException e) {
            return new ArrayList<>();
        }
    }
}
