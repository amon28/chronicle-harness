package dev.chronicle.app;

/**
 * Which pages in the assistant's browser may reach a server on this phone (127.0.0.1 / localhost). The assistant opens
 * one it started itself, and that page may call the phone's other servers (its own backend). A public page reached from
 * there kept the same right, so any site a local page links to could send requests to every port of the phone, the
 * image engine's too (decision 606). It may now only go back to a server whose page was shown before: a sign-in at
 * Google or GitHub ends that way, by going back to http://localhost:<port>/callback.
 */
final class LocalPages {
    private LocalPages() {}

    /**
     * @param opened    the assistant opened a page of this phone in this browser
     * @param fromLocal the request comes from a page of this phone (or is the assistant's own open)
     * @param mainFrame it is the page itself that goes there, not something a page loads or sends
     * @param shown     the ports of this phone whose pages were shown since that open
     */
    static boolean may(boolean opened, boolean fromLocal, boolean mainFrame, String method, int port, java.util.Set<Integer> shown) {
        if (!opened) return false;
        return fromLocal || (mainFrame && "GET".equalsIgnoreCase(method) && shown.contains(port));
    }

    /**
     * A download on the user's own network (decision 614): only from an address they allowed for the chat, written
     * exactly so, and only when the download began at one – each step again, so a redirect to another device there, a
     * name, or a way back from a public site is refused.
     *
     * @param allowed the chat's addresses (decision 271)
     * @param host    where this step goes
     * @param from    where the step before went (null for the first)
     */
    static boolean lanStep(java.util.Set<String> allowed, String host, String from) {
        return host != null && allowed.contains(host) && (from == null || allowed.contains(from));
    }
}
