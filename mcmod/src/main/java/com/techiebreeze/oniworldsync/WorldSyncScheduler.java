package com.techiebreeze.oniworldsync;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import net.minecraft.entity.player.EntityPlayerMP;
import net.minecraft.item.ItemStack;
import net.minecraft.server.MinecraftServer;
import net.minecraft.tileentity.TileEntity;
import net.minecraft.util.ChunkCoordinates;
import net.minecraft.world.ChunkCoordIntPair;
import net.minecraft.world.WorldServer;
import net.minecraft.world.chunk.Chunk;
import net.minecraft.world.chunk.storage.ExtendedBlockStorage;

import com.google.common.collect.ImmutableSetMultimap;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import cpw.mods.fml.common.eventhandler.SubscribeEvent;
import cpw.mods.fml.common.gameevent.TickEvent;
import net.minecraftforge.common.ForgeChunkManager;

/**
 * Lightweight main-thread sampler with hash-diff subchunk encoding and round-robin throttling.
 */
public class WorldSyncScheduler {

    private final SyncConfig config;
    private final HttpSyncClient http;

    private long tickCounter = 0;
    private int chunkCursor = 0;
    private volatile boolean pendingClearCache = false;
    private final Map<String, String> sentSubChunkHashes = new HashMap<String, String>();

    public WorldSyncScheduler(SyncConfig config, HttpSyncClient http) {
        this.config = config;
        this.http = http;
        this.http.setOnResyncRequested(new Runnable() {
            @Override
            public void run() {
                pendingClearCache = true;
            }
        });
    }

    public void clearCache() {
        pendingClearCache = true;
    }

    public int getCachedSubChunkCount() {
        return sentSubChunkHashes.size();
    }

    @SubscribeEvent
    public void onServerTick(TickEvent.ServerTickEvent event) {
        if (event.phase != TickEvent.Phase.END || !config.enabled) {
            return;
        }
        MinecraftServer server = MinecraftServer.getServer();
        if (server == null || !server.isServerRunning()) {
            return;
        }

        if (pendingClearCache) {
            pendingClearCache = false;
            sentSubChunkHashes.clear();
            chunkCursor = 0;
        }

        tickCounter++;
        boolean syncPlayers = (tickCounter % config.playerSyncIntervalTicks) == 0;
        boolean syncMachines = (tickCounter % config.machineSyncIntervalTicks) == 0;
        boolean syncChunks = (tickCounter % config.chunkSyncIntervalTicks) == 0;

        if (!syncPlayers && !syncMachines && !syncChunks) {
            return;
        }

        long nowMs = System.currentTimeMillis();
        JsonObject payload = new JsonObject();
        payload.addProperty("serverTick", tickCounter);
        payload.addProperty("tps", computeTps(server));
        payload.addProperty("updatedAt", nowMs);

        JsonArray dimsArr = new JsonArray();
        if (server.worldServers != null) {
            for (WorldServer ws : server.worldServers) {
                if (ws == null) continue;
                JsonObject d = new JsonObject();
                d.addProperty("dim", ws.provider.dimensionId);
                d.addProperty("name", ws.provider.getDimensionName());
                dimsArr.add(d);
            }
        }
        if (dimsArr.size() > 0) {
            payload.add("dimensions", dimsArr);
        }

        if (syncPlayers) {
            payload.add("players", collectPlayers(server, nowMs));
        }

        if (syncMachines || syncChunks) {
            List<ChunkRef> targets = collectTargetChunks(server);
            if (syncMachines) {
                JsonArray machines = collectMachines(targets, nowMs);
                if (machines.size() > 0) {
                    payload.add("machines", machines);
                }
            }
            if (syncChunks) {
                JsonArray subChunks = collectChangedSubChunks(targets);
                if (subChunks.size() > 0) {
                    payload.add("subChunks", subChunks);
                }
            }
        }

        http.submitPayload(payload);
    }

    private double computeTps(MinecraftServer server) {
        long[] times = server.tickTimeArray;
        if (times == null || times.length == 0) return 20.0;
        long sum = 0;
        for (long t : times) {
            sum += t;
        }
        double meanMs = (sum / (double) times.length) * 1.0E-6D;
        return Math.min(20.0, Math.round((1000.0 / Math.max(1.0, meanMs)) * 10.0) / 10.0);
    }

    @SuppressWarnings("unchecked")
    private JsonArray collectPlayers(MinecraftServer server, long nowMs) {
        JsonArray arr = new JsonArray();
        List<EntityPlayerMP> players = server.getConfigurationManager().playerEntityList;
        for (EntityPlayerMP p : players) {
            if (p == null) continue;
            JsonObject obj = new JsonObject();
            obj.addProperty("name", p.getCommandSenderName());
            if (p.getUniqueID() != null) {
                obj.addProperty("uuid", p.getUniqueID().toString());
            }
            obj.addProperty("dim", p.dimension);
            obj.addProperty("x", Math.round(p.posX * 100.0) / 100.0);
            obj.addProperty("y", Math.round(p.posY * 100.0) / 100.0);
            obj.addProperty("z", Math.round(p.posZ * 100.0) / 100.0);
            obj.addProperty("yaw", Math.round(p.rotationYawHead * 10.0f) / 10.0f);
            obj.addProperty("pitch", Math.round(p.rotationPitch * 10.0f) / 10.0f);
            obj.addProperty("health", p.getHealth());
            obj.addProperty("maxHealth", p.getMaxHealth());
            obj.addProperty("sneaking", p.isSneaking());
            obj.addProperty("flying", p.capabilities.isFlying);
            ItemStack held = p.getHeldItem();
            if (held != null) {
                obj.addProperty("heldItem", held.getDisplayName());
            }
            obj.addProperty("updatedAt", nowMs);
            arr.add(obj);
        }
        return arr;
    }

    private static class ChunkRef {
        final int dim;
        final Chunk chunk;

        ChunkRef(int dim, Chunk chunk) {
            this.dim = dim;
            this.chunk = chunk;
        }
    }

    @SuppressWarnings("unchecked")
    private List<ChunkRef> collectTargetChunks(MinecraftServer server) {
        List<ChunkRef> result = new ArrayList<ChunkRef>();
        Set<String> seen = new HashSet<String>();
        Map<Integer, WorldServer> worldMap = new HashMap<Integer, WorldServer>();

        if (server.worldServers != null) {
            for (WorldServer ws : server.worldServers) {
                if (ws != null) {
                    worldMap.put(ws.provider.dimensionId, ws);
                }
            }
        }

        // 1. Watched base regions (synced even when chunk-loaded without players nearby)
        for (SyncConfig.Region r : config.watchedRegions) {
            WorldServer ws = worldMap.get(r.dim);
            if (ws == null) continue;
            for (int cx = r.minChunkX; cx <= r.maxChunkX; cx++) {
                for (int cz = r.minChunkZ; cz <= r.maxChunkZ; cz++) {
                    addLoadedChunk(ws, r.dim, cx, cz, seen, result);
                }
            }
        }

        // 2. Radius around each online player
        if (config.playerScanRadiusChunks > 0) {
            int rad = config.playerScanRadiusChunks;
            List<EntityPlayerMP> players = server.getConfigurationManager().playerEntityList;
            for (EntityPlayerMP p : players) {
                if (p == null) continue;
                WorldServer ws = worldMap.get(p.dimension);
                if (ws == null) continue;
                int pcx = ((int) Math.floor(p.posX)) >> 4;
                int pcz = ((int) Math.floor(p.posZ)) >> 4;
                for (int dx = -rad; dx <= rad; dx++) {
                    for (int dz = -rad; dz <= rad; dz++) {
                        addLoadedChunk(ws, p.dimension, pcx + dx, pcz + dz, seen, result);
                    }
                }
            }
        }

        // 3. All Forge / ServerUtilities force-loaded chunks across all loaded dimensions
        if (config.syncForceLoadedChunks && server.worldServers != null) {
            for (WorldServer ws : server.worldServers) {
                if (ws == null) continue;
                try {
                    ImmutableSetMultimap<ChunkCoordIntPair, ForgeChunkManager.Ticket> persistent = ws.getPersistentChunks();
                    if (persistent != null && !persistent.isEmpty()) {
                        int dim = ws.provider.dimensionId;
                        for (ChunkCoordIntPair pair : persistent.keySet()) {
                            addLoadedChunk(ws, dim, pair.chunkXPos, pair.chunkZPos, seen, result);
                        }
                    }
                } catch (Throwable ignored) {}
            }
        }

        // 4. Fallback to Overworld spawn area if nothing else is active
        if (result.isEmpty() && config.syncSpawnFallback) {
            WorldServer overworld = worldMap.get(0);
            if (overworld != null) {
                ChunkCoordinates sp = overworld.getSpawnPoint();
                int scx = sp.posX >> 4;
                int scz = sp.posZ >> 4;
                for (int dx = -1; dx <= 1; dx++) {
                    for (int dz = -1; dz <= 1; dz++) {
                        addLoadedChunk(overworld, 0, scx + dx, scz + dz, seen, result);
                    }
                }
            }
        }

        return result;
    }

    private void addLoadedChunk(WorldServer ws, int dim, int cx, int cz, Set<String> seen, List<ChunkRef> out) {
        String key = dim + ":" + cx + ":" + cz;
        if (seen.contains(key)) return;
        if (!ws.getChunkProvider().chunkExists(cx, cz)) return;
        Chunk chunk = ws.getChunkFromChunkCoords(cx, cz);
        if (chunk != null && chunk.isChunkLoaded) {
            seen.add(key);
            out.add(new ChunkRef(dim, chunk));
        }
    }

    @SuppressWarnings("unchecked")
    private JsonArray collectMachines(List<ChunkRef> targets, long nowMs) {
        JsonArray arr = new JsonArray();
        for (ChunkRef ref : targets) {
            Collection<TileEntity> tiles = ref.chunk.chunkTileEntityMap.values();
            for (TileEntity te : tiles) {
                JsonObject m = MachineInspector.inspect(ref.dim, te, nowMs);
                if (m != null) {
                    arr.add(m);
                }
            }
        }
        return arr;
    }

    private JsonArray collectChangedSubChunks(List<ChunkRef> targets) {
        JsonArray out = new JsonArray();
        if (targets.isEmpty()) return out;

        int n = targets.size();
        int checked = 0;
        while (checked < n && out.size() < config.maxSubChunksPerPush) {
            int idx = (chunkCursor + checked) % n;
            ChunkRef ref = targets.get(idx);
            checked++;

            ExtendedBlockStorage[] storage = ref.chunk.getBlockStorageArray();
            if (storage == null) continue;

            for (int cy = 0; cy < storage.length; cy++) {
                if (out.size() >= config.maxSubChunksPerPush) break;
                ExtendedBlockStorage ebs = storage[cy];
                if (ebs == null || ebs.isEmpty()) continue;

                SubChunkEncoder.EncodedSubChunk encoded = SubChunkEncoder.encode(
                    ref.dim,
                    ref.chunk.xPosition,
                    cy,
                    ref.chunk.zPosition,
                    ebs
                );
                if (encoded == null) continue;

                String prevHash = sentSubChunkHashes.get(encoded.key);
                if (!encoded.hash.equals(prevHash)) {
                    sentSubChunkHashes.put(encoded.key, encoded.hash);
                    out.add(encoded.json);
                }
            }
        }

        chunkCursor = (chunkCursor + checked) % n;
        return out;
    }
}
