package dev.chronicle.app;

import android.app.Service;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.RemoteException;
import java.io.File;

/**
 * Speech heard on the GPU, in a process of its own (":hear", decision 562). llama.cpp's OpenCL backend ends its process
 * when the GPU or its driver refuses a job – an abort, not an error it returns – and in the app's own process that closed
 * Chronicle. Here only this process ends: AsrPlugin sees the connection drop and the CPU finishes the recording.
 *
 * START { model, mmproj, pcm, language, kind, words, threads } → READY { pid }, PIECE { start, end, language, text }…,
 * DONE { out } (AsrPlugin.nativeTranscribe's answer) · CANCEL
 */
public class HearService extends Service {
    static final int START = 1, CANCEL = 2, READY = 3, PIECE = 4, DONE = 5;
    /** Where llama.cpp's last words of this process go: a folder of its own, not mixed with the chat engine's. */
    static File stateDir(android.content.Context c) {
        return new File(c.getFilesDir(), "hear");
    }

    private volatile boolean stop = false;

    /** What the engine calls with each piece. */
    public static class Pieces {
        private final Messenger to;

        Pieces(Messenger to) {
            this.to = to;
        }

        public void onPiece(double start, double end, byte[] language, byte[] text) {
            Bundle b = new Bundle();
            b.putDouble("start", start);
            b.putDouble("end", end);
            b.putByteArray("language", language);
            b.putByteArray("text", text);
            send(to, PIECE, b);
        }
    }

    static void send(Messenger to, int what, Bundle b) {
        Message m = Message.obtain(null, what);
        m.setData(b);
        try {
            to.send(m);
        } catch (RemoteException gone) {
            // the app's process ended: Android ends this one with it
        }
    }

    private final Messenger in = new Messenger(new Handler(Looper.getMainLooper()) {
        @Override
        public void handleMessage(Message m) {
            if (m.what == CANCEL) {
                stop = true;
                if (AsrPlugin.loadLib(HearService.this, stateDir(HearService.this)).isEmpty()) AsrPlugin.nativeCancel();
            } else if (m.what == START && m.replyTo != null) {
                stop = false;
                final Bundle b = m.getData();
                final Messenger to = m.replyTo;
                new Thread(() -> work(b, to), "hear").start();
            }
        }
    });

    private void work(Bundle b, Messenger to) {
        Bundle done = new Bundle();
        try {
            Bundle ready = new Bundle();
            ready.putInt("pid", android.os.Process.myPid());
            send(to, READY, ready);
            stateDir(this).mkdirs();
            String err = AsrPlugin.loadLib(this, stateDir(this));
            if (!err.isEmpty()) throw new Exception("the on-device engine is not in this build (" + err + ")");
            AsrPlugin.nativeBegin();
            if (stop) done.putString("out", "{\"cancelled\":true}");
            else done.putString("out", AsrPlugin.nativeTranscribe(b.getString("model"), b.getString("mmproj"), b.getString("pcm"), b.getString("language"), b.getString("kind"), b.getString("words"), b.getInt("threads"), 2, 0, new Pieces(to)));
        } catch (Throwable e) {
            try {
                done.putString("out", new org.json.JSONObject().put("error", String.valueOf(e.getMessage())).toString());
            } catch (org.json.JSONException never) {
                done.putString("out", "{\"error\":\"the speech engine failed\"}");
            }
        }
        send(to, DONE, done);
    }

    @Override
    public IBinder onBind(Intent i) {
        return in.getBinder();
    }
}
