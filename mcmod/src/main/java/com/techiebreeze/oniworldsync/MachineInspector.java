package com.techiebreeze.oniworldsync;

import java.lang.reflect.Method;

import net.minecraft.tileentity.TileEntity;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

/**
 * Inspects GregTech 5u (GTNH 2.9.3) and AE2 TileEntities via cached reflection
 * so this server-only mod compiles cleanly without hard mod jar dependencies.
 */
public class MachineInspector {

    private static boolean initialized = false;

    private static Class<?> gtTileClass;
    private static Method gtGetInventoryName;
    private static Method gtIsActive;
    private static Method gtGetFrontFacing;
    private static Method gtGetProgress;
    private static Method gtGetMaxProgress;
    private static Method gtGetStoredEU;
    private static Method gtGetEUCapacity;
    private static Method gtGetInfoData;
    private static Method gtGetMetaTileEntity;

    private static Class<?> gtMultiBlockClass;
    private static Method gtGetIdealStatus;
    private static Method gtGetRepairStatus;
    private static Method mteGetLocalName;

    private static void ensureInit() {
        if (initialized) return;
        initialized = true;
        try {
            gtTileClass = Class.forName("gregtech.api.interfaces.tileentity.IGregTechTileEntity");
            gtGetInventoryName = findMethod(gtTileClass, "getInventoryName");
            gtIsActive = findMethod(gtTileClass, "isActive");
            gtGetFrontFacing = findMethod(gtTileClass, "getFrontFacing");
            gtGetProgress = findMethod(gtTileClass, "getProgress");
            gtGetMaxProgress = findMethod(gtTileClass, "getMaxProgress");
            gtGetStoredEU = findMethod(gtTileClass, "getStoredEU");
            gtGetEUCapacity = findMethod(gtTileClass, "getEUCapacity");
            gtGetInfoData = findMethod(gtTileClass, "getInfoData");
            gtGetMetaTileEntity = findMethod(gtTileClass, "getMetaTileEntity");
        } catch (Throwable ignored) {
            gtTileClass = null;
        }

        try {
            Class<?> mteInterface = Class.forName("gregtech.api.interfaces.metatileentity.IMetaTileEntity");
            mteGetLocalName = findMethod(mteInterface, "getLocalName");
        } catch (Throwable ignored) {
            mteGetLocalName = null;
        }

        try {
            gtMultiBlockClass = Class.forName("gregtech.api.metatileentity.implementations.MTEMultiBlockBase");
            gtGetIdealStatus = findMethod(gtMultiBlockClass, "getIdealStatus");
            gtGetRepairStatus = findMethod(gtMultiBlockClass, "getRepairStatus");
        } catch (Throwable ignored) {
            gtMultiBlockClass = null;
        }
    }

    private static Method findMethod(Class<?> cls, String name) {
        try {
            return cls.getMethod(name);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static String stripFormatting(String s) {
        if (s == null) return "";
        return s.replaceAll("\u00A7.", "").trim();
    }

    private static int parseFacing(Object facingObj) {
        if (facingObj == null) return 3;
        if (facingObj instanceof Number) return ((Number) facingObj).intValue();
        try {
            Method ord = facingObj.getClass().getMethod("ordinal");
            Object v = ord.invoke(facingObj);
            if (v instanceof Number) return ((Number) v).intValue();
        } catch (Throwable ignored) {}
        return 3;
    }

    public static JsonObject inspect(int dim, TileEntity te, long nowMs) {
        if (te == null || te.isInvalid()) return null;
        ensureInit();

        // 1. GregTech 5u machines & multiblock controllers
        if (gtTileClass != null && gtTileClass.isInstance(te)) {
            return inspectGregTech(dim, te, nowMs);
        }

        // 2. Key AE2 blocks (Controller / Drive / Crafting CPU)
        String clsName = te.getClass().getName();
        if (clsName.startsWith("appeng.tile.")) {
            if (clsName.contains("TileController") || clsName.contains("TileDrive") || clsName.contains("TileCrafting")) {
                JsonObject obj = new JsonObject();
                obj.addProperty("id", dim + ":" + te.xCoord + ":" + te.yCoord + ":" + te.zCoord);
                obj.addProperty("dim", dim);
                obj.addProperty("x", te.xCoord);
                obj.addProperty("y", te.yCoord);
                obj.addProperty("z", te.zCoord);
                obj.addProperty("name", te.getClass().getSimpleName().replace("Tile", "AE2 "));
                obj.addProperty("kind", "ae2");
                obj.addProperty("facing", 3);
                obj.addProperty("active", true);
                obj.addProperty("hasError", false);
                obj.addProperty("updatedAt", nowMs);
                return obj;
            }
        }

        return null;
    }

    private static JsonObject inspectGregTech(int dim, TileEntity te, long nowMs) {
        try {
            Object mte = gtGetMetaTileEntity != null ? gtGetMetaTileEntity.invoke(te) : null;
            if (mte == null) return null;

            String mteClass = mte.getClass().getSimpleName();
            // Skip passive pipes/cables/hatches to keep the 3D machine overlay clean and focused on controllers & active machines
            String lowerCls = mteClass.toLowerCase();
            if (lowerCls.contains("pipe") || lowerCls.contains("cable") || lowerCls.contains("hatch") || lowerCls.contains("bus")) {
                return null;
            }

            String name = null;
            if (mteGetLocalName != null) {
                try {
                    Object ln = mteGetLocalName.invoke(mte);
                    if (ln != null) name = String.valueOf(ln);
                } catch (Throwable ignored) {}
            }
            if (name == null || name.isEmpty() || "null".equals(name)) {
                name = gtGetInventoryName != null ? String.valueOf(gtGetInventoryName.invoke(te)) : mteClass;
            }
            if (name == null || name.isEmpty() || "null".equals(name)) name = mteClass;

            boolean isMulti = gtMultiBlockClass != null && gtMultiBlockClass.isInstance(mte);
            boolean active = gtIsActive != null && Boolean.TRUE.equals(gtIsActive.invoke(te));
            int facing = gtGetFrontFacing != null ? parseFacing(gtGetFrontFacing.invoke(te)) : 3;

            int progress = gtGetProgress != null ? ((Number) gtGetProgress.invoke(te)).intValue() : 0;
            int maxProgress = gtGetMaxProgress != null ? ((Number) gtGetMaxProgress.invoke(te)).intValue() : 0;
            long storedEU = gtGetStoredEU != null ? ((Number) gtGetStoredEU.invoke(te)).longValue() : 0L;
            long maxEU = gtGetEUCapacity != null ? ((Number) gtGetEUCapacity.invoke(te)).longValue() : 0L;

            int maintenanceProblems = 0;
            if (isMulti && gtGetIdealStatus != null && gtGetRepairStatus != null) {
                int ideal = ((Number) gtGetIdealStatus.invoke(mte)).intValue();
                int repair = ((Number) gtGetRepairStatus.invoke(mte)).intValue();
                maintenanceProblems = Math.max(0, ideal - repair);
            }

            String kind = isMulti ? "gt_multiblock" : "gt_single";
            if (lowerCls.contains("supercapacitor") || lowerCls.contains("battery") || lowerCls.contains("transformer")) {
                kind = "energy";
            } else if (lowerCls.contains("tank") || lowerCls.contains("tfft")) {
                kind = "fluid";
            }

            JsonObject obj = new JsonObject();
            obj.addProperty("id", dim + ":" + te.xCoord + ":" + te.yCoord + ":" + te.zCoord);
            obj.addProperty("dim", dim);
            obj.addProperty("x", te.xCoord);
            obj.addProperty("y", te.yCoord);
            obj.addProperty("z", te.zCoord);
            obj.addProperty("name", stripFormatting(name));
            obj.addProperty("kind", kind);
            obj.addProperty("facing", facing);
            obj.addProperty("active", active);
            obj.addProperty("hasError", maintenanceProblems > 0);
            if (maxProgress > 0) {
                obj.addProperty("progress", progress);
                obj.addProperty("maxProgress", maxProgress);
            }
            if (maxEU > 0) {
                obj.addProperty("storedEU", Long.toString(storedEU));
                obj.addProperty("maxEU", Long.toString(maxEU));
            }
            if (isMulti) {
                obj.addProperty("maintenanceProblems", maintenanceProblems);
            }

            if (gtGetInfoData != null) {
                Object rawInfo = gtGetInfoData.invoke(te);
                if (rawInfo instanceof String[]) {
                    String[] lines = (String[]) rawInfo;
                    JsonArray infoArr = new JsonArray();
                    int limit = Math.min(lines.length, 12);
                    for (int i = 0; i < limit; i++) {
                        String clean = stripFormatting(lines[i]);
                        if (!clean.isEmpty()) {
                            infoArr.add(new JsonPrimitive(clean));
                        }
                    }
                    if (infoArr.size() > 0) {
                        obj.add("info", infoArr);
                    }
                }
            }

            obj.addProperty("updatedAt", nowMs);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }
}
