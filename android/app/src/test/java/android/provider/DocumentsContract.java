package android.provider;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import java.io.FileNotFoundException;
import java.net.URLDecoder;
import java.net.URLEncoder;

/** Android's addresses of documents in a picked folder, for tests on a computer: content://…/tree/<id>/document/<id>[/children]. */
public final class DocumentsContract {
    private DocumentsContract() {}

    private static String enc(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String part(Uri u, String after) {
        String[] p = u.toString().split("/");
        for (int i = 0; i < p.length - 1; i++) {
            if (!p[i].equals(after)) continue;
            try {
                return URLDecoder.decode(p[i + 1], "UTF-8");
            } catch (java.io.UnsupportedEncodingException e) {
                throw new IllegalStateException(e);
            }
        }
        throw new IllegalArgumentException("no " + after + " in " + u);
    }

    public static String getTreeDocumentId(Uri u) {
        return part(u, "tree");
    }

    public static String getDocumentId(Uri u) {
        return part(u, "document");
    }

    public static boolean isDocumentUri(Context c, Uri u) {
        return u.toString().contains("/document/");
    }

    public static Uri buildTreeDocumentUri(String authority, String id) {
        return Uri.parse("content://" + authority + "/tree/" + enc(id));
    }

    public static Uri buildDocumentUriUsingTree(Uri tree, String id) {
        return Uri.parse(tree.toString().replaceFirst("/document/.*", "") + "/document/" + enc(id));
    }

    public static Uri buildChildDocumentsUriUsingTree(Uri tree, String id) {
        return Uri.parse(buildDocumentUriUsingTree(tree, id) + "/children");
    }

    public static Uri createDocument(ContentResolver cr, Uri dir, String mime, String name) throws FileNotFoundException {
        return cr.createDocument(dir, mime, name);
    }

    public static boolean deleteDocument(ContentResolver cr, Uri doc) throws FileNotFoundException {
        return cr.deleteDocument(doc);
    }
}
