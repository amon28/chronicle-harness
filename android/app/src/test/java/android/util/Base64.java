package android.util;

/** Android's Base64 for tests on a computer (the android.jar there only throws): the two flags the app uses. */
public final class Base64 {
    public static final int DEFAULT = 0, NO_PADDING = 1, NO_WRAP = 2, CRLF = 4, URL_SAFE = 8;

    private Base64() {}

    public static String encodeToString(byte[] b, int flags) {
        return encodeToString(b, 0, b.length, flags);
    }

    public static String encodeToString(byte[] b, int off, int len, int flags) {
        if (flags != NO_WRAP) throw new UnsupportedOperationException("flags " + flags);
        return java.util.Base64.getEncoder().encodeToString(java.util.Arrays.copyOfRange(b, off, off + len));
    }

    /** Like Android's: line breaks are skipped, anything else wrong is an IllegalArgumentException. */
    public static byte[] decode(String s, int flags) {
        if (flags != NO_WRAP && flags != DEFAULT) throw new UnsupportedOperationException("flags " + flags);
        return java.util.Base64.getDecoder().decode(s.replaceAll("[\r\n \t]", ""));
    }
}
