package android.content;

import android.database.Cursor;
import android.net.Uri;
import java.io.FileNotFoundException;
import java.io.InputStream;
import java.io.OutputStream;

/** The ContentResolver of the android.jar only throws and cannot be extended: a test puts a phone's folder in its place (PhoneFolder). */
public abstract class ContentResolver {
    public abstract Cursor query(Uri u, String[] columns, String where, String[] args, String order);

    public abstract InputStream openInputStream(Uri u) throws FileNotFoundException;

    public abstract OutputStream openOutputStream(Uri u, String mode) throws FileNotFoundException;

    public abstract String getType(Uri u);

    // what DocumentsContract's static methods ask of it
    public abstract Uri createDocument(Uri dir, String mime, String name) throws FileNotFoundException;

    public abstract boolean deleteDocument(Uri doc) throws FileNotFoundException;

    // Downloads (FolderExportTest)
    public Uri insert(Uri table, ContentValues v) {
        throw new UnsupportedOperationException();
    }

    public int update(Uri u, ContentValues v, String where, String[] args) {
        throw new UnsupportedOperationException();
    }

    public int delete(Uri u, String where, String[] args) {
        throw new UnsupportedOperationException();
    }

    public void takePersistableUriPermission(Uri u, int flags) {}

    public void releasePersistableUriPermission(Uri u, int flags) {}

    public final OutputStream openOutputStream(Uri u) throws FileNotFoundException {
        return openOutputStream(u, "w");
    }
}
