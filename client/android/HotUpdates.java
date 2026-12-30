package com.cocos.game;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.os.SystemClock;
import android.util.Log;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;
import java.io.*;
import java.net.*;

/** Native startup boundary: no game scripts run until prepare() has selected a verified local tree. */
public final class HotUpdates {
    private static volatile HotUpdateCore updater;
    private static volatile HttpURLConnection request;
    private static volatile boolean skipped;
    private static LinearLayout overlay;
    private static TextView status;

    private HotUpdates() { }

    public static String prepare() {
        long started = SystemClock.elapsedRealtime();
        Activity activity = null;
        try {
            activity = (Activity) Class.forName("com.cocos.lib.GlobalObject").getMethod("getActivity").invoke(null);
            final Activity owner = activity;
            Context context = owner.getApplicationContext();
            JSONObject config;
            try (InputStream input = context.getAssets().open("rongxia/hotupdate.json")) {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                byte[] bytes = new byte[4096]; int length;
                while ((length = input.read(bytes)) != -1) output.write(bytes, 0, length);
                config = new JSONObject(output.toString("UTF-8"));
            }
            if (!config.optBoolean("enabled")) return "{}";
            int actualCode = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode;
            if (config.getLong("nativeCode") != actualCode) throw new IOException("APK compatibility mismatch");
            skipped = false;
            updater = new HotUpdateCore(new File(context.getFilesDir(), "rx-hotupdate"), config,
                path -> context.getAssets().open(path), HotUpdates::download,
                (text, completed, total) -> show(owner, text + (total > 0 ? "  " + completed + "/" + total : "")));
            File selected = updater.prepare();
            JSONObject result = new JSONObject();
            if (selected != null) result.put("root", selected.getCanonicalPath() + "/");
            Log.i("RongxiaHotUpdate", "Selected " + (selected == null ? "bundled" : selected.getName()) +
                " in " + (SystemClock.elapsedRealtime() - started) + "ms");
            return result.toString();
        } catch (Exception error) {
            updater = null;
            Log.w("RongxiaHotUpdate", "Using bundled resources", error);
            return "{}";
        } finally {
            request = null;
            if (activity != null) activity.runOnUiThread(HotUpdates::hide);
        }
    }

    public static void confirm() {
        HotUpdateCore current = updater;
        if (current == null) return;
        try { current.confirm(); Log.i("RongxiaHotUpdate", "Launch confirmed"); }
        catch (Exception error) { Log.w("RongxiaHotUpdate", "Cannot confirm update", error); }
    }

    private static InputStream download(String address) throws Exception {
        for (int redirect = 0; redirect < 6; redirect++) {
            if (skipped) throw new IOException("Update skipped");
            URL url = new URL(address);
            if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null) throw new IOException("HTTPS download required");
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            request = connection;
            connection.setConnectTimeout(3500);
            connection.setReadTimeout(5000);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            // Only anonymous public release assets pass through third-party proxies.
            connection.setRequestProperty("User-Agent", "Rongxia-HotUpdate/1");
            connection.setRequestProperty("Accept", "application/octet-stream");
            try {
                int code = connection.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new IOException("Missing redirect location");
                    address = new URL(url, location).toString();
                    connection.disconnect();
                    continue;
                }
                if (code != 200) throw new IOException("Release download HTTP " + code);
                return new FilterInputStream(connection.getInputStream()) {
                    @Override public void close() throws IOException {
                        try { super.close(); } finally { connection.disconnect(); }
                    }
                };
            } catch (Exception error) { connection.disconnect(); throw error; }
        }
        throw new IOException("Too many download redirects");
    }

    private static void show(Activity activity, String text) {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            if (overlay == null) {
                overlay = new LinearLayout(activity);
                overlay.setOrientation(LinearLayout.VERTICAL);
                overlay.setGravity(Gravity.CENTER);
                overlay.setBackgroundColor(Color.rgb(24, 57, 76));
                overlay.setClickable(true);
                TextView title = new TextView(activity);
                title.setText("榕下牌局"); title.setTextColor(Color.rgb(255, 231, 174)); title.setTextSize(30);
                overlay.addView(title);
                status = new TextView(activity);
                status.setTextColor(Color.WHITE); status.setTextSize(17);
                int padding = Math.round(24 * activity.getResources().getDisplayMetrics().density);
                status.setPadding(padding, padding, padding, padding);
                overlay.addView(status);
                Button skip = new Button(activity);
                skip.setText("跳过，进入游戏");
                skip.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View view) {
                        skipped = true;
                        HotUpdateCore current = updater;
                        if (current != null) current.cancel();
                        HttpURLConnection connection = request;
                        if (connection != null) connection.disconnect();
                        status.setText("正在进入游戏…");
                        skip.setEnabled(false);
                    }
                });
                overlay.addView(skip);
                activity.addContentView(overlay, new ViewGroup.LayoutParams(-1, -1));
            }
            status.setText(text);
        });
    }

    private static void hide() {
        if (overlay != null && overlay.getParent() instanceof ViewGroup) ((ViewGroup) overlay.getParent()).removeView(overlay);
        overlay = null;
        status = null;
    }
}
