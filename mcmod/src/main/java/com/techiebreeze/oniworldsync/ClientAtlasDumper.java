package com.techiebreeze.oniworldsync;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import net.minecraft.block.Block;
import net.minecraft.command.CommandBase;
import net.minecraft.command.ICommandSender;
import net.minecraft.init.Blocks;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.util.ChatComponentText;
import net.minecraft.util.IIcon;
import net.minecraftforge.client.ClientCommandHandler;

import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

import cpw.mods.fml.relauncher.Side;
import cpw.mods.fml.relauncher.SideOnly;

/**
 * Optional client-side command `/onidumpatlas` that queries Minecraft 1.7.10's OWN
 * Block.getIcon(side, meta), renderColor, renderType, opacity, lightValue, and bounds
 * across ALL registered blocks from ALL 229 GTNH mods and writes `config/oni_full_block_map.json`.
 *
 * Only loaded on Side.CLIENT so dedicated servers remain 100% unaffected.
 */
@SideOnly(Side.CLIENT)
public class ClientAtlasDumper {

    public static void register(final File configDir) {
        ClientCommandHandler.instance.registerCommand(new CommandBase() {
            @Override
            public String getCommandName() {
                return "onidumpatlas";
            }

            @Override
            public String getCommandUsage(ICommandSender sender) {
                return "/onidumpatlas - Export complete 6-face block texture mapping for all loaded mods";
            }

            @Override
            public int getRequiredPermissionLevel() {
                return 0;
            }

            @Override
            public boolean canCommandSenderUseCommand(ICommandSender sender) {
                return true;
            }

            @Override
            public void processCommand(ICommandSender sender, String[] args) {
                try {
                    File outFile = new File(configDir, "oni_full_block_map.json");
                    int count = dumpAllBlocks(outFile);
                    sender.addChatMessage(new ChatComponentText(
                        "[ONi] Exported " + count + " block:meta 6-face entries to: " + outFile.getAbsolutePath()
                    ));
                } catch (Throwable t) {
                    sender.addChatMessage(new ChatComponentText("[ONi] Dump failed: " + t.getMessage()));
                    ONiWorldSyncMod.LOG.error("Client block map dump failed", t);
                }
            }
        });
    }

    @SuppressWarnings("unchecked")
    private static int dumpAllBlocks(File outFile) throws Exception {
        JsonObject root = new JsonObject();
        root.addProperty("version", 1);
        JsonObject blocksObj = new JsonObject();
        int exported = 0;

        for (Object regObj : Block.blockRegistry) {
            if (!(regObj instanceof Block)) continue;
            Block block = (Block) regObj;
            if (block == Blocks.air) continue;
            String regName = Block.blockRegistry.getNameForObject(block);
            if (regName == null || regName.isEmpty()) continue;

            // Collect all candidate metas: 0..15 + creative sub-blocks
            Set<Integer> metas = new LinkedHashSet<Integer>();
            for (int m = 0; m < 16; m++) metas.add(m);
            try {
                Item item = Item.getItemFromBlock(block);
                if (item != null) {
                    List<ItemStack> subs = new ArrayList<ItemStack>();
                    block.getSubBlocks(item, null, subs);
                    for (ItemStack st : subs) {
                        if (st != null) metas.add(st.getItemDamage());
                    }
                }
            } catch (Throwable ignored) {}

            String meta0Digest = null;
            for (int meta : metas) {
                try {
                    // ForgeDirection sides: 0=-Y(bottom), 1=+Y(top), 2=-Z(north), 3=+Z(south), 4=-X(west), 5=+X(east)
                    String[] sideIcons = new String[6];
                    boolean anyIcon = false;
                    for (int s = 0; s < 6; s++) {
                        try {
                            IIcon icon = block.getIcon(s, meta);
                            if (icon != null && icon.getIconName() != null) {
                                String n = icon.getIconName().trim().toLowerCase();
                                if (!n.isEmpty() && !"missingno".equals(n)) {
                                    sideIcons[s] = n.contains(":") ? n : ("minecraft:" + n);
                                    anyIcon = true;
                                }
                            }
                        } catch (Throwable ignored) {}
                    }
                    if (!anyIcon) continue;

                    int renderColor = 0xffffff;
                    try {
                        renderColor = block.getRenderColor(meta) & 0xffffff;
                    } catch (Throwable ignored) {}
                    if (renderColor == 0xffffff) {
                        try {
                            int bc = block.getBlockColor() & 0xffffff;
                            if (bc != 0xffffff) renderColor = bc;
                        } catch (Throwable ignored) {}
                    }

                    int renderType = 0;
                    boolean opaque = true;
                    int pass = 0;
                    int light = 0;
                    double minX = 0, minY = 0, minZ = 0, maxX = 1, maxY = 1, maxZ = 1;
                    try {
                        renderType = block.getRenderType();
                        opaque = block.isOpaqueCube();
                        pass = block.getRenderBlockPass();
                        light = block.getLightValue();
                        block.setBlockBoundsForItemRender();
                        minX = block.getBlockBoundsMinX();
                        minY = block.getBlockBoundsMinY();
                        minZ = block.getBlockBoundsMinZ();
                        maxX = block.getBlockBoundsMaxX();
                        maxY = block.getBlockBoundsMaxY();
                        maxZ = block.getBlockBoundsMaxZ();
                    } catch (Throwable ignored) {}

                    String digest = sideIcons[0] + "|" + sideIcons[1] + "|" + sideIcons[2] + "|"
                        + sideIcons[3] + "|" + sideIcons[4] + "|" + sideIcons[5] + "|"
                        + renderColor + "|" + renderType + "|" + opaque + "|" + pass;
                    if (meta == 0) {
                        meta0Digest = digest;
                    } else if (digest.equals(meta0Digest)) {
                        // Identical to meta 0 — skip duplicate to keep map lean
                        continue;
                    }

                    JsonObject entry = new JsonObject();
                    if (sideIcons[1] != null) entry.addProperty("top", sideIcons[1]);
                    if (sideIcons[0] != null) entry.addProperty("bottom", sideIcons[0]);
                    if (sideIcons[5] != null) entry.addProperty("east", sideIcons[5]);
                    if (sideIcons[4] != null) entry.addProperty("west", sideIcons[4]);
                    if (sideIcons[3] != null) entry.addProperty("south", sideIcons[3]);
                    if (sideIcons[2] != null) entry.addProperty("north", sideIcons[2]);
                    if (renderColor != 0xffffff) {
                        entry.addProperty("tint", String.format("#%06x", renderColor));
                    }
                    if (pass == 1) entry.addProperty("transparent", true);
                    else if (!opaque) entry.addProperty("cutout", true);
                    if (light >= 8) entry.addProperty("emissive", true);
                    if (renderType != 0) entry.addProperty("renderType", renderType);
                    if (minX > 0.001 || minY > 0.001 || minZ > 0.001 || maxX < 0.999 || maxY < 0.999 || maxZ < 0.999) {
                        JsonArray b = new JsonArray();
                        b.add(new JsonPrimitive(Math.round(minX * 1000.0) / 1000.0));
                        b.add(new JsonPrimitive(Math.round(minY * 1000.0) / 1000.0));
                        b.add(new JsonPrimitive(Math.round(minZ * 1000.0) / 1000.0));
                        b.add(new JsonPrimitive(Math.round(maxX * 1000.0) / 1000.0));
                        b.add(new JsonPrimitive(Math.round(maxY * 1000.0) / 1000.0));
                        b.add(new JsonPrimitive(Math.round(maxZ * 1000.0) / 1000.0));
                        entry.add("bounds", b);
                    }

                    blocksObj.add(regName + ":" + meta, entry);
                    if (meta == 0) {
                        blocksObj.add(regName, entry);
                    }
                    exported++;
                } catch (Throwable ignored) {}
            }
        }

        root.add("blocks", blocksObj);
        if (outFile.getParentFile() != null) {
            outFile.getParentFile().mkdirs();
        }
        OutputStreamWriter writer = new OutputStreamWriter(new FileOutputStream(outFile), StandardCharsets.UTF_8);
        try {
            new GsonBuilder().disableHtmlEscaping().create().toJson(root, writer);
        } finally {
            writer.close();
        }
        return exported;
    }
}
