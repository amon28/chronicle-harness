package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Decision 369: LoRA files for Anima Turbo's slot graphs – their names, headers, and what reaches the engine. */
public class LoraTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void namesAsTheEngineReadsThem() {
        assertArrayEquals(new String[] { "12", "sa_q", "down" }, LoraInfo.key("lora_unet_blocks_12_self_attn_q_proj.lora_down.weight"));
        assertArrayEquals(new String[] { "0", "mlp2", "up" }, LoraInfo.key("lora_unet_blocks_0_mlp_layer2.lora_up.weight"));
        assertArrayEquals(new String[] { "27", "ca_o", "alpha" }, LoraInfo.key("lora_unet_blocks_27_cross_attn_output_proj.alpha"));
        assertArrayEquals(new String[] { "3", "ca_k", "down" }, LoraInfo.key("diffusion_model.blocks.3.cross_attn.k_proj.lora_A.weight"));
        assertArrayEquals(new String[] { "3", "mml2", "up" }, LoraInfo.key("diffusion_model.blocks.3.adaln_modulation_mlp.2.lora_B.weight"));
        assertArrayEquals(new String[] { "5", "mlp1", "down" }, LoraInfo.key("base_model.model.net.blocks.5.mlp.layer1.lora_A.weight"));
        assertNull(LoraInfo.key("diffusion_model.llm_adapter.blocks.0.self_attn.q_proj.lora_A.weight"));
        assertNull(LoraInfo.key("lora_unet_llm_adapter_blocks_0_self_attn_q_proj.lora_down.weight"));
        assertNull(LoraInfo.key("lora_te_layers_0_self_attn_q_proj.lora_down.weight"));
        assertNull(LoraInfo.key("lora_unet_blocks_0_self_attn_q_norm.lora_down.weight"));
        assertNull(LoraInfo.key("lora_unet_blocks_0_self_attn_q_proj.weight"));
    }

    private static String header(String... kv) throws Exception {
        JSONObject h = new JSONObject();
        h.put("__metadata__", new JSONObject().put("ss_network_module", "networks.lora_anima"));
        long at = 0;
        for (int i = 0; i < kv.length; i += 2) {
            String[] dims = kv[i + 1].split("x");
            JSONArray shape = new JSONArray();
            long n = 1;
            for (String d : dims)
                if (!d.isEmpty()) {
                    shape.put(Integer.parseInt(d));
                    n *= Integer.parseInt(d);
                }
            h.put(kv[i], new JSONObject().put("dtype", "F16").put("shape", shape).put("data_offsets", new JSONArray().put(at).put(at + 2 * n)));
            at += 2 * n;
        }
        return h.toString();
    }

    @Test
    public void aKohyaLoraIsCounted() throws Exception {
        LoraInfo i = LoraInfo.of(header("lora_unet_blocks_0_self_attn_q_proj.lora_down.weight", "8x2048", "lora_unet_blocks_0_self_attn_q_proj.lora_up.weight", "2048x8",
                "lora_unet_blocks_0_self_attn_q_proj.alpha", "", "lora_unet_blocks_27_mlp_layer1.lora_down.weight", "16x2048", "lora_unet_blocks_27_mlp_layer1.lora_up.weight", "8192x16",
                "lora_te_x.lora_down.weight", "4x4"));
        assertEquals("", i.why);
        assertEquals(2, i.layers);
        assertEquals(16, i.rank);
        assertEquals("kohya", i.format);
    }

    @Test
    public void aDiffusionPipeLoraIsCounted() throws Exception {
        LoraInfo i = LoraInfo.of(header("diffusion_model.blocks.4.cross_attn.v_proj.lora_A.weight", "32x1024", "diffusion_model.blocks.4.cross_attn.v_proj.lora_B.weight", "2048x32"));
        assertEquals("", i.why);
        assertEquals(1, i.layers);
        assertEquals(32, i.rank);
        assertEquals("diffusion-pipe", i.format);
    }

    @Test
    public void whatCannotBeUsedSaysWhy() throws Exception {
        assertTrue(LoraInfo.of(header("lora_unet_down_blocks_0_attentions_0_proj_in.lora_down.weight", "4x320")).why.contains("another model"));
        assertTrue(LoraInfo.of(header("lora_unet_blocks_0_mlp_layer1.dora_scale", "1x2048")).why.contains("DoRA"));
        assertTrue(LoraInfo.of(header("lora_unet_blocks_0_mlp_layer1.hada_w1_a", "4x4")).why.contains("LoHa"));
        // the same names on a bigger model (Cosmos 14B: 5120 wide, 36 blocks)
        assertTrue(LoraInfo.of(header("lora_unet_blocks_0_self_attn_q_proj.lora_down.weight", "8x5120", "lora_unet_blocks_0_self_attn_q_proj.lora_up.weight", "5120x8")).why.contains("another size"));
        // decision 554: up to block 39 is Anima 2.9B's (kept; the engine refuses it on a 28-block model); 40 and past are not
        LoraInfo b40 = LoraInfo.of(header("lora_unet_blocks_35_mlp_layer1.lora_down.weight", "8x2048", "lora_unet_blocks_35_mlp_layer1.lora_up.weight", "8192x8"));
        assertEquals("", b40.why);
        assertEquals(40, b40.blocks());
        assertEquals(28, LoraInfo.of(header("lora_unet_blocks_27_mlp_layer1.lora_down.weight", "8x2048", "lora_unet_blocks_27_mlp_layer1.lora_up.weight", "8192x8")).blocks());
        assertTrue(LoraInfo.of(header("lora_unet_blocks_40_mlp_layer1.lora_down.weight", "8x2048", "lora_unet_blocks_40_mlp_layer1.lora_up.weight", "8192x8")).why.contains("another size"));
        assertTrue(LoraInfo.of("not json").why.contains("not a .safetensors"));
    }

    @Test
    public void aFileIsReadByItsHeader() throws Exception {
        File f = tmp.newFile("x.safetensors");
        byte[] h = header("lora_unet_blocks_1_self_attn_v_proj.lora_down.weight", "4x2048", "lora_unet_blocks_1_self_attn_v_proj.lora_up.weight", "2048x4").getBytes(StandardCharsets.UTF_8);
        try (FileOutputStream o = new FileOutputStream(f)) {
            long n = h.length;
            for (int i = 0; i < 8; i++) o.write((int) (n >> (8 * i)) & 0xff);
            o.write(h);
            o.write(new byte[2 * (4 * 2048 + 2048 * 4)]);
        }
        LoraInfo i = LoraInfo.read(f);
        assertEquals("", i.why);
        assertEquals(1, i.layers);
        assertEquals(4, i.rank);
        File bad = tmp.newFile("bad.safetensors");
        try (FileOutputStream o = new FileOutputStream(bad)) {
            o.write(new byte[] { (byte) 0xff, (byte) 0xff, 0, 0, 0, 0, 0, 0, '{', '}' });
        }
        assertTrue(LoraInfo.read(bad).why.contains("not a .safetensors"));
    }

    @Test
    public void theHeaderIsReadBeforeTheRestIsCopied() throws Exception {
        byte[] h = header("lora_unet_blocks_1_self_attn_v_proj.lora_down.weight", "4x2048", "lora_unet_blocks_1_self_attn_v_proj.lora_up.weight", "2048x4").getBytes(StandardCharsets.UTF_8);
        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
        for (int i = 0; i < 8; i++) b.write((int) ((long) h.length >> (8 * i)) & 0xff);
        b.write(h);
        b.write(new byte[100]);
        java.io.ByteArrayInputStream in = new java.io.ByteArrayInputStream(b.toByteArray());
        byte[] head = LoraInfo.head(in, b.size());
        assertEquals(8 + h.length, head.length);
        assertEquals(100, in.available()); // the rest is left for the copy
        assertEquals(1, LoraInfo.ofHead(head).layers);
        // a header length past the cap (or the file) is refused without reading it
        for (long n : new long[] { (long) LoraInfo.MAX_HEADER + 1, 1L << 40, 200 }) {
            java.io.ByteArrayOutputStream x = new java.io.ByteArrayOutputStream();
            for (int i = 0; i < 8; i++) x.write((int) (n >> (8 * i)) & 0xff);
            x.write(new byte[50]);
            try {
                LoraInfo.head(new java.io.ByteArrayInputStream(x.toByteArray()), x.size());
                fail("read a header of " + n);
            } catch (java.io.IOException expected) {
            }
        }
    }

    @Test
    public void twoNamesMadePlainAlikeAreKeptApart() throws Exception {
        File dir = tmp.newFolder("loras");
        assertEquals("My_LoRA.safetensors", LocalDreamPlugin.loraTarget(dir, "My_LoRA.safetensors", 10).getName());
        try (FileOutputStream o = new FileOutputStream(new File(dir, "My_LoRA.safetensors"))) {
            o.write(new byte[10]);
        }
        // the same file picked again replaces it; another of that name is put beside it
        assertEquals("My_LoRA.safetensors", LocalDreamPlugin.loraTarget(dir, "My_LoRA.safetensors", 10).getName());
        assertEquals("My_LoRA_2.safetensors", LocalDreamPlugin.loraTarget(dir, "My_LoRA.safetensors", 11).getName());
        assertEquals("My_LoRA_2.safetensors", LocalDreamPlugin.loraTarget(dir, "My_LoRA.safetensors", -1).getName());
        try (FileOutputStream o = new FileOutputStream(new File(dir, "My_LoRA_2.safetensors"))) {
            o.write(new byte[11]);
        }
        assertEquals("My_LoRA_3.safetensors", LocalDreamPlugin.loraTarget(dir, "My_LoRA.safetensors", 12).getName());
    }

    @Test
    public void triggerWordsFromKohyasMetadata() throws Exception {
        String layers = "\"lora_unet_blocks_1_self_attn_v_proj.lora_down.weight\":{\"dtype\":\"F16\",\"shape\":[4,2048],\"data_offsets\":[0,1]},"
                + "\"lora_unet_blocks_1_self_attn_v_proj.lora_up.weight\":{\"dtype\":\"F16\",\"shape\":[2048,4],\"data_offsets\":[1,2]}";
        // as sd-scripts writes them: JSON in strings; each folder's tags in the order first seen, its trigger leading
        String freq = "{\"default\": {\"zzzcharadefault\": 250, \"blue sky\": 14, \"blush\": 129, \"white dress\": 250, \"pink hair\": 250},"
                + " \"moonlight\": {\"zzzcharamoon\": 250, \"black dress\": 236, \"pink hair\": 250},"
                + " \"alt\": {\"zzzcharaalt\": 78, \"black wings\": 20, \"pink hair\": 70},"
                + " \"extra\": {\"blush\": 3, \"smile\": 9}}"; // a folder whose first tag is not in all its images: no trigger
        String dirs = "{\"default\": {\"n_repeats\": 2, \"img_count\": 250}, \"moonlight\": {\"n_repeats\": 2, \"img_count\": 250}, \"alt\": {\"n_repeats\": 1, \"img_count\": 78}, \"extra\": {\"n_repeats\": 1, \"img_count\": 9}}";
        JSONObject meta = new JSONObject().put("ss_tag_frequency", freq).put("ss_dataset_dirs", dirs);
        LoraInfo i = LoraInfo.of("{" + layers + ",\"__metadata__\":" + meta + "}");
        assertEquals(Arrays.asList("zzzcharadefault", "zzzcharamoon", "zzzcharaalt"), i.triggers);
        assertEquals(Arrays.asList("pink hair", "white dress", "black dress", "blush", "black wings", "blue sky", "smile"), i.tags);
        // a trigger phrase comes first; older folders named "<repeats>_<trigger>" are triggers too
        meta.put("modelspec.trigger_phrase", "chara, Pink Hair");
        meta.put("ss_tag_frequency", "{\"10_oldchara\": {\"1girl\": 5, \"oldchara\": 5}}");
        meta.remove("ss_dataset_dirs");
        i = LoraInfo.of("{" + layers + ",\"__metadata__\":" + meta + "}");
        assertEquals(Arrays.asList("chara", "Pink Hair", "oldchara"), i.triggers); // the folder's name, not its first tag
        assertEquals(Arrays.asList("1girl"), i.tags);
        // with no folder counts the largest count stands in for "all its images"
        i = LoraInfo.of("{" + layers + ",\"__metadata__\":" + new JSONObject().put("ss_tag_frequency", "{\"a\": {\"trig\": 5, \"x\": 5, \"y\": 2}}") + "}");
        assertEquals(Arrays.asList("trig"), i.triggers);
        // at most 12 tags
        StringBuilder many = new StringBuilder("{\"img\": {");
        for (int k = 0; k < 30; k++) many.append(k == 0 ? "" : ",").append("\"tag").append(k).append("\": ").append(100 - k);
        i = LoraInfo.of("{" + layers + ",\"__metadata__\":" + new JSONObject().put("ss_tag_frequency", many + "}}") + "}");
        assertEquals(Arrays.asList("tag0"), i.triggers);
        assertEquals(LoraInfo.MAX_TAGS, i.tags.size());
        assertEquals("tag1", i.tags.get(0));
        // nothing, or something that is not JSON: no words, and the LoRA is still fine
        for (String m : new String[] { "", ",\"__metadata__\":{\"format\":\"pt\"}", ",\"__metadata__\":{\"ss_tag_frequency\":\"{not json\"}" }) {
            i = LoraInfo.of("{" + layers + m + "}");
            assertEquals("", i.why);
            assertTrue(i.triggers.isEmpty() && i.tags.isEmpty());
        }
        // words as shown: one line, no control characters, not too long
        assertEquals("a b", LoraInfo.cleanWord(" a\n‮b "));
        assertEquals("", LoraInfo.cleanWord(new String(new char[61]).replace('\0', 'x')));
    }

    @Test
    public void fileNamesKeptOnThePhone() {
        assertEquals("My_LoRA_v2_.safetensors", LocalDreamPlugin.loraFileNameOf("My LoRA (v2).safetensors"));
        assertEquals("lora.safetensors", LocalDreamPlugin.loraFileNameOf("..safetensors"));
        assertEquals("a.b-c.safetensors", LocalDreamPlugin.loraFileNameOf("a.b-c.safetensors"));
        assertEquals(80 + ".safetensors".length(), LocalDreamPlugin.loraFileNameOf(new String(new char[200]).replace('\0', 'x') + ".safetensors").length());
        assertTrue(LocalDreamPlugin.loraName("x.safetensors"));
        for (String n : new String[] { "../x.safetensors", "x/y.safetensors", ".x.safetensors", "x.bin", "", null }) assertTrue(n, !LocalDreamPlugin.loraName(n));
    }

    @Test
    public void whatReachesTheEngine() throws Exception {
        File dir = tmp.newFolder("anima-loras");
        new File(dir, "a.safetensors").createNewFile();
        new File(dir, "b.safetensors").createNewFile();
        JSONArray picks = new JSONArray("[{\"file\":\"a.safetensors\",\"strength\":0.8},{\"file\":\"b.safetensors\",\"strength\":9},{\"file\":\"a.safetensors\",\"strength\":1},{\"file\":\"b.safetensors\",\"strength\":0}]");
        JSONArray out = LocalDreamPlugin.turboLoras(dir, picks);
        assertEquals(2, out.length());
        assertEquals(new File(dir, "a.safetensors").getAbsolutePath(), out.getJSONObject(0).getString("path"));
        assertEquals(0.8, out.getJSONObject(0).getDouble("strength"), 0);
        assertEquals(2, out.getJSONObject(1).getDouble("strength"), 0); // up to 2
        assertEquals(0, LocalDreamPlugin.turboLoras(dir, null).length());
        for (String bad : new String[] { "[{\"file\":\"../x.safetensors\"}]", "[{\"file\":\"gone.safetensors\"}]" })
            try {
                LocalDreamPlugin.turboLoras(dir, new JSONArray(bad));
                fail(bad);
            } catch (IllegalArgumentException | IllegalStateException expected) {
                // refused
            }
        for (String n : new String[] { "c", "d", "e" }) new File(dir, n + ".safetensors").createNewFile();
        try {
            LocalDreamPlugin.turboLoras(dir, new JSONArray("[{\"file\":\"a.safetensors\"},{\"file\":\"b.safetensors\"},{\"file\":\"c.safetensors\"},{\"file\":\"d.safetensors\"},{\"file\":\"e.safetensors\"}]"));
            fail("five");
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage().contains("at most 4"));
        }
    }

    @Test
    public void sizesWithLoraSlots() throws Exception {
        File[] parts = new File[4];
        for (int k = 0; k < 4; k++) {
            parts[k] = tmp.newFile("part" + k + ".bin");
            try (FileOutputStream o = new FileOutputStream(parts[k])) {
                // every piece: 512 and 768 plain, 768 with slots; piece 2 also has 512 with slots, which the others lack
                String names = "\u0000s512x512\u0000s768x768\u0000l768x768\u0000" + (k == 2 ? "l512x512\u0000" : "") + "lora_out\u0000";
                o.write(names.getBytes(StandardCharsets.ISO_8859_1));
            }
        }
        File dec = tmp.newFile("dec.bin");
        try (FileOutputStream o = new FileOutputStream(dec)) {
            o.write("\u0000s512x512\u0000s768x768\u0000".getBytes(StandardCharsets.ISO_8859_1));
        }
        TurboSizes.Scan s = TurboSizes.scan(() -> false, parts, dec);
        assertEquals(Arrays.asList("512x512", "768x768"), s.sizes);
        assertEquals(Arrays.asList("768x768"), s.loraSizes);
        // a build without slots: none
        try (FileOutputStream o = new FileOutputStream(parts[0])) {
            o.write("\u0000s512x512\u0000s768x768\u0000".getBytes(StandardCharsets.ISO_8859_1));
        }
        assertEquals(Arrays.asList(), TurboSizes.scan(() -> false, parts, dec).loraSizes);
        // and the plain sizes as before
        assertEquals(Arrays.asList("512x512", "768x768"), TurboSizes.of(() -> false, parts[0], parts[1], dec));
    }
}
