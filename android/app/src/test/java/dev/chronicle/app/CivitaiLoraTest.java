package dev.chronicle.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.net.URL;
import org.junit.Test;

/** Decision 485: what the model downloader takes from Civitai – a LoRA's download link, into the LoRA folder, with its SHA-256. */
public class CivitaiLoraTest {
    private static final String SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    @Test
    public void takesALorasDownloadLinkWithItsChecksumIntoTheLoraFolder() throws Exception {
        assertTrue(ModelStorePlugin.civitaiLora(new URL("https://civitai.com/api/download/models/2974168?token=abc"), SHA, "anima-loras"));
    }

    @Test
    public void notWithoutTheChecksumNorElsewhereNorAnotherHost() throws Exception {
        URL u = new URL("https://civitai.com/api/download/models/2974168");
        assertFalse(ModelStorePlugin.civitaiLora(u, "", "anima-loras"));
        assertFalse(ModelStorePlugin.civitaiLora(u, "XYZ", "anima-loras"));
        assertFalse(ModelStorePlugin.civitaiLora(u, SHA, "")); // a model's own folder: no
        assertFalse(ModelStorePlugin.civitaiLora(u, SHA, "anima-turbo"));
        assertFalse(ModelStorePlugin.civitaiLora(new URL("http://civitai.com/api/download/models/1"), SHA, "anima-loras"));
        assertFalse(ModelStorePlugin.civitaiLora(new URL("https://civitai.com.evil.example/api/download/models/1"), SHA, "anima-loras"));
        assertFalse(ModelStorePlugin.civitaiLora(new URL("https://civitai.com/api/v1/models/1"), SHA, "anima-loras"));
        assertFalse(ModelStorePlugin.civitaiLora(new URL("https://civitai.com/api/download/models/1/../../x"), SHA, "anima-loras"));
        // Hugging Face as before
        assertTrue(ModelStorePlugin.allowed(new URL("https://huggingface.co/x/y/resolve/main/z.gguf"), ""));
        assertFalse(ModelStorePlugin.allowed(u, SHA));
    }
}
