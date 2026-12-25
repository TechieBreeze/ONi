package com.techiebreeze.oniworldsync;

import net.minecraft.command.CommandBase;
import net.minecraft.command.ICommandSender;
import net.minecraft.util.ChatComponentText;

public class CommandOniSync extends CommandBase {

    private final SyncConfig config;
    private final WorldSyncScheduler scheduler;
    private final HttpSyncClient http;

    public CommandOniSync(SyncConfig config, WorldSyncScheduler scheduler, HttpSyncClient http) {
        this.config = config;
        this.scheduler = scheduler;
        this.http = http;
    }

    @Override
    public String getCommandName() {
        return "onisync";
    }

    @Override
    public String getCommandUsage(ICommandSender sender) {
        return "/onisync <status|resync|fast|toggle|reload|region add <dim> <x1> <z1> <x2> <z2>|region list|region clear>";
    }

    @Override
    public int getRequiredPermissionLevel() {
        return 2;
    }

    @Override
    public void processCommand(ICommandSender sender, String[] args) {
        if (args.length == 0 || "status".equalsIgnoreCase(args[0])) {
            reply(sender, "[ONiSync] enabled=" + config.enabled
                + " | sent=" + http.totalSent.get()
                + " | failed=" + http.totalFailed.get()
                + " | lastHTTP=" + http.lastHttpCode.get()
                + " | cachedSubChunks=" + scheduler.getCachedSubChunkCount()
                + " | forceLoaded=" + scheduler.getLastForceLoadedCount()
                + " | warps=" + scheduler.getLastWarpCount()
                + " | interval=" + config.chunkSyncIntervalTicks + "t"
                + " | batch=" + config.maxSubChunksPerPush
                + (http.lastError.isEmpty() ? "" : " | err=" + http.lastError));
            return;
        }

        if ("fast".equalsIgnoreCase(args[0])) {
            config.applyFastPreset();
            scheduler.clearCache();
            reply(sender, "[ONiSync] Applied fast sync preset (interval=20t, batch=48, radius=4, skipBuried=true) and triggered resync.");
            return;
        }

        if ("resync".equalsIgnoreCase(args[0])) {
            scheduler.clearCache();
            reply(sender, "[ONiSync] Cleared subchunk hash cache; full re-sync will stream over upcoming ticks.");
            return;
        }

        if ("toggle".equalsIgnoreCase(args[0])) {
            config.enabled = !config.enabled;
            reply(sender, "[ONiSync] Sync is now " + (config.enabled ? "ENABLED" : "DISABLED"));
            return;
        }

        if ("reload".equalsIgnoreCase(args[0])) {
            config.reload();
            scheduler.clearCache();
            reply(sender, "[ONiSync] Reloaded config/oniworldsync.cfg.");
            return;
        }

        if ("region".equalsIgnoreCase(args[0]) && args.length >= 2) {
            if ("list".equalsIgnoreCase(args[1])) {
                if (config.watchedRegions.isEmpty()) {
                    reply(sender, "[ONiSync] No watched regions configured.");
                } else {
                    for (int i = 0; i < config.watchedRegions.size(); i++) {
                        reply(sender, "  #" + i + ": " + config.watchedRegions.get(i).toConfigString());
                    }
                }
                return;
            }
            if ("clear".equalsIgnoreCase(args[1])) {
                config.watchedRegions.clear();
                config.saveRegions();
                scheduler.clearCache();
                reply(sender, "[ONiSync] Cleared all watched regions.");
                return;
            }
            if ("add".equalsIgnoreCase(args[1]) && args.length == 7) {
                try {
                    SyncConfig.Region r = new SyncConfig.Region(
                        Integer.parseInt(args[2]),
                        Integer.parseInt(args[3]),
                        Integer.parseInt(args[4]),
                        Integer.parseInt(args[5]),
                        Integer.parseInt(args[6])
                    );
                    config.watchedRegions.add(r);
                    config.saveRegions();
                    scheduler.clearCache();
                    reply(sender, "[ONiSync] Added watched region: " + r.toConfigString());
                } catch (NumberFormatException e) {
                    reply(sender, "[ONiSync] Invalid integer coordinates.");
                }
                return;
            }
        }

        reply(sender, "Usage: " + getCommandUsage(sender));
    }

    private void reply(ICommandSender sender, String msg) {
        sender.addChatMessage(new ChatComponentText(msg));
    }
}
