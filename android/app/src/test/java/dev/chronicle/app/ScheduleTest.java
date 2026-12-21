package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import org.json.JSONObject;
import org.junit.Test;

/** Decision 541: the noise schedule goes to Anima Turbo's engine only when it is one it has, and not its own. */
public class ScheduleTest {
    private static JSONObject req() throws Exception {
        return LocalDreamPlugin.turboRequest("1girl", 768, 768, 8, 3, "er_sde", false, 0);
    }

    @Test
    public void aKnownScheduleIsSent() throws Exception {
        for (String s : new String[] {"normal", "sgm_uniform", "karras", "exponential", "beta"}) assertEquals(s, LocalDreamPlugin.withSchedule(req(), s).getString("schedule"));
    }

    @Test
    public void simpleUnknownOrNoneIsTheEnginesOwn() throws Exception {
        assertFalse(LocalDreamPlugin.withSchedule(req(), "simple").has("schedule"));
        assertFalse(LocalDreamPlugin.withSchedule(req(), "ddim_uniform").has("schedule"));
        assertFalse(LocalDreamPlugin.withSchedule(req(), null).has("schedule"));
    }

    // decision 542: a masked part may be redrawn freely (1); a whole picture stops at 0.95 unless the model edits
    @Test
    public void aMaskedPartMayChangeFully() {
        assertEquals(1.0, LocalDreamPlugin.denoiseFor(1.0, false, true), 1e-9);
        assertEquals(0.95, LocalDreamPlugin.denoiseFor(1.0, false, false), 1e-9);
        assertEquals(1.0, LocalDreamPlugin.denoiseFor(1.0, true, false), 1e-9);
        assertEquals(0.1, LocalDreamPlugin.denoiseFor(0.0, false, true), 1e-9);
        assertEquals(0.6, LocalDreamPlugin.denoiseFor(Double.NaN, false, true), 1e-9);
    }
}
