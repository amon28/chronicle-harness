package dev.chronicle.app;

import static org.junit.Assert.assertEquals;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

import org.json.JSONObject;
import org.junit.Test;

/** Decision 359: an Anima Turbo guide picture as the engine reads it. */
public class GuideInputTest {
    @Test
    public void pixelsBecomeGreyFloatsInOrder() {
        int[] px = { 0xff000000, 0xffffffff, 0xffff0000, 0xff00ff00, 0xff0000ff, 0x00808080 };
        ByteBuffer b = ByteBuffer.wrap(GuideInput.grey(px)).order(ByteOrder.LITTLE_ENDIAN);
        assertEquals(24, b.capacity());
        float[] want = { 0f, 1f, 0.299f, 0.587f, 0.114f, 128 / 255f }; // alpha does not count
        for (float v : want) assertEquals(v, b.getFloat(), 1e-6);
    }

    @Test
    public void strengthIsKeptInRange() {
        assertEquals(1.0, GuideInput.strength(null), 0);
        assertEquals(1.0, GuideInput.strength(Double.NaN), 0);
        assertEquals(0.1, GuideInput.strength(0.0), 0);
        assertEquals(2.0, GuideInput.strength(9.0), 0);
        assertEquals(0.75, GuideInput.strength(0.75), 0);
    }

    @Test
    public void theRequestCarriesTheGuide() throws Exception {
        JSONObject r = GuideInput.add(LocalDreamPlugin.turboRequest("1girl", 768, 768, 8, 3, "euler", false, 0), "/c/g.raw", "/m/anima-guide.bin", 0.8);
        assertEquals("/c/g.raw", r.getString("guide"));
        assertEquals("/m/anima-guide.bin", r.getString("guideBin"));
        assertEquals(0.8, r.getDouble("guideStrength"), 0);
        assertEquals(0.5, r.getDouble("guideEnd"), 0);
        assertEquals(768, r.getInt("width"));
    }

    @Test
    public void theTurboEngineGetsItsOwnSamplersAndEulerForTheRest() throws Exception {
        for (String s : new String[] { "euler", "euler_a", "dpm", "er_sde", "res_multistep" })
            assertEquals(s, LocalDreamPlugin.turboRequest("1girl", 768, 768, 8, 3, s, false, 0).getString("sampler")); // decision 362
        for (String s : new String[] { "lcm", "dpm_sde", "", "nonsense" })
            assertEquals("euler", LocalDreamPlugin.turboRequest("1girl", 768, 768, 8, 3, s, false, 0).getString("sampler"));
    }

    @Test
    public void cfgAboveOneCarriesWhatToLeaveOut() throws Exception { // decision 365
        JSONObject one = LocalDreamPlugin.withCfg(LocalDreamPlugin.turboRequest("1girl", 768, 768, 8, 3, "euler", false, 0), 1.0, "blurry");
        assertEquals(1.0, one.getDouble("cfg"), 0);
        assertEquals(false, one.has("negative"));
        JSONObject three = LocalDreamPlugin.withCfg(LocalDreamPlugin.turboRequest("1girl", 768, 768, 8, 3, "euler", false, 0), 3.5, "blurry");
        assertEquals(3.5, three.getDouble("cfg"), 0);
        assertEquals("blurry", three.getString("negative"));
        assertEquals(12.0, LocalDreamPlugin.withCfg(new JSONObject(), 40.0, "").getDouble("cfg"), 0);
        assertEquals(1.0, LocalDreamPlugin.withCfg(new JSONObject(), null, "").getDouble("cfg"), 0);
        assertEquals(1.0, LocalDreamPlugin.withCfg(new JSONObject(), Double.NaN, "").getDouble("cfg"), 0);
        assertEquals("", LocalDreamPlugin.withCfg(new JSONObject(), 2.0, null).getString("negative"));
    }

    @Test
    public void cfgOnPartOfTheSteps() throws Exception { // decision 372
        java.util.function.BiFunction<Double, Integer, JSONObject> req = (cfg, part) -> {
            try {
                return LocalDreamPlugin.withCfg(LocalDreamPlugin.turboRequest("1girl", 768, 768, 8, 3, "euler", false, 0), cfg, "", part);
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        };
        assertEquals(6, req.apply(3.0, 6).getInt("cfgSteps"));
        assertEquals(1, req.apply(3.0, 1).getInt("cfgSteps"));
        assertEquals(false, req.apply(3.0, 8).has("cfgSteps")); // all the steps: not sent
        assertEquals(false, req.apply(3.0, 20).has("cfgSteps"));
        assertEquals(false, req.apply(3.0, 0).has("cfgSteps"));
        assertEquals(false, req.apply(3.0, -2).has("cfgSteps"));
        assertEquals(false, req.apply(3.0, null).has("cfgSteps"));
        assertEquals(false, req.apply(1.0, 4).has("cfgSteps")); // no CFG: nothing to cut
    }
}
