package android.content;

import android.net.Uri;
import java.util.HashMap;
import java.util.Map;

/** An Intent that keeps what was put in it (the android.jar on a computer only throws): what the app's tests need of it. */
public class Intent {
    public static final String ACTION_BOOT_COMPLETED = "android.intent.action.BOOT_COMPLETED";
    public static final int FLAG_ACTIVITY_NEW_TASK = 0x10000000;
    public static final int FLAG_ACTIVITY_CLEAR_TOP = 0x04000000;
    public static final int FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY = 0x00100000;

    private String action;
    private Uri data;
    private ClipData clip;
    private final Map<String, String> extras = new HashMap<>();

    public Intent() {}

    public Intent(String action) {
        this.action = action;
    }

    public Intent(Context c, Class<?> to) {}

    public Intent addCategory(String c) {
        return this;
    }

    public Intent setType(String mime) {
        return this;
    }

    public Intent setAction(String a) {
        action = a;
        return this;
    }

    public String getAction() {
        return action;
    }

    public Intent putExtra(String k, String v) {
        extras.put(k, v);
        return this;
    }

    public String getStringExtra(String k) {
        return extras.get(k);
    }

    public Intent setData(Uri u) {
        data = u;
        return this;
    }

    public Uri getData() {
        return data;
    }

    public void setClipData(ClipData c) {
        clip = c;
    }

    public ClipData getClipData() {
        return clip;
    }
}
