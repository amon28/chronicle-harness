package dev.chronicle.app;

import android.app.Application;

/** The app's process (decision 411): the Java crash recorder goes in before anything else of the app runs, then the app lock. */
public class ChronicleApp extends Application {
    @Override
    public void onCreate() {
        CrashLog.install(this);
        super.onCreate();
        AppLock.install(this); // before any screen: the lock lies over the first one before it is drawn (decision 610)
    }
}
