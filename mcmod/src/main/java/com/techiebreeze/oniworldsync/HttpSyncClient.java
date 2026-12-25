package com.techiebreeze.oniworldsync;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.GZIPOutputStream;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

/**
 * Bounded async HTTP/HTTPS pusher so network latency NEVER blocks the Minecraft server thread.
 */
public class HttpSyncClient {

    private final SyncConfig config;
    private final ExecutorService executor;

    public final AtomicLong totalSent = new AtomicLong(0);
    public final AtomicLong totalFailed = new AtomicLong(0);
    public final AtomicLong totalBytesSent = new AtomicLong(0);
    public final AtomicInteger activeViewers = new AtomicInteger(0);
    public final AtomicInteger lastHttpCode = new AtomicInteger(0);
    public volatile String lastError = "";
    public volatile String lastServerInstanceId = "";
    private volatile Runnable onResyncRequested;

    public void setOnResyncRequested(Runnable callback) {
        this.onResyncRequested = callback;
    }

    public HttpSyncClient(SyncConfig config) {
        this.config = config;
        this.executor = new ThreadPoolExecutor(
            1,
            1,
            0L,
            TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<Runnable>(4),
            new ThreadFactory() {
                @Override
                public Thread newThread(Runnable r) {
                    Thread t = new Thread(r, "ONiWorldSync-HTTP");
                    t.setDaemon(true);
                    return t;
                }
            },
            new ThreadPoolExecutor.DiscardOldestPolicy()
        );
    }

    public void submitPayload(final JsonObject payload) {
        if (!config.enabled || config.endpointUrl == null || config.endpointUrl.trim().isEmpty()) {
            return;
        }
        final String json = payload.toString();
        executor.execute(new Runnable() {
            @Override
            public void run() {
                postJson(json);
            }
        });
    }

    private void postJson(String body) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(config.endpointUrl.trim());
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(8000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("Authorization", "Bearer " + config.token);

            byte[] rawBytes = body.getBytes(StandardCharsets.UTF_8);
            byte[] sendBytes = rawBytes;
            if (rawBytes.length >= 256) {
                ByteArrayOutputStream gzOut = new ByteArrayOutputStream(rawBytes.length / 4);
                GZIPOutputStream gzip = new GZIPOutputStream(gzOut);
                gzip.write(rawBytes);
                gzip.close();
                sendBytes = gzOut.toByteArray();
                conn.setRequestProperty("Content-Encoding", "gzip");
            }

            conn.setFixedLengthStreamingMode(sendBytes.length);
            OutputStream os = conn.getOutputStream();
            os.write(sendBytes);
            os.flush();
            os.close();
            totalBytesSent.addAndGet(sendBytes.length);

            int code = conn.getResponseCode();
            lastHttpCode.set(code);
            InputStream is = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String responseBody = "";
            if (is != null) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[512];
                int read;
                while ((read = is.read(buf)) != -1) {
                    if (baos.size() < 4096) {
                        baos.write(buf, 0, read);
                    }
                }
                is.close();
                responseBody = new String(baos.toByteArray(), StandardCharsets.UTF_8);
            }

            if (code >= 200 && code < 300) {
                totalSent.incrementAndGet();
                lastError = "";
                handleResponseHints(responseBody);
            } else {
                totalFailed.incrementAndGet();
                lastError = "HTTP " + code;
            }
        } catch (Throwable t) {
            totalFailed.incrementAndGet();
            lastError = t.getClass().getSimpleName() + ": " + t.getMessage();
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void handleResponseHints(String body) {
        if (body == null || body.isEmpty()) return;
        try {
            JsonElement el = new JsonParser().parse(body);
            if (!el.isJsonObject()) return;
            JsonObject obj = el.getAsJsonObject();
            boolean shouldResync = false;
            if (obj.has("instanceId") && obj.get("instanceId").isJsonPrimitive()) {
                String id = obj.get("instanceId").getAsString();
                if (!lastServerInstanceId.isEmpty() && !lastServerInstanceId.equals(id)) {
                    shouldResync = true;
                }
                lastServerInstanceId = id;
            }
            if (obj.has("activeViewers") && obj.get("activeViewers").isJsonPrimitive()) {
                activeViewers.set(Math.max(0, obj.get("activeViewers").getAsInt()));
            }
            if (obj.has("needResync") && obj.get("needResync").isJsonPrimitive() && obj.get("needResync").getAsBoolean()) {
                shouldResync = true;
            }
            if (shouldResync && onResyncRequested != null) {
                onResyncRequested.run();
            }
        } catch (Throwable ignored) {}
    }

    public void shutdown() {
        executor.shutdownNow();
    }
}
