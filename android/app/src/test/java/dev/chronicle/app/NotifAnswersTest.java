package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Decision 745: an answer typed on a notification is on the phone until the page says it has kept it. */
public class NotifAnswersTest {
    private String disk = "[]";
    private final NotifAnswers.Store store = new NotifAnswers.Store() {
        @Override
        public String get() {
            return disk;
        }

        @Override
        public void set(String q) {
            disk = q;
        }
    };

    private static JSONObject said(String text, long at) throws Exception {
        return new JSONObject().put("id", "c1").put("kind", "reply").put("text", text).put("at", at);
    }

    private JSONArray waiting() throws Exception {
        return new JSONArray(NotifAnswers.all(store));
    }

    @Test
    public void askedForAndNotKeptItIsThereAtTheNextStart() throws Exception {
        NotifAnswers.add(store, said("one", 5));
        assertEquals("one", waiting().getJSONObject(0).getString("text"));
        assertEquals("one", waiting().getJSONObject(0).getString("text")); // the page was closed before it had kept it
        NotifAnswers.kept(store, 5);
        assertEquals(0, waiting().length());
    }

    @Test
    public void keepingOneLeavesTheOthersAlsoOneThatCameMeanwhile() throws Exception {
        NotifAnswers.add(store, said("one", 5));
        waiting();
        NotifAnswers.add(store, said("two", 5)); // the same millisecond
        NotifAnswers.kept(store, 5);
        assertEquals(1, waiting().length());
        assertEquals("two", waiting().getJSONObject(0).getString("text"));
        assertNotEquals(5, waiting().getJSONObject(0).getLong("at"));
    }

    @Test
    public void whatCannotBeReadIsAnEmptyListAndItDoesNotGrowForEver() throws Exception {
        disk = "[{broken";
        for (int i = 0; i < 80; i++) NotifAnswers.add(store, said("n" + i, i));
        assertEquals(NotifAnswers.MOST, waiting().length());
        assertEquals("n79", waiting().getJSONObject(NotifAnswers.MOST - 1).getString("text"));
    }
}
