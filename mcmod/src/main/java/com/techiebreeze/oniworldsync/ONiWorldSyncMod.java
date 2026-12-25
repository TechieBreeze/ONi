package com.techiebreeze.oniworldsync;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

import cpw.mods.fml.common.FMLCommonHandler;
import cpw.mods.fml.common.Mod;
import cpw.mods.fml.common.event.FMLPreInitializationEvent;
import cpw.mods.fml.common.event.FMLServerStartingEvent;
import cpw.mods.fml.common.event.FMLServerStoppingEvent;

/**
 * Server-side only Forge 1.7.10 Companion Mod for GTNH 2.9.3.
 * acceptableRemoteVersions = "*" allows unmodified GTNH 2.9.3 clients to join without installing this mod.
 */
@Mod(
    modid = "oniworldsync",
    name = "ONi World Sync",
    version = Tags.VERSION,
    acceptableRemoteVersions = "*"
)
public class ONiWorldSyncMod {

    public static final Logger LOG = LogManager.getLogger("ONiWorldSync");

    private SyncConfig config;
    private HttpSyncClient httpClient;
    private WorldSyncScheduler scheduler;

    @Mod.EventHandler
    public void onPreInit(FMLPreInitializationEvent event) {
        config = new SyncConfig(event.getSuggestedConfigurationFile());
        httpClient = new HttpSyncClient(config);
        scheduler = new WorldSyncScheduler(config, httpClient);
        FMLCommonHandler.instance().bus().register(scheduler);
        LOG.info("ONi World Sync initialized (endpoint={}, enabled={})", config.endpointUrl, config.enabled);
    }

    @Mod.EventHandler
    public void onServerStarting(FMLServerStartingEvent event) {
        event.registerServerCommand(new CommandOniSync(config, scheduler, httpClient));
    }

    @Mod.EventHandler
    public void onServerStopping(FMLServerStoppingEvent event) {
        if (httpClient != null) {
            httpClient.shutdown();
        }
    }
}
