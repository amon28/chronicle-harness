package dev.chronicle.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import org.junit.Test;

/** Decision 606: a link or a share the app was opened with counts once. */
public class LaunchTest {
    @Test
    public void aFreshStartKeepsItsLink() {
        assertFalse(Launch.again(false, 0));
        assertFalse(Launch.again(false, Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP));
    }

    @Test
    public void aRebuiltScreenAndTheRecentAppsDoNot() {
        assertTrue(Launch.again(true, 0));
        assertTrue(Launch.again(false, Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY));
    }
}
