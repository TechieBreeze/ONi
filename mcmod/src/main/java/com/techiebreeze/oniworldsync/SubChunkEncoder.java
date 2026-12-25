package com.techiebreeze.oniworldsync;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import net.minecraft.block.Block;
import net.minecraft.init.Blocks;
import net.minecraft.world.chunk.storage.ExtendedBlockStorage;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

public class SubChunkEncoder {

    public static class EncodedSubChunk {
        public final String key;
        public final String hash;
        public final JsonObject json;

        public EncodedSubChunk(String key, String hash, JsonObject json) {
            this.key = key;
            this.hash = hash;
            this.json = json;
        }
    }

    public static String makeKey(int dim, int cx, int cy, int cz) {
        return dim + ":" + cx + ":" + cy + ":" + cz;
    }

    /**
     * Returns true if every single one of the 4096 blocks in this 16x16x16 subchunk is
     * non-air and a full opaque cube (early-exits immediately on first air/glass/fluid/cave block).
     */
    public static boolean isCompletelySolidOpaque(ExtendedBlockStorage ebs) {
        if (ebs == null || ebs.isEmpty()) {
            return false;
        }
        for (int y = 0; y < 16; y++) {
            for (int z = 0; z < 16; z++) {
                for (int x = 0; x < 16; x++) {
                    Block b = ebs.getBlockByExtId(x, y, z);
                    if (b == null || b == Blocks.air || !b.isOpaqueCube()) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    /**
     * Encodes a 16x16x16 ExtendedBlockStorage into ONi's palette + RLE format (y*256 + z*16 + x)
     * with a fast 32-bit FNV-1a content hash so unchanged subchunks are skipped.
     */
    public static EncodedSubChunk encode(
        int dim,
        int cx,
        int cy,
        int cz,
        ExtendedBlockStorage ebs,
        boolean forceLoaded
    ) {
        if (ebs == null || ebs.isEmpty()) {
            return null;
        }

        List<String> palette = new ArrayList<String>(32);
        Map<String, Integer> paletteIndex = new HashMap<String, Integer>(32);
        palette.add("minecraft:air:0");
        paletteIndex.put("minecraft:air:0", 0);

        int[] voxels = new int[4096];
        int hash = 0x811c9dc5;
        boolean hasNonAir = false;

        int idx = 0;
        for (int y = 0; y < 16; y++) {
            for (int z = 0; z < 16; z++) {
                for (int x = 0; x < 16; x++) {
                    Block block = ebs.getBlockByExtId(x, y, z);
                    int pid = 0;
                    if (block != null && block != Blocks.air) {
                        int meta = ebs.getExtBlockMetadata(x, y, z);
                        String regName = Block.blockRegistry.getNameForObject(block);
                        if (regName == null) {
                            regName = "minecraft:stone";
                        }
                        String blockKey = regName + ":" + meta;
                        Integer existing = paletteIndex.get(blockKey);
                        if (existing == null) {
                            pid = palette.size();
                            palette.add(blockKey);
                            paletteIndex.put(blockKey, pid);
                        } else {
                            pid = existing.intValue();
                        }
                        hasNonAir = true;
                    }
                    voxels[idx++] = pid;
                    hash ^= (pid + (idx & 0xFF));
                    hash *= 0x01000193;
                }
            }
        }

        if (!hasNonAir) {
            return null;
        }

        // Mix palette names & forceLoaded flag into hash so any visual or metadata change is caught
        for (int i = 0; i < palette.size(); i++) {
            hash ^= palette.get(i).hashCode();
            hash *= 0x01000193;
        }
        if (forceLoaded) {
            hash ^= 0x5A5A5A5A;
            hash *= 0x01000193;
        }

        String hashHex = Integer.toHexString(hash);
        JsonObject obj = new JsonObject();
        obj.addProperty("dim", dim);
        obj.addProperty("cx", cx);
        obj.addProperty("cy", cy);
        obj.addProperty("cz", cz);
        obj.addProperty("hash", hashHex);
        if (forceLoaded) {
            obj.addProperty("forceLoaded", true);
        }

        JsonArray palArr = new JsonArray();
        for (String p : palette) {
            palArr.add(new JsonPrimitive(p));
        }
        obj.add("palette", palArr);

        JsonArray rleArr = new JsonArray();
        int cur = voxels[0];
        int run = 1;
        for (int i = 1; i < 4096; i++) {
            if (voxels[i] == cur) {
                run++;
            } else {
                rleArr.add(new JsonPrimitive(cur));
                rleArr.add(new JsonPrimitive(run));
                cur = voxels[i];
                run = 1;
            }
        }
        rleArr.add(new JsonPrimitive(cur));
        rleArr.add(new JsonPrimitive(run));
        obj.add("rle", rleArr);

        return new EncodedSubChunk(makeKey(dim, cx, cy, cz), hashHex, obj);
    }
}
