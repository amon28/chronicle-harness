package android.net;

/** A Uri that only keeps its text (the android.jar on a computer only throws): what the app's tests need of it. */
public class Uri {
    private final String text;

    private Uri(String text) {
        this.text = text;
    }

    public static Uri parse(String text) {
        return new Uri(text);
    }

    public String getAuthority() {
        String[] p = text.split("/");
        return p.length > 2 ? p[2] : null;
    }

    @Override
    public String toString() {
        return text;
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof Uri && text.equals(o.toString());
    }

    @Override
    public int hashCode() {
        return text.hashCode();
    }
}
