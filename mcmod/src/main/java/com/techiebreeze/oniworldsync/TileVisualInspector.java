package com.techiebreeze.oniworldsync;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import net.minecraft.block.Block;
import net.minecraft.init.Blocks;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.tileentity.TileEntity;
import net.minecraft.tileentity.TileEntitySign;
import net.minecraftforge.common.util.ForgeDirection;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

/**
 * Extracts exact in-game TileEntity visual state on the dedicated server via cached reflection:
 * - GregTech 5u Multiblocks / Hatches / Buses / Tanks / Covers: BaseMetaTileEntity.getTexture(block, side)
 * - GregTech 5u Generators (Combustion/Turbine/Semifluid): direct getFront/Back/Top/Bottom/Sides[Active](color)
 * - GregTech 5u Single-Block Basic Machines: exact mMainFacing (front screen) + getFrontFacing() (output pipe)
 *   + basicmachines/<type>/overlay_front/top/side + tier hull + spray paint
 * - GregTech 5u Pipes / Cables / Frames: exact getConnections(), getThickNess(), mMaterial.mRGBa, mInsulated
 * - EnderIO Conduit Bundles: facade + every conduit's type, conduitConnections, externalConnections
 * - Forestry Trees (TileWood + TileLeaves): exact wood species bark/heart + log axis + bred species leaf RGB
 * - StorageDrawers (TileEntityDrawers): exact facing direction
 */
public class TileVisualInspector {

    private static boolean initialized = false;

    // GregTech 5u Machine & Pipe reflection
    private static Class<?> gtTileClass;
    private static Class<?> gtPipeTileClass;
    private static Class<?> gtTieredMteClass;
    private static Class<?> gtBasicMachineClass;
    private static Class<?> gtBasicGeneratorClass;
    private static Class<?> gtCableClass;
    private static Class<?> gtItemPipeClass;
    private static Class<?> gtFluidPipeClass;
    private static Class<?> gtFrameClass;
    private static Method gtGetFrontFacing;
    private static Method gtIsActive;
    private static Method gtGetColorization;
    private static Method gtGetMetaTileEntity;
    private static Method gtGetTexture;
    private static Method gtGetAlignment;
    private static Method alignGetExtFacing;
    private static Method extGetRotation;
    private static Method extGetFlip;
    private static Method enumGetIndex;
    private static Field basicMachineMainFacing;

    // MTEBasicGenerator direct 6-face methods (work on dedicated server even when mTextures==null!)
    private static Method genGetFront;
    private static Method genGetFrontActive;
    private static Method genGetBack;
    private static Method genGetBackActive;
    private static Method genGetTop;
    private static Method genGetTopActive;
    private static Method genGetBottom;
    private static Method genGetBottomActive;
    private static Method genGetSides;
    private static Method genGetSidesActive;

    // GT5u ITexture concrete classes
    private static Class<?> gtRenderedTexClass;
    private static Class<?> gtMultiTexClass;
    private static Class<?> gtSidedTexClass;
    private static Class<?> gtBlockContainerClass;
    private static Field renderedIconContainerField;
    private static Field renderedGlowField;
    private static Field renderedUseExtFacingField;
    private static Method renderedGetRgbaMethod;
    private static Field multiTexturesField;
    private static Field sidedTexturesField;
    private static Method blockContainerGetBlock;
    private static Method blockContainerGetMeta;
    private static final Map<Class<?>, Field> iconNameFieldCache = new HashMap<Class<?>, Field>();
    private static final Map<Class<?>, Field> rgbaFieldCache = new HashMap<Class<?>, Field>();
    private static final Map<Class<?>, Field> sideFieldCache = new HashMap<Class<?>, Field>();

    private static Method pipeGetConnections;
    private static Method pipeGetThickNess;
    private static Method pipeGetColorization;
    private static Method pipeGetMetaTileEntity;
    private static Method mteGetLocalName;
    private static Field tieredMTier;
    private static Field cableMInsulated;

    // EnderIO Conduit Bundle reflection
    private static Class<?> eioBundleClass;
    private static Method eioHasFacade;
    private static Method eioGetFacadeId;
    private static Method eioGetFacadeMeta;
    private static Method eioGetConduits;
    private static Method eioConduitBaseType;
    private static Method eioConduitConns;
    private static Method eioExtConns;

    // Forestry TileWood & TileLeaves reflection
    private static Class<?> forestryWoodClass;
    private static Method forestryGetWoodType;
    private static Class<?> forestryLeavesClass;
    private static Method forestryGetFoliageColor;

    // StorageDrawers reflection
    private static Class<?> storageDrawersClass;
    private static Method drawersGetDirection;
    private static Method drawersGetDrawerCount;
    private static Method drawersGetDrawer;
    private static Method drawersIsShrouded;
    private static Method drawersGetEffSide;
    private static Method drawersGetEffFront;
    private static Method drawerGetProto;
    private static Method drawerGetCount;
    // GT5u MetaGeneratedItem reflection (for drawer item icon + material tint)
    private static Class<?> gtMetaGenItemClass;
    private static Field gtMetaGenPrefixList;
    private static Object[] gtGeneratedMaterials;

    // IronChest reflection
    private static Class<?> ironChestClass;
    private static Method ironChestGetFacing;
    private static Method ironChestGetType;

    // CropsNH reflection (avoid getMethod on ICropCard because it references client-only RenderBlocks!)
    private static Class<?> cropsNhTileClass;
    private static Field cropsNhSeedField;
    private static Field cropsNhGrowthField;
    private static Method cropsNhGetGrowthPercent;
    private static Field seedCropField;
    private static final Map<Class<?>, Field> cropInternalIdFieldCache = new HashMap<Class<?>, Field>();
    private static final Map<Class<?>, Field> cropIdFieldCache = new HashMap<Class<?>, Field>();

    // LogisticsPipes reflection
    private static Class<?> lpPipeTileClass;
    private static Field lpPipeConnsBuffer;
    private static Field lpPipeField;

    // Forestry machines / apiculture / alveary reflection
    private static Class<?> forestryTileBaseClass;
    private static Method forestryGetOrientation;

    // Trophies reflection (AmazingTrophies & TwilightForest)
    private static Class<?> atTrophyClass;
    private static Method atGetProperties;
    private static Method atPropsGetId;
    private static Class<?> tfTrophyClass;
    private static Method tfGetSkullType;
    private static Method tfGetSkullRot;
    private static Class<?> ocRotatableClass;
    private static Method ocRotFacing;
    private static Class<?> ocComputerClass;
    private static Method ocCompIsRunning;
    private static Class<?> ocScreenClass;
    private static Method ocScreenTier;
    private static Class<?> ocCaseClass;
    private static Method ocCaseTier;
    private static Class<?> ocCableClass;

    private static final String[] GT_DYE_HEX = new String[] {
        "#1f2937", "#dc2626", "#16a34a", "#78350f",
        "#2563eb", "#9333ea", "#06b6d4", "#9ca3af",
        "#4b5563", "#f472b6", "#84cc16", "#facc15",
        "#38bdf8", "#d946ef", "#f97316", "#f8fafc"
    };

    private static final String[] TIER_NAMES = new String[] {
        "ulv", "lv", "mv", "hv", "ev", "iv", "luv", "zpm", "uv"
    };

    private static void ensureInit() {
        if (initialized) return;
        initialized = true;

        try {
            gtTileClass = Class.forName("gregtech.api.interfaces.tileentity.IGregTechTileEntity");
            gtGetFrontFacing = findMethod(gtTileClass, "getFrontFacing");
            gtIsActive = findMethod(gtTileClass, "isActive");
            gtGetColorization = findMethod(gtTileClass, "getColorization");
            gtGetMetaTileEntity = findMethod(gtTileClass, "getMetaTileEntity");
            try {
                Class<?> baseMte = Class.forName("gregtech.api.metatileentity.BaseMetaTileEntity");
                gtGetTexture = baseMte.getMethod("getTexture", Block.class, ForgeDirection.class);
                gtGetAlignment = findMethod(baseMte, "getAlignment");
            } catch (Throwable ignored) {}
            try {
                Class<?> iAlign = Class.forName("com.gtnewhorizon.structurelib.alignment.IAlignment");
                alignGetExtFacing = findMethod(iAlign, "getExtendedFacing");
                Class<?> extCls = Class.forName("com.gtnewhorizon.structurelib.alignment.enumerable.ExtendedFacing");
                extGetRotation = findMethod(extCls, "getRotation");
                extGetFlip = findMethod(extCls, "getFlip");
            } catch (Throwable ignored) {}
        } catch (Throwable ignored) {
            gtTileClass = null;
        }

        try {
            gtBasicMachineClass = Class.forName("gregtech.api.metatileentity.implementations.MTEBasicMachine");
            basicMachineMainFacing = findDeclaredField(gtBasicMachineClass, "mMainFacing");
        } catch (Throwable ignored) {}

        try {
            gtBasicGeneratorClass = Class.forName("gregtech.api.metatileentity.implementations.MTEBasicGenerator");
            genGetFront = gtBasicGeneratorClass.getMethod("getFront", byte.class);
            genGetFrontActive = gtBasicGeneratorClass.getMethod("getFrontActive", byte.class);
            genGetBack = gtBasicGeneratorClass.getMethod("getBack", byte.class);
            genGetBackActive = gtBasicGeneratorClass.getMethod("getBackActive", byte.class);
            genGetTop = gtBasicGeneratorClass.getMethod("getTop", byte.class);
            genGetTopActive = gtBasicGeneratorClass.getMethod("getTopActive", byte.class);
            genGetBottom = gtBasicGeneratorClass.getMethod("getBottom", byte.class);
            genGetBottomActive = gtBasicGeneratorClass.getMethod("getBottomActive", byte.class);
            genGetSides = gtBasicGeneratorClass.getMethod("getSides", byte.class);
            genGetSidesActive = gtBasicGeneratorClass.getMethod("getSidesActive", byte.class);
        } catch (Throwable ignored) {
            gtBasicGeneratorClass = null;
        }

        try {
            gtRenderedTexClass = Class.forName("gregtech.common.render.GTRenderedTexture");
            renderedIconContainerField = findDeclaredField(gtRenderedTexClass, "mIconContainer");
            renderedGlowField = findDeclaredField(gtRenderedTexClass, "glow");
            renderedUseExtFacingField = findDeclaredField(gtRenderedTexClass, "useExtFacing");
            renderedGetRgbaMethod = findMethod(gtRenderedTexClass, "getRGBA");
        } catch (Throwable ignored) {}

        try {
            gtMultiTexClass = Class.forName("gregtech.common.render.GTMultiTextureRender");
            multiTexturesField = findDeclaredField(gtMultiTexClass, "mTextures");
        } catch (Throwable ignored) {}

        try {
            gtSidedTexClass = Class.forName("gregtech.common.render.GTSidedTextureRender");
            sidedTexturesField = findDeclaredField(gtSidedTexClass, "mTextures");
        } catch (Throwable ignored) {}

        try {
            gtBlockContainerClass = Class.forName("gregtech.api.interfaces.IBlockContainer");
            blockContainerGetBlock = findMethod(gtBlockContainerClass, "getBlock");
            blockContainerGetMeta = findMethod(gtBlockContainerClass, "getMeta");
        } catch (Throwable ignored) {}

        try {
            gtPipeTileClass = Class.forName("gregtech.api.metatileentity.BaseMetaPipeEntity");
            pipeGetConnections = findMethod(gtPipeTileClass, "getConnections");
            pipeGetThickNess = findMethod(gtPipeTileClass, "getThickNess");
            pipeGetColorization = findMethod(gtPipeTileClass, "getColorization");
            pipeGetMetaTileEntity = findMethod(gtPipeTileClass, "getMetaTileEntity");
        } catch (Throwable ignored) {
            gtPipeTileClass = null;
        }

        try {
            Class<?> mteIf = Class.forName("gregtech.api.interfaces.metatileentity.IMetaTileEntity");
            mteGetLocalName = findMethod(mteIf, "getLocalName");
        } catch (Throwable ignored) {}

        try {
            gtTieredMteClass = Class.forName("gregtech.api.metatileentity.implementations.MTETieredMachineBlock");
            tieredMTier = gtTieredMteClass.getField("mTier");
        } catch (Throwable ignored) {}

        try {
            gtCableClass = Class.forName("gregtech.api.metatileentity.implementations.MTECable");
            cableMInsulated = gtCableClass.getField("mInsulated");
        } catch (Throwable ignored) {}

        try {
            gtItemPipeClass = Class.forName("gregtech.api.metatileentity.implementations.MTEItemPipe");
        } catch (Throwable ignored) {}

        try {
            gtFluidPipeClass = Class.forName("gregtech.api.metatileentity.implementations.MTEFluidPipe");
        } catch (Throwable ignored) {}

        try {
            gtFrameClass = Class.forName("gregtech.api.metatileentity.implementations.MTEFrame");
        } catch (Throwable ignored) {}

        try {
            eioBundleClass = Class.forName("crazypants.enderio.conduit.TileConduitBundle");
            eioHasFacade = findMethod(eioBundleClass, "hasFacade");
            eioGetFacadeId = findMethod(eioBundleClass, "getFacadeId");
            eioGetFacadeMeta = findMethod(eioBundleClass, "getFacadeMetadata");
            eioGetConduits = findMethod(eioBundleClass, "getConduits");
            Class<?> iConduit = Class.forName("crazypants.enderio.conduit.IConduit");
            eioConduitBaseType = findMethod(iConduit, "getBaseConduitType");
            eioConduitConns = findMethod(iConduit, "getConduitConnections");
            eioExtConns = findMethod(iConduit, "getExternalConnections");
        } catch (Throwable ignored) {
            eioBundleClass = null;
        }

        try {
            forestryWoodClass = Class.forName("forestry.arboriculture.tiles.TileWood");
            forestryGetWoodType = findMethod(forestryWoodClass, "getWoodType");
        } catch (Throwable ignored) {}

        try {
            forestryLeavesClass = Class.forName("forestry.arboriculture.tiles.TileLeaves");
            Class<?> playerCls = Class.forName("net.minecraft.entity.player.EntityPlayer");
            forestryGetFoliageColor = forestryLeavesClass.getMethod("getFoliageColour", playerCls);
        } catch (Throwable ignored) {}

        try {
            storageDrawersClass = Class.forName("com.jaquadro.minecraft.storagedrawers.block.tile.TileEntityDrawers");
            drawersGetDirection = findMethod(storageDrawersClass, "getDirection");
            drawersGetDrawerCount = findMethod(storageDrawersClass, "getDrawerCount");
            drawersGetDrawer = storageDrawersClass.getMethod("getDrawer", int.class);
            drawersIsShrouded = findMethod(storageDrawersClass, "isShrouded");
            drawersGetEffSide = findMethod(storageDrawersClass, "getEffectiveMaterialSide");
            drawersGetEffFront = findMethod(storageDrawersClass, "getEffectiveMaterialFront");
            Class<?> iDrawer = Class.forName("com.jaquadro.minecraft.storagedrawers.api.storage.IDrawer");
            drawerGetProto = findMethod(iDrawer, "getStoredItemPrototype");
            drawerGetCount = findMethod(iDrawer, "getStoredItemCount");
        } catch (Throwable ignored) {}

        try {
            gtMetaGenItemClass = Class.forName("gregtech.api.items.MetaGeneratedItem");
            gtMetaGenPrefixList = findDeclaredField(gtMetaGenItemClass, "mGeneratedPrefixList");
            Class<?> gtApi = Class.forName("gregtech.api.GregTechAPI");
            Field fMats = gtApi.getField("sGeneratedMaterials");
            Object arr = fMats.get(null);
            if (arr instanceof Object[]) gtGeneratedMaterials = (Object[]) arr;
        } catch (Throwable ignored) {}

        try {
            ironChestClass = Class.forName("cpw.mods.ironchest.TileEntityIronChest");
            ironChestGetFacing = findMethod(ironChestClass, "getFacing");
            ironChestGetType = findMethod(ironChestClass, "getType");
        } catch (Throwable ignored) {}

        try {
            cropsNhTileClass = Class.forName("com.gtnewhorizon.cropsnh.tileentity.TileEntityCropSticks");
            cropsNhSeedField = findDeclaredField(cropsNhTileClass, "seed");
            cropsNhGrowthField = findDeclaredField(cropsNhTileClass, "growthProgress");
            cropsNhGetGrowthPercent = findMethod(cropsNhTileClass, "getGrowthPercent");
        } catch (Throwable ignored) {}

        try {
            lpPipeTileClass = Class.forName("logisticspipes.pipes.basic.LogisticsTileGenericPipe");
            lpPipeConnsBuffer = findDeclaredField(lpPipeTileClass, "pipeConnectionsBuffer");
            lpPipeField = findDeclaredField(lpPipeTileClass, "pipe");
        } catch (Throwable ignored) {}

        try {
            forestryTileBaseClass = Class.forName("forestry.core.tiles.TileForestry");
            forestryGetOrientation = findMethod(forestryTileBaseClass, "getOrientation");
        } catch (Throwable ignored) {}

        try {
            atTrophyClass = Class.forName("glowredman.amazingtrophies.trophy.TileEntityTrophy");
            atGetProperties = findMethod(atTrophyClass, "getProperties");
            Class<?> propsCls = Class.forName("glowredman.amazingtrophies.api.TrophyProperties");
            atPropsGetId = findMethod(propsCls, "getID");
        } catch (Throwable ignored) {}
        try {
            tfTrophyClass = Class.forName("twilightforest.tileentity.TileEntityTFTrophy");
            tfGetSkullType = findMethod(tfTrophyClass, "func_145904_a");
            if (tfGetSkullType == null) tfGetSkullType = findMethod(tfTrophyClass, "getSkullType");
            tfGetSkullRot = findMethod(tfTrophyClass, "func_145906_b");
            if (tfGetSkullRot == null) tfGetSkullRot = findMethod(tfTrophyClass, "getSkullRotation");
        } catch (Throwable ignored) {}

        try {
            ocRotatableClass = Class.forName("li.cil.oc.common.tileentity.traits.Rotatable");
            ocRotFacing = findMethod(ocRotatableClass, "facing");
        } catch (Throwable ignored) {}
        try {
            ocComputerClass = Class.forName("li.cil.oc.common.tileentity.traits.Computer");
            ocCompIsRunning = findMethod(ocComputerClass, "isRunning");
        } catch (Throwable ignored) {}
        try {
            ocScreenClass = Class.forName("li.cil.oc.common.tileentity.Screen");
            ocScreenTier = findMethod(ocScreenClass, "tier");
        } catch (Throwable ignored) {}
        try {
            ocCaseClass = Class.forName("li.cil.oc.common.tileentity.Case");
            ocCaseTier = findMethod(ocCaseClass, "tier");
        } catch (Throwable ignored) {}
        try {
            ocCableClass = Class.forName("li.cil.oc.common.tileentity.Cable");
        } catch (Throwable ignored) {}
    }

    private static Method findMethod(Class<?> cls, String name) {
        try {
            return cls.getMethod(name);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static Field findDeclaredField(Class<?> cls, String name) {
        Class<?> cur = cls;
        while (cur != null && cur != Object.class) {
            try {
                Field f = cur.getDeclaredField(name);
                f.setAccessible(true);
                return f;
            } catch (Throwable ignored) {
                cur = cur.getSuperclass();
            }
        }
        return null;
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

    private static int parseEnumIndex(Object enumObj) {
        if (enumObj == null) return 0;
        try {
            Method m = enumObj.getClass().getMethod("getIndex");
            Object v = m.invoke(enumObj);
            if (v instanceof Number) return ((Number) v).intValue();
        } catch (Throwable ignored) {}
        try {
            Method m = enumObj.getClass().getMethod("ordinal");
            Object v = m.invoke(enumObj);
            if (v instanceof Number) return ((Number) v).intValue();
        } catch (Throwable ignored) {}
        return 0;
    }

    private static String rgbaToHexIfTinted(short[] rgba) {
        if (rgba == null || rgba.length < 3) return "";
        int r = Math.max(0, Math.min(255, rgba[0]));
        int g = Math.max(0, Math.min(255, rgba[1]));
        int b = Math.max(0, Math.min(255, rgba[2]));
        if (r >= 250 && g >= 250 && b >= 250) return "";
        return String.format("#%02x%02x%02x", r, g, b);
    }

    private static String readIconName(Object iconContainer) {
        if (iconContainer == null) return null;
        Class<?> cls = iconContainer.getClass();
        Field f = iconNameFieldCache.get(cls);
        if (f == null && !iconNameFieldCache.containsKey(cls)) {
            f = findDeclaredField(cls, "mIconName");
            if (f == null) f = findDeclaredField(cls, "iconName");
            iconNameFieldCache.put(cls, f);
        }
        if (f != null) {
            try {
                Object val = f.get(iconContainer);
                if (val instanceof String && !((String) val).isEmpty()) {
                    return normalizeIconPath((String) val);
                }
            } catch (Throwable ignored) {}
        }
        return null;
    }

    private static String normalizeIconPath(String raw) {
        String s = raw.trim().toLowerCase();
        if (s.endsWith(".png")) s = s.substring(0, s.length() - 4);
        int colon = s.indexOf(':');
        if (colon < 0) return "gregtech:" + s;
        String dom = s.substring(0, colon);
        String p = s.substring(colon + 1);
        if (p.startsWith("textures/blocks/")) p = p.substring("textures/blocks/".length());
        return dom + ":" + p;
    }

    private static void unwrapGtTexture(Object tex, int sideOrd, List<String> out, int depth) {
        if (tex == null || depth > 5 || out.size() >= 6) return;
        try {
            if (gtMultiTexClass != null && gtMultiTexClass.isInstance(tex) && multiTexturesField != null) {
                Object arr = multiTexturesField.get(tex);
                if (arr instanceof Object[]) {
                    for (Object sub : (Object[]) arr) unwrapGtTexture(sub, sideOrd, out, depth + 1);
                }
                return;
            }
            if (gtSidedTexClass != null && gtSidedTexClass.isInstance(tex) && sidedTexturesField != null) {
                Object arr = sidedTexturesField.get(tex);
                if (arr instanceof Object[]) {
                    Object[] subs = (Object[]) arr;
                    if (sideOrd >= 0 && sideOrd < subs.length) {
                        unwrapGtTexture(subs[sideOrd], sideOrd, out, depth + 1);
                    }
                }
                return;
            }
            if (gtBlockContainerClass != null && gtBlockContainerClass.isInstance(tex) && blockContainerGetBlock != null) {
                Object bObj = blockContainerGetBlock.invoke(tex);
                if (bObj instanceof Block) {
                    String reg = Block.blockRegistry.getNameForObject((Block) bObj);
                    int meta = blockContainerGetMeta != null ? ((Number) blockContainerGetMeta.invoke(tex)).intValue() : 0;
                    if (reg != null) {
                        int forcedSide = -1;
                        Class<?> cls = tex.getClass();
                        Field sf = sideFieldCache.get(cls);
                        if (sf == null && !sideFieldCache.containsKey(cls)) {
                            sf = findDeclaredField(cls, "mSide");
                            sideFieldCache.put(cls, sf);
                        }
                        if (sf != null) {
                            Object sv = sf.get(tex);
                            if (sv instanceof Number) forcedSide = ((Number) sv).intValue();
                        }
                        String tint = "";
                        Field rf = rgbaFieldCache.get(cls);
                        if (rf == null && !rgbaFieldCache.containsKey(cls)) {
                            rf = findDeclaredField(cls, "mRGBa");
                            rgbaFieldCache.put(cls, rf);
                        }
                        if (rf != null) {
                            Object rv = rf.get(tex);
                            if (rv instanceof short[]) tint = rgbaToHexIfTinted((short[]) rv);
                        }
                        out.add("b:" + reg + ":" + meta + (forcedSide >= 0 && forcedSide < 6 ? "@" + forcedSide : "") + tint);
                    }
                }
                return;
            }
            if (gtRenderedTexClass != null && gtRenderedTexClass.isInstance(tex) && renderedIconContainerField != null) {
                Object ic = renderedIconContainerField.get(tex);
                String iconName = readIconName(ic);
                if (iconName != null) {
                    String tint = "";
                    if (renderedGetRgbaMethod != null) {
                        Object rv = renderedGetRgbaMethod.invoke(tex);
                        if (rv instanceof short[]) tint = rgbaToHexIfTinted((short[]) rv);
                    }
                    boolean glow = renderedGlowField != null && renderedGlowField.getBoolean(tex);
                    boolean extFacing = renderedUseExtFacingField != null && renderedUseExtFacingField.getBoolean(tex);
                    out.add("i:" + iconName + tint + (glow ? "!" : "") + (extFacing ? "^" : ""));
                }
            }
        } catch (Throwable ignored) {}
    }

    private static String resolveBasicMachineFolder(String clsName, String localName) {
        String s = (clsName + " " + (localName != null ? localName : "")).toLowerCase();
        if (s.contains("chemical bath")) return "chemical_bath";
        if (s.contains("chemical reactor")) return "chemical_reactor";
        if (s.contains("electrolyzer")) return "electrolyzer";
        if (s.contains("thermal centrifuge")) return "thermal_centrifuge";
        if (s.contains("centrifuge")) return "centrifuge";
        if (s.contains("ore washing") || s.contains("ore washer")) return "ore_washer";
        if (s.contains("simple washer")) return "simple_washer";
        if (s.contains("fluid extractor")) return "fluid_extractor";
        if (s.contains("fluid canner")) return "fluid_canner";
        if (s.contains("fluid heater")) return "fluid_heater";
        if (s.contains("fluid solidifier")) return "fluid_solidifier";
        if (s.contains("circuit assembler")) return "circuitassembler";
        if (s.contains("assembling") || s.contains("assembler")) return "assembler";
        if (s.contains("alloy smelter")) return "alloy_smelter";
        if (s.contains("plasma arc")) return "plasma_arc_furnace";
        if (s.contains("arc furnace")) return "arc_furnace";
        if (s.contains("electric furnace")) return "electric_furnace";
        if (s.contains("furnace") && !s.contains("blast") && !s.contains("steam")) return "electric_furnace";
        if (s.contains("autoclave")) return "autoclave";
        if (s.contains("bending") || s.contains("bender")) return "bender";
        if (s.contains("packager") || s.contains("boxinator")) return "boxinator";
        if (s.contains("unpackager") || s.contains("unboxinator")) return "unboxinator";
        if (s.contains("canning") || s.contains("canner")) return "canner";
        if (s.contains("compressor")) return "compressor";
        if (s.contains("cutting") || s.contains("cutter")) return "cutter";
        if (s.contains("distillery")) return "distillery";
        if (s.contains("electromagnetic")) return "electromagnetic_separator";
        if (s.contains("extractor")) return "extractor";
        if (s.contains("extruder")) return "extruder";
        if (s.contains("fermenter")) return "fermenter";
        if (s.contains("forge hammer") || s.contains("hammer")) return "hammer";
        if (s.contains("laser engraver")) return "laser_engraver";
        if (s.contains("lathe")) return "lathe";
        if (s.contains("macerator") || s.contains("pulverizer")) return "macerator";
        if (s.contains("mixer")) return "mixer";
        if (s.contains("polarizer")) return "polarizer";
        if (s.contains("brewery") || s.contains("brewer")) return "potionbrewer";
        if (s.contains("forming press") || (s.contains("press") && !s.contains("pressure") && !s.contains("compressor"))) return "press";
        if (s.contains("pump")) return "pump";
        if (s.contains("recycler")) return "recycler";
        if (s.contains("sift")) return "sifter";
        if (s.contains("wiremill")) return "wiremill";
        if (s.contains("miner")) return "miner";
        if (s.contains("dehydrator")) return "dehydrator";
        return null;
    }

    private static String tierName(int tier) {
        if (tier == -1) return "bronze";
        if (tier == -2) return "steel";
        if (tier >= 0 && tier < TIER_NAMES.length) return TIER_NAMES[tier];
        return tier >= TIER_NAMES.length ? "uv" : "lv";
    }

    private static String readMaterialHex(Object mte) {
        if (mte == null) return null;
        try {
            Field fMat = mte.getClass().getField("mMaterial");
            Object mat = fMat.get(mte);
            if (mat == null) return null;
            Field fRgba = mat.getClass().getField("mRGBa");
            Object arr = fRgba.get(mat);
            if (arr instanceof short[]) {
                short[] rgba = (short[]) arr;
                if (rgba.length >= 3) {
                    int r = Math.max(0, Math.min(255, rgba[0]));
                    int g = Math.max(0, Math.min(255, rgba[1]));
                    int b = Math.max(0, Math.min(255, rgba[2]));
                    return String.format("#%02x%02x%02x", r, g, b);
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    private static String dyeColorHex(byte colorization) {
        if (colorization >= 0 && colorization < GT_DYE_HEX.length) {
            return GT_DYE_HEX[colorization];
        }
        return null;
    }

    private static int dirSetToMask(Object rawSet) {
        if (!(rawSet instanceof Set)) return 0;
        int mask = 0;
        for (Object o : (Set<?>) rawSet) {
            if (o instanceof ForgeDirection) {
                int ord = ((ForgeDirection) o).ordinal();
                if (ord >= 0 && ord < 6) mask |= (1 << ord);
            }
        }
        return mask;
    }

    public static JsonObject inspect(TileEntity te, int localIdx) {
        if (te == null || te.isInvalid()) return null;
        ensureInit();

        if (gtPipeTileClass != null && gtPipeTileClass.isInstance(te)) {
            return inspectGtPipe(te, localIdx);
        }
        if (gtTileClass != null && gtTileClass.isInstance(te)) {
            return inspectGtMachine(te, localIdx);
        }
        if (eioBundleClass != null && eioBundleClass.isInstance(te)) {
            return inspectEnderIoBundle(te, localIdx);
        }
        if (forestryWoodClass != null && forestryWoodClass.isInstance(te)) {
            return inspectForestryWood(te, localIdx);
        }
        if (forestryLeavesClass != null && forestryLeavesClass.isInstance(te)) {
            return inspectForestryLeaves(te, localIdx);
        }
        if (storageDrawersClass != null && storageDrawersClass.isInstance(te)) {
            return inspectStorageDrawer(te, localIdx);
        }
        if (ironChestClass != null && ironChestClass.isInstance(te)) {
            return inspectIronChest(te, localIdx);
        }
        if (cropsNhTileClass != null && cropsNhTileClass.isInstance(te)) {
            return inspectCropsNh(te, localIdx);
        }
        if (lpPipeTileClass != null && lpPipeTileClass.isInstance(te)) {
            return inspectLogisticsPipe(te, localIdx);
        }
        if (atTrophyClass != null && atTrophyClass.isInstance(te)) {
            return inspectAmazingTrophy(te, localIdx);
        }
        if (tfTrophyClass != null && tfTrophyClass.isInstance(te)) {
            return inspectTfTrophy(te, localIdx);
        }
        if (te instanceof TileEntitySign) {
            return inspectSign((TileEntitySign) te, localIdx);
        }
        String clsName = te.getClass().getName();
        if ("jds.bibliocraft.tileentities.TileEntityClipboard".equals(clsName)) {
            return inspectClipboard(te, localIdx);
        }
        if (clsName.startsWith("thaumcraft.common.tiles.")) {
            return inspectThaumcraftTile(te, localIdx);
        }
        if ("vazkii.botania.common.block.tile.mana.TileSpreader".equals(clsName)) {
            return inspectBotaniaSpreader(te, localIdx);
        }
        if (clsName.startsWith("li.cil.oc.common.tileentity.")) {
            return inspectOpenComputers(te, localIdx);
        }
        if (clsName.startsWith("forestry.")) {
            return inspectForestryMachine(te, localIdx);
        }
        return null;
    }

    private static JsonObject inspectGtPipe(TileEntity te, int localIdx) {
        try {
            Object mte = pipeGetMetaTileEntity != null ? pipeGetMetaTileEntity.invoke(te) : null;
            boolean isFrame = gtFrameClass != null && mte != null && gtFrameClass.isInstance(mte);
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", isFrame ? "gt_frame" : "gt_pipe");

            if (!isFrame) {
                int connMask = pipeGetConnections != null
                    ? (((Number) pipeGetConnections.invoke(te)).intValue() & 0x3F)
                    : 0;
                float thickness = pipeGetThickNess != null
                    ? ((Number) pipeGetThickNess.invoke(te)).floatValue()
                    : 0.5f;
                obj.addProperty("connMask", connMask);
                obj.addProperty("thickness", Math.round(thickness * 100.0f) / 100.0f);

                if (gtCableClass != null && mte != null && gtCableClass.isInstance(mte)) {
                    obj.addProperty("pipeKind", "cable");
                    if (cableMInsulated != null && cableMInsulated.getBoolean(mte)) {
                        obj.addProperty("insulated", true);
                    }
                } else if (gtItemPipeClass != null && mte != null && gtItemPipeClass.isInstance(mte)) {
                    obj.addProperty("pipeKind", "item");
                } else if (gtFluidPipeClass != null && mte != null && gtFluidPipeClass.isInstance(mte)) {
                    obj.addProperty("pipeKind", "fluid");
                }
            }

            String sprayHex = null;
            if (pipeGetColorization != null) {
                sprayHex = dyeColorHex(((Number) pipeGetColorization.invoke(te)).byteValue());
            }
            String matHex = readMaterialHex(mte);
            if (sprayHex != null) obj.addProperty("sprayColor", sprayHex);
            String finalColor = matHex != null ? matHex : sprayHex;
            if (finalColor != null) obj.addProperty("color", finalColor);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectGtMachine(TileEntity te, int localIdx) {
        try {
            Object mte = gtGetMetaTileEntity != null ? gtGetMetaTileEntity.invoke(te) : null;
            if (mte == null) return null;

            String clsName = mte.getClass().getSimpleName();
            String localName = "";
            if (mteGetLocalName != null) {
                Object ln = mteGetLocalName.invoke(mte);
                if (ln != null) localName = String.valueOf(ln);
            }

            int tier = 1;
            if (gtTieredMteClass != null && gtTieredMteClass.isInstance(mte) && tieredMTier != null) {
                tier = tieredMTier.getByte(mte);
            } else {
                String lower = (clsName + " " + localName).toLowerCase();
                if (lower.contains("bronze") || lower.contains("steam")) tier = -1;
                else if (lower.contains("steel")) tier = -2;
                else if (lower.contains("ulv")) tier = 0;
            }

            int outputFacing = gtGetFrontFacing != null ? parseFacing(gtGetFrontFacing.invoke(te)) : 3;
            int mainFacing = outputFacing;
            if (gtBasicMachineClass != null && gtBasicMachineClass.isInstance(mte) && basicMachineMainFacing != null) {
                int mf = parseFacing(basicMachineMainFacing.get(mte));
                if (mf >= 0 && mf < 6) mainFacing = mf;
            }

            boolean active = gtIsActive != null && Boolean.TRUE.equals(gtIsActive.invoke(te));
            byte rawColor = gtGetColorization != null ? ((Number) gtGetColorization.invoke(te)).byteValue() : (byte) -1;
            String sprayHex = dyeColorHex(rawColor);

            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "gt_machine");
            obj.addProperty("tier", tier);
            obj.addProperty("facing", mainFacing);
            if (active) obj.addProperty("active", true);
            if (sprayHex != null) obj.addProperty("color", sprayHex);

            // Read GT5u StructureLib ExtendedFacing (24+ orientations: Rotation + Flip, e.g. upside-down Blast Furnaces!)
            if (gtGetAlignment != null && alignGetExtFacing != null && gtGetAlignment.getDeclaringClass().isInstance(te)) {
                try {
                    Object align = gtGetAlignment.invoke(te);
                    if (align != null) {
                        Object ext = alignGetExtFacing.invoke(align);
                        if (ext != null) {
                            if (extGetRotation != null) {
                                Object rotObj = extGetRotation.invoke(ext);
                                if (rotObj != null) {
                                    int rIdx = parseEnumIndex(rotObj);
                                    if (rIdx > 0 && rIdx <= 3) obj.addProperty("rot", rIdx);
                                }
                            }
                            if (extGetFlip != null) {
                                Object flipObj = extGetFlip.invoke(ext);
                                if (flipObj != null) {
                                    int fIdx = parseEnumIndex(flipObj);
                                    if (fIdx > 0 && fIdx <= 3) obj.addProperty("flip", fIdx);
                                }
                            }
                        }
                    }
                } catch (Throwable ignored) {}
            }

            // 1. Primary path: BaseMetaTileEntity.getTexture(block, side)
            //    Works natively on server for ALL multiblock controllers, formed hatches/buses, tanks, covers!
            JsonArray sidesArr = null;
            if (gtGetTexture != null && gtGetTexture.getDeclaringClass().isInstance(te)) {
                Block block = te.getBlockType();
                JsonArray candidate = new JsonArray();
                boolean anyResolved = false;
                for (int s = 0; s < 6; s++) {
                    JsonArray layerArr = new JsonArray();
                    try {
                        Object rawTex = gtGetTexture.invoke(te, block, ForgeDirection.getOrientation(s));
                        if (rawTex instanceof Object[]) {
                            List<String> layers = new ArrayList<String>(4);
                            for (Object t : (Object[]) rawTex) unwrapGtTexture(t, s, layers, 0);
                            for (String l : layers) {
                                layerArr.add(new JsonPrimitive(l));
                                anyResolved = true;
                            }
                        }
                    } catch (Throwable ignored) {}
                    candidate.add(layerArr);
                }
                if (anyResolved) sidesArr = candidate;
            }

            // 2. MTEBasicGenerator direct 6-face getters (works on dedicated server even when mTextures == null!)
            if (sidesArr == null && gtBasicGeneratorClass != null && gtBasicGeneratorClass.isInstance(mte)) {
                ForgeDirection fDir = ForgeDirection.getOrientation(outputFacing);
                int backOrd = fDir.getOpposite().ordinal();
                JsonArray candidate = new JsonArray();
                boolean anyResolved = false;
                for (int s = 0; s < 6; s++) {
                    JsonArray layerArr = new JsonArray();
                    try {
                        Method m;
                        if (s == outputFacing) m = active ? genGetFrontActive : genGetFront;
                        else if (s == backOrd) m = active ? genGetBackActive : genGetBack;
                        else if (s == 0) m = active ? genGetBottomActive : genGetBottom;
                        else if (s == 1) m = active ? genGetTopActive : genGetTop;
                        else m = active ? genGetSidesActive : genGetSides;

                        Object rawTex = m != null ? m.invoke(mte, rawColor) : null;
                        if (rawTex instanceof Object[]) {
                            List<String> layers = new ArrayList<String>(4);
                            for (Object t : (Object[]) rawTex) unwrapGtTexture(t, s, layers, 0);
                            for (String l : layers) {
                                layerArr.add(new JsonPrimitive(l));
                                anyResolved = true;
                            }
                        }
                    } catch (Throwable ignored) {}
                    candidate.add(layerArr);
                }
                if (anyResolved) sidesArr = candidate;
            }

            // 3. MTEBasicMachine & Steam machines (where mTextures == null on dedicated server):
            //    Use exact Bronze/Steel/Tier hull + real mMainFacing front overlay + real outputFacing pipe port!
            if (sidesArr == null) {
                String lowerBoth = (clsName + " " + localName).toLowerCase();
                boolean isSteam = lowerBoth.contains("steam") || clsName.contains("Bronze") || clsName.contains("BasicMachineSteel");
                boolean isHighPressure = lowerBoth.contains("high pressure") || lowerBoth.contains("steel");
                boolean isBoiler = lowerBoth.contains("boiler");
                String tName = isSteam ? (isHighPressure ? "steel" : "bronze") : tierName(tier);
                String tintSuffix = sprayHex != null ? sprayHex : "";
                String suffix = active ? "_active" : "";
                String glowMark = active ? "!" : "";

                if (isSteam && !isBoiler) {
                    String steamOverlay = null;
                    if (lowerBoth.contains("alloy smelter")) steamOverlay = "steam_alloy_smelter";
                    else if (lowerBoth.contains("furnace")) steamOverlay = "steam_furnace";
                    else if (lowerBoth.contains("compressor")) steamOverlay = "steam_compressor";
                    else if (lowerBoth.contains("extractor")) steamOverlay = "steam_extractor";
                    else if (lowerBoth.contains("forge hammer") || lowerBoth.contains("hammer")) steamOverlay = "steam_forge_hammer";
                    else if (lowerBoth.contains("macerator")) steamOverlay = "steam_macerator";
                    else if (lowerBoth.contains("washer")) steamOverlay = "steam_washer";

                    JsonArray candidate = new JsonArray();
                    for (int s = 0; s < 6; s++) {
                        JsonArray layerArr = new JsonArray();
                        String hullFace = s == 0 ? "bottom" : s == 1 ? "top" : "side";
                        layerArr.add(new JsonPrimitive("i:gregtech:iconsets/machine_" + tName + "_" + hullFace + tintSuffix));
                        if (s == mainFacing && steamOverlay != null) {
                            layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_front_" + steamOverlay + suffix + glowMark));
                        } else if (s == outputFacing && gtBasicMachineClass != null && gtBasicMachineClass.isInstance(mte)) {
                            layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_pipe_out"));
                        } else if (s == 1 && steamOverlay != null) {
                            layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_top_" + steamOverlay + suffix));
                        }
                        candidate.add(layerArr);
                    }
                    sidesArr = candidate;
                } else {
                    String folder = resolveBasicMachineFolder(clsName, localName);
                    String hullPrefix = isBoiler
                        ? (isHighPressure ? "i:gregtech:iconsets/machine_steelbricks_" : "i:gregtech:iconsets/machine_bronzebricks_")
                        : "i:gregtech:iconsets/machine_" + tName + "_";

                    JsonArray candidate = new JsonArray();
                    for (int s = 0; s < 6; s++) {
                        JsonArray layerArr = new JsonArray();
                        String hullFace = s == 0 ? "bottom" : s == 1 ? "top" : "side";
                        layerArr.add(new JsonPrimitive(hullPrefix + hullFace + tintSuffix));

                        if (s == mainFacing) {
                            if (isBoiler) {
                                layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_front_large_boiler" + suffix + glowMark));
                            } else if (folder != null) {
                                layerArr.add(new JsonPrimitive("i:gregtech:basicmachines/" + folder + "/overlay_front" + suffix + glowMark));
                            } else if (lowerBoth.contains("crop breeder")) {
                                layerArr.add(new JsonPrimitive("i:cropsnh:tileentities/machines/crop_breeder/overlay_crop_breeder_front" + suffix + glowMark));
                            } else if (lowerBoth.contains("crop synthesizer")) {
                                layerArr.add(new JsonPrimitive("i:cropsnh:tileentities/machines/crop_synthesizer/overlay_crop_synthesizer_front" + suffix + glowMark));
                            } else if (lowerBoth.contains("gene extractor")) {
                                layerArr.add(new JsonPrimitive("i:cropsnh:tileentities/machines/gene_extractor/overlay_gene_extractor_front" + suffix + glowMark));
                            } else if (lowerBoth.contains("seed generator")) {
                                layerArr.add(new JsonPrimitive("i:cropsnh:tileentities/machines/seed_generator/overlay_seed_generator_front" + suffix + glowMark));
                            } else if (lowerBoth.contains("crop manager")) {
                                layerArr.add(new JsonPrimitive("i:cropsnh:tileentities/gt4/overlay_crop"));
                            } else if (lowerBoth.contains("industrial apiary")) {
                                layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_front_industrial_apiary" + suffix + glowMark));
                            } else if (lowerBoth.contains("locker")) {
                                layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_locker"));
                            } else if (lowerBoth.contains("battery") || lowerBoth.contains("charger") || lowerBoth.contains("transformer") || lowerBoth.contains("diode")) {
                                layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_energy_out"));
                            } else {
                                layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_screen" + glowMark));
                            }
                        } else if (lowerBoth.contains("industrial apiary")) {
                            layerArr.add(new JsonPrimitive(s == 1
                                ? "i:gregtech:iconsets/overlay_top_industrial_apiary" + suffix
                                : "i:gregtech:iconsets/overlay_side_industrial_apiary" + suffix));
                        } else if (lowerBoth.contains("crop manager")) {
                            layerArr.add(new JsonPrimitive(s == 1
                                ? "i:cropsnh:tileentities/gt4/overlay_crop"
                                : "i:cropsnh:tileentities/gt4/overlay_boxes"));
                        } else if (s == outputFacing && gtBasicMachineClass != null && gtBasicMachineClass.isInstance(mte)) {
                            layerArr.add(new JsonPrimitive("i:gregtech:iconsets/overlay_pipe_out"));
                        } else if (s == 1 && folder != null) {
                            layerArr.add(new JsonPrimitive("i:gregtech:basicmachines/" + folder + "/overlay_top" + suffix));
                        } else if (s >= 2 && folder != null) {
                            layerArr.add(new JsonPrimitive("i:gregtech:basicmachines/" + folder + "/overlay_side" + suffix));
                        }
                        candidate.add(layerArr);
                    }
                    sidesArr = candidate;
                }
            }

            if (sidesArr != null) {
                obj.add("sides", sidesArr);
            }
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectEnderIoBundle(TileEntity te, int localIdx) {
        try {
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "eio_conduit");

            if (eioHasFacade != null && Boolean.TRUE.equals(eioHasFacade.invoke(te))) {
                Object bObj = eioGetFacadeId != null ? eioGetFacadeId.invoke(te) : null;
                if (bObj instanceof Block) {
                    String reg = Block.blockRegistry.getNameForObject((Block) bObj);
                    int meta = eioGetFacadeMeta != null ? ((Number) eioGetFacadeMeta.invoke(te)).intValue() : 0;
                    if (reg != null) {
                        obj.addProperty("facade", reg + ":" + meta);
                        return obj;
                    }
                }
            }

            JsonArray strands = new JsonArray();
            Object rawConduits = eioGetConduits != null ? eioGetConduits.invoke(te) : null;
            if (rawConduits instanceof Collection) {
                for (Object c : (Collection<?>) rawConduits) {
                    if (c == null) continue;
                    String kind = "item";
                    try {
                        Object baseType = eioConduitBaseType != null ? eioConduitBaseType.invoke(c) : c.getClass();
                        String n = (baseType instanceof Class ? ((Class<?>) baseType).getSimpleName() : c.getClass().getSimpleName()).toLowerCase();
                        if (n.contains("power") || n.contains("energy")) kind = "power";
                        else if (n.contains("liquid") || n.contains("fluid")) kind = "fluid";
                        else if (n.contains("redstone")) kind = "redstone";
                        else if (n.contains("me")) kind = "me";
                        else if (n.contains("gas")) kind = "gas";
                        else if (n.contains("item")) kind = "item";
                    } catch (Throwable ignored) {}

                    int cMask = eioConduitConns != null ? dirSetToMask(eioConduitConns.invoke(c)) : 0;
                    int eMask = eioExtConns != null ? dirSetToMask(eioExtConns.invoke(c)) : 0;

                    JsonObject st = new JsonObject();
                    st.addProperty("kind", kind);
                    st.addProperty("conduitMask", cMask);
                    st.addProperty("extMask", eMask);
                    strands.add(st);
                }
            }
            obj.add("conduits", strands);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectForestryWood(TileEntity te, int localIdx) {
        try {
            Object wt = forestryGetWoodType != null ? forestryGetWoodType.invoke(te) : null;
            if (wt == null) return null;
            String wood = wt.toString().toLowerCase();
            int meta = te.getBlockMetadata();
            int axis = meta & 12; // 0 = Y, 4 = X, 8 = Z
            String bark = "i:forestry:wood/bark." + wood;
            String heart = "i:forestry:wood/heart." + wood;

            JsonArray sides = new JsonArray();
            for (int s = 0; s < 6; s++) {
                JsonArray arr = new JsonArray();
                boolean isEnd = (axis == 0 && (s == 0 || s == 1))
                    || (axis == 4 && (s == 4 || s == 5))
                    || (axis == 8 && (s == 2 || s == 3));
                arr.add(new JsonPrimitive(isEnd ? heart : bark));
                sides.add(arr);
            }

            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.add("sides", sides);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectForestryLeaves(TileEntity te, int localIdx) {
        try {
            int rgb = 0x4e9a3d;
            if (forestryGetFoliageColor != null) {
                Object val = forestryGetFoliageColor.invoke(te, (Object) null);
                if (val instanceof Number) {
                    int c = ((Number) val).intValue() & 0xffffff;
                    if (c != 0) rgb = c;
                }
            }
            String tex = String.format("i:forestry:leaves/deciduous.fancy#%06x", rgb);
            JsonArray sides = new JsonArray();
            for (int s = 0; s < 6; s++) {
                JsonArray arr = new JsonArray();
                arr.add(new JsonPrimitive(tex));
                sides.add(arr);
            }

            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("cutout", true);
            obj.add("sides", sides);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static String blockSpecFromStack(ItemStack stack) {
        if (stack == null || stack.getItem() == null) return null;
        try {
            Block blk = Block.getBlockFromItem(stack.getItem());
            if (blk == null || blk == Blocks.air) return null;
            String reg = Block.blockRegistry.getNameForObject(blk);
            if (reg == null || reg.isEmpty()) return null;
            return "b:" + reg + ":" + stack.getItemDamage();
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectStorageDrawer(TileEntity te, int localIdx) {
        try {
            int dir = drawersGetDirection != null ? ((Number) drawersGetDirection.invoke(te)).intValue() : 3;
            if (dir < 2 || dir > 5) dir = 3;
            int drawerCount = 1;
            if (drawersGetDrawerCount != null) {
                Object c = drawersGetDrawerCount.invoke(te);
                if (c instanceof Number) drawerCount = Math.max(1, Math.min(4, ((Number) c).intValue()));
            }
            boolean shrouded = false;
            if (drawersIsShrouded != null) {
                shrouded = Boolean.TRUE.equals(drawersIsShrouded.invoke(te));
            }

            String sideTex = "i:storagedrawers:drawers_oak_side";
            String frontTex = drawerCount == 4
                ? "i:storagedrawers:drawers_oak_front_4"
                : drawerCount == 2
                    ? "i:storagedrawers:drawers_oak_front_2"
                    : "i:storagedrawers:drawers_oak_front_1";

            try {
                if (drawersGetEffSide != null) {
                    String customSide = blockSpecFromStack((ItemStack) drawersGetEffSide.invoke(te));
                    if (customSide != null) sideTex = customSide;
                }
                if (drawersGetEffFront != null) {
                    String customFront = blockSpecFromStack((ItemStack) drawersGetEffFront.invoke(te));
                    if (customFront != null) frontTex = customFront;
                }
            } catch (Throwable ignored) {}

            JsonArray sides = new JsonArray();
            for (int s = 0; s < 6; s++) {
                JsonArray arr = new JsonArray();
                arr.add(new JsonPrimitive(s == dir ? frontTex : sideTex));
                sides.add(arr);
            }

            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("facing", dir);
            obj.addProperty("drawerCount", drawerCount);
            obj.add("sides", sides);

            if (!shrouded && drawersGetDrawer != null && drawerGetProto != null && drawerGetCount != null) {
                JsonArray slots = new JsonArray();
                for (int i = 0; i < drawerCount; i++) {
                    Object drawer = drawersGetDrawer.invoke(te, i);
                    if (drawer == null) continue;
                    ItemStack proto = (ItemStack) drawerGetProto.invoke(drawer);
                    if (proto == null || proto.getItem() == null) continue;
                    int cnt = ((Number) drawerGetCount.invoke(drawer)).intValue();
                    Item item = proto.getItem();
                    int dmg = proto.getItemDamage();
                    String reg = Item.itemRegistry.getNameForObject(item);
                    if (reg == null) reg = "minecraft:stone";
                    String disp = reg;
                    try {
                        String dn = proto.getDisplayName();
                        if (dn != null && !dn.isEmpty()) disp = dn;
                    } catch (Throwable ignored) {}

                    JsonObject slotObj = new JsonObject();
                    slotObj.addProperty("slot", i);
                    slotObj.addProperty("id", reg + ":" + dmg);
                    slotObj.addProperty("name", disp);
                    slotObj.addProperty("count", cnt);

                    Block blk = Block.getBlockFromItem(item);
                    if (blk != null && blk != Blocks.air) {
                        slotObj.addProperty("isBlock", true);
                    } else if (gtMetaGenItemClass != null && gtMetaGenItemClass.isInstance(item)) {
                        if (dmg < 32000) {
                            String prefix = "ingot";
                            try {
                                if (gtMetaGenPrefixList != null) {
                                    Object[] pArr = (Object[]) gtMetaGenPrefixList.get(item);
                                    int pIdx = dmg / 1000;
                                    if (pArr != null && pIdx >= 0 && pIdx < pArr.length && pArr[pIdx] != null) {
                                        prefix = pArr[pIdx].toString().toLowerCase();
                                    }
                                }
                            } catch (Throwable ignored) {}
                            slotObj.addProperty("icon", "gregtech:materialicons/metallic/" + prefix);
                            try {
                                int mIdx = dmg % 1000;
                                if (gtGeneratedMaterials != null && mIdx >= 0 && mIdx < gtGeneratedMaterials.length && gtGeneratedMaterials[mIdx] != null) {
                                    Field fRgba = gtGeneratedMaterials[mIdx].getClass().getField("mRGBa");
                                    short[] rgba = (short[]) fRgba.get(gtGeneratedMaterials[mIdx]);
                                    if (rgba != null && rgba.length >= 3) {
                                        slotObj.addProperty("tint", String.format("#%02x%02x%02x",
                                            Math.max(0, Math.min(255, rgba[0])),
                                            Math.max(0, Math.min(255, rgba[1])),
                                            Math.max(0, Math.min(255, rgba[2]))));
                                    }
                                }
                            } catch (Throwable ignored) {}
                        } else {
                            int colon = reg.indexOf(':');
                            String sub = colon >= 0 ? reg.substring(colon + 1).toLowerCase() : reg.toLowerCase();
                            slotObj.addProperty("icon", "gregtech:" + sub + "/" + (dmg - 32000));
                        }
                    } else {
                        String iconKey = reg.toLowerCase();
                        slotObj.addProperty("icon", iconKey);
                    }
                    slots.add(slotObj);
                }
                if (slots.size() > 0) {
                    obj.add("drawerSlots", slots);
                }
            }
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectIronChest(TileEntity te, int localIdx) {
        try {
            int dir = ironChestGetFacing != null ? ((Number) ironChestGetFacing.invoke(te)).intValue() : 3;
            if (dir < 2 || dir > 5) dir = 3;
            String tier = "iron";
            if (ironChestGetType != null) {
                Object t = ironChestGetType.invoke(te);
                if (t != null) {
                    String n = t.toString().toLowerCase();
                    if (n.equals("steel")) tier = "darksteel";
                    else if (n.equals("wood")) tier = "iron";
                    else tier = n;
                }
            }
            String front = "i:ironchest:" + tier + "_front";
            String side = "i:ironchest:" + tier + "_side";
            String top = "i:ironchest:" + tier + "_top";

            JsonArray sides = new JsonArray();
            for (int s = 0; s < 6; s++) {
                JsonArray arr = new JsonArray();
                if (s == 0 || s == 1) arr.add(new JsonPrimitive(top));
                else if (s == dir) arr.add(new JsonPrimitive(front));
                else arr.add(new JsonPrimitive(side));
                sides.add(arr);
            }
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("chest", true);
            obj.addProperty("facing", dir);
            if ("crystal".equals(tier)) obj.addProperty("cutout", true);
            obj.add("sides", sides);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectCropsNh(TileEntity te, int localIdx) {
        try {
            JsonArray layers = new JsonArray();
            layers.add(new JsonPrimitive("i:cropsnh:cropsticks"));

            Object seed = cropsNhSeedField != null ? cropsNhSeedField.get(te) : null;
            if (seed != null) {
                if (seedCropField == null) {
                    seedCropField = findDeclaredField(seed.getClass(), "crop");
                }
                Object crop = seedCropField != null ? seedCropField.get(seed) : null;
                if (crop != null) {
                    Class<?> cc = crop.getClass();
                    Field fInt = cropInternalIdFieldCache.get(cc);
                    if (fInt == null && !cropInternalIdFieldCache.containsKey(cc)) {
                        fInt = findDeclaredField(cc, "internalId");
                        cropInternalIdFieldCache.put(cc, fInt);
                    }
                    String cropKey = null;
                    if (fInt != null) {
                        Object v = fInt.get(crop);
                        if (v instanceof String && !((String) v).isEmpty()) cropKey = (String) v;
                    }
                    if (cropKey == null) {
                        Field fId = cropIdFieldCache.get(cc);
                        if (fId == null && !cropIdFieldCache.containsKey(cc)) {
                            fId = findDeclaredField(cc, "id");
                            cropIdFieldCache.put(cc, fId);
                        }
                        if (fId != null) {
                            Object v = fId.get(crop);
                            if (v instanceof String && !((String) v).isEmpty()) {
                                String raw = (String) v;
                                int colon = raw.indexOf(':');
                                cropKey = colon >= 0 ? raw.substring(colon + 1) : raw;
                            }
                        }
                    }
                    if (cropKey != null && !cropKey.isEmpty()) {
                        float pct = 1.0f;
                        if (cropsNhGetGrowthPercent != null) {
                            try {
                                Object pObj = cropsNhGetGrowthPercent.invoke(te);
                                if (pObj instanceof Number) pct = ((Number) pObj).floatValue();
                            } catch (Throwable ignored) {}
                        }
                        int stage = Math.max(1, Math.min(4, 1 + Math.round(pct * 3.0f)));
                        layers.add(new JsonPrimitive("i:cropsnh:crops/" + cropKey.toLowerCase() + "/" + stage));
                    }
                }
            }

            JsonArray sides = new JsonArray();
            sides.add(layers);
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("cutout", true);
            obj.addProperty("cross", true);
            obj.add("sides", sides);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static String resolveLogisticsPipeTexture(TileEntity te) {
        String key = "basic";
        try {
            Object pipe = lpPipeField != null ? lpPipeField.get(te) : null;
            if (pipe != null) {
                String n = pipe.getClass().getSimpleName().toLowerCase();
                if (n.contains("chassimk5")) key = "chassi/chassi_mk5";
                else if (n.contains("chassimk4")) key = "chassi/chassi_mk4";
                else if (n.contains("chassimk3")) key = "chassi/chassi_mk3";
                else if (n.contains("chassimk2")) key = "chassi/chassi_mk2";
                else if (n.contains("chassi")) key = "chassi/chassi_mk1";
                else if (n.contains("fluid")) {
                    if (n.contains("suppliermk2")) key = "liquid_supplier_mk2";
                    else if (n.contains("supplier")) key = "liquid_supplier";
                    else if (n.contains("provider")) key = "liquid_provider";
                    else if (n.contains("request")) key = "liquid_request";
                    else if (n.contains("satellite")) key = "liquid_satellite";
                    else if (n.contains("extractor")) key = "liquid_extractor";
                    else if (n.contains("insertion")) key = "liquid_insertion";
                    else key = "liquid_basic";
                } else if (n.contains("crafting")) {
                    if (n.contains("mk3")) key = "crafting_mk3";
                    else if (n.contains("mk2")) key = "crafting_mk2";
                    else key = "crafting";
                } else if (n.contains("provider")) {
                    key = n.contains("mk2") ? "provider_mk2" : "provider";
                } else if (n.contains("request")) {
                    key = n.contains("mk2") ? "request_mk2" : "request";
                } else if (n.contains("supplier")) key = "supplier";
                else if (n.contains("satellite")) key = "satellite";
                else if (n.contains("entrance")) key = "entrance";
                else if (n.contains("destination")) key = "destination";
                else if (n.contains("firewall")) key = "firewall";
                else if (n.contains("remoteorderer")) key = "remote_orderer";
                else if (n.contains("invsysconnector")) key = "invsyscon_con";
                else if (n.contains("analyser")) key = "analyzer";
                else if (n.contains("apiaristsink")) key = "beesink";
            }
        } catch (Throwable ignored) {}
        return "i:logisticspipes:pipes/new_texture/" + key;
    }

    private static JsonObject inspectLogisticsPipe(TileEntity te, int localIdx) {
        try {
            int connMask = 0;
            if (lpPipeConnsBuffer != null) {
                Object raw = lpPipeConnsBuffer.get(te);
                if (raw instanceof boolean[]) {
                    boolean[] arr = (boolean[]) raw;
                    for (int i = 0; i < Math.min(6, arr.length); i++) {
                        if (arr[i]) connMask |= (1 << i);
                    }
                }
            }
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "gt_pipe");
            obj.addProperty("pipeKind", "logistics");
            obj.addProperty("pipeTex", resolveLogisticsPipeTexture(te));
            obj.addProperty("connMask", connMask);
            obj.addProperty("thickness", 0.50f);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject buildFacingFaces(int localIdx, int facing, String top, String bottom, String side, String front, String back) {
        int dir = facing >= 0 && facing < 6 ? facing : 3;
        int opp = ForgeDirection.getOrientation(dir).getOpposite().ordinal();
        JsonArray sides = new JsonArray();
        for (int s = 0; s < 6; s++) {
            JsonArray arr = new JsonArray();
            if (s == dir && front != null) arr.add(new JsonPrimitive(front));
            else if (s == opp && back != null) arr.add(new JsonPrimitive(back));
            else if (s == 1 && top != null) arr.add(new JsonPrimitive(top));
            else if (s == 0 && bottom != null) arr.add(new JsonPrimitive(bottom));
            else arr.add(new JsonPrimitive(side != null ? side : top));
            sides.add(arr);
        }
        JsonObject obj = new JsonObject();
        obj.addProperty("idx", localIdx);
        obj.addProperty("type", "te_faces");
        obj.addProperty("facing", dir);
        obj.add("sides", sides);
        return obj;
    }

    private static JsonObject inspectAmazingTrophy(TileEntity te, int localIdx) {
        try {
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("model", "amazing_trophy");
            obj.addProperty("trophyRot", te.getBlockMetadata() & 15);
            if (atGetProperties != null && atPropsGetId != null) {
                Object props = atGetProperties.invoke(te);
                if (props != null) {
                    Object id = atPropsGetId.invoke(props);
                    if (id != null) obj.addProperty("trophyId", String.valueOf(id));
                }
            }
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectTfTrophy(TileEntity te, int localIdx) {
        try {
            int skullType = tfGetSkullType != null ? ((Number) tfGetSkullType.invoke(te)).intValue() : 0;
            int skullRot = tfGetSkullRot != null ? ((Number) tfGetSkullRot.invoke(te)).intValue() : 0;
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("model", "tf_trophy");
            obj.addProperty("trophyType", Math.max(0, Math.min(8, skullType)));
            obj.addProperty("trophyRot", skullRot & 15);
            obj.addProperty("facing", te.getBlockMetadata() & 7);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectSign(TileEntitySign te, int localIdx) {
        try {
            String[] lines = te.signText;
            JsonArray arr = new JsonArray();
            boolean anyText = false;
            if (lines != null) {
                for (int i = 0; i < Math.min(4, lines.length); i++) {
                    String s = lines[i] != null ? lines[i] : "";
                    if (!s.trim().isEmpty()) anyText = true;
                    arr.add(new JsonPrimitive(s));
                }
            }
            boolean isWall = false;
            Block blk = te.getBlockType();
            if (blk != null) {
                try {
                    Field fStanding = findDeclaredField(blk.getClass(), "standing");
                    if (fStanding != null) {
                        isWall = !Boolean.TRUE.equals(fStanding.get(blk));
                    } else {
                        String reg = Block.blockRegistry.getNameForObject(blk);
                        if (reg != null && reg.toLowerCase().contains("wall")) isWall = true;
                    }
                } catch (Throwable ignored) {}
            }
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("model", "sign");
            obj.addProperty("facing", te.getBlockMetadata() & 15);
            obj.addProperty("signWall", isWall);
            if (anyText) obj.add("signLines", arr);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectClipboard(TileEntity te, int localIdx) {
        try {
            int angle = 0;
            try {
                Method mAngle = findMethod(te.getClass(), "getAngle");
                if (mAngle != null) {
                    Object v = mAngle.invoke(te);
                    if (v instanceof Number) angle = ((Number) v).intValue();
                } else {
                    Field f = findDeclaredField(te.getClass(), "angle");
                    if (f != null) angle = ((Number) f.get(te)).intValue();
                }
            } catch (Throwable ignored) {}

            JsonArray lines = new JsonArray();
            JsonArray states = new JsonArray();
            boolean anyText = false;
            try {
                String title = "";
                Field fTitle = findDeclaredField(te.getClass(), "titletext");
                if (fTitle != null) {
                    Object t = fTitle.get(te);
                    if (t instanceof String) title = (String) t;
                }
                lines.add(new JsonPrimitive(title));
                if (!title.trim().isEmpty()) anyText = true;

                String[] btnTexts = new String[9];
                int[] btnStates = new int[9];
                int lastActive = -1;
                for (int i = 0; i < 9; i++) {
                    btnTexts[i] = "";
                    btnStates[i] = 0;
                    Field fb = findDeclaredField(te.getClass(), "button" + i + "text");
                    if (fb != null) {
                        Object t = fb.get(te);
                        if (t instanceof String) btnTexts[i] = (String) t;
                    }
                    Field fs = findDeclaredField(te.getClass(), "button" + i + "state");
                    if (fs != null) {
                        Object st = fs.get(te);
                        if (st instanceof Number) btnStates[i] = ((Number) st).intValue();
                    }
                    if (!btnTexts[i].trim().isEmpty() || btnStates[i] != 0) {
                        lastActive = i;
                        anyText = true;
                    }
                }
                for (int i = 0; i <= lastActive; i++) {
                    lines.add(new JsonPrimitive(btnTexts[i]));
                    states.add(new JsonPrimitive(btnStates[i]));
                }
            } catch (Throwable ignored) {}

            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("model", "clipboard");
            obj.addProperty("facing", angle & 3);
            if (anyText) {
                obj.add("signLines", lines);
                obj.add("signStates", states);
            }
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectThaumcraftTile(TileEntity te, int localIdx) {
        try {
            String simple = te.getClass().getSimpleName();
            if ("TileAlembic".equals(simple)) {
                int f = 3;
                Field ff = findDeclaredField(te.getClass(), "facing");
                if (ff != null) f = parseFacing(ff.get(te));
                JsonObject obj = new JsonObject();
                obj.addProperty("idx", localIdx);
                obj.addProperty("type", "te_faces");
                obj.addProperty("model", "tc_alembic");
                obj.addProperty("facing", f);
                return obj;
            }
            if ("TileThaumatorium".equals(simple)) {
                int f = 3;
                Field ff = findDeclaredField(te.getClass(), "facing");
                if (ff != null) f = parseFacing(ff.get(te));
                JsonObject obj = new JsonObject();
                obj.addProperty("idx", localIdx);
                obj.addProperty("type", "te_faces");
                obj.addProperty("model", "tc_thaumatorium");
                obj.addProperty("facing", f);
                return obj;
            }
            if ("TileInfusionPillar".equals(simple)) {
                int ori = 0;
                Field fo = findDeclaredField(te.getClass(), "orientation");
                if (fo != null) ori = ((Number) fo.get(te)).intValue();
                JsonObject obj = new JsonObject();
                obj.addProperty("idx", localIdx);
                obj.addProperty("type", "te_faces");
                obj.addProperty("model", "tc_pillar");
                obj.addProperty("facing", ori);
                return obj;
            }
            return null;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectBotaniaSpreader(TileEntity te, int localIdx) {
        try {
            float rx = 0f, ry = 0f;
            Field fx = findDeclaredField(te.getClass(), "rotationX");
            Field fy = findDeclaredField(te.getClass(), "rotationY");
            if (fx != null) rx = ((Number) fx.get(te)).floatValue();
            if (fy != null) ry = ((Number) fy.get(te)).floatValue();
            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "te_faces");
            obj.addProperty("model", "bot_spreader");
            obj.addProperty("rotX", rx);
            obj.addProperty("rotY", ry);
            return obj;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static JsonObject inspectForestryMachine(TileEntity te, int localIdx) {
        try {
            String simple = te.getClass().getSimpleName();
            if (simple.contains("Wood") || simple.contains("Leaves") || simple.contains("Sapling")
                || simple.contains("Fruit") || simple.contains("Candle") || simple.contains("Chest")
                || simple.contains("Swarm")) {
                return null;
            }

            int dir = (forestryTileBaseClass != null && forestryTileBaseClass.isInstance(te) && forestryGetOrientation != null)
                ? parseFacing(forestryGetOrientation.invoke(te))
                : 3;
            if (dir < 2 || dir > 5) dir = 3;

            if ("TileApiary".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:forestry:apiary.1", "i:forestry:apiary.0", "i:forestry:apiary.2", "i:forestry:apiary.4", null);
            }
            if ("TileBeehouse".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:forestry:beehouse.1", "i:forestry:beehouse.0", "i:forestry:beehouse.2", "i:forestry:beehouse.4", null);
            }
            if ("TileFabricator".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:forestry:fabricator.1", "i:forestry:fabricator.0", "i:forestry:fabricator.2", "i:forestry:fabricator.3", null);
            }
            if ("TileWorktable".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:forestry:worktable.1", "i:forestry:worktable.0", "i:forestry:worktable.2", "i:forestry:worktable.3", null);
            }
            if ("TileRaintank".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:forestry:raintank.0", "i:forestry:raintank.0", "i:forestry:raintank.1", "i:forestry:raintank.1", null);
            }
            if (simple.startsWith("TileAlveary")) {
                // Do NOT override with static te_faces! Let frontend render real 3x3x3 connected top-band
                // (alveary.left / alveary.entrance / alveary.right) and exact meta 2..7 alveary blocks.
                return null;
            }

            String factoryKey = null;
            if ("TileCarpenter".equals(simple)) factoryKey = "carpenter";
            else if ("TileCentrifuge".equals(simple)) factoryKey = "centrifuge";
            else if ("TileSqueezer".equals(simple)) factoryKey = "squeezer";
            else if ("TileFermenter".equals(simple)) factoryKey = "fermenter";
            else if ("TileStill".equals(simple)) factoryKey = "still";
            else if ("TileBottler".equals(simple)) factoryKey = "bottler";
            else if ("TileMoistener".equals(simple)) factoryKey = "moistener";
            if (factoryKey != null) {
                JsonObject obj = buildFacingFaces(localIdx, dir, "i:forestry:" + factoryKey + ".0", "i:forestry:" + factoryKey + ".0", "i:forestry:" + factoryKey + ".0", "i:forestry:" + factoryKey + ".0", null);
                obj.addProperty("model", "forestry_machine");
                obj.addProperty("forestryKind", factoryKey);
                return obj;
            }
            return null;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static final String[] OC_TIER_HEX = new String[] { "#cbd5e1", "#facc15", "#38bdf8", "#c084fc" };

    private static JsonObject inspectOpenComputers(TileEntity te, int localIdx) {
        try {
            String simple = te.getClass().getSimpleName();
            if ("Keyboard".equals(simple) || "Print".equals(simple) || "Waypoint".equals(simple)) {
                return null;
            }

            // OpenComputers Cable: detect neighbor OC / connectable TileEntities for exact 6-bit mask
            if (ocCableClass != null && ocCableClass.isInstance(te)) {
                int mask = 0;
                if (te.getWorldObj() != null) {
                    for (int s = 0; s < 6; s++) {
                        ForgeDirection d = ForgeDirection.getOrientation(s);
                        TileEntity nb = te.getWorldObj().getTileEntity(te.xCoord + d.offsetX, te.yCoord + d.offsetY, te.zCoord + d.offsetZ);
                        if (nb != null && nb.getClass().getName().startsWith("li.cil.oc.")) {
                            mask |= (1 << s);
                        }
                    }
                }
                JsonObject obj = new JsonObject();
                obj.addProperty("idx", localIdx);
                obj.addProperty("type", "gt_pipe");
                obj.addProperty("pipeKind", "oc_cable");
                obj.addProperty("connMask", mask);
                obj.addProperty("thickness", 0.32f);
                return obj;
            }

            int dir = (ocRotatableClass != null && ocRotatableClass.isInstance(te) && ocRotFacing != null)
                ? parseFacing(ocRotFacing.invoke(te))
                : 3;

            // OpenComputers Case (Tier 1..3 + Creative, running glow on front!)
            if (ocCaseClass != null && ocCaseClass.isInstance(te)) {
                int tier = ocCaseTier != null ? ((Number) ocCaseTier.invoke(te)).intValue() : 0;
                boolean running = ocComputerClass != null && ocComputerClass.isInstance(te) && ocCompIsRunning != null
                    && Boolean.TRUE.equals(ocCompIsRunning.invoke(te));
                String tint = OC_TIER_HEX[Math.max(0, Math.min(3, tier))];
                return buildFacingFaces(
                    localIdx,
                    dir,
                    "i:opencomputers:casetop" + tint,
                    "i:opencomputers:casetop" + tint,
                    "i:opencomputers:" + (running ? "casesideon" : "caseside") + tint,
                    "i:opencomputers:" + (running ? "casefronton" : "casefront") + tint + (running ? "!" : ""),
                    "i:opencomputers:" + (running ? "casebackon" : "caseback") + tint
                );
            }

            // OpenComputers Screen bezel (front bezel faces `dir`; live text canvas is overlaid by World3DEngine!)
            if (ocScreenClass != null && ocScreenClass.isInstance(te)) {
                int tier = ocScreenTier != null ? ((Number) ocScreenTier.invoke(te)).intValue() : 0;
                String tint = OC_TIER_HEX[Math.max(0, Math.min(2, tier))];
                return buildFacingFaces(
                    localIdx,
                    dir,
                    "i:opencomputers:screen/b2" + tint,
                    "i:opencomputers:screen/b2" + tint,
                    "i:opencomputers:screen/b2" + tint,
                    "i:opencomputers:screen/f" + tint,
                    "i:opencomputers:screen/b" + tint
                );
            }

            if ("Charger".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:generictop", "i:opencomputers:generictop", "i:opencomputers:chargerside", "i:opencomputers:chargerfront", null);
            }
            if ("DiskDrive".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:generictop", "i:opencomputers:generictop", "i:opencomputers:diskdriveside", "i:opencomputers:diskdrivefront", null);
            }
            if ("Rack".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:generictop", "i:opencomputers:generictop", "i:opencomputers:rackside", "i:opencomputers:rackfront", null);
            }
            if ("Raid".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:generictop", "i:opencomputers:generictop", "i:opencomputers:raidside", "i:opencomputers:raidfront", null);
            }
            if ("Adapter".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:adaptertop", "i:opencomputers:adaptertop", "i:opencomputers:adapterside", "i:opencomputers:adapterside", null);
            }
            if ("Assembler".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:assemblertop", "i:opencomputers:assemblertop", "i:opencomputers:assemblerside", "i:opencomputers:assemblerside", null);
            }
            if ("Capacitor".equals(simple) || "CarpetedCapacitor".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:capacitortop", "i:opencomputers:capacitortop", "i:opencomputers:capacitorside", "i:opencomputers:capacitorside", null);
            }
            if ("Transposer".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:transposertop", "i:opencomputers:transposertop", "i:opencomputers:transposerside", "i:opencomputers:transposerside", null);
            }
            if ("Geolyzer".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:geolyzertop", "i:opencomputers:geolyzertop", "i:opencomputers:geolyzerside", "i:opencomputers:geolyzerside", null);
            }
            if ("Switch".equals(simple) || "Relay".equals(simple) || "AccessPoint".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:switchtop", "i:opencomputers:switchtop", "i:opencomputers:switchside", "i:opencomputers:switchside", null);
            }
            if ("PowerConverter".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:generictop", "i:opencomputers:generictop", "i:opencomputers:powerconverterside", "i:opencomputers:powerconverterside", null);
            }
            if ("PowerDistributor".equals(simple)) {
                return buildFacingFaces(localIdx, dir, "i:opencomputers:powerdistributortop", "i:opencomputers:powerdistributortop", "i:opencomputers:powerdistributorside", "i:opencomputers:powerdistributorside", null);
            }
            return null;
        } catch (Throwable ignored) {
            return null;
        }
    }
}
