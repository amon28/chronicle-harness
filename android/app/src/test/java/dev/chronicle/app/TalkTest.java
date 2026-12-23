package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

/** Decision 610: which characters Android keeps a conversation for, and which one something was shared to. */
public class TalkTest {
    @Test
    public void onlyCharactersThatAreGoneAreTakenAway() {
        assertEquals(Collections.singletonList("talk_b"), Talk.gone(Arrays.asList("talk_a", "talk_b", "persona_b", "new_chat"), Arrays.asList("a", "c")));
        assertEquals(Collections.emptyList(), Talk.gone(Collections.<String>emptyList(), Collections.<String>emptyList()));
    }

    @Test
    public void aShareNamesACharacterOrNobody() {
        assertEquals("mia-1", Talk.sharedTo("talk_mia-1"));
        assertNull(Talk.sharedTo("talk_"));
        assertNull(Talk.sharedTo("persona_mia"));
        assertNull(Talk.sharedTo(null));
    }
}
