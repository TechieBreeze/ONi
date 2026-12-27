package com.techiebreeze.oniworldsync;

import java.lang.reflect.Method;
import java.util.Collection;

import net.minecraft.item.ItemStack;
import net.minecraft.tileentity.TileEntity;
import net.minecraftforge.common.util.ForgeDirection;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

/**
 * Inspects GregTech 5u, AE2, Forestry, and OpenComputers (including live multi-block Screen buffers!)
 * TileEntities via cached reflection so this server-only mod compiles cleanly without hard mod jars.
 */
public class MachineInspector {

    private static boolean initialized = false;

    // GregTech 5u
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

    // Forestry
    private static Class<?> forestryTileClass;
    private static Method forestryGetOrientation;
    private static Method forestryGetErrorLogic;
    private static Class<?> forestryPoweredClass;
    private static Method forestryHasWork;
    private static Method forestryGetProgressScaled;
    private static Method forestryGetEnergyStored;
    private static Method forestryGetMaxEnergyStored;
    private static Class<?> forestryBeeHousingClass;
    private static Method forestryGetBeeInventory;
    private static Method forestryGetBeekeepingLogic;

    // OpenComputers
    private static Class<?> ocScreenClass;
    private static Method ocScreenIsOrigin;
    private static Method ocScreenWidth;
    private static Method ocScreenHeight;
    private static Method ocScreenTier;
    private static Method ocScreenYaw;
    private static Method ocScreenPitch;
    private static Method ocScreenFacing;
    private static Method ocScreenBuffer;
    private static Class<?> ocCaseClass;
    private static Class<?> ocRotatableClass;
    private static Method ocRotFacing;
    private static Class<?> ocComputerClass;
    private static Method ocCompIsRunning;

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

        // Forestry
        try {
            forestryTileClass = Class.forName("forestry.core.tiles.TileForestry");
            forestryGetOrientation = findMethod(forestryTileClass, "getOrientation");
            forestryGetErrorLogic = findMethod(forestryTileClass, "getErrorLogic");
        } catch (Throwable ignored) {
            forestryTileClass = null;
        }
        try {
            forestryPoweredClass = Class.forName("forestry.core.tiles.TilePowered");
            forestryHasWork = findMethod(forestryPoweredClass, "hasWork");
            forestryGetProgressScaled = forestryPoweredClass.getMethod("getProgressScaled", int.class);
            forestryGetEnergyStored = forestryPoweredClass.getMethod("getEnergyStored", ForgeDirection.class);
            forestryGetMaxEnergyStored = forestryPoweredClass.getMethod("getMaxEnergyStored", ForgeDirection.class);
        } catch (Throwable ignored) {
            forestryPoweredClass = null;
        }
        try {
            forestryBeeHousingClass = Class.forName("forestry.apiculture.tiles.TileBeeHousingBase");
            forestryGetBeeInventory = findMethod(forestryBeeHousingClass, "getBeeInventory");
            forestryGetBeekeepingLogic = findMethod(forestryBeeHousingClass, "getBeekeepingLogic");
        } catch (Throwable ignored) {
            forestryBeeHousingClass = null;
        }

        // OpenComputers
        try {
            ocScreenClass = Class.forName("li.cil.oc.common.tileentity.Screen");
            ocScreenIsOrigin = findMethod(ocScreenClass, "isOrigin");
            ocScreenWidth = findMethod(ocScreenClass, "width");
            ocScreenHeight = findMethod(ocScreenClass, "height");
            ocScreenTier = findMethod(ocScreenClass, "tier");
            ocScreenYaw = findMethod(ocScreenClass, "yaw");
            ocScreenPitch = findMethod(ocScreenClass, "pitch");
            ocScreenFacing = findMethod(ocScreenClass, "facing");
            ocScreenBuffer = findMethod(ocScreenClass, "buffer");
        } catch (Throwable ignored) {
            ocScreenClass = null;
        }
        try {
            ocCaseClass = Class.forName("li.cil.oc.common.tileentity.Case");
        } catch (Throwable ignored) {}
        try {
            ocRotatableClass = Class.forName("li.cil.oc.common.tileentity.traits.Rotatable");
            ocRotFacing = findMethod(ocRotatableClass, "facing");
        } catch (Throwable ignored) {}
        try {
            ocComputerClass = Class.forName("li.cil.oc.common.tileentity.traits.Computer");
            ocCompIsRunning = findMethod(ocComputerClass, "isRunning");
        } catch (Throwable ignored) {}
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

        // 2. OpenComputers Screen (origin block carries full live TextBuffer!) & OC Machines
        String clsName = te.getClass().getName();
        if (clsName.startsWith("li.cil.oc.common.tileentity.")) {
            if (ocScreenClass != null && ocScreenClass.isInstance(te)) {
                return inspectOcScreen(dim, te, nowMs);
            }
            return inspectOcMachine(dim, te, nowMs);
        }

        // 3. Forestry Apiculture & Factory Machines
        if (clsName.startsWith("forestry.")) {
            return inspectForestry(dim, te, nowMs);
        }

        // 3b. Galacticraft / GalaxySpace Machines
        if (clsName.startsWith("micdoodle8.mods.galacticraft.") || clsName.startsWith("galaxyspace.")) {
            return inspectGalacticraft(dim, te, nowMs);
        }

        // 4. Key AE2 blocks (Controller / Drive / Crafting CPU)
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

    private static JsonObject inspectOcScreen(int dim, TileEntity te, long nowMs) {
        try {
            // Only emit one live screen record per multi-block screen (on its origin block)
            if (ocScreenIsOrigin == null || !Boolean.TRUE.equals(ocScreenIsOrigin.invoke(te))) {
                return null;
            }
            int widthBlocks = ocScreenWidth != null ? ((Number) ocScreenWidth.invoke(te)).intValue() : 1;
            int heightBlocks = ocScreenHeight != null ? ((Number) ocScreenHeight.invoke(te)).intValue() : 1;
            int tier = ocScreenTier != null ? ((Number) ocScreenTier.invoke(te)).intValue() : 0;
            int yaw = ocScreenYaw != null ? parseFacing(ocScreenYaw.invoke(te)) : 3;
            int pitch = ocScreenPitch != null ? parseFacing(ocScreenPitch.invoke(te)) : 2;
            int facing = ocScreenFacing != null ? parseFacing(ocScreenFacing.invoke(te)) : yaw;

            Object buf = ocScreenBuffer != null ? ocScreenBuffer.invoke(te) : null;
            boolean powered = false;
            int cols = 50;
            int rows = 16;
            JsonArray linesArr = new JsonArray();
            JsonArray colorsArr = new JsonArray();
            JsonArray infoArr = new JsonArray();

            infoArr.add(new JsonPrimitive("Tier " + (tier + 1) + " Screen (" + widthBlocks + "x" + heightBlocks + " blocks)"));

            if (buf != null) {
                Class<?> bc = buf.getClass();
                Method mPower = findMethod(bc, "getPowerState");
                Method mVw = findMethod(bc, "getViewportWidth");
                Method mVh = findMethod(bc, "getViewportHeight");
                Method mW = findMethod(bc, "getWidth");
                Method mH = findMethod(bc, "getHeight");
                Method mCodePoint = null;
                Method mGetChar = null;
                Method mFg = null;
                Method mFgPal = null;
                Method mBg = null;
                Method mBgPal = null;
                Method mPal = null;
                try { mCodePoint = bc.getMethod("getCodePoint", int.class, int.class); } catch (Throwable ignored) {}
                try { mGetChar = bc.getMethod("get", int.class, int.class); } catch (Throwable ignored) {}
                try { mFg = bc.getMethod("getForegroundColor", int.class, int.class); } catch (Throwable ignored) {}
                try { mFgPal = bc.getMethod("isForegroundFromPalette", int.class, int.class); } catch (Throwable ignored) {}
                try { mBg = bc.getMethod("getBackgroundColor", int.class, int.class); } catch (Throwable ignored) {}
                try { mBgPal = bc.getMethod("isBackgroundFromPalette", int.class, int.class); } catch (Throwable ignored) {}
                try { mPal = bc.getMethod("getPaletteColor", int.class); } catch (Throwable ignored) {}

                if (mPower != null) powered = Boolean.TRUE.equals(mPower.invoke(buf));
                if (mVw != null) cols = ((Number) mVw.invoke(buf)).intValue();
                else if (mW != null) cols = ((Number) mW.invoke(buf)).intValue();
                if (mVh != null) rows = ((Number) mVh.invoke(buf)).intValue();
                else if (mH != null) rows = ((Number) mH.invoke(buf)).intValue();

                cols = Math.max(1, Math.min(160, cols));
                rows = Math.max(1, Math.min(50, rows));

                int[] palette = new int[16];
                if (mPal != null) {
                    for (int pi = 0; pi < 16; pi++) {
                        try {
                            palette[pi] = ((Number) mPal.invoke(buf, pi)).intValue() & 0xFFFFFF;
                        } catch (Throwable ignored) {
                            palette[pi] = 0xFFFFFF;
                        }
                    }
                }

                infoArr.add(new JsonPrimitive("Resolution: " + cols + "x" + rows + " | Power: " + (powered ? "ON" : "OFF")));

                int previewLines = 0;
                for (int y = 0; y < rows; y++) {
                    StringBuilder sb = new StringBuilder(cols);
                    JsonArray rowCol = new JsonArray();
                    int runCount = 0;
                    int runFg = -1;
                    int runBg = -1;

                    for (int x = 0; x < cols; x++) {
                        int cp = 32;
                        try {
                            if (mCodePoint != null) {
                                cp = ((Number) mCodePoint.invoke(buf, x, y)).intValue();
                            } else if (mGetChar != null) {
                                cp = ((Character) mGetChar.invoke(buf, x, y)).charValue();
                            }
                        } catch (Throwable ignored) {}
                        if (cp < 32 || cp == 127) cp = 32;
                        if (Character.isBmpCodePoint(cp)) {
                            sb.append((char) cp);
                        } else {
                            sb.append(' ');
                        }

                        int fg = tier == 0 ? 0x33FF66 : 0xFFFFFF;
                        int bg = 0x000000;
                        try {
                            if (mFg != null) {
                                int rawFg = ((Number) mFg.invoke(buf, x, y)).intValue();
                                if (mFgPal != null && Boolean.TRUE.equals(mFgPal.invoke(buf, x, y)) && rawFg >= 0 && rawFg < 16) {
                                    fg = palette[rawFg];
                                } else {
                                    fg = rawFg & 0xFFFFFF;
                                }
                            }
                            if (mBg != null) {
                                int rawBg = ((Number) mBg.invoke(buf, x, y)).intValue();
                                if (mBgPal != null && Boolean.TRUE.equals(mBgPal.invoke(buf, x, y)) && rawBg >= 0 && rawBg < 16) {
                                    bg = palette[rawBg];
                                } else {
                                    bg = rawBg & 0xFFFFFF;
                                }
                            }
                        } catch (Throwable ignored) {}

                        if (runCount == 0) {
                            runFg = fg;
                            runBg = bg;
                            runCount = 1;
                        } else if (fg == runFg && bg == runBg) {
                            runCount++;
                        } else {
                            rowCol.add(new JsonPrimitive(runCount));
                            rowCol.add(new JsonPrimitive(runFg));
                            rowCol.add(new JsonPrimitive(runBg));
                            runFg = fg;
                            runBg = bg;
                            runCount = 1;
                        }
                    }
                    if (runCount > 0) {
                        rowCol.add(new JsonPrimitive(runCount));
                        rowCol.add(new JsonPrimitive(runFg));
                        rowCol.add(new JsonPrimitive(runBg));
                    }

                    String lineStr = sb.toString();
                    linesArr.add(new JsonPrimitive(lineStr));
                    colorsArr.add(rowCol);

                    String trimmed = lineStr.trim();
                    if (!trimmed.isEmpty() && previewLines < 6) {
                        infoArr.add(new JsonPrimitive(trimmed.length() > 64 ? trimmed.substring(0, 64) : trimmed));
                        previewLines++;
                    }
                }
            }

            JsonObject screenObj = new JsonObject();
            screenObj.addProperty("widthBlocks", Math.max(1, widthBlocks));
            screenObj.addProperty("heightBlocks", Math.max(1, heightBlocks));
            screenObj.addProperty("tier", tier);
            screenObj.addProperty("yaw", yaw);
            screenObj.addProperty("pitch", pitch);
            screenObj.addProperty("powered", powered);
            screenObj.addProperty("cols", cols);
            screenObj.addProperty("rows", rows);
            screenObj.add("lines", linesArr);
            screenObj.add("colors", colorsArr);

            JsonObject obj = new JsonObject();
            obj.addProperty("id", dim + ":" + te.xCoord + ":" + te.yCoord + ":" + te.zCoord);
            obj.addProperty("dim", dim);
            obj.addProperty("x", te.xCoord);
            obj.addProperty("y", te.yCoord);
            obj.addProperty("z", te.zCoord);
            obj.addProperty("name", "OC Screen T" + (tier + 1) + " (" + widthBlocks + "x" + heightBlocks + ")");
            obj.addProperty("kind", "oc_screen");
            obj.addProperty("facing", facing);
            obj.addProperty("active", powered);
            obj.addProperty("hasError", false);
            obj.add("info", infoArr);
            obj.add("ocScreen", screenObj);
            obj.addProperty("updatedAt", nowMs);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectOcMachine(int dim, TileEntity te, long nowMs) {
        try {
            String simple = te.getClass().getSimpleName();
            // Skip passive cable/keyboard/print/waypoint blocks from machine list
            if ("Cable".equals(simple) || "Keyboard".equals(simple) || "Print".equals(simple) || "Waypoint".equals(simple)) {
                return null;
            }
            int facing = (ocRotatableClass != null && ocRotatableClass.isInstance(te) && ocRotFacing != null)
                ? parseFacing(ocRotFacing.invoke(te))
                : 3;
            boolean active = true;
            boolean hasError = false;
            JsonArray infoArr = new JsonArray();

            String displayName = "OC " + simple;
            if (ocCaseClass != null && ocCaseClass.isInstance(te)) {
                Method mTier = findMethod(te.getClass(), "tier");
                int tier = mTier != null ? ((Number) mTier.invoke(te)).intValue() : 0;
                displayName = "OC Computer Case" + (tier >= 3 ? " (Creative)" : " (T" + (tier + 1) + ")");
            }
            if (ocComputerClass != null && ocComputerClass.isInstance(te) && ocCompIsRunning != null) {
                active = Boolean.TRUE.equals(ocCompIsRunning.invoke(te));
                infoArr.add(new JsonPrimitive("Status: " + (active ? "Running" : "Stopped")));
            }
            Method mNode = findMethod(te.getClass(), "node");
            if (mNode != null) {
                Object node = mNode.invoke(te);
                if (node != null) {
                    Method mAddr = findMethod(node.getClass(), "address");
                    if (mAddr != null) {
                        Object addr = mAddr.invoke(node);
                        if (addr != null) {
                            String s = String.valueOf(addr);
                            infoArr.add(new JsonPrimitive("Address: " + (s.length() > 12 ? s.substring(0, 12) + "..." : s)));
                        }
                    }
                }
            }
            try {
                Method mBuf = te.getClass().getMethod("globalBuffer", ForgeDirection.class);
                Method mMax = te.getClass().getMethod("globalBufferSize", ForgeDirection.class);
                double cur = ((Number) mBuf.invoke(te, ForgeDirection.UNKNOWN)).doubleValue();
                double max = ((Number) mMax.invoke(te, ForgeDirection.UNKNOWN)).doubleValue();
                if (max > 0) {
                    infoArr.add(new JsonPrimitive(String.format("OC Energy: %.0f / %.0f", cur, max)));
                }
            } catch (Throwable ignored) {}

            JsonObject obj = new JsonObject();
            obj.addProperty("id", dim + ":" + te.xCoord + ":" + te.yCoord + ":" + te.zCoord);
            obj.addProperty("dim", dim);
            obj.addProperty("x", te.xCoord);
            obj.addProperty("y", te.yCoord);
            obj.addProperty("z", te.zCoord);
            obj.addProperty("name", displayName);
            obj.addProperty("kind", "opencomputers");
            obj.addProperty("facing", facing);
            obj.addProperty("active", active);
            obj.addProperty("hasError", hasError);
            if (infoArr.size() > 0) obj.add("info", infoArr);
            obj.addProperty("updatedAt", nowMs);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectForestry(int dim, TileEntity te, long nowMs) {
        try {
            String simple = te.getClass().getSimpleName();
            // Skip passive trees/leaves/chests/candles and non-master alveary blocks
            if (simple.contains("Wood") || simple.contains("Leaves") || simple.contains("Sapling")
                || simple.contains("Fruit") || simple.contains("Candle") || simple.contains("Chest")
                || simple.contains("Swarm")) {
                return null;
            }
            if (simple.startsWith("TileAlveary")) {
                // Only emit one entry per multiblock Alveary (the controller/master block)
                if (!"TileAlvearyPlain".equals(simple)) return null;
                try {
                    Method mLogic = findMethod(te.getClass(), "getMultiblockLogic");
                    if (mLogic != null) {
                        Object logic = mLogic.invoke(te);
                        Method mCtrl = logic != null ? findMethod(logic.getClass(), "getController") : null;
                        Object ctrl = mCtrl != null ? mCtrl.invoke(logic) : null;
                        Method mRef = ctrl != null ? findMethod(ctrl.getClass(), "getReferenceCoord") : null;
                        Object ref = mRef != null ? mRef.invoke(ctrl) : null;
                        if (ref != null) {
                            int rx = ref.getClass().getField("x").getInt(ref);
                            int ry = ref.getClass().getField("y").getInt(ref);
                            int rz = ref.getClass().getField("z").getInt(ref);
                            if (rx != te.xCoord || ry != te.yCoord || rz != te.zCoord) return null;
                        }
                    }
                } catch (Throwable ignored) {
                    return null;
                }
            }

            int facing = (forestryTileClass != null && forestryTileClass.isInstance(te) && forestryGetOrientation != null)
                ? parseFacing(forestryGetOrientation.invoke(te))
                : 3;

            boolean active = false;
            boolean hasError = false;
            int progress = 0;
            int maxProgress = 0;
            JsonArray infoArr = new JsonArray();

            // Check Forestry ErrorLogic (distinguish normal idle/waiting states from real blocking errors!)
            if (forestryTileClass != null && forestryTileClass.isInstance(te) && forestryGetErrorLogic != null) {
                try {
                    Object errLogic = forestryGetErrorLogic.invoke(te);
                    Method mStates = errLogic != null ? findMethod(errLogic.getClass(), "getErrorStates") : null;
                    Object rawStates = mStates != null ? mStates.invoke(errLogic) : null;
                    if (rawStates instanceof Collection) {
                        Collection<?> states = (Collection<?>) rawStates;
                        int shown = 0;
                        for (Object st : states) {
                            Method mUnloc = findMethod(st.getClass(), "getUniqueName");
                            String errName = mUnloc != null ? String.valueOf(mUnloc.invoke(st)) : String.valueOf(st);
                            String low = errName.toLowerCase();
                            boolean isIdleHint = low.contains("norecipe")
                                || low.contains("noresource")
                                || low.contains("nopower")
                                || low.contains("noqueen")
                                || low.contains("nodrone")
                                || low.contains("disabledredstone")
                                || low.contains("notworking")
                                || low.contains("notalpha")
                                || low.contains("nofuel");
                            if (!isIdleHint) {
                                hasError = true;
                            }
                            if (shown++ < 4) {
                                infoArr.add(new JsonPrimitive((isIdleHint ? "Idle: " : "Alert: ") + errName));
                            }
                        }
                    }
                } catch (Throwable ignored) {}
            }

            String displayName = "Forestry " + simple.replace("Tile", "");
            if ("TileApiary".equals(simple)) displayName = "Forestry Apiary (蜂箱)";
            else if ("TileBeehouse".equals(simple)) displayName = "Forestry Bee House (蜂房)";
            else if ("TileAlvearyPlain".equals(simple)) displayName = "Forestry Alveary (工业蜂箱)";
            else if ("TileCarpenter".equals(simple)) displayName = "Forestry Carpenter (木工机)";
            else if ("TileCentrifuge".equals(simple)) displayName = "Forestry Centrifuge (离心机)";
            else if ("TileSqueezer".equals(simple)) displayName = "Forestry Squeezer (榨汁机)";
            else if ("TileFermenter".equals(simple)) displayName = "Forestry Fermenter (发酵机)";
            else if ("TileStill".equals(simple)) displayName = "Forestry Still (蒸馏器)";
            else if ("TileFabricator".equals(simple)) displayName = "Forestry Thermionic Fabricator (热电子加工机)";
            else if ("TileWorktable".equals(simple)) displayName = "Forestry Worktable (工作台)";
            else if ("TileBottler".equals(simple)) displayName = "Forestry Bottler (装瓶机)";
            else if ("TileMoistener".equals(simple)) displayName = "Forestry Moistener (润湿机)";
            else if ("TileRaintank".equals(simple)) displayName = "Forestry Raintank (雨水收集器)";

            // Apiculture bee housing status
            if (forestryBeeHousingClass != null && forestryBeeHousingClass.isInstance(te)) {
                try {
                    Object beeInv = forestryGetBeeInventory != null ? forestryGetBeeInventory.invoke(te) : null;
                    if (beeInv != null) {
                        Method mQueen = findMethod(beeInv.getClass(), "getQueen");
                        Method mDrone = findMethod(beeInv.getClass(), "getDrone");
                        Object qObj = mQueen != null ? mQueen.invoke(beeInv) : null;
                        Object dObj = mDrone != null ? mDrone.invoke(beeInv) : null;
                        if (qObj instanceof ItemStack) {
                            ItemStack q = (ItemStack) qObj;
                            infoArr.add(new JsonPrimitive("Queen: " + stripFormatting(q.getDisplayName())));
                            active = !hasError;
                        } else {
                            infoArr.add(new JsonPrimitive("Queen: Empty"));
                        }
                        if (dObj instanceof ItemStack) {
                            ItemStack d = (ItemStack) dObj;
                            infoArr.add(new JsonPrimitive("Drone: " + stripFormatting(d.getDisplayName()) + " x" + d.stackSize));
                        }
                    }
                    Object logic = forestryGetBeekeepingLogic != null ? forestryGetBeekeepingLogic.invoke(te) : null;
                    if (logic != null) {
                        Method mPct = findMethod(logic.getClass(), "getBeeProgressPercent");
                        if (mPct != null) {
                            progress = ((Number) mPct.invoke(logic)).intValue();
                            maxProgress = 100;
                        }
                    }
                } catch (Throwable ignored) {}
            } else if (forestryPoweredClass != null && forestryPoweredClass.isInstance(te)) {
                try {
                    if (forestryHasWork != null) active = Boolean.TRUE.equals(forestryHasWork.invoke(te));
                    if (forestryGetProgressScaled != null) {
                        progress = ((Number) forestryGetProgressScaled.invoke(te, 100)).intValue();
                        maxProgress = 100;
                    }
                    if (forestryGetEnergyStored != null && forestryGetMaxEnergyStored != null) {
                        int cur = ((Number) forestryGetEnergyStored.invoke(te, ForgeDirection.UNKNOWN)).intValue();
                        int max = ((Number) forestryGetMaxEnergyStored.invoke(te, ForgeDirection.UNKNOWN)).intValue();
                        if (max > 0) {
                            infoArr.add(new JsonPrimitive("Energy: " + cur + " / " + max + " RF"));
                        }
                    }
                } catch (Throwable ignored) {}
            } else if ("TileAlvearyPlain".equals(simple)) {
                active = !hasError;
            }

            JsonObject obj = new JsonObject();
            obj.addProperty("id", dim + ":" + te.xCoord + ":" + te.yCoord + ":" + te.zCoord);
            obj.addProperty("dim", dim);
            obj.addProperty("x", te.xCoord);
            obj.addProperty("y", te.yCoord);
            obj.addProperty("z", te.zCoord);
            obj.addProperty("name", displayName);
            obj.addProperty("kind", "forestry");
            obj.addProperty("facing", facing);
            obj.addProperty("active", active);
            obj.addProperty("hasError", hasError);
            if (maxProgress > 0) {
                obj.addProperty("progress", progress);
                obj.addProperty("maxProgress", maxProgress);
            }
            if (infoArr.size() > 0) obj.add("info", infoArr);
            obj.addProperty("updatedAt", nowMs);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectGalacticraft(int dim, TileEntity te, long nowMs) {
        try {
            String simple = te.getClass().getSimpleName();
            // Skip passive pipes, wires, pads, dummy multi-blocks, spawners, chests
            if (simple.contains("Pipe") || simple.contains("Wire") || simple.contains("Multi")
                || simple.contains("LandingPad") || simple.contains("Spawner") || simple.contains("Chest")
                || simple.contains("Meteor") || simple.contains("AirLock") || simple.contains("Dish")) {
                return null;
            }
            String displayName = simple.replace("TileEntity", "GC ");
            if ("TileEntityOxygenCollector".equals(simple)) displayName = "GC Oxygen Collector (氧气收集器)";
            else if ("TileEntityOxygenCompressor".equals(simple)) displayName = "GC Oxygen Compressor (氧气压缩机)";
            else if ("TileEntityOxygenDecompressor".equals(simple)) displayName = "GC Oxygen Decompressor (氧气解压机)";
            else if ("TileEntityOxygenDistributor".equals(simple)) displayName = "GC Oxygen Bubble Distributor";
            else if ("TileEntityOxygenSealer".equals(simple)) displayName = "GC Oxygen Sealer (氧气密封器)";
            else if ("TileEntityFuelLoader".equals(simple)) displayName = "GC Fuel Loader (燃料装载机)";
            else if ("TileEntityRefinery".equals(simple)) displayName = "GC Refinery (炼油机)";
            else if ("TileEntityNasaWorkbench".equals(simple)) displayName = "GC NASA Workbench (NASA 工作台)";
            else if ("TileEntitySolar".equals(simple)) displayName = "GC Solar Panel (太阳能板)";
            else if ("TileEntityLaunchController".equals(simple)) displayName = "GC Launch Controller (发射控制器)";

            boolean active = false;
            JsonArray infoArr = new JsonArray();
            try {
                Method mStored = findMethod(te.getClass(), "getEnergyStoredGC");
                Method mMax = findMethod(te.getClass(), "getMaxEnergyStoredGC");
                if (mStored != null && mMax != null) {
                    float cur = ((Number) mStored.invoke(te)).floatValue();
                    float max = ((Number) mMax.invoke(te)).floatValue();
                    if (max > 0) {
                        infoArr.add(new JsonPrimitive(String.format("Energy: %.0f / %.0f gJ", cur, max)));
                        if (cur > 0) active = true;
                    }
                }
            } catch (Throwable ignored) {}
            try {
                Method mOxy = findMethod(te.getClass(), "getOxygenStored");
                Method mMaxOxy = findMethod(te.getClass(), "getMaxOxygenStored");
                if (mOxy != null && mMaxOxy != null) {
                    int cur = ((Number) mOxy.invoke(te)).intValue();
                    int max = ((Number) mMaxOxy.invoke(te)).intValue();
                    if (max > 0) {
                        infoArr.add(new JsonPrimitive("Oxygen: " + cur + " / " + max));
                    }
                }
            } catch (Throwable ignored) {}

            int meta = te.getBlockMetadata();
            int facing = (meta & 3) + 2;
            JsonObject obj = new JsonObject();
            obj.addProperty("id", dim + ":" + te.xCoord + ":" + te.yCoord + ":" + te.zCoord);
            obj.addProperty("dim", dim);
            obj.addProperty("x", te.xCoord);
            obj.addProperty("y", te.yCoord);
            obj.addProperty("z", te.zCoord);
            obj.addProperty("name", displayName);
            obj.addProperty("kind", "galacticraft");
            obj.addProperty("facing", facing);
            obj.addProperty("active", active);
            obj.addProperty("hasError", false);
            if (infoArr.size() > 0) obj.add("info", infoArr);
            obj.addProperty("updatedAt", nowMs);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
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
