package android.net;

import java.net.InetAddress;
import java.util.List;

/** Android's own class is final and empty in the tests: a network's name servers and search domains. */
public class LinkProperties {
    private final List<InetAddress> dns;
    private final String domains;

    public LinkProperties(String domains, List<InetAddress> dns) {
        this.domains = domains;
        this.dns = dns;
    }

    /** The phone's own addresses there. */
    public final List<LinkAddress> own = new java.util.ArrayList<>();

    public List<LinkAddress> getLinkAddresses() {
        return own;
    }

    public List<InetAddress> getDnsServers() {
        return dns;
    }

    public String getDomains() {
        return domains;
    }
}
