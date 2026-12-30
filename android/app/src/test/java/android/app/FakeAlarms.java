package android.app;

import android.os.Handler;

/** The one alarm that is set, for the tests. */
public class FakeAlarms extends AlarmManager {
    public long at;
    public OnAlarmListener set;

    @Override
    public void setExact(int type, long at, String tag, OnAlarmListener l, Handler h) {
        this.at = at;
        set = l;
    }

    @Override
    public void cancel(OnAlarmListener l) {
        if (set == l) set = null;
    }
}
