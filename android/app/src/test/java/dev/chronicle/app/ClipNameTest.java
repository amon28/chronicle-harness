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
}
