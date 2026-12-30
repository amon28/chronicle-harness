package android.text;

/** The one of the android.jar only throws: DocumentFile.isFile() asks it. */
public class TextUtils {
    private TextUtils() {}

    public static boolean isEmpty(CharSequence s) {
        return s == null || s.length() == 0;
    }
}
