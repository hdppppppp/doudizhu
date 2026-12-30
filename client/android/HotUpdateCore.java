package com.cocos.game;

import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** File updater, independent of Android so the real download/recovery code is tested on the JVM. */
public final class HotUpdateCore {
    public interface Transport { InputStream open(String url) throws Exception; }
    public interface Bundled { InputStream open(String path) throws Exception; }
    public interface Progress { void show(String text, int completed, int total); }
    private static final int MAX_MANIFEST = 1024 * 1024;
    private static final long MAX_FILE = 32L * 1024 * 1024, MAX_TOTAL = 160L * 1024 * 1024;
    private final JSONObject config;
    private final File root;
    private final Transport transport;
    private final Bundled bundled;
    private final Progress progress;
    private final AtomicBoolean cancelled = new AtomicBoolean();
    private final List<String> proxies = new ArrayList<>();
    private int preferred;
    private JSONObject state;

    public HotUpdateCore(File base, JSONObject config, Bundled bundled, Transport transport, Progress progress) throws Exception {
        this.config = config;
        this.bundled = bundled;
        this.transport = transport;
        this.progress = progress;
        require(config.getString("compat").matches("[a-f0-9]{64}"), "Invalid native compatibility");
        require(config.getString("abi").matches("arm64-v8a|x86_64"), "Invalid architecture");
        require(config.getString("variant").matches("debug|release"), "Invalid build type");
        require(config.getString("repository").matches("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+"), "Invalid repository");
        require(config.getString("channel").matches("[a-z0-9-]{1,32}"), "Invalid channel");
        for (int i = 0; i < config.getJSONArray("proxies").length(); i++) {
            String prefix = config.getJSONArray("proxies").getString(i);
            require(prefix.matches("https://[A-Za-z0-9.-]+/"), "Invalid proxy");
            if (!proxies.contains(prefix)) proxies.add(prefix);
        }
        if (config.optBoolean("directFallback", true)) proxies.add("");
        require(!proxies.isEmpty(), "No download endpoints");
        root = new File(base, config.getString("compat") + "-" + config.getString("abi") + "-" + config.getString("variant"));
        require(root.isDirectory() || root.mkdirs(), "Cannot create update directory");
        state = readState();
    }

    public void cancel() { cancelled.set(true); }

    /** Called before any application JS is evaluated. A failed update always keeps a usable local version. */
    public File prepare() throws Exception {
        recover();
        File current = activeDirectory();
        try {
            checkCancelled();
            progress.show("正在检查游戏更新…", 0, 0);
            JSONObject manifest = fetchManifest();
            long version = manifest.getLong("version");
            long floor = Math.max(config.getLong("version"), Math.max(state.optLong("highest"), state.optLong("blocked")));
            if (version <= floor || version <= state.optLong("active")) return current;
            File staging = new File(root, "pending-" + version);
            require(staging.isDirectory() || staging.mkdirs(), "Cannot create staging directory");
            JSONObject files = manifest.getJSONObject("files");
            List<String> names = keys(files);
            int completed = 0;
            for (String path : names) {
                checkCancelled();
                JSONObject item = files.getJSONObject(path);
                File target = file(staging, path);
                progress.show("正在更新游戏资源…", completed, names.size());
                if (!matches(target, item)) {
                    boolean reused = false;
                    if (current != null) {
                        File old = file(current, path);
                        if (matches(old, item)) {
                            try (InputStream input = new FileInputStream(old)) { save(input, target, item); }
                            reused = true;
                        }
                    }
                    if (!reused) {
                        try (InputStream input = bundled.open(path)) {
                            save(input, target, item);
                            reused = true;
                        } catch (IOException | SecurityException ignored) { }
                    }
                    if (!reused) fetchFile(assetUrl(manifest.getString("release"), "rx-" + item.getString("sha256") + ".bin"), target, item);
                }
                completed++;
            }
            checkCancelled();
            // The signed manifest is retained with the files for validation on every subsequent boot.
            writeSynced(new File(staging, "manifest.json"), manifest.getString("_envelope").getBytes(StandardCharsets.UTF_8));
            File destination = new File(root, "patch-" + version);
            if (destination.exists()) deleteTree(destination);
            require(staging.renameTo(destination), "Cannot activate resource directory");
            long previous = state.optLong("active");
            state.put("previous", previous).put("active", version).put("pending", true);
            saveState();
            progress.show("更新完成，正在进入游戏…", names.size(), names.size());
            return destination;
        } catch (Exception error) {
            progress.show(cancelled.get() ? "已跳过更新，正在进入游戏…" : "使用本地版本进入游戏…", 0, 0);
            return current;
        }
    }

    /** Called only after the launch scene has successfully drawn. */
    public void confirm() throws Exception {
        if (state.optBoolean("pending")) {
            state.put("pending", false).put("highest", Math.max(state.optLong("highest"), state.optLong("active")));
            saveState();
        }
        clean();
    }

    private void recover() throws Exception {
        long active = state.optLong("active");
        if (active > 0 && (state.optBoolean("pending") || !validDirectory(active))) {
            state.put("blocked", Math.max(state.optLong("blocked"), active));
            long previous = state.optLong("previous");
            state.put("active", previous > 0 && validDirectory(previous) ? previous : 0);
            state.put("previous", 0).put("pending", false);
            saveState();
            progress.show("已恢复上次可用版本…", 0, 0);
        }
    }

    private File activeDirectory() { return state.optLong("active") > 0 ? new File(root, "patch-" + state.optLong("active")) : null; }

    private boolean validDirectory(long version) {
        try {
            File directory = new File(root, "patch-" + version);
            JSONObject manifest = verify(readLimited(new FileInputStream(new File(directory, "manifest.json")), MAX_MANIFEST));
            require(manifest.getLong("version") == version, "Wrong local version");
            JSONObject files = manifest.getJSONObject("files");
            for (String path : keys(files)) if (!matches(file(directory, path), files.getJSONObject(path))) return false;
            return true;
        } catch (Exception error) { return false; }
    }

    private JSONObject fetchManifest() throws Exception {
        String name = "update-" + config.getString("abi") + "-" + config.getString("variant") + ".json";
        String url = assetUrl("hotupdate-" + config.getString("channel") + "-" + config.getLong("nativeCode"), name) +
            "?rxcheck=" + System.currentTimeMillis() / 300000L;
        Exception last = new IOException("No available manifest");
        int start = preferred;
        for (int attempt = 0; attempt < proxies.size(); attempt++) {
            checkCancelled();
            int endpoint = (start + attempt) % proxies.size();
            try {
                JSONObject result = verify(readLimited(transport.open(proxies.get(endpoint) + url), MAX_MANIFEST));
                preferred = endpoint;
                return result;
            } catch (Exception error) { last = error; }
        }
        throw last;
    }

    private void fetchFile(String url, File target, JSONObject item) throws Exception {
        Exception last = new IOException("No available resource");
        int start = preferred;
        for (int attempt = 0; attempt < proxies.size(); attempt++) {
            checkCancelled();
            int endpoint = (start + attempt) % proxies.size();
            try (InputStream input = transport.open(proxies.get(endpoint) + url)) {
                save(input, target, item);
                preferred = endpoint;
                return;
            } catch (Exception error) { last = error; }
        }
        throw last;
    }

    private JSONObject verify(byte[] bytes) throws Exception {
        JSONObject envelope = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        String payload = envelope.getString("payload");
        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(unhex(config.getString("publicKey")))));
        verifier.update(payload.getBytes(StandardCharsets.UTF_8));
        require(verifier.verify(unhex(envelope.getString("signature"))), "Invalid update signature");
        JSONObject manifest = new JSONObject(payload);
        require(manifest.getInt("schema") == 1, "Unsupported manifest");
        for (String key : Arrays.asList("repository", "channel", "compat", "abi", "variant"))
            require(config.getString(key).equals(manifest.getString(key)), "Incompatible " + key);
        require(config.getLong("nativeCode") == manifest.getLong("nativeCode"), "Incompatible APK");
        require(manifest.getLong("version") > 0 && manifest.getLong("version") < 9007199254740991L, "Invalid resource version");
        require(manifest.getString("release").matches("hotupdate-[A-Za-z0-9._-]{1,100}"), "Invalid release tag");
        JSONObject files = manifest.getJSONObject("files");
        require(files.length() > 0 && files.length() <= 900, "Invalid file count");
        require(files.has("src/settings.json") && files.has("src/import-map.json"), "Missing launch metadata");
        long total = 0;
        for (String path : keys(files)) {
            require(allowedPath(path), "Unsafe resource path");
            JSONObject item = files.getJSONObject(path);
            long size = item.getLong("size");
            require(size >= 0 && size <= MAX_FILE, "Invalid resource size");
            require(item.getString("sha256").matches("[a-f0-9]{64}"), "Invalid resource digest");
            total += size;
        }
        require(total <= MAX_TOTAL, "Update too large");
        manifest.put("_envelope", new String(bytes, StandardCharsets.UTF_8));
        return manifest;
    }

    private String assetUrl(String release, String name) throws Exception {
        return "https://github.com/" + config.getString("repository") + "/releases/download/" + release + "/" + name;
    }

    public static boolean allowedPath(String path) {
        if (!path.matches("[A-Za-z0-9_./@-]{1,240}") || path.startsWith("/") || path.contains("//")) return false;
        for (String part : path.split("/")) if (part.equals(".") || part.equals("..") || part.isEmpty()) return false;
        return path.equals("src/settings.json") || path.equals("src/import-map.json") ||
            path.startsWith("assets/main/") || path.startsWith("assets/resources/") || path.startsWith("chunks/");
    }

    private static File file(File directory, String path) throws IOException {
        require(allowedPath(path), "Unsafe resource path");
        File result = new File(directory, path);
        require(result.getCanonicalPath().startsWith(directory.getCanonicalPath() + File.separator), "Resource escaped directory");
        return result;
    }

    private void save(InputStream input, File target, JSONObject item) throws Exception {
        require(target.getParentFile().isDirectory() || target.getParentFile().mkdirs(), "Cannot create resource parent");
        File partial = new File(target.getPath() + ".part");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        long count = 0, expected = item.getLong("size");
        try (FileOutputStream output = new FileOutputStream(partial)) {
            byte[] buffer = new byte[32768];
            int length;
            while ((length = input.read(buffer)) != -1) {
                checkCancelled();
                count += length;
                require(count <= expected, "Resource is oversized");
                output.write(buffer, 0, length);
                digest.update(buffer, 0, length);
            }
            require(count == expected && hex(digest.digest()).equals(item.getString("sha256")), "Resource integrity mismatch");
            output.getFD().sync();
        } catch (Exception error) { partial.delete(); throw error; }
        if (target.exists()) require(target.delete(), "Cannot replace resource");
        require(partial.renameTo(target), "Cannot finish resource");
    }

    private static boolean matches(File path, JSONObject item) {
        try {
            if (!path.isFile() || path.length() != item.getLong("size")) return false;
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream input = new FileInputStream(path)) {
                byte[] buffer = new byte[32768]; int length;
                while ((length = input.read(buffer)) != -1) digest.update(buffer, 0, length);
            }
            return hex(digest.digest()).equals(item.getString("sha256"));
        } catch (Exception error) { return false; }
    }

    // Two alternating records preserve the last complete state across interruption of a write.
    private JSONObject readState() {
        JSONObject latest = new JSONObject();
        for (int slot = 0; slot < 2; slot++) {
            try {
                JSONObject candidate = new JSONObject(new String(readLimited(new FileInputStream(new File(root, "state-" + slot + ".json")), 4096), StandardCharsets.UTF_8));
                if (candidate.getLong("serial") > latest.optLong("serial")) latest = candidate;
            } catch (Exception ignored) { }
        }
        return latest;
    }

    private void saveState() throws Exception {
        long serial = state.optLong("serial") + 1;
        state.put("serial", serial);
        writeSynced(new File(root, "state-" + serial % 2 + ".json"), state.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static void writeSynced(File path, byte[] bytes) throws IOException {
        try (FileOutputStream output = new FileOutputStream(path)) { output.write(bytes); output.getFD().sync(); }
    }

    private void clean() throws Exception {
        File[] children = root.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (child.isDirectory() && child.getName().matches("(?:pending|patch)-[0-9]+") &&
                !child.getName().equals("patch-" + state.optLong("active")) &&
                !child.getName().equals("patch-" + state.optLong("previous"))) deleteTree(child);
        }
    }

    private void deleteTree(File directory) throws IOException {
        require(directory.getCanonicalPath().startsWith(root.getCanonicalPath() + File.separator), "Cleanup escaped update directory");
        File[] children = directory.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        require(directory.delete(), "Cannot remove stale resource");
    }

    private void checkCancelled() throws IOException { if (cancelled.get()) throw new IOException("Update skipped"); }
    private static void require(boolean value, String message) throws IOException { if (!value) throw new IOException(message); }
    private static List<String> keys(JSONObject object) {
        List<String> result = new ArrayList<>();
        Iterator<String> iterator = object.keys();
        while (iterator.hasNext()) result.add(iterator.next());
        Collections.sort(result);
        return result;
    }
    private static byte[] readLimited(InputStream input, int limit) throws IOException {
        try (InputStream source = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192]; int length;
            while ((length = source.read(buffer)) != -1) {
                require(output.size() + length <= limit, "Manifest is oversized");
                output.write(buffer, 0, length);
            }
            return output.toByteArray();
        }
    }
    private static byte[] unhex(String text) throws IOException {
        require(text.length() % 2 == 0 && text.matches("[a-fA-F0-9]+"), "Invalid hexadecimal value");
        byte[] result = new byte[text.length() / 2];
        for (int i = 0; i < result.length; i++) result[i] = (byte) Integer.parseInt(text.substring(i * 2, i * 2 + 2), 16);
        return result;
    }
    private static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(String.format(Locale.ROOT, "%02x", value & 255));
        return result.toString();
    }
}
