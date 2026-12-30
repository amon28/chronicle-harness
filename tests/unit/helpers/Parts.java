package dev.chronicle.app;

import java.io.BufferedReader;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.util.Base64;

/** The app's own OldPieces and ZipCheck, told what to do by lines on the standard input: for tests of the whole way with the real Java. */
final class Parts {
    public static void main(String[] a) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        for (String s; (s = in.readLine()) != null; ) {
            String[] w = s.split(" ");
            try {
                if (w[0].equals("write")) { // write <new> <old> <append> <how many parts>, then the parts
                    int n = Integer.parseInt(w[4]);
                    String[][] parts = new String[n][];
                    for (int i = 0; i < n; i++) parts[i] = in.readLine().split(" ");
                    try (OutputStream out = new FileOutputStream(w[1], w[3].equals("true")); OldPieces old = new OldPieces(() -> new FileInputStream(w[2]))) {
                        for (String[] p : parts) {
                            if (p[0].equals("b")) {
                                out.write(Base64.getDecoder().decode(p[1]));
                                continue;
                            }
                            OldPieces.Part x = new OldPieces.Part();
                            x.at = Long.parseLong(p[1]);
                            x.len = Long.parseLong(p[2]);
                            x.plain = Long.parseLong(p[3]);
                            x.entry = p[4].equals("true");
                            x.method = Integer.parseInt(p[5]);
                            x.crc = Long.parseLong(p[6]);
                            x.sha = p[7];
                            old.copy(x, out);
                        }
                    }
                    System.out.println("ok");
                } else if (w[0].equals("read")) {
                    System.out.println("ok " + Base64.getEncoder().encodeToString(OldPieces.at(() -> new FileInputStream(w[1]), Long.parseLong(w[2]), Integer.parseInt(w[3]), new long[1])));
                } else if (w[0].equals("check")) {
                    try (FileInputStream f = new FileInputStream(w[1])) {
                        ZipCheck c = new ZipCheck(f.getChannel(), (d, t) -> {});
                        c.run();
                        System.out.println("ok " + c.whole() + " " + c.entries + " " + c.badCount + " " + (c.why != null ? c.why : c.bad.isEmpty() ? "" : c.bad.get(0).name + ": " + c.bad.get(0).why));
                    }
                }
            } catch (OldPieces.Bad e) {
                System.out.println("old " + e.getMessage());
            } catch (Exception e) {
                System.out.println("no " + e);
            }
        }
    }
}
