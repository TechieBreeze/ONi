package com.techiebreeze.oniworldsync;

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

import com.google.gson.JsonObject;

/**
 * Bounded async HTTP/HTTPS pusher so network latency NEVER blocks the Minecraft server thread.
 */
public class HttpSyncClient {

    private final SyncConfig config;
    private final ExecutorService executor;

    public final AtomicLong totalSent = new AtomicLong(0);
    public final AtomicLong totalFailed = new AtomicLong(0);
    public final AtomicInteger lastHttpCode = new AtomicInteger(0);
    public volatile String lastError = "";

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

            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(bytes.length);
            OutputStream os = conn.getOutputStream();
            os.write(bytes);
            os.flush();
            os.close();

            int code = conn.getResponseCode();
            lastHttpCode.set(code);
            InputStream is = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (is != null) {
                byte[] buf = new byte[512];
                while (is.read(buf) != -1) {
                    // drain response body for connection reuse
                }
                is.close();
            }

            if (code >= 200 && code < 300) {
                totalSent.incrementAndGet();
                lastError = "";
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

    public void shutdown() {
        executor.shutdownNow();
    }
}
