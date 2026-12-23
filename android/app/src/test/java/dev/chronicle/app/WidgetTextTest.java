package dev.chronicle.app;

import static org.junit.Assert.assertEquals;

import org.json.JSONObject;
import org.junit.Test;

public class WidgetTextTest {
    private static WidgetText of(String data, String choice) throws Exception {
        return WidgetText.of(data == null ? null : new JSONObject(data), choice == null ? null : new JSONObject(choice), 1000);
    }

    @Test
    public void nextTaskIsTheFirstStillToCome() throws Exception {
        WidgetText t = of("{\"tasks\":[{\"at\":900,\"title\":\"Old\",\"what\":\"a\",\"conv\":\"1\"},{\"at\":2000,\"title\":\"News\",\"what\":\"b\",\"conv\":\"2\"}]}", null);
        assertEquals("News", t.head);
        assertEquals("b", t.body);
        assertEquals("2", t.conv);
        assertEquals(2000, t.at);
        assertEquals("Nothing is planned", of("{\"tasks\":[{\"at\":900}]}", "{\"kind\":\"task\"}").body);
        assertEquals("Nothing is planned", of(null, null).body);
    }

    @Test
    public void newReplies() throws Exception {
        String k = "{\"kind\":\"unread\"}";
        assertEquals("Nothing new", of("{}", k).body);
        WidgetText one = of("{\"unread\":[{\"title\":\"A\",\"conv\":\"1\"}]}", k);
        assertEquals("1 new reply", one.head);
        assertEquals("1", one.conv);
        WidgetText four = of("{\"unread\":[{\"title\":\"A\"},{\"title\":\"B\"},{\"title\":\"C\"},{\"title\":\"D\"}]}", k);
        assertEquals("A\nB\nand 2 more", four.body);
        assertEquals("", four.conv);
    }

    @Test
    public void aCharacter() throws Exception {
        String k = "{\"kind\":\"char\",\"id\":\"p1\",\"name\":\"Mira\"}";
        assertEquals("Open Chronicle once to fill this", of(null, k).body);
        assertEquals("Mira", of(null, k).head);
        assertEquals("No chat yet – tap to start", of("{\"chars\":{\"p1\":{\"name\":\"Mira\",\"line\":\"\"}}}", k).body);
        WidgetText t = of("{\"chars\":{\"p1\":{\"name\":\"Mira II\",\"line\":\"Hello.\",\"conv\":\"9\"}}}", k);
        assertEquals("Mira II", t.head);
        assertEquals("Hello.", t.body);
        assertEquals("9", t.conv);
    }
}
