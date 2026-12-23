package dev.chronicle.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Collections;
import java.util.Set;
import org.junit.Test;

/** Decision 606: only a page of this phone reaches this phone's servers. */
public class LocalPagesTest {
    private static final Set<Integer> SHOWN = Collections.singleton(3000);

    @Test
    public void aPageOfThisPhoneReachesItsServers() {
        assertTrue(LocalPages.may(true, true, true, "GET", 3000, SHOWN));
        assertTrue(LocalPages.may(true, true, false, "POST", 8000, SHOWN)); // its backend
    }

    @Test
    public void aPublicPageReachedFromItDoesNot() {
        assertFalse(LocalPages.may(true, false, false, "GET", 18081, SHOWN));
        assertFalse(LocalPages.may(true, false, false, "GET", 3000, SHOWN));
        assertFalse(LocalPages.may(true, false, true, "GET", 18081, SHOWN));
        assertFalse(LocalPages.may(true, false, true, "POST", 3000, SHOWN)); // a form it sends by itself
    }

    @Test
    public void aSignInMayGoBackToThePageItCameFrom() {
        assertTrue(LocalPages.may(true, false, true, "GET", 3000, SHOWN));
    }

    @Test
    public void aDownloadOnTheUsersNetworkStaysAtTheAllowedAddresses() {
        java.util.Set<String> allowed = new java.util.HashSet<>(java.util.Arrays.asList("192.168.1.20", "192.168.1.21"));
        assertTrue(LocalPages.lanStep(allowed, "192.168.1.20", null));
        assertTrue(LocalPages.lanStep(allowed, "192.168.1.21", "192.168.1.20"));
        assertFalse(LocalPages.lanStep(allowed, "192.168.1.1", "192.168.1.20")); // the router, by a redirect
        assertFalse(LocalPages.lanStep(allowed, "nas.local", "192.168.1.20")); // a name, whatever it means
        assertFalse(LocalPages.lanStep(allowed, "192.168.1.20", "files.example.com")); // back from outside
        assertFalse(LocalPages.lanStep(Collections.emptySet(), "192.168.1.20", null));
        assertFalse(LocalPages.lanStep(allowed, null, null));
    }

    @Test
    public void nothingWithoutTheAssistantOpeningOne() {
        assertFalse(LocalPages.may(false, true, true, "GET", 3000, SHOWN));
    }
}
