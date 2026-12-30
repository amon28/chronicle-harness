package android.webkit;

/** Android's list of file types, for tests on a computer: three of them. */
public class MimeTypeMap {
    private static final MimeTypeMap ONE = new MimeTypeMap();

    public static MimeTypeMap getSingleton() {
        return ONE;
    }

    public static String getFileExtensionFromUrl(String url) {
        return url.substring(url.lastIndexOf('.') + 1);
    }

    public String getMimeTypeFromExtension(String ext) {
        switch (ext) {
            case "txt": return "text/plain";
            case "png": return "image/png";
            case "zip": return "application/zip";
            default: return null;
        }
    }
}
