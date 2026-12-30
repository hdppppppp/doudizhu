import com.cocos.game.HotUpdateCore;
import org.json.JSONObject;
import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Executes the production updater against signed fixtures, with real files and digest checks. */
public final class HotUpdateCoreTest {
    private static File fixtures;
    private static JSONObject config;
    private static final List<String> calls = new ArrayList<>();
    private static int assertions;
    private static String envelope = "v2.json";
    private static String badMode = "";
    private static boolean offline;

    private static byte[] bytes(String file) throws Exception { return Files.readAllBytes(new File(fixtures, file).toPath()); }
    private static void check(boolean value, String message) { assertions++; if (!value) throw new AssertionError(message); }
    private static InputStream download(String url) throws Exception {
        calls.add(url);
        if (offline) throw new IOException("Offline fixture");
        if (url.contains("update-arm64-v8a-release.json")) {
            if (url.startsWith("https://first.example/")) return new ByteArrayInputStream(bytes("tampered.json"));
            return new ByteArrayInputStream(bytes(envelope));
        }
        if (url.contains("/rx-")) {
            String name = url.substring(url.lastIndexOf('/') + 1);
            if (badMode.equals("corrupt")) return new ByteArrayInputStream("bad digest".getBytes(StandardCharsets.UTF_8));
            if (badMode.equals("interrupt") && !Arrays.equals(bytes(name), "new icon".getBytes(StandardCharsets.UTF_8))) {
                badMode = "offline";
                return new InputStream() { public int read() throws IOException { throw new IOException("Interrupted"); } };
            }
            if (badMode.equals("offline")) throw new IOException("Disconnected");
            return new ByteArrayInputStream(bytes(name));
        }
        throw new IOException("Unexpected URL " + url);
    }
    private static HotUpdateCore updater(File root) throws Exception {
        return new HotUpdateCore(root, config, path -> new FileInputStream(new File(fixtures, "bundled/" + path)),
            HotUpdateCoreTest::download, (text, done, total) -> { });
    }
    private static boolean requested(String path) { return calls.stream().anyMatch(url -> url.contains(path)); }

    public static void main(String[] args) throws Exception {
        fixtures = new File(args[0]);
        config = new JSONObject(new String(bytes("config.json"), StandardCharsets.UTF_8));
        File base = new File(fixtures, "installed");
        HotUpdateCore first = updater(base);
        File v2 = first.prepare();
        check(v2 != null && v2.getName().equals("patch-2"), "Signed patch activates");
        check(requested("https://first.example/"), "First proxy attempted");
        check(requested("https://second.example/"), "Bad first proxy fails over");
        check(!requested("settings-digest"), "Bundled files reused");
        check(calls.stream().filter(url -> url.contains("/rx-")).count() == 1, "Only changed file downloaded");
        first.confirm();

        calls.clear(); offline = true;
        File local = updater(base).prepare();
        check(local != null && local.equals(v2), "Confirmed patch works offline");
        offline = false;

        envelope = "v3.json"; calls.clear(); badMode = "corrupt";
        File failed = updater(base).prepare();
        check(v2.equals(failed), "Digest mismatch keeps previous version");
        check(calls.stream().filter(url -> url.contains("/rx-")).count() == 3, "Corrupt resources exhaust all endpoints");

        calls.clear(); badMode = "interrupt";
        check(v2.equals(updater(base).prepare()), "Interrupted download keeps confirmed patch");
        badMode = ""; calls.clear();
        File v3 = updater(base).prepare();
        check(v3 != null && v3.getName().equals("patch-3"), "Interrupted update resumes next boot");
        check(calls.stream().filter(url -> url.contains("/rx-")).count() == 1, "Verified files from interrupted update are reused");
        check(Files.readAllBytes(new File(v3, "chunks/bundle.js").toPath()).length > 0, "Real script installed");
        offline = true;
        File recovered = updater(base).prepare();
        check(v2.equals(recovered), "Unconfirmed launch rolls back to previously working patch");
        offline = false; calls.clear();
        check(v2.equals(updater(base).prepare()), "Failed resource version is not repeatedly installed");
        check(!requested("/rx-"), "Blocked patch does not download again");

        envelope = "wrong-compat.json"; calls.clear();
        check(v2.equals(updater(base).prepare()), "Signed but native-incompatible patch rejected");
        check(!requested("/rx-"), "Incompatible patch downloads no resources");
        envelope = "traversal.json"; calls.clear();
        check(v2.equals(updater(base).prepare()), "Even signed unsafe file paths rejected");
        check(!requested("/rx-"), "Traversal patch downloads no resources");

        envelope = "v2.json"; File interruptedFirst = new File(fixtures, "interrupted-first");
        check(updater(interruptedFirst).prepare() != null, "First install pending");
        offline = true;
        check(updater(interruptedFirst).prepare() == null, "First update failure falls back to APK");
        offline = false;

        HotUpdateCore skipped = updater(new File(fixtures, "skipped")); skipped.cancel(); calls.clear();
        check(skipped.prepare() == null && calls.isEmpty(), "Skip immediately uses bundled resources");
        System.out.println("Passed " + assertions + " production updater assertions");
    }
}
