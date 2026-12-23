package dev.chronicle.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.service.notification.StatusBarNotification;
import android.util.Base64;

import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.content.LocusIdCompat;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * A character's message as a conversation (decision 610): Android shows it with the picture, among your messages, and
 * offers the character when you share something. That needs a "shortcut" for the character that Android may keep: made
 * with the first message that is shown this way, and taken away again when the app says the character is gone.
 */
final class Talk {
    static final String PREFIX = "talk_"; // the launcher's "New chat with …" ones are persona_…
    private static final String CATEGORY = "dev.chronicle.app.category.TALK"; // res/xml/shortcuts.xml
    private static final String PREFS = "ocm_talk";
    private static final int KEEP = 8; // messages shown in one notification

    private Talk() {}

    /** Shows this message as the character's. p: { id, name, icon (base64 PNG), uri }, from the page. */
    static void put(Context ctx, NotificationCompat.Builder b, int nid, JSONObject p, String text, String chat) {
        String id = PREFIX + p.optString("id");
        String name = p.optString("name", "Reply");
        Person.Builder who = new Person.Builder().setName(name).setKey(id).setImportant(true);
        IconCompat icon = icon(p.optString("icon", ""));
        if (icon != null) who.setIcon(icon);
        Person person = who.build();
        try {
            shortcut(ctx, id, name, person, icon, p);
        } catch (RuntimeException e) {
            // Android takes only so many from an app in the background: then it is a message without the extras
            android.util.Log.w("Chronicle", "no conversation shortcut: " + e.getMessage());
        }
        NotificationCompat.MessagingStyle s = shown(ctx, nid); // what is still there from this chat stays above it
        if (s == null) s = new NotificationCompat.MessagingStyle(you());
        s.addMessage(text, System.currentTimeMillis(), person);
        b.setStyle(cut(s)).setShortcutId(id).setLocusId(new LocusIdCompat(id)).setCategory(NotificationCompat.CATEGORY_MESSAGE);
        if (chat != null && !chat.isEmpty()) b.setSubText(chat);
    }

    /** You answered in the notification: your words under the character's. null: that one was not a conversation. */
    static Notification answered(Context ctx, int nid, String text) {
        Notification old = active(ctx, nid);
        NotificationCompat.MessagingStyle s = old == null ? null : NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(old);
        if (s == null) return null;
        s.addMessage(text, System.currentTimeMillis(), (Person) null); // null: you
        return new NotificationCompat.Builder(ctx, old).setStyle(cut(s)).clearActions().setOnlyAlertOnce(true).setSilent(true).build();
    }

    private static Person you() {
        return new Person.Builder().setName("You").build();
    }

    private static NotificationCompat.MessagingStyle cut(NotificationCompat.MessagingStyle s) {
        List<NotificationCompat.MessagingStyle.Message> all = s.getMessages();
        if (all.size() <= KEEP) return s;
        NotificationCompat.MessagingStyle n = new NotificationCompat.MessagingStyle(s.getUser());
        for (NotificationCompat.MessagingStyle.Message m : all.subList(all.size() - KEEP, all.size())) n.addMessage(m);
        return n;
    }

    private static Notification active(Context ctx, int nid) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        try {
            for (StatusBarNotification n : nm.getActiveNotifications()) if (n.getId() == nid) return n.getNotification();
        } catch (RuntimeException ignored) {
            // some phones answer this one with an error: the message is shown alone
        }
        return null;
    }

    private static NotificationCompat.MessagingStyle shown(Context ctx, int nid) {
        Notification n = active(ctx, nid);
        return n == null ? null : NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(n);
    }

    private static IconCompat icon(String base64) {
        if (base64.isEmpty()) return null;
        byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
        Bitmap b = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        return b == null ? null : IconCompat.createWithAdaptiveBitmap(b);
    }

    private static void shortcut(Context ctx, String id, String name, Person person, IconCompat icon, JSONObject p) {
        // pushed again only when it changed: an app in the background may do it a few times a day
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int now = (name + "\n" + p.optString("icon", "")).hashCode();
        if (sp.getInt(id, 0) == now && ids(ctx).contains(id)) return;
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(p.optString("uri", "chronicle://open")));
        i.setClass(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        ShortcutInfoCompat.Builder b = new ShortcutInfoCompat.Builder(ctx, id)
            .setShortLabel(name)
            .setIntent(i)
            .setLongLived(true)
            .setPerson(person)
            .setIsConversation()
            .setLocusId(new LocusIdCompat(id))
            .setCategories(Collections.singleton(CATEGORY))
            .addCapabilityBinding("actions.intent.RECEIVE_MESSAGE")
            .setRank(10); // under "New chat" and the characters in the icon's own menu
        b.setIcon(icon != null ? icon : IconCompat.createWithResource(ctx, R.mipmap.ic_launcher));
        if (ShortcutManagerCompat.pushDynamicShortcut(ctx, b.build())) sp.edit().putInt(id, now).apply();
    }

    private static Set<String> ids(Context ctx) {
        Set<String> out = new HashSet<>();
        for (ShortcutInfoCompat s : ShortcutManagerCompat.getShortcuts(ctx, ShortcutManagerCompat.FLAG_MATCH_DYNAMIC | ShortcutManagerCompat.FLAG_MATCH_CACHED)) {
            if (s.getId().startsWith(PREFIX)) out.add(s.getId());
        }
        return out;
    }

    /** Only these characters may stay (the others were deleted, or their chats locked, or the switch is off). */
    static void keep(Context ctx, Collection<String> characters) {
        List<String> gone = gone(ids(ctx), characters);
        if (gone.isEmpty()) return;
        ShortcutManagerCompat.removeLongLivedShortcuts(ctx, gone);
        SharedPreferences.Editor e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        for (String id : gone) e.remove(id);
        e.apply();
    }

    static List<String> gone(Collection<String> have, Collection<String> characters) {
        List<String> out = new ArrayList<>();
        for (String id : have) if (id.startsWith(PREFIX) && !characters.contains(id.substring(PREFIX.length()))) out.add(id);
        return out;
    }

    /** The character something was shared to, from the shortcut the share sheet names; null: none was picked. */
    static String sharedTo(String shortcut) {
        return shortcut != null && shortcut.startsWith(PREFIX) && shortcut.length() > PREFIX.length() ? shortcut.substring(PREFIX.length()) : null;
    }
}
