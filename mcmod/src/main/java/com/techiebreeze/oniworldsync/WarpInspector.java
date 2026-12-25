package com.techiebreeze.oniworldsync;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Set;

import net.minecraft.nbt.NBTTagCompound;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

/**
 * Reads in-game /warp points from GTNH ServerUtilities (and legacy FTBUtilities fallback)
 * via cached reflection with zero hard compile-time dependency.
 */
public class WarpInspector {

    public static class WarpPoint {
        public final String name;
        public final int dim;
        public final int x;
        public final int y;
        public final int z;
        public final Float yaw;
        public final Float pitch;

        public WarpPoint(String name, int dim, int x, int y, int z, Float yaw, Float pitch) {
            this.name = name;
            this.dim = dim;
            this.x = x;
            this.y = y;
            this.z = z;
            this.yaw = yaw;
            this.pitch = pitch;
        }
    }

    private static boolean initialized = false;
    private static Object warpsStorage = null;
    private static Method serializeNbtMethod = null;

    private static void ensureInit() {
        if (initialized) return;
        initialized = true;

        String[] candidateClasses = new String[] {
            "serverutils.data.ServerUtilitiesUniverseData",
            "com.feed_the_beast.ftbutilities.data.FTBUtilitiesUniverseData"
        };

        for (String clsName : candidateClasses) {
            try {
                Class<?> cls = Class.forName(clsName);
                Field warpsField = cls.getField("WARPS");
                Object storage = warpsField.get(null);
                if (storage != null) {
                    Method ser = storage.getClass().getMethod("serializeNBT");
                    warpsStorage = storage;
                    serializeNbtMethod = ser;
                    ONiWorldSyncMod.LOG.info("Hooked in-game warps from {}.WARPS", clsName);
                    return;
                }
            } catch (Throwable ignored) {
                // try next candidate
            }
        }
    }

    @SuppressWarnings("unchecked")
    public static List<WarpPoint> collectWarps() {
        ensureInit();
        List<WarpPoint> result = new ArrayList<WarpPoint>();
        if (warpsStorage == null || serializeNbtMethod == null) {
            return result;
        }

        try {
            Object raw = serializeNbtMethod.invoke(warpsStorage);
            if (!(raw instanceof NBTTagCompound)) {
                return result;
            }
            NBTTagCompound nbt = (NBTTagCompound) raw;
            Set<String> keys = nbt.func_150296_c();
            if (keys == null || keys.isEmpty()) {
                return result;
            }

            for (String name : keys) {
                if (name == null || name.trim().isEmpty()) continue;
                int[] values = nbt.getIntArray(name);
                if (values == null || values.length < 3) continue;
                int x = values[0];
                int y = values[1];
                int z = values[2];
                int dim = values.length > 3 ? values[3] : 0;
                Float yaw = null;
                Float pitch = null;
                if (values.length >= 6) {
                    float fy = Float.intBitsToFloat(values[4]);
                    float fp = Float.intBitsToFloat(values[5]);
                    if (!Float.isNaN(fy) && !Float.isInfinite(fy)) yaw = fy;
                    if (!Float.isNaN(fp) && !Float.isInfinite(fp)) pitch = fp;
                }
                result.add(new WarpPoint(name, dim, x, y, z, yaw, pitch));
            }

            Collections.sort(result, new Comparator<WarpPoint>() {
                @Override
                public int compare(WarpPoint a, WarpPoint b) {
                    return a.name.compareToIgnoreCase(b.name);
                }
            });
        } catch (Throwable ignored) {
            // keep server tick completely safe
        }

        return result;
    }

    public static JsonArray toJsonArray(List<WarpPoint> warps) {
        JsonArray arr = new JsonArray();
        for (WarpPoint w : warps) {
            JsonObject obj = new JsonObject();
            obj.addProperty("name", w.name);
            obj.addProperty("dim", w.dim);
            obj.addProperty("x", w.x);
            obj.addProperty("y", w.y);
            obj.addProperty("z", w.z);
            if (w.yaw != null) obj.addProperty("yaw", Math.round(w.yaw * 10.0f) / 10.0f);
            if (w.pitch != null) obj.addProperty("pitch", Math.round(w.pitch * 10.0f) / 10.0f);
            arr.add(obj);
        }
        return arr;
    }
}
