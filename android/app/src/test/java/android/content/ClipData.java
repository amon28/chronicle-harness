package android.content;

import android.net.Uri;

/** Several picked files in one answer, for tests on a computer. */
public class ClipData {
    private final Uri[] uris;

    public ClipData(Uri... uris) {
        this.uris = uris;
    }

    public int getItemCount() {
        return uris.length;
    }

    public Item getItemAt(int i) {
        return new Item(uris[i]);
    }

    public static class Item {
        private final Uri uri;

        Item(Uri uri) {
            this.uri = uri;
        }

        public Uri getUri() {
            return uri;
        }
    }
}
