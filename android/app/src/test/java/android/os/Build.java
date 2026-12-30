package android.os;

/**
 * What kind of phone this is, for tests on a computer: nothing and Android 0, as the android.jar there says too – but a
 * test can set the Android version (DocumentFile does nothing below 21).
 */
public class Build {
    public static String BOARD, BRAND, DEVICE, DISPLAY, FINGERPRINT, HARDWARE, ID, MANUFACTURER, MODEL, PRODUCT, SOC_MANUFACTURER, SOC_MODEL, TAGS, TYPE;
    public static String[] SUPPORTED_ABIS;

    public static class VERSION {
        public static int SDK_INT, PREVIEW_SDK_INT;
        public static String CODENAME, INCREMENTAL, RELEASE, SECURITY_PATCH;
    }

    public static class VERSION_CODES {
        public static final int Q = 29, R = 30, S = 31, TIRAMISU = 33;
    }
}
