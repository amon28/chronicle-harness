package dev.chronicle.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** Decision 364: the file a copied picture is kept in, inside the share folder. */
public class ClipNameTest {
    @Test
    public void aPictureKeepsItsNameAndAnythingElseBecomesPicturePng() {
        assertEquals("clip-image-1972983949.png", ClipPlugin.copyName("image-1972983949.png"));
        assertEquals("clip-chart.JPG", ClipPlugin.copyName("output/chart.JPG"));
        assertEquals("clip-my_cat_.webp", ClipPlugin.copyName("my cat!.webp"));
        assertEquals("clip-picture.png", ClipPlugin.copyName("../../secrets.txt"));
        assertEquals("clip-picture.png", ClipPlugin.copyName(null));
        assertEquals("clip-picture.png", ClipPlugin.copyName(".png"));
    }

    /** Decision 610: it is pasted from this file, so it stays longer than what was shared once. */
    @Test
    public void aCopiedPictureStaysADay() {
        long now = 1_000_000_000_000L, hour = 3_600_000L;
        assertEquals(false, ModelStorePlugin.shareLeft("clip-cat.png", now - 23 * hour, now));
        assertEquals(true, ModelStorePlugin.shareLeft("clip-cat.png", now - 25 * hour, now));
        assertEquals(true, ModelStorePlugin.shareLeft("report.pdf", now - 2 * hour, now));
        assertEquals(false, ModelStorePlugin.shareLeft("report.pdf", now - hour / 2, now));
    }
}
