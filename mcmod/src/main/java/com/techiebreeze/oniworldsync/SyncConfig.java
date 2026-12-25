package com.techiebreeze.oniworldsync;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

import net.minecraftforge.common.config.Configuration;

public class SyncConfig {

    public static class Region {
        public final int dim;
        public final int minChunkX;
        public final int minChunkZ;
        public final int maxChunkX;
        public final int maxChunkZ;

        public Region(int dim, int minX, int minZ, int maxX, int maxZ) {
            this.dim = dim;
            this.minChunkX = Math.min(minX, maxX) >> 4;
            this.minChunkZ = Math.min(minZ, maxZ) >> 4;
            this.maxChunkX = Math.max(minX, maxX) >> 4;
            this.maxChunkZ = Math.max(minZ, maxZ) >> 4;
        }

        public String toConfigString() {
            return dim + ":" + (minChunkX << 4) + ":" + (minChunkZ << 4)
                + ":" + ((maxChunkX << 4) + 15) + ":" + ((maxChunkZ << 4) + 15);
        }
    }

    private final Configuration config;

    public boolean enabled = true;
    public String endpointUrl = "http://127.0.0.1:5600/api/world/sync";
    public String token = "CWN78VN0MB00WFYIL8AN";

    public int playerSyncIntervalTicks = 10;
    public int machineSyncIntervalTicks = 40;
    public int chunkSyncIntervalTicks = 20;

    public int playerScanRadiusChunks = 4;
    public int maxSubChunksPerPush = 48;
    public boolean syncForceLoadedChunks = true;
    public boolean syncSpawnFallback = true;
    public boolean syncWarps = true;
    public boolean skipBuriedSolidSubChunks = true;

    public final List<Region> watchedRegions = new ArrayList<Region>();

    public SyncConfig(File file) {
        this.config = new Configuration(file);
        reload();
    }

    public void reload() {
        config.load();
        enabled = config.getBoolean("enabled", "general", true, "Enable 3D world syncing to ONi server");
        endpointUrl = config.getString(
            "endpointUrl",
            "general",
            "http://127.0.0.1:5600/api/world/sync",
            "Full ONi /api/world/sync endpoint URL (supports http:// and https://)"
        );
        token = config.getString(
            "token",
            "general",
            "CWN78VN0MB00WFYIL8AN",
            "ONi world_sync_token (or any valid Bot Token from data/bot/bot.json)"
        );

        playerSyncIntervalTicks = Math.max(
            5,
            config.getInt("playerSyncIntervalTicks", "intervals", 10, 5, 200, "Ticks between player position/rotation syncs")
        );
        machineSyncIntervalTicks = Math.max(
            20,
            config.getInt("machineSyncIntervalTicks", "intervals", 40, 20, 1200, "Ticks between GT/AE2 machine & warp scans")
        );
        chunkSyncIntervalTicks = Math.max(
            10,
            config.getInt("chunkSyncIntervalTicks", "intervals", 20, 10, 2400, "Ticks between 16x16x16 subchunk diff scans (20 ticks = 1s)")
        );

        playerScanRadiusChunks = config.getInt(
            "playerScanRadiusChunks",
            "scope",
            4,
            0,
            8,
            "Chunk radius around each online player to scan (4 = 9x9 chunks; 0 = only watchedRegions/forceLoaded)"
        );
        syncForceLoadedChunks = config.getBoolean(
            "syncForceLoadedChunks",
            "scope",
            true,
            "Automatically sync all Forge/ServerUtilities force-loaded chunks even when no players are online"
        );
        syncSpawnFallback = config.getBoolean(
            "syncSpawnFallback",
            "scope",
            true,
            "If no players/regions/force-loaded chunks are found, fall back to scanning Overworld spawn chunks"
        );
        syncWarps = config.getBoolean(
            "syncWarps",
            "scope",
            true,
            "Sync ServerUtilities/FTBUtilities /warp teleport points to the 3D web viewer"
        );

        maxSubChunksPerPush = config.getInt(
            "maxSubChunksPerPush",
            "performance",
            48,
            1,
            128,
            "Max changed subchunks encoded per push cycle (48 gives fast base loading while keeping TPS safe)"
        );
        skipBuriedSolidSubChunks = config.getBoolean(
            "skipBuriedSolidSubChunks",
            "performance",
            true,
            "Skip 100%-solid opaque underground subchunks (cy <= 3 beneath a solid ceiling) for 5x faster visible chunk loading"
        );

        String[] rawRegions = config.getStringList(
            "watchedRegions",
            "scope",
            new String[0],
            "Fixed base regions to keep synced while chunk-loaded. Format: dim:x1:z1:x2:z2 (e.g. 0:-64:-64:64:64)"
        );

        watchedRegions.clear();
        for (String line : rawRegions) {
            Region r = parseRegion(line);
            if (r != null) {
                watchedRegions.add(r);
            }
        }

        if (config.hasChanged()) {
            config.save();
        }
    }

    public void applyFastPreset() {
        chunkSyncIntervalTicks = 20;
        maxSubChunksPerPush = 48;
        playerScanRadiusChunks = 4;
        skipBuriedSolidSubChunks = true;
        config.get("intervals", "chunkSyncIntervalTicks", 20).set(20);
        config.get("performance", "maxSubChunksPerPush", 48).set(48);
        config.get("scope", "playerScanRadiusChunks", 4).set(4);
        config.get("performance", "skipBuriedSolidSubChunks", true).set(true);
        config.save();
    }

    public void saveRegions() {
        String[] arr = new String[watchedRegions.size()];
        for (int i = 0; i < watchedRegions.size(); i++) {
            arr[i] = watchedRegions.get(i).toConfigString();
        }
        config.get("scope", "watchedRegions", new String[0]).set(arr);
        config.save();
    }

    public static Region parseRegion(String raw) {
        if (raw == null) return null;
        String[] parts = raw.trim().split(":");
        if (parts.length != 5) return null;
        try {
            return new Region(
                Integer.parseInt(parts[0].trim()),
                Integer.parseInt(parts[1].trim()),
                Integer.parseInt(parts[2].trim()),
                Integer.parseInt(parts[3].trim()),
                Integer.parseInt(parts[4].trim())
            );
        } catch (NumberFormatException ignored) {
            return null;
        }
    }
}
