package dev.chronicle.app;

import android.content.ComponentCallbacks2;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.ai.edge.litertlm.Backend;
import com.google.ai.edge.litertlm.BenchmarkInfo;
import com.google.ai.edge.litertlm.Content;
import com.google.ai.edge.litertlm.Contents;
import com.google.ai.edge.litertlm.Conversation;
import com.google.ai.edge.litertlm.ConversationConfig;
import com.google.ai.edge.litertlm.Engine;
import com.google.ai.edge.litertlm.EngineConfig;
import com.google.ai.edge.litertlm.ExperimentalFlags;
import com.google.ai.edge.litertlm.Message;
import com.google.ai.edge.litertlm.MessageCallback;
import com.google.ai.edge.litertlm.SamplerConfig;
import com.google.ai.edge.litertlm.SpeculativeDecodingConfig;
import com.google.ai.edge.litertlm.SpeculativeDecodingMode;
import com.google.ai.edge.litertlm.ThinkingConfig;

import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Text models on the phone with Google's LiteRT-LM (decisions 292, 294, 295): a .litertlm model downloaded by
 * ModelStore, loaded on the GPU (the CPU when the GPU cannot take it), answering in a stream of pieces.
 *
 * The chat's history is not read again every turn: the conversation stays loaded, and when a request only adds a
 * message to the history it already holds, only that message is sent (with this turn's context, when it changed).
 * Anything else – an edit, a retry, another chat – starts the conversation again from the history. A one-off request
 * (a title, a memory note) runs in a conversation of its own and leaves the chat's alone when the engine allows two.
 * Once the app was left, the model is let go when memory is low or after 10 minutes (KeepLoaded; after the reply, if
 * one is running).
 *
 * JS: LocalLlm.load({ name, backend, maxTokens, draft }) · chat({ id, key, oneShot, system, context, history:
 * [{role, content}], prompt, temperature, topK, topP, maxOutput, draft }) with events "token" {id, text},
 * "done" {id, text, backend, tokens, stopped?, decodeTps?, prefillTps?, ttft?}, "error" {id, message, load? – the model did not load}
 * · cancel({ id }) · unload() · status()
 */
@CapacitorPlugin(name = "LocalLlm")
public class LocalLlmPlugin extends Plugin {
    // (what still comes after the plugin's end is dropped: refused, it would end Capacitor's thread, and the app, with an error)
    private final ExecutorService worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), new ThreadPoolExecutor.DiscardPolicy());
    private final Object lock = new Object(); // conv, closing it and cancelling it: never at once (a freed handle crashes natively)
    private Engine engine;
    private String loadedName = "";
    private String loadedBackend = "";
    // what was asked for, and the note on where it went (decision 437): a model asked for the GPU that runs on the CPU
    // (the GPU crashed it before) is the same load the next turn – compared with "cpu" it was released and loaded again
    // every turn, and the whole conversation read again
    private String askedBackend = "";
    private String loadedNote = "";
    private static final String NOT_DOWNLOADED = "the model is not downloaded";
    private int loadedTokens = 0;
    private boolean loadedDraft = false;
    private boolean askedDraft = false;
    private Conversation conv;
    private Conversation side; // a one-off request's conversation, while it runs
    private String convKey = "";
    private String convSystem = "";
    private String convSampler = "";
    private String convContext = "";
    private final List<String[]> convSeen = new ArrayList<>(); // [role, text] the conversation holds
    private final Set<String> cancelled = ConcurrentHashMap.newKeySet();
    private final Set<String> queued = ConcurrentHashMap.newKeySet(); // chat ids waiting for the worker or running
    private volatile String activeId = "";
    private volatile boolean busy = false;
    private volatile boolean trimPending = false;
    // for the app's model log, as in LlamaPlugin: the load a request needed, and the last time Android had it let go
    private JSObject loadLog = new JSObject();
    private volatile JSObject gone = null;
    private volatile String trimWhy = "";
    private volatile JSObject kept = null; // the last time it stayed when Android put the app away { at, free }
    private volatile long loadedSize = 0; // of its files, 0: no model in memory
    private KeepLoaded keep;
    private ComponentCallbacks2 memWatch;

    // decision 684: how long the model stays once the app was left
    private final KeepLoaded.Engine stay = new KeepLoaded.Engine() {
        @Override
        public long size() {
            return loadedSize;
        }

        @Override
        public boolean busy() {
            return busy;
        }

        @Override
        public void letGo() {
            worker.execute(() -> {
                String why = keep.due();
                if (why == null) {
                    keep.look(); // used again meanwhile, or the app is back
                    return;
                }
                trimWhy = why;
                releaseForAndroid();
            });
        }

        @Override
        public void kept(long free) {
            kept = new JSObject().put("at", System.currentTimeMillis()).put("free", free);
        }
    };

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        keep.left();
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        keep.back();
    }

    @Override
    public void load() {
        keep = KeepLoadedReceiver.watch(getContext(), 1, stay, worker);
        memWatch = new ComponentCallbacks2() {
            @Override
            public void onTrimMemory(int level) {
                String why = keep.trim(level);
                if (why == null) return;
                trimWhy = why;
                if (busy) trimPending = true; // after the reply
                else worker.execute(LocalLlmPlugin.this::releaseForAndroid);
            }

            @Override
            public void onConfigurationChanged(Configuration c) {}

            @Override
            public void onLowMemory() {
                trimWhy = "Android said the phone is short of memory";
                if (busy) trimPending = true;
                else worker.execute(LocalLlmPlugin.this::releaseForAndroid);
            }
        };
        getContext().registerComponentCallbacks(memWatch);
    }

    @Override
    protected void handleOnDestroy() {
        if (memWatch != null) getContext().unregisterComponentCallbacks(memWatch);
        KeepLoadedReceiver.end(keep);
        // the page that asked is gone: a reply being written stops, one whose model still loads or that waits does not
        // begin (decision 708, as in LlamaPlugin)
        cancelled.addAll(queued);
        stopReply("");
        worker.execute(this::release);
        worker.shutdown(); // a request that comes now is dropped: it would load the model for nobody
        super.handleOnDestroy();
    }

    private void closeConv() {
        synchronized (lock) {
            try {
                if (conv != null) conv.close();
            } catch (Exception ignored) {
            }
            conv = null;
            convKey = "";
            convContext = "";
            convSeen.clear();
        }
    }

    private void releaseForAndroid() {
        if (engine != null) gone = new JSObject().put("at", System.currentTimeMillis()).put("name", loadedName).put("why", trimWhy);
        release();
    }

    private void tell(JSObject d) {
        d.put("loadLog", loadLog);
        if (gone != null) d.put("gone", gone);
        if (kept != null) d.put("kept", kept);
    }

    private void release() {
        closeConv();
        try {
            if (engine != null) engine.close();
        } catch (Exception ignored) {
        }
        engine = null;
        loadedSize = 0;
        loadedName = "";
        loadedBackend = "";
        askedBackend = "";
        loadedNote = "";
        loadedTokens = 0;
        loadedDraft = false;
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("ocm_local_llm", Context.MODE_PRIVATE);
    }

    private Engine tryInit(EngineConfig cfg) {
        Engine e = new Engine(cfg);
        try {
            e.initialize();
            return e;
        } catch (RuntimeException | LinkageError x) {
            try {
                e.close();
            } catch (Exception ignored) {
            }
            throw x;
        }
    }

    /**
     * draft: the model carries a draft head for speculative decoding (Gemma 4's .litertlm, decision 294), asked for on
     * the GPU only, ADAPTIVE (it backs off where its guesses are rejected). A GPU whose loading once killed the app is
     * not tried again for that model: the CPU straight away (a native crash cannot be caught).
     */
    private String loadEngine(String name, String backend, int maxTokens, boolean draft) throws Exception {
        return loadEngine(name, backend, maxTokens, draft, 0);
    }

    /**
     * ownTokens: the model's own chat length, when a longer one was asked for (decision 307). Then a GPU that refuses
     * it is an error, not a quiet move to the CPU at that length: the app asks again at the model's own length.
     */
    private String loadEngine(String name, String backend, int maxTokens, boolean draft, int ownTokens) throws Exception {
        File f = ModelStorePlugin.inDir(getContext(), name);
        if (!f.exists()) throw new IllegalStateException(NOT_DOWNLOADED);
        boolean sameBackend = backend.equals(loadedBackend) || backend.equals(askedBackend) || "auto".equals(backend);
        if (engine != null && name.equals(loadedName) && sameBackend && maxTokens == loadedTokens && draft == askedDraft) return loadedBackend + loadedNote;
        String why = engine == null ? "" : LlamaPlugin.differs("model", loadedName, name) + LlamaPlugin.differs("chat length", loadedTokens, maxTokens) + LlamaPlugin.differs("draft head", askedDraft, draft)
            + (sameBackend ? "" : LlamaPlugin.differs("runs on", askedBackend, backend));
        final long from = System.currentTimeMillis();
        loadLog = new JSObject().put("at", from).put("because", why.replaceAll(", $", ""));
        release();
        File cache = new File(getContext().getCacheDir(), "litertlm");
        cache.mkdirs();
        ExperimentalFlags.INSTANCE.setEnableBenchmark(true); // tokens/s and time to first token, reported with each reply
        String guard = "gpu-init-running:" + name;
        boolean gpuCrashed = prefs().getBoolean(guard, false);
        // decision 509: "GPU only" chosen for it is a request to try again – a model whose GPU start once closed the
        // app was kept on the CPU for good, whatever was chosen (llama.cpp models have their own "Try the GPU again")
        if (gpuCrashed && "gpu".equals(backend)) {
            prefs().edit().remove(guard).commit();
            gpuCrashed = false;
        }
        Exception gpuError = null;
        if (!"cpu".equals(backend) && !gpuCrashed) {
            prefs().edit().putBoolean(guard, true).commit();
            try {
                Engine e = null;
                if (draft) {
                    try {
                        e = tryInit(new EngineConfig(f.getAbsolutePath(), new Backend.GPU(), null, null, maxTokens, null, cache.getAbsolutePath(), null, new SpeculativeDecodingConfig(SpeculativeDecodingMode.ADAPTIVE)));
                        loadedDraft = true;
                    } catch (RuntimeException | LinkageError x) {
                        String m = String.valueOf(x.getMessage()).toLowerCase();
                        // the GPU itself refused (not the draft head): no point loading it again without
                        if (m.contains("opencl") || m.contains("gpu") || m.contains("delegate")) throw x;
                        e = null;
                    }
                }
                if (e == null) {
                    e = tryInit(new EngineConfig(f.getAbsolutePath(), new Backend.GPU(), null, null, maxTokens, null, cache.getAbsolutePath()));
                    loadedDraft = false;
                }
                engine = e;
                loadedBackend = "gpu";
            } catch (Exception | LinkageError e) {
                gpuError = e instanceof Exception ? (Exception) e : new Exception(e);
                if ("gpu".equals(backend) || (ownTokens > 0 && maxTokens > ownTokens)) {
                    prefs().edit().remove(guard).apply();
                    throw gpuError;
                }
            } finally {
                prefs().edit().remove(guard).apply();
            }
        }
        if (engine == null) {
            int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() / 2)); // the big cores
            engine = tryInit(new EngineConfig(f.getAbsolutePath(), new Backend.CPU(threads, null), null, null, maxTokens, null, cache.getAbsolutePath()));
            loadedBackend = "cpu";
            loadedDraft = false;
        }
        loadedName = name;
        loadedSize = Math.max(1, f.length());
        loadedTokens = maxTokens;
        askedDraft = draft;
        askedBackend = backend;
        loadedNote = "cpu".equals(backend) || "gpu".equals(loadedBackend) ? "" : gpuCrashed ? " (the GPU stopped the app last time – on the CPU)" : gpuError != null ? " (the GPU refused: " + gpuError.getMessage() + ")" : "";
        loadLog.put("ms", System.currentTimeMillis() - from);
        return loadedBackend + loadedNote;
    }

    @PluginMethod
    public void load(PluginCall call) {
        final String name = call.getString("name");
        final String backend = call.getString("backend", "auto");
        final int maxTokens = call.getInt("maxTokens", 4096);
        final boolean draft = Boolean.TRUE.equals(call.getBoolean("draft", false));
        worker.execute(() -> {
            try {
                String used = loadEngine(name, backend, maxTokens, draft);
                keep.used();
                JSObject r = new JSObject();
                r.put("backend", used);
                call.resolve(r);
            } catch (Throwable e) {
                release();
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        });
    }

    @PluginMethod
    public void unload(PluginCall call) {
        worker.execute(() -> {
            release();
            call.resolve();
        });
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("loaded", loadedName);
        r.put("backend", loadedBackend);
        r.put("draft", loadedDraft);
        if (gone != null) r.put("gone", gone);
        if (kept != null) r.put("kept", kept);
        r.put("busy", busy);
        call.resolve(r);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        // remembered: a request still loading or waiting its turn stops as soon as it would start
        if (!id.isEmpty()) cancelled.add(id);
        stopReply(id);
        call.resolve();
    }

    /** The reply being written, or only `id`. */
    private void stopReply(String id) {
        synchronized (lock) {
            try {
                if (busy && (id.isEmpty() || id.equals(activeId))) {
                    if (side != null) side.cancelProcess();
                    else if (conv != null) conv.cancelProcess();
                }
            } catch (Exception ignored) {
            }
        }
    }

    private static Message toMessage(String role, String text) {
        if ("assistant".equals(role) || "model".equals(role)) return Message.Companion.model(text);
        return Message.Companion.user(text);
    }

    private static String textOf(Message m) {
        if (m == null) return "";
        StringBuilder s = new StringBuilder();
        for (Content c : m.getContents().getContents()) if (c instanceof Content.Text) s.append(((Content.Text) c).getText());
        return s.toString();
    }

    private static boolean sameText(String a, String b) {
        return a.replaceAll("\\s+$", "").equals(b.replaceAll("\\s+$", ""));
    }

    private ConversationConfig config(String system, List<String[]> history, SamplerConfig sampler, Integer maxOut, boolean thinking) {
        List<Message> initial = new ArrayList<>();
        for (String[] m : history) initial.add(toMessage(m[0], m[1]));
        Contents sys = system.isEmpty() ? null : Contents.Companion.of(system);
        // thinking only when the chat's 🧠 chip asks (decision 300): its thought comes in a channel of its own
        return new ConversationConfig(sys, initial, Collections.emptyList(), sampler, false, null, Collections.emptyMap(), null, false, maxOut, new ThinkingConfig(thinking));
    }

    @PluginMethod
    public void chat(PluginCall call) {
        final String id = call.getString("id", "");
        final String key = call.getString("key", "");
        final boolean oneShot = Boolean.TRUE.equals(call.getBoolean("oneShot", false));
        final String system = call.getString("system", "");
        final String context = call.getString("context", "");
        final String prompt = call.getString("prompt", "");
        final String name = call.getString("name", loadedName);
        final boolean thinking = !oneShot && Boolean.TRUE.equals(call.getBoolean("thinking", false));
        final String backend = call.getString("backend", "auto");
        final int maxTokens = call.getInt("maxTokens", 4096);
        final int ownTokens = call.getInt("ownTokens", 0);
        final boolean draft = Boolean.TRUE.equals(call.getBoolean("draft", false));
        final double temperature = Math.max(0, Math.min(2, call.getDouble("temperature", 0.8)));
        final int topK = Math.max(1, Math.min(1000, call.getInt("topK", 40)));
        final double topP = Math.max(0.01, Math.min(1, call.getDouble("topP", 0.95)));
        Integer mo = call.getInt("maxOutput");
        final Integer maxOut = mo == null || mo <= 0 ? Integer.valueOf(Math.min(2048, Math.max(256, maxTokens / 4))) : mo;
        final List<String[]> history = new ArrayList<>();
        JSArray h = call.getArray("history", new JSArray());
        for (int i = 0; i < h.length(); i++) {
            JSONObject o = h.optJSONObject(i);
            if (o != null) history.add(new String[] { o.optString("role", "user"), o.optString("content", "") });
        }
        queued.add(id);
        call.resolve();
        worker.execute(() -> {
            busy = true;
            activeId = id;
            loadLog = new JSObject();
            boolean stopped = false;
            boolean loadFailed = false;
            try {
                if (cancelled.remove(id)) {
                    emitDone(id, "", "cancelled", null);
                    return;
                }
                try {
                    loadEngine(name, backend, maxTokens, draft, ownTokens);
                } catch (Throwable e) {
                    // said with the error: the model did not load at the longer chat length asked for (decision 307) –
                    // only then (decision 509: a missing file or any load failure reset the user's length setting)
                    loadFailed = ownTokens > 0 && maxTokens > ownTokens && !NOT_DOWNLOADED.equals(e.getMessage());
                    throw e;
                }
                if (cancelled.remove(id)) {
                    emitDone(id, "", "cancelled", null);
                    return;
                }
                SamplerConfig sampler = new SamplerConfig(topK, topP, temperature, ThreadLocalRandom.current().nextInt(1, Integer.MAX_VALUE));
                String samplerKey = temperature + "/" + topK + "/" + topP + "/" + maxOut + "/" + thinking;
                Conversation use;
                String said = prompt;
                if (oneShot) {
                    // a one-off (a title, a memory note): its own conversation, the chat's stays as it is – when the
                    // engine takes two at once; otherwise the chat's goes (it is read again on the next turn)
                    Conversation c;
                    try {
                        c = engine.createConversation(config(system, history, sampler, maxOut, thinking));
                    } catch (Exception e) {
                        closeConv();
                        c = engine.createConversation(config(system, history, sampler, maxOut, thinking));
                    }
                    synchronized (lock) {
                        side = c;
                    }
                    use = c;
                    if (!context.isEmpty()) said = context + "\n\n" + prompt;
                } else {
                    boolean same;
                    synchronized (lock) {
                        // the same chat, the same instructions and settings, and its history is what the conversation
                        // holds: only the new message goes in. Anything else starts the conversation again.
                        same = conv != null && conv.isAlive() && key.equals(convKey) && system.equals(convSystem) && samplerKey.equals(convSampler) && history.size() == convSeen.size();
                        for (int i = 0; same && i < history.size(); i++) same = history.get(i)[0].equals(convSeen.get(i)[0]) && sameText(history.get(i)[1], convSeen.get(i)[1]);
                    }
                    if (!same) {
                        closeConv();
                        Conversation c = engine.createConversation(config(system, history, sampler, maxOut, thinking));
                        synchronized (lock) {
                            conv = c;
                            convKey = key;
                            convSystem = system;
                            convSampler = samplerKey;
                            convSeen.addAll(history);
                        }
                    }
                    // this turn's context (the scene sheet, recalled moments…) goes with the message, and only when it changed
                    if (!context.isEmpty() && !context.equals(convContext)) said = context + "\n\n" + prompt;
                    convContext = context;
                    use = conv;
                }
                final StringBuilder out = new StringBuilder();
                final Object done = new Object();
                final Throwable[] failed = new Throwable[1];
                final boolean[] finished = new boolean[1];
                use.sendMessageAsync(said, new MessageCallback() {
                    @Override
                    public void onMessage(Message m) {
                        // the thought (decision 300): every channel's text, to the reasoning panel – not the answer
                        try {
                            for (String th : m.getChannels().values()) {
                                if (th == null || th.isEmpty()) continue;
                                JSObject p = new JSObject();
                                p.put("id", id);
                                p.put("text", th);
                                notifyListeners("thinking", p);
                            }
                        } catch (Exception ignored) {
                        }
                        String t = textOf(m);
                        if (t.isEmpty()) return;
                        out.append(t);
                        JSObject p = new JSObject();
                        p.put("id", id);
                        p.put("text", t);
                        notifyListeners("token", p);
                    }

                    @Override
                    public void onDone() {
                        synchronized (done) {
                            finished[0] = true;
                            done.notifyAll();
                        }
                    }

                    @Override
                    public void onError(Throwable e) {
                        synchronized (done) {
                            failed[0] = e;
                            finished[0] = true;
                            done.notifyAll();
                        }
                    }
                }, Collections.<String, Object>emptyMap(), null, null, null, null, null, null);
                // a Stop that came while it was starting
                if (cancelled.remove(id)) synchronized (lock) {
                    use.cancelProcess();
                }
                synchronized (done) {
                    while (!finished[0]) done.wait();
                }
                stopped = failed[0] != null;
                BenchmarkInfo bench = null;
                try {
                    bench = use.getBenchmarkInfo();
                } catch (Exception ignored) {
                }
                if (oneShot) {
                    synchronized (lock) {
                        side = null;
                        try {
                            use.close();
                        } catch (Exception ignored) {
                        }
                    }
                } else if (!stopped) {
                    synchronized (lock) {
                        convSeen.add(new String[] { "user", prompt });
                        convSeen.add(new String[] { "assistant", out.toString() });
                    }
                }
                // decision 509: a real error (not a Stop, not the reply's length) is said as one – it was shown as a cut
                // reply with a Continue that failed the same way
                String why = stopped ? String.valueOf(failed[0].getMessage()) : null;
                boolean wasStop = cancelled.remove(id) || (why != null && why.toLowerCase().contains("cancel"));
                boolean isError = stopped && !wasStop && !LIMIT.matcher(why).find();
                emitDone(id, out.toString(), why, bench, isError);
                // a stopped or failed turn leaves the model's state unknown: read the history again next time
                if (stopped && !oneShot) closeConv();
            } catch (Throwable e) {
                if (!oneShot) closeConv(); // a failed turn leaves the conversation in an unknown state
                synchronized (lock) {
                    side = null;
                }
                JSObject d = new JSObject();
                d.put("id", id);
                d.put("message", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
                if (loadFailed) d.put("load", true);
                tell(d);
                notifyListeners("error", d);
            } finally {
                queued.remove(id);
                cancelled.remove(id);
                busy = false;
                activeId = "";
                if (trimPending) {
                    trimPending = false;
                    releaseForAndroid();
                }
                keep.used();
            }
        });
    }

    private void emitDone(String id, String text, String stopped, BenchmarkInfo bench) {
        emitDone(id, text, stopped, bench, false);
    }
    /**
     * What a reply stopped at its length says – LiteRT-LM's own words: "Max number of tokens reached, the context window
     * is full" (or "… out of bounds"). Not "Input token ids are too long": that prompt never fit, an error.
     */
    private static final java.util.regex.Pattern LIMIT = java.util.regex.Pattern.compile("(?i)max number of tokens reached|context window (is full|out of bounds)");

    private void emitDone(String id, String text, String stopped, BenchmarkInfo bench, boolean error) {
        JSObject d = new JSObject();
        if (error) d.put("error", true);
        d.put("id", id);
        d.put("text", text);
        d.put("backend", loadedBackend + (loadedDraft ? "+draft" : ""));
        if (stopped != null) d.put("stopped", stopped);
        if (bench != null) {
            // this reply's own tokens (353 review): the conversation's getTokenCount() is every turn so far
            d.put("tokens", bench.getLastDecodeTokenCount());
            d.put("decodeTps", bench.getLastDecodeTokensPerSecond());
            d.put("prefillTps", bench.getLastPrefillTokensPerSecond());
            d.put("prefillTokens", bench.getLastPrefillTokenCount());
            d.put("ttft", bench.getTimeToFirstTokenInSecond());
        }
        tell(d);
        notifyListeners("done", d);
    }
}
