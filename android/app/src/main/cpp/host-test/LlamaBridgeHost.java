package dev.chronicle.app;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** The bridge to llama.cpp's engine on a computer (scripts/test-llama-bridge.sh), against fake_llama_engine.cpp. */
public class LlamaBridgeHost {
    static byte[] b(String s) { return s.getBytes(StandardCharsets.UTF_8); }
    static void is(String what, Object got, Object want) {
        if (!String.valueOf(got).equals(String.valueOf(want))) throw new AssertionError(what + ": got " + got + ", not " + want);
    }

    /** As LlamaPlugin.Sink: called by name from the native side. */
    public static class Sink {
        final List<String> got = new ArrayList<>();
        int failAt = -1;
        boolean keep = true;
        int n;

        public void onToken(byte[] piece) {
            if (n++ == failAt) throw new IllegalStateException("from java");
            if (keep) got.add(new String(piece, StandardCharsets.UTF_8));
        }
    }

    static String generate(long h, Sink to, byte[][] images, int[] owners, String... said) {
        String[] roles = new String[said.length];
        byte[][] what = new byte[said.length][];
        for (int i = 0; i < said.length; i++) {
            roles[i] = i % 2 == 0 ? "user" : "assistant";
            what[i] = b(said[i]);
        }
        // every figure another one: two swapped on the way are seen
        return LlamaPlugin.nativeGenerate(h, roles, what, 0.25f, 41, 0.5f, 0.125f, 1.5f, 2.5f, 3.5f, 7, 4.5f, 5.5f, 6.5f, 7.5f, 1234567, 890, true, 321, 5, false, 6, true, images, owners, to);
    }

    static JSONObject info(long h) throws Exception { return new JSONObject(LlamaPlugin.nativeInfo(h)); }

    public static void main(String[] a) throws Exception {
        System.load(a[0]);
        LlamaPlugin.nativeInit("lib", "state");
        is("init", LlamaPlugin.nativeLastError(), "");

        // ---- loading ----
        is("a refused model", LlamaPlugin.nativeLoad("refused", 1, 2, 3, 4, 0, null, 5, false), 0);
        is("why", LlamaPlugin.nativeLastError(), "größer 😀 than the phone");
        is("a model that throws", LlamaPlugin.nativeLoad("throws", 1, 2, 3, 4, 0, null, 5, false), 0);
        is("why", LlamaPlugin.nativeLastError(), "llama.cpp could not load it: bad \"magic\" größer 😀");
        String[] where = { "0 0 0", "1 0 0", "0 1 0", "1 0 1" }; // gpu, npu, without flash attention
        for (int accel = 0; accel < 4; accel++) {
            long h = LlamaPlugin.nativeLoad("/m/x.gguf", 4096, 2, 6, 3, accel, accel == 0 ? null : "/m/helper.gguf", 9, true);
            JSONObject i = info(h);
            is("accel " + accel, i.getInt("gpu") + " " + i.getInt("npu") + " " + i.getInt("noFa"), where[accel]);
            is("path", i.getString("path") + i.getString("helper"), accel == 0 ? "/m/x.gguf" : "/m/x.gguf/m/helper.gguf");
            is("figures", i.getInt("ctx") + " " + i.getInt("threads") + " " + i.getInt("threadsBatch") + " " + i.getInt("draft") + " " + i.getInt("ngram"), "4096 2 6 3 9");
            is("one engine", i.getInt("open"), 1);
            LlamaPlugin.nativeFree(h);
        }

        final long h = LlamaPlugin.nativeLoad("/m/x.gguf", 4096, 2, 6, 3, 0, null, 9, true);
        LlamaPlugin.nativeSetThreads(h, 5, 7);
        LlamaPlugin.nativeSetVision(h, "/m/größer.gguf");
        LlamaPlugin.nativeKeepIn(h, "/kept");
        LlamaPlugin.nativeArm(h);
        LlamaPlugin.nativeCancel(h);
        JSONObject i = info(h);
        is("set", i.getInt("setThreads") + "" + i.getInt("setThreadsBatch") + " " + i.getString("vision") + " " + i.getString("keptIn") + " " + i.getInt("armed") + i.getInt("cancels"), "57 /m/größer.gguf /kept 11");
        LlamaPlugin.nativeSetVision(h, null);
        is("no vision", info(h).getString("vision"), "");
        is("keep", LlamaPlugin.nativeKeep(h), true);
        final long k2 = LlamaPlugin.nativeKeepBegin(h);
        is("the first half", k2 != 0, true);
        is("the second", LlamaPlugin.nativeKeepEnd(k2) + " " + info(h).getString("letGo"), "true begin end");
        LlamaPlugin.nativeKeepNot(h);
        is("nothing to keep", LlamaPlugin.nativeKeepBegin(h), 0);
        is("keep not", LlamaPlugin.nativeKeep(h), false);
        LlamaPlugin.nativeForgetKept("/another folder"); // (its exception stays there)
        LlamaPlugin.nativeForgetKept("/kept/größer");
        is("forget", info(h).getInt("forgot"), 1);

        // ---- a reply ----
        Sink s = new Sink();
        String[] said = { "Hi 😀 größer", "", "\0 a zero byte" };
        JSONObject f = new JSONObject(generate(h, s, null, null, said));
        is("text both ways", s.got, List.of(said));
        is("figures as UTF-8", f.getString("first"), said[0]);
        JSONArray chat = f.getJSONArray("chat");
        is("roles", chat.getJSONObject(0).getString("role") + chat.getJSONObject(1).getString("role"), "userassistant");
        is("bytes", chat.getJSONObject(0).getInt("bytes") + " " + chat.getJSONObject(1).getInt("bytes"), b(said[0]).length + " 0");
        Object[] want = { "temp", 0.25, "topK", 41, "topP", 0.5, "minP", 0.125, "repeat", 1.5, "dry", 2.5, "dryBase", 3.5, "dryAllowed", 7, "xtcP", 4.5, "xtcT", 5.5, "adaptive", 6.5,
            "adaptiveDecay", 7.5, "seed", 1234567, "maxOut", 890, "thinking", 1, "thinkBudget", 321, "draft", 5, "draftExact", 0, "ngram", 6, "side", 1 };
        for (int k = 0; k < want.length; k += 2) is((String) want[k], f.getDouble((String) want[k]), ((Number) want[k + 1]).doubleValue());

        // pictures: each with its message, one without a message or without bytes left out
        byte[][] pics = { { 1, 0 }, { 2, 0, 0 }, null, { 4 }, { 5 }, { 6 } };
        f = new JSONObject(generate(h, new Sink(), pics, new int[] { 2, 0, 0, 3, -1 }, said));
        chat = f.getJSONArray("chat");
        is("pictures", chat.getJSONObject(0).getJSONArray("images") + " " + chat.getJSONObject(1).getJSONArray("images") + " " + chat.getJSONObject(2).getJSONArray("images"), "[3002] [] [2001]");

        // ---- what goes wrong ----
        f = new JSONObject(generate(h, new Sink(), null, null, "throws")); // LlamaPlugin reads it as JSON: else its reader's error is shown instead
        is("an engine that throws", f.getString("error"), "the engine failed: [json.exception] last read: '\"a\\b'\n\ttry again 😀");
        s = new Sink();
        s.failAt = 3;
        f = new JSONObject(generate(h, s, null, null, "pieces 100"));
        is("a page that is gone stops the reply", f.getInt("pieces"), 4);
        is("and only that one", new JSONObject(generate(h, new Sink(), null, null, "pieces 5")).getInt("pieces"), 5);

        // ---- nothing kept (this runs with -Xcheck:jni and a small heap) ----
        s = new Sink();
        s.keep = false;
        is("a long reply", new JSONObject(generate(h, s, null, null, "pieces 300000")).getInt("pieces"), 300000);
        String[] many = new String[3000];
        java.util.Arrays.fill(many, new String(new char[1000]).replace('\0', 'x'));
        for (int k = 0; k < 20; k++) is("a long chat", new JSONObject(generate(h, s, null, null, many)).getJSONArray("chat").length(), 3000);
        LlamaPlugin.nativeFree(h);
        LlamaPlugin.nativeFree(0);
        System.out.println("the engine's bridge works");
    }
}
