package com.techiebreeze.oniworldsync;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import net.minecraft.entity.Entity;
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
 * High-priority surface-first world sampler:
 * - Syncs online players, GT5u/AE2 machines, ServerUtilities /warp points, and 16x16x16 subchunks
 * - Tags force-loaded chunks so the 3D viewer auto-centers on active chunkloaded bases
 * - Scans top-down (surface first) and skips buried 100%-solid underground slabs for instant base loading
 */
public class WorldSyncScheduler {

    private final SyncConfig config;
    private final HttpSyncClient http;

    private long tickCounter = 0;
    private int chunkCursor = 0;
    private volatile boolean pendingClearCache = false;
    private boolean initialBootstrapDone = false;
    private int idleChunkPasses = 0;
    private final Map<String, String> sentSubChunkHashes = new HashMap<String, String>();
    private final Map<String, String> sentMachineHashes = new HashMap<String, String>();
    private String lastDimsDigest = "";
    private String lastWarpsDigest = "";
    private String lastPlayersDigest = "";
    private String lastEntitiesDigest = "";
    private List<WarpInspector.WarpPoint> cachedWarps = Collections.emptyList();
    private int lastForceLoadedCount = 0;

    private static boolean rocketReflectionInit = false;
    private static Class<?> gcSpaceshipClass;
    private static java.lang.reflect.Field gcLaunchPhaseField;
    private static java.lang.reflect.Field gcFuelTankField;
    private static java.lang.reflect.Method gcGetMaxFuel;
    private static java.lang.reflect.Method gcGetRocketTier;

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

    public int getLastForceLoadedCount() {
        return lastForceLoadedCount;
    }

    public int getLastWarpCount() {
        return cachedWarps.size();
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
            sentMachineHashes.clear();
            lastDimsDigest = "";
            lastWarpsDigest = "";
            lastPlayersDigest = "";
            lastEntitiesDigest = "";
            initialBootstrapDone = false;
            idleChunkPasses = 0;
            chunkCursor = 0;
        }

        tickCounter++;
        boolean hasViewers = http.activeViewers.get() > 0;
        boolean inStandby = !hasViewers && initialBootstrapDone;

        // Low-bandwidth Standby Mode when 0 users are viewing /world3d:
        // Skip all chunk/machine scans and only send a tiny ~80-byte heartbeat every 100 ticks (5s)
        // so opening /world3d wakes up live syncing within <= 5s while using < 2 MB/day!
        if (inStandby) {
            if ((tickCounter % 100) != 0) {
                return;
            }
            long nowMs = System.currentTimeMillis();
            JsonObject hb = new JsonObject();
            hb.addProperty("serverTick", tickCounter);
            hb.addProperty("tps", computeTps(server));
            hb.addProperty("updatedAt", nowMs);
            JsonArray players = collectPlayers(server, nowMs);
            String pDigest = playersDigest(players);
            if (!pDigest.equals(lastPlayersDigest)) {
                lastPlayersDigest = pDigest;
                hb.add("players", players);
            }
            http.submitPayload(hb);
            return;
        }

        boolean syncPlayers = (tickCounter % config.playerSyncIntervalTicks) == 0;
        boolean syncMachines = (tickCounter % config.machineSyncIntervalTicks) == 0;
        boolean syncChunks = (tickCounter % config.chunkSyncIntervalTicks) == 0;
        boolean heartbeat = (tickCounter % 100) == 0;

        if (!syncPlayers && !syncMachines && !syncChunks && !heartbeat) {
            return;
        }

        long nowMs = System.currentTimeMillis();
        JsonObject payload = new JsonObject();
        payload.addProperty("serverTick", tickCounter);
        payload.addProperty("tps", computeTps(server));
        payload.addProperty("updatedAt", nowMs);

        boolean hasContent = heartbeat;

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
        String dDigest = dimsArr.toString();
        if (dimsArr.size() > 0 && !dDigest.equals(lastDimsDigest)) {
            lastDimsDigest = dDigest;
            payload.add("dimensions", dimsArr);
            hasContent = true;
        }

        if (syncPlayers) {
            JsonArray players = collectPlayers(server, nowMs);
            String pDigest = playersDigest(players);
            if (!pDigest.equals(lastPlayersDigest)) {
                lastPlayersDigest = pDigest;
                payload.add("players", players);
                hasContent = true;
            }
            JsonArray entities = collectRocketEntities(server, nowMs);
            String eDigest = entities.toString();
            if (!eDigest.equals(lastEntitiesDigest)) {
                lastEntitiesDigest = eDigest;
                payload.add("entities", entities);
                hasContent = true;
            }
        }

        if (syncMachines && config.syncWarps) {
            cachedWarps = WarpInspector.collectWarps();
            JsonArray warpsArr = WarpInspector.toJsonArray(cachedWarps);
            String wDigest = warpsArr.toString();
            if (!wDigest.equals(lastWarpsDigest)) {
                lastWarpsDigest = wDigest;
                payload.add("warps", warpsArr);
                hasContent = true;
            }
        }

        if (syncMachines || syncChunks) {
            List<ChunkRef> targets = collectTargetChunks(server);
            if (syncMachines) {
                MachineDelta mDelta = collectChangedMachines(targets, nowMs);
                if (mDelta.changed.size() > 0) {
                    payload.add("machines", mDelta.changed);
                    hasContent = true;
                }
                if (mDelta.removed.size() > 0) {
                    payload.add("removedMachines", mDelta.removed);
                    hasContent = true;
                }
            }
            if (syncChunks) {
                JsonArray subChunks = collectChangedSubChunks(targets);
                if (subChunks.size() > 0) {
                    payload.add("subChunks", subChunks);
                    hasContent = true;
                    idleChunkPasses = 0;
                } else if (!initialBootstrapDone && !sentSubChunkHashes.isEmpty()) {
                    idleChunkPasses++;
                    if (idleChunkPasses >= 3) {
                        initialBootstrapDone = true;
                    }
                }
            }
        }

        if (hasContent) {
            http.submitPayload(payload);
        }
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

    private static void ensureRocketInit() {
        if (rocketReflectionInit) return;
        rocketReflectionInit = true;
        try {
            gcSpaceshipClass = Class.forName("micdoodle8.mods.galacticraft.api.prefab.entity.EntitySpaceshipBase");
            gcLaunchPhaseField = gcSpaceshipClass.getField("launchPhase");
            gcFuelTankField = gcSpaceshipClass.getField("fuelTank");
            gcGetMaxFuel = gcSpaceshipClass.getMethod("getMaxFuel");
        } catch (Throwable ignored) {
            gcSpaceshipClass = null;
        }
        try {
            Class<?> tiered = Class.forName("micdoodle8.mods.galacticraft.api.prefab.entity.EntityTieredRocket");
            gcGetRocketTier = tiered.getMethod("getRocketTier");
        } catch (Throwable ignored) {
            gcGetRocketTier = null;
        }
    }

    @SuppressWarnings("unchecked")
    private JsonArray collectRocketEntities(MinecraftServer server, long nowMs) {
        JsonArray arr = new JsonArray();
        if (server.worldServers == null) return arr;
        ensureRocketInit();
        for (WorldServer ws : server.worldServers) {
            if (ws == null || ws.loadedEntityList == null) continue;
            int dim = ws.provider.dimensionId;
            List<Entity> list = new ArrayList<Entity>(ws.loadedEntityList);
            for (Entity e : list) {
                if (e == null || e.isDead) continue;
                String cls = e.getClass().getName();
                boolean isRocket = (gcSpaceshipClass != null && gcSpaceshipClass.isInstance(e))
                    || cls.toLowerCase().contains("rocket");
                boolean isLander = cls.endsWith("EntityLander") || cls.endsWith("EntityLanderBase");
                boolean isBuggy = cls.endsWith("EntityBuggy");
                if (!isRocket && !isLander && !isBuggy) continue;

                String simple = e.getClass().getSimpleName();
                int tier = 1;
                if (isRocket) {
                    if (gcGetRocketTier != null) {
                        try {
                            Object t = gcGetRocketTier.invoke(e);
                            if (t instanceof Number) tier = ((Number) t).intValue();
                        } catch (Throwable ignored) {}
                    }
                    java.util.regex.Matcher m = java.util.regex.Pattern.compile("Tier(\\d+)").matcher(simple);
                    if (m.find()) {
                        try { tier = Integer.parseInt(m.group(1)); } catch (Throwable ignored) {}
                    }
                }
                int launchPhase = 0;
                int fuel = 0;
                int maxFuel = 0;
                if (gcSpaceshipClass != null && gcSpaceshipClass.isInstance(e)) {
                    try {
                        if (gcLaunchPhaseField != null) launchPhase = gcLaunchPhaseField.getInt(e);
                        if (gcGetMaxFuel != null) maxFuel = ((Number) gcGetMaxFuel.invoke(e)).intValue();
                        if (gcFuelTankField != null) {
                            Object tank = gcFuelTankField.get(e);
                            if (tank != null) {
                                java.lang.reflect.Method mAmt = tank.getClass().getMethod("getFluidAmount");
                                fuel = ((Number) mAmt.invoke(tank)).intValue();
                            }
                        }
                    } catch (Throwable ignored) {}
                }

                String kind = isLander ? "lander" : isBuggy ? "buggy"
                    : simple.toLowerCase().contains("cargo") ? "cargo_rocket" : "rocket";
                String name = isLander ? "GC Lander (着陆舱)"
                    : isBuggy ? "GC Moon Buggy (月球车)"
                    : kind.equals("cargo_rocket") ? "GC Cargo Rocket (货运火箭)"
                    : "Tier " + tier + " Rocket (" + tier + "阶火箭)";

                JsonObject obj = new JsonObject();
                obj.addProperty("id", dim + ":" + e.getEntityId());
                obj.addProperty("kind", kind);
                obj.addProperty("name", name);
                obj.addProperty("dim", dim);
                obj.addProperty("x", Math.round(e.posX * 100.0) / 100.0);
                obj.addProperty("y", Math.round(e.posY * 100.0) / 100.0);
                obj.addProperty("z", Math.round(e.posZ * 100.0) / 100.0);
                obj.addProperty("yaw", Math.round(e.rotationYaw * 10.0f) / 10.0f);
                obj.addProperty("pitch", Math.round(e.rotationPitch * 10.0f) / 10.0f);
                if (isRocket) obj.addProperty("tier", tier);
                obj.addProperty("launchPhase", launchPhase);
                if (maxFuel > 0) {
                    obj.addProperty("fuel", fuel);
                    obj.addProperty("maxFuel", maxFuel);
                }
                obj.addProperty("updatedAt", nowMs);
                arr.add(obj);
            }
        }
        return arr;
    }

    private static class ChunkRef {
        final int dim;
        final Chunk chunk;
        final boolean forceLoaded;
        final int priority;

        ChunkRef(int dim, Chunk chunk, boolean forceLoaded, int priority) {
            this.dim = dim;
            this.chunk = chunk;
            this.forceLoaded = forceLoaded;
            this.priority = priority;
        }
    }

    @SuppressWarnings("unchecked")
    private List<ChunkRef> collectTargetChunks(MinecraftServer server) {
        List<ChunkRef> result = new ArrayList<ChunkRef>();
        Set<String> seen = new HashSet<String>();
        Set<String> forceLoadedKeys = new HashSet<String>();
        Map<Integer, WorldServer> worldMap = new HashMap<Integer, WorldServer>();

        if (server.worldServers != null) {
            for (WorldServer ws : server.worldServers) {
                if (ws != null) {
                    worldMap.put(ws.provider.dimensionId, ws);
                }
            }
        }

        // Pre-index all Forge / ServerUtilities persistent force-loaded chunks + watchedRegions
        for (SyncConfig.Region r : config.watchedRegions) {
            for (int cx = r.minChunkX; cx <= r.maxChunkX; cx++) {
                for (int cz = r.minChunkZ; cz <= r.maxChunkZ; cz++) {
                    forceLoadedKeys.add(r.dim + ":" + cx + ":" + cz);
                }
            }
        }
        if (config.syncForceLoadedChunks && server.worldServers != null) {
            for (WorldServer ws : server.worldServers) {
                if (ws == null) continue;
                try {
                    ImmutableSetMultimap<ChunkCoordIntPair, ForgeChunkManager.Ticket> persistent = ws.getPersistentChunks();
                    if (persistent != null && !persistent.isEmpty()) {
                        int dim = ws.provider.dimensionId;
                        for (ChunkCoordIntPair pair : persistent.keySet()) {
                            forceLoadedKeys.add(dim + ":" + pair.chunkXPos + ":" + pair.chunkZPos);
                        }
                    }
                } catch (Throwable ignored) {}
            }
        }
        lastForceLoadedCount = forceLoadedKeys.size();

        // 1. Radius around each online player (sorted closest-ring first for instant nearby loading!)
        if (config.playerScanRadiusChunks > 0) {
            int rad = config.playerScanRadiusChunks;
            List<EntityPlayerMP> players = server.getConfigurationManager().playerEntityList;
            for (EntityPlayerMP p : players) {
                if (p == null) continue;
                WorldServer ws = worldMap.get(p.dimension);
                if (ws == null) continue;
                int pcx = ((int) Math.floor(p.posX)) >> 4;
                int pcz = ((int) Math.floor(p.posZ)) >> 4;
                for (int ring = 0; ring <= rad; ring++) {
                    for (int dx = -ring; dx <= ring; dx++) {
                        for (int dz = -ring; dz <= ring; dz++) {
                            if (Math.max(Math.abs(dx), Math.abs(dz)) != ring) continue;
                            int cx = pcx + dx;
                            int cz = pcz + dz;
                            String k = p.dimension + ":" + cx + ":" + cz;
                            addLoadedChunk(ws, p.dimension, cx, cz, forceLoadedKeys.contains(k), ring * 10, seen, result);
                        }
                    }
                }
            }
        }

        // 2. Watched base regions (priority 100)
        for (SyncConfig.Region r : config.watchedRegions) {
            WorldServer ws = worldMap.get(r.dim);
            if (ws == null) continue;
            for (int cx = r.minChunkX; cx <= r.maxChunkX; cx++) {
                for (int cz = r.minChunkZ; cz <= r.maxChunkZ; cz++) {
                    addLoadedChunk(ws, r.dim, cx, cz, true, 100, seen, result);
                }
            }
        }

        // 3. All Forge / ServerUtilities force-loaded chunks across all loaded dimensions (priority 150)
        if (config.syncForceLoadedChunks && server.worldServers != null) {
            for (WorldServer ws : server.worldServers) {
                if (ws == null) continue;
                try {
                    ImmutableSetMultimap<ChunkCoordIntPair, ForgeChunkManager.Ticket> persistent = ws.getPersistentChunks();
                    if (persistent != null && !persistent.isEmpty()) {
                        int dim = ws.provider.dimensionId;
                        for (ChunkCoordIntPair pair : persistent.keySet()) {
                            addLoadedChunk(ws, dim, pair.chunkXPos, pair.chunkZPos, true, 150, seen, result);
                        }
                    }
                } catch (Throwable ignored) {}
            }
        }

        // 4. Already-loaded chunks immediately around in-game /warp points (never force-loads unloaded chunks!)
        if (config.syncWarps && !cachedWarps.isEmpty()) {
            for (WarpInspector.WarpPoint w : cachedWarps) {
                WorldServer ws = worldMap.get(w.dim);
                if (ws == null) continue;
                int wcx = w.x >> 4;
                int wcz = w.z >> 4;
                for (int dx = -1; dx <= 1; dx++) {
                    for (int dz = -1; dz <= 1; dz++) {
                        int cx = wcx + dx;
                        int cz = wcz + dz;
                        String k = w.dim + ":" + cx + ":" + cz;
                        addLoadedChunk(ws, w.dim, cx, cz, forceLoadedKeys.contains(k), 180, seen, result);
                    }
                }
            }
        }

        // 5. Fallback to Overworld spawn area if nothing else is active
        if (result.isEmpty() && config.syncSpawnFallback) {
            WorldServer overworld = worldMap.get(0);
            if (overworld != null) {
                ChunkCoordinates sp = overworld.getSpawnPoint();
                int scx = sp.posX >> 4;
                int scz = sp.posZ >> 4;
                for (int dx = -2; dx <= 2; dx++) {
                    for (int dz = -2; dz <= 2; dz++) {
                        addLoadedChunk(overworld, 0, scx + dx, scz + dz, false, 200, seen, result);
                    }
                }
            }
        }

        // Keep priority ordering deterministic
        Collections.sort(result, new Comparator<ChunkRef>() {
            @Override
            public int compare(ChunkRef a, ChunkRef b) {
                return Integer.compare(a.priority, b.priority);
            }
        });

        return result;
    }

    private void addLoadedChunk(
        WorldServer ws,
        int dim,
        int cx,
        int cz,
        boolean forceLoaded,
        int priority,
        Set<String> seen,
        List<ChunkRef> out
    ) {
        String key = dim + ":" + cx + ":" + cz;
        if (seen.contains(key)) return;
        if (!ws.getChunkProvider().chunkExists(cx, cz)) return;
        Chunk chunk = ws.getChunkFromChunkCoords(cx, cz);
        if (chunk != null && chunk.isChunkLoaded) {
            seen.add(key);
            out.add(new ChunkRef(dim, chunk, forceLoaded, priority));
        }
    }

    private String playersDigest(JsonArray players) {
        if (players == null || players.size() == 0) return "[]";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < players.size(); i++) {
            JsonObject p = players.get(i).getAsJsonObject();
            sb.append(p.has("name") ? p.get("name").getAsString() : "").append(':')
              .append(p.has("dim") ? p.get("dim").getAsInt() : 0).append(':')
              .append(p.has("x") ? p.get("x").getAsDouble() : 0).append(',')
              .append(p.has("y") ? p.get("y").getAsDouble() : 0).append(',')
              .append(p.has("z") ? p.get("z").getAsDouble() : 0).append(',')
              .append(p.has("yaw") ? p.get("yaw").getAsFloat() : 0).append(',')
              .append(p.has("pitch") ? p.get("pitch").getAsFloat() : 0).append(';');
        }
        return sb.toString();
    }

    private static class MachineDelta {
        final JsonArray changed = new JsonArray();
        final JsonArray removed = new JsonArray();
    }

    @SuppressWarnings("unchecked")
    private MachineDelta collectChangedMachines(List<ChunkRef> targets, long nowMs) {
        MachineDelta delta = new MachineDelta();
        Set<String> seenIds = new HashSet<String>();
        for (ChunkRef ref : targets) {
            Collection<TileEntity> tiles = ref.chunk.chunkTileEntityMap.values();
            for (TileEntity te : tiles) {
                JsonObject m = MachineInspector.inspect(ref.dim, te, 0L);
                if (m == null || !m.has("id")) continue;
                String id = m.get("id").getAsString();
                seenIds.add(id);
                String hash = m.toString();
                String prev = sentMachineHashes.get(id);
                if (!hash.equals(prev)) {
                    sentMachineHashes.put(id, hash);
                    m.addProperty("updatedAt", nowMs);
                    delta.changed.add(m);
                }
            }
        }
        if (!sentMachineHashes.isEmpty()) {
            List<String> gone = new ArrayList<String>();
            for (String id : sentMachineHashes.keySet()) {
                if (!seenIds.contains(id)) gone.add(id);
            }
            for (String id : gone) {
                sentMachineHashes.remove(id);
                delta.removed.add(new com.google.gson.JsonPrimitive(id));
            }
        }
        return delta;
    }

    /**
     * Scans chunks top-down (cy 15 -> 0) so visible surface buildings & bases always sync first,
     * skipping 100%-solid opaque buried underground subchunks to cut traffic by 50-70%.
     */
    private JsonArray collectChangedSubChunks(List<ChunkRef> targets) {
        JsonArray out = new JsonArray();
        if (targets.isEmpty()) return out;

        int n = targets.size();
        // Always check top high-priority player chunks first (priority < 50), then round-robin all chunks
        Set<Integer> visitedIdx = new HashSet<Integer>();

        for (int i = 0; i < n && out.size() < config.maxSubChunksPerPush; i++) {
            ChunkRef ref = targets.get(i);
            if (ref.priority >= 50) break;
            visitedIdx.add(i);
            scanChunkTopDown(ref, out);
        }

        int checked = 0;
        while (checked < n && out.size() < config.maxSubChunksPerPush) {
            int idx = (chunkCursor + checked) % n;
            checked++;
            if (visitedIdx.contains(idx)) continue;
            scanChunkTopDown(targets.get(idx), out);
        }

        chunkCursor = (chunkCursor + Math.max(1, checked)) % n;
        return out;
    }

    private void scanChunkTopDown(ChunkRef ref, JsonArray out) {
        ExtendedBlockStorage[] storage = ref.chunk.getBlockStorageArray();
        if (storage == null) return;

        boolean aboveCompletelySolid = false;
        for (int cy = storage.length - 1; cy >= 0; cy--) {
            if (out.size() >= config.maxSubChunksPerPush) break;
            ExtendedBlockStorage ebs = storage[cy];
            if (ebs == null || ebs.isEmpty()) {
                aboveCompletelySolid = false;
                continue;
            }

            boolean solidOpaque = SubChunkEncoder.isCompletelySolidOpaque(ebs);
            if (config.skipBuriedSolidSubChunks && cy <= 3 && aboveCompletelySolid && solidOpaque) {
                aboveCompletelySolid = true;
                continue;
            }
            aboveCompletelySolid = solidOpaque;

            SubChunkEncoder.EncodedSubChunk encoded = SubChunkEncoder.encode(
                ref.dim,
                ref.chunk.xPosition,
                cy,
                ref.chunk.zPosition,
                ebs,
                ref.chunk,
                ref.forceLoaded
            );
            if (encoded == null) continue;

            String prevHash = sentSubChunkHashes.get(encoded.key);
            if (!encoded.hash.equals(prevHash)) {
                sentSubChunkHashes.put(encoded.key, encoded.hash);
                out.add(encoded.json);
            }
        }
    }
}
