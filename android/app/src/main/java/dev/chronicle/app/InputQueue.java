package dev.chronicle.app;

import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.function.Consumer;

/**
 * What is typed or pasted into a program, written by a thread of its own, in order. A program that does not read its
 * input lets the pipe fill up (64 KB), and the write then waits for it: on the thread every native call of the app
 * shares, a big paste stopped them all, the terminal's Close too (decision 606).
 */
final class InputQueue {
    private static final class Item {
        final byte[] data;
        final Runnable ok;
        final Consumer<String> failed;

        Item(byte[] data, Runnable ok, Consumer<String> failed) {
            this.data = data;
            this.ok = ok;
            this.failed = failed;
        }
    }

    private final ArrayDeque<Item> items = new ArrayDeque<>();
    private String ended; // why nothing is written any more

    InputQueue(OutputStream to, String name) {
        Thread t = new Thread(() -> run(to), name);
        t.setDaemon(true);
        t.start();
    }

    /** ok or failed is called once: when it is written, or when it cannot be any more. */
    void write(byte[] data, Runnable ok, Consumer<String> failed) {
        final String why;
        synchronized (items) {
            why = ended;
            if (why == null) {
                items.add(new Item(data, ok, failed));
                items.notifyAll();
            }
        }
        if (why != null) failed.accept(why);
    }

    /** The program is gone: nothing more is written, and what still waits is told so. */
    void end(String why) {
        ArrayDeque<Item> left;
        synchronized (items) {
            if (ended == null) ended = why;
            left = new ArrayDeque<>(items);
            items.clear();
            items.notifyAll();
        }
        for (Item i : left) i.failed.accept(why);
    }

    private void run(OutputStream to) {
        for (;;) {
            Item i;
            synchronized (items) {
                while (items.isEmpty() && ended == null) {
                    try {
                        items.wait();
                    } catch (InterruptedException e) {
                        return;
                    }
                }
                if (ended != null) return;
                i = items.poll();
            }
            try {
                to.write(i.data);
                to.flush();
            } catch (IOException e) {
                i.failed.accept(String.valueOf(e.getMessage()));
                end(String.valueOf(e.getMessage()));
                return;
            }
            i.ok.run();
        }
    }
}
