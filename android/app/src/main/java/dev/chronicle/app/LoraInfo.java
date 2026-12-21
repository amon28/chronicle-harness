package dev.chronicle.app;

import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Decision 369: what a LoRA file holds for Anima Turbo's slot graphs, read from its .safetensors header only (the
 * engine reads the numbers, lora.cpp): how many of the drawing model's layers it changes, its largest rank, whose
 * names it uses, or why it cannot be used. The names are the engine's (lora.cpp loraKey): kohya's
 * lora_unet_blocks_N_<layer> and diffusion-pipe's (PEFT) diffusion_model.blocks.N.<layer>, with lora_down/up, lora_A/B
 * and alpha.
 */
final class LoraInfo {
    final int layers, rank, maxBlock;

    /** Decision 554: the blocks of the model the LoRA was made for: 28 (Anima) or 40 (Anima 2.9B). */
    int blocks() {
        return maxBlock >= 28 ? 40 : 28;
    }
    final String format, why;
    /**
     * Decision 370: the words the file says it was trained with: its trigger words (at most MAX_TRIGGERS), then the
     * caption tags used most (at most MAX_TAGS).
     */
    java.util.List<String> triggers = new java.util.ArrayList<>(), tags = new java.util.ArrayList<>();

    static final int MAX_TRIGGERS = 8, MAX_TAGS = 12;

    private LoraInfo(int layers, int rank, int maxBlock, String format, String why) {
        this.layers = layers;
        this.rank = rank;
        this.maxBlock = maxBlock;
        this.format = format;
        this.why = why;
    }

    /** The largest header taken: a LoRA's is tens of kB; a whole checkpoint's a few MB. */
    static final int MAX_HEADER = 16 << 20;

    /** The header of a .safetensors file. */
    static String header(File f) throws IOException {
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] h = head(in, f.length());
            return new String(h, 8, h.length - 8, StandardCharsets.UTF_8);
        }
    }

    /**
     * The first bytes of a .safetensors stream: its 8-byte length and its JSON header, read before the rest is copied, so
     * a file that is not a LoRA is refused without copying it. size: the file's length, or −1 when not known.
     */
    static byte[] head(InputStream s, long size) throws IOException {
        DataInputStream in = new DataInputStream(s);
        byte[] len = new byte[8];
        in.readFully(len);
        long n = 0;
        for (int i = 7; i >= 0; i--) n = (n << 8) | (len[i] & 0xff);
        if (n < 2 || n > MAX_HEADER || (size >= 0 && n > size - 8)) throw new IOException("not a .safetensors file");
        byte[] h = new byte[8 + (int) n];
        System.arraycopy(len, 0, h, 0, 8);
        in.readFully(h, 8, (int) n);
        return h;
    }

    static LoraInfo read(File f) {
        try {
            return of(header(f));
        } catch (Exception | OutOfMemoryError e) {
            return new LoraInfo(0, 0, -1, "", "it is not a .safetensors file");
        }
    }

    /** From the bytes head() read. */
    static LoraInfo ofHead(byte[] h) {
        return of(new String(h, 8, h.length - 8, StandardCharsets.UTF_8));
    }

    private static final Map<String, String> TARGETS = new HashMap<>();
    static {
        String[][] t = { { "self_attn_q_proj", "sa_q" }, { "self_attn_k_proj", "sa_k" }, { "self_attn_v_proj", "sa_v" }, { "self_attn_output_proj", "sa_o" },
                { "cross_attn_q_proj", "ca_q" }, { "cross_attn_k_proj", "ca_k" }, { "cross_attn_v_proj", "ca_v" }, { "cross_attn_output_proj", "ca_o" },
                { "mlp_layer1", "mlp1" }, { "mlp_layer2", "mlp2" }, { "adaln_modulation_self_attn_1", "msa1" }, { "adaln_modulation_self_attn_2", "msa2" },
                { "adaln_modulation_cross_attn_1", "mca1" }, { "adaln_modulation_cross_attn_2", "mca2" }, { "adaln_modulation_mlp_1", "mml1" },
                { "adaln_modulation_mlp_2", "mml2" } };
        for (String[] p : t) TARGETS.put(p[0], p[1]);
    }

    /** "block target kind" (kind: down, up, alpha) for a tensor of a drawing block's layer, else null – as lora.cpp. */
    static String[] key(String name) {
        String[][] ends = { { ".lora_down.weight", "down" }, { ".lora_up.weight", "up" }, { ".lora_A.weight", "down" }, { ".lora_B.weight", "up" }, { ".alpha", "alpha" } };
        String stem = null, kind = null;
        for (String[] e : ends)
            if (name.endsWith(e[0])) {
                stem = name.substring(0, name.length() - e[0].length());
                kind = e[1];
                break;
            }
        if (stem == null) return null;
        String rest;
        if (stem.startsWith("lora_unet_")) rest = stem.substring(10);
        else {
            rest = stem;
            boolean more = true;
            while (more) {
                more = false;
                for (String p : new String[] { "base_model.model.", "model.", "diffusion_model.", "transformer.", "net." })
                    if (rest.startsWith(p)) {
                        rest = rest.substring(p.length());
                        more = true;
                    }
            }
        }
        if (!rest.startsWith("blocks") || rest.length() < 8 || (rest.charAt(6) != '.' && rest.charAt(6) != '_')) return null;
        int i = 7, digits = 0, block = 0;
        while (i < rest.length() && Character.isDigit(rest.charAt(i)) && digits < 4) {
            block = block * 10 + (rest.charAt(i++) - '0');
            digits++;
        }
        if (digits == 0 || i >= rest.length() || (rest.charAt(i) != '.' && rest.charAt(i) != '_')) return null;
        String target = TARGETS.get(rest.substring(i + 1).replace('.', '_'));
        return target == null ? null : new String[] { String.valueOf(block), target, kind };
    }

    /** From a header's JSON. */
    static LoraInfo of(String json) {
        JSONObject h;
        try {
            h = new JSONObject(json);
        } catch (Exception e) {
            return new LoraInfo(0, 0, -1, "", "it is not a .safetensors file");
        }
        Map<String, int[]> pairs = new HashMap<>(); // "block target" → {down rank, has up}
        int rank = 0, maxBlock = -1, kohya = 0, peft = 0, qIn = -1;
        for (Iterator<String> it = h.keys(); it.hasNext();) {
            String n = it.next();
            if (n.contains("dora_scale")) return new LoraInfo(0, 0, -1, "", "it is a DoRA, which Anima Turbo cannot use yet");
            if (n.contains("hada_w") || n.contains("lokr_w")) return new LoraInfo(0, 0, -1, "", "it is a LoHa or LoKr (LyCORIS); a plain LoRA or LoCon works");
            String[] k = key(n);
            if (k == null) continue;
            if (n.startsWith("lora_unet_")) kohya++;
            else peft++;
            int[] p = pairs.computeIfAbsent(k[0] + " " + k[1], x -> new int[2]);
            maxBlock = Math.max(maxBlock, Integer.parseInt(k[0]));
            JSONObject t = h.optJSONObject(n);
            JSONArray shape = t == null ? null : t.optJSONArray("shape");
            if ("down".equals(k[2]) && shape != null && shape.length() >= 2) {
                p[0] = shape.optInt(0);
                rank = Math.max(rank, p[0]);
                if ("sa_q".equals(k[1])) qIn = shape.optInt(1);
            } else if ("up".equals(k[2])) p[1] = 1;
        }
        int layers = 0;
        for (int[] p : pairs.values())
            if (p[0] > 0 && p[1] == 1) layers++;
        String format = kohya >= peft ? "kohya" : "diffusion-pipe";
        if (layers == 0) return new LoraInfo(0, 0, -1, "", "it has nothing for Anima's drawing layers – a LoRA for another model?");
        // Anima's blocks are 2048 wide and 28 deep: a LoRA for a bigger model of the same names (Cosmos 14B) is not ours.
        // Decision 554: Anima 2.9B (JANIMA) has 40 blocks of the same width; its LoRAs are kept, and the engine refuses
        // them on a 28-block model (lora.cpp) – the app does not know a model's blocks before it is loaded
        if ((qIn > 0 && qIn != 2048) || maxBlock >= 40) return new LoraInfo(layers, rank, maxBlock, format, "it is for a model of another size than Anima (layers " + (qIn > 0 ? qIn : "?") + " wide, " + (maxBlock + 1) + " blocks)");
        LoraInfo ok = new LoraInfo(layers, rank, maxBlock, format, "");
        words(h.optJSONObject("__metadata__"), ok);
        return ok;
    }

    /** A word as shown and put into a prompt: one line, no control characters, at most 60 characters; "" when none. */
    static String cleanWord(String w) {
        if (w == null) return "";
        String t = w.replaceAll("[\\p{Cntrl}\\p{Cf}]+", " ").replaceAll("\\s+", " ").trim();
        return t.length() > 60 ? "" : t;
    }

    /**
     * Decision 370: the trigger words a LoRA's header may hold. Kohya's sd-scripts write their training metadata into
     * the file: a trigger phrase (modelspec.trigger_phrase, when given), the training folders (ss_dataset_dirs: images
     * in each) and how often each caption tag was used in each folder (ss_tag_frequency), in the order first seen. A
     * trigger word leads every caption of its folder, so it is the folder's first tag, found in all of its images; older
     * folders are also named "<repeats>_<trigger>". Other trainers (diffusion-pipe) write none: then the user types them.
     */
    static void words(JSONObject meta, LoraInfo into) {
        if (meta == null) return;
        java.util.LinkedHashMap<String, String> trig = new java.util.LinkedHashMap<>(); // lower case → as written
        for (String w : meta.optString("modelspec.trigger_phrase", "").split(",")) add(trig, w);
        Map<String, Long> images = new HashMap<>();
        try {
            JSONObject dirs = new JSONObject(meta.optString("ss_dataset_dirs", "{}"));
            for (Iterator<String> it = dirs.keys(); it.hasNext();) {
                String d = it.next();
                JSONObject o = dirs.optJSONObject(d);
                if (o != null && o.optLong("img_count") > 0) images.put(d, o.optLong("img_count"));
            }
        } catch (Exception ignored) {
            // not JSON: each folder's largest count stands in
        }
        Map<String, Long> use = new HashMap<>();
        try {
            for (Map.Entry<String, java.util.LinkedHashMap<String, Long>> dir : orderedCounts(meta.optString("ss_tag_frequency", "")).entrySet()) {
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("^\\d+_(.+)$").matcher(dir.getKey());
                java.util.LinkedHashMap<String, Long> counts = dir.getValue();
                if (m.matches()) add(trig, m.group(1));
                else if (!counts.isEmpty()) {
                    long all = images.containsKey(dir.getKey()) ? images.get(dir.getKey()) : java.util.Collections.max(counts.values());
                    Map.Entry<String, Long> first = counts.entrySet().iterator().next();
                    if (all > 1 && first.getValue() >= all) add(trig, first.getKey());
                }
                for (Map.Entry<String, Long> e : counts.entrySet()) use.merge(e.getKey(), e.getValue(), Long::sum);
            }
        } catch (Exception ignored) {
            // not the JSON kohya writes: no tags
        }
        java.util.List<Map.Entry<String, Long>> byUse = new java.util.ArrayList<>(use.entrySet());
        byUse.sort((x, y) -> !x.getValue().equals(y.getValue()) ? y.getValue().compareTo(x.getValue()) : x.getKey().compareTo(y.getKey()));
        java.util.LinkedHashMap<String, String> tg = new java.util.LinkedHashMap<>();
        for (Map.Entry<String, Long> e : byUse) {
            if (tg.size() >= MAX_TAGS) break;
            String c = cleanWord(e.getKey());
            if (!c.isEmpty() && !trig.containsKey(c.toLowerCase(java.util.Locale.ROOT))) add(tg, c);
        }
        into.triggers = new java.util.ArrayList<>(trig.values());
        while (into.triggers.size() > MAX_TRIGGERS) into.triggers.remove(into.triggers.size() - 1);
        into.tags = new java.util.ArrayList<>(tg.values());
    }

    /**
     * {"folder": {"tag": count, …}, …} in the order written. org.json's JSONObject keeps no order off the phone (and
     * promises none on it), and the order says which tag led the captions.
     */
    static java.util.LinkedHashMap<String, java.util.LinkedHashMap<String, Long>> orderedCounts(String text) throws Exception {
        java.util.LinkedHashMap<String, java.util.LinkedHashMap<String, Long>> out = new java.util.LinkedHashMap<>();
        if (text == null || text.trim().isEmpty()) return out;
        org.json.JSONTokener t = new org.json.JSONTokener(text);
        object(t, dir -> {
            java.util.LinkedHashMap<String, Long> counts = new java.util.LinkedHashMap<>();
            object(t, tag -> {
                Object v = t.nextValue();
                counts.put(tag, v instanceof Number ? ((Number) v).longValue() : 0L);
            });
            out.put(dir, counts);
        });
        return out;
    }

    private interface Key {
        void read(String key) throws Exception;
    }

    /** One JSON object's members in order: each key, then its value read by `each`. */
    private static void object(org.json.JSONTokener t, Key each) throws Exception {
        if (t.nextClean() != '{') throw new Exception("not an object");
        if (t.nextClean() == '}') return;
        t.back();
        for (;;) {
            if (t.nextClean() != '"') throw new Exception("not a key");
            String k = t.nextString('"');
            if (t.nextClean() != ':') throw new Exception("no colon");
            each.read(k);
            char c = t.nextClean();
            if (c == '}') return;
            if (c != ',') throw new Exception("no comma");
        }
    }

    private static void add(Map<String, String> out, String w) {
        String c = cleanWord(w);
        if (!c.isEmpty()) out.putIfAbsent(c.toLowerCase(java.util.Locale.ROOT), c);
    }
}
