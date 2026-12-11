package dev.chronicle.app;

import android.app.Application;

/** The app's process (decision 411): the Java crash recorder goes in before anything else of the app runs. */
public class ChronicleApp extends Application {
    @Override
    public void onCreate() {
        CrashLog.install(this);
        super.onCreate();
    }
}
