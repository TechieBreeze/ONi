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
import net.minecraft.tileentity.TileEntity;
import net.minecraftforge.common.util.ForgeDirection;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

/**
 * Extracts exact in-game TileEntity visual state on the server via cached reflection:
 * - GregTech 5u Machines/Hatches/Buses/Covers: calls BaseMetaTileEntity.getTexture(block, side)
 *   for all 6 ForgeDirection sides and recursively unwraps ITexture layers (GTRenderedTexture,
 *   GTCopiedBlockTextureRender, GTCopiedCTMBlockTexture, GTMultiTextureRender, GTSidedTextureRender)
 *   — capturing exact facing, active/inactive glow, covers, spray paint, and formed multiblock hatch casings!
 * - GregTech 5u Pipes/Cables/Frames: exact 6-bit getConnections(), getThickNess(), mMaterial.mRGBa, mInsulated, MTEFrame
 * - EnderIO TileConduitBundle: exact facade block + every conduit's type, conduitConnections mask, externalConnections mask
 */
public class TileVisualInspector {

    private static boolean initialized = false;

    // GregTech 5u Machine & Pipe reflection
    private static Class<?> gtTileClass;
    private static Class<?> gtPipeTileClass;
    private static Class<?> gtTieredMteClass;
    private static Class<?> gtCableClass;
    private static Class<?> gtFrameClass;
    private static Method gtGetFrontFacing;
    private static Method gtIsActive;
    private static Method gtGetColorization;
    private static Method gtGetMetaTileEntity;
    private static Method gtGetTexture; // BaseMetaTileEntity.getTexture(Block, ForgeDirection)

    // GT5u ITexture concrete classes
    private static Class<?> gtRenderedTexClass;
    private static Class<?> gtMultiTexClass;
    private static Class<?> gtSidedTexClass;
    private static Class<?> gtBlockContainerClass;
    private static Field renderedIconContainerField;
    private static Field renderedGlowField;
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

    private static final String[] GT_DYE_HEX = new String[] {
        "#1f2937", "#dc2626", "#16a34a", "#78350f",
        "#2563eb", "#9333ea", "#06b6d4", "#9ca3af",
        "#4b5563", "#f472b6", "#84cc16", "#facc15",
        "#38bdf8", "#d946ef", "#f97316", "#f8fafc"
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
            } catch (Throwable ignored) {
                gtGetTexture = null;
            }
        } catch (Throwable ignored) {
            gtTileClass = null;
        }

        try {
            gtRenderedTexClass = Class.forName("gregtech.common.render.GTRenderedTexture");
            renderedIconContainerField = findDeclaredField(gtRenderedTexClass, "mIconContainer");
            renderedGlowField = findDeclaredField(gtRenderedTexClass, "glow");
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
        } catch (Throwable ignored) {
            gtTieredMteClass = null;
        }

        try {
            gtCableClass = Class.forName("gregtech.api.metatileentity.implementations.MTECable");
            cableMInsulated = gtCableClass.getField("mInsulated");
        } catch (Throwable ignored) {
            gtCableClass = null;
        }

        try {
            gtFrameClass = Class.forName("gregtech.api.metatileentity.implementations.MTEFrame");
        } catch (Throwable ignored) {
            gtFrameClass = null;
        }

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
        if (colon < 0) {
            return "gregtech:" + s;
        }
        String dom = s.substring(0, colon);
        String p = s.substring(colon + 1);
        if (p.startsWith("textures/blocks/")) p = p.substring("textures/blocks/".length());
        return dom + ":" + p;
    }

    private static void unwrapGtTexture(Object tex, int sideOrd, List<String> out, int depth) {
        if (tex == null || depth > 5 || out.size() >= 6) return;
        try {
            // 1. GTMultiTextureRender -> recurse through mTextures[]
            if (gtMultiTexClass != null && gtMultiTexClass.isInstance(tex) && multiTexturesField != null) {
                Object arr = multiTexturesField.get(tex);
                if (arr instanceof Object[]) {
                    for (Object sub : (Object[]) arr) {
                        unwrapGtTexture(sub, sideOrd, out, depth + 1);
                    }
                }
                return;
            }

            // 2. GTSidedTextureRender -> pick mTextures[sideOrd]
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

            // 3. GTCopiedBlockTextureRender / GTCopiedCTMBlockTexture -> "b:modid:block:meta[@side][#hex]"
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
                        String entry = "b:" + reg + ":" + meta
                            + (forcedSide >= 0 && forcedSide < 6 ? "@" + forcedSide : "")
                            + tint;
                        out.add(entry);
                    }
                }
                return;
            }

            // 4. GTRenderedTexture -> "i:domain:path[#hex][!]"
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
                    out.add("i:" + iconName + tint + (glow ? "!" : ""));
                }
            }
        } catch (Throwable ignored) {}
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

    private static String classifyGtOverlay(String clsName, String localName) {
        String s = (clsName + " " + (localName != null ? localName : "")).toLowerCase();
        if (s.contains("hatchenergy") || s.contains("energy hatch")) return "energy_in";
        if (s.contains("hatchdynamo") || s.contains("dynamo hatch")) return "energy_out";
        if (s.contains("maintenance")) return "maintenance";
        if (s.contains("muffler")) return "muffler";
        if (s.contains("hatchinput") || s.contains("input hatch") || s.contains("input bus")) return "pipe_in";
        if (s.contains("hatchoutput") || s.contains("output hatch") || s.contains("output bus")) return "pipe_out";
        if (s.contains("tank") || s.contains("tfft")) return "tank";
        if (s.contains("chest") || s.contains("buffer")) return "chest";
        if (s.contains("cokeoven") || s.contains("coke oven")) return "coke";
        if (s.contains("blastfurnace") || s.contains("blast furnace")) return "ebf";
        if (s.contains("diesel") || s.contains("combustion") || s.contains("semifluid") || s.contains("turbine")) return "diesel";
        if (s.contains("chemical")) return "chemical";
        if (s.contains("pump")) return "pump";
        if (s.contains("battery") || s.contains("transformer") || s.contains("supercapacitor")) return "battery";
        if (s.contains("steam") || s.contains("bronze")) return "steam";
        return "machine";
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

                if (gtCableClass != null && mte != null && gtCableClass.isInstance(mte) && cableMInsulated != null) {
                    boolean insulated = cableMInsulated.getBoolean(mte);
                    if (insulated) obj.addProperty("insulated", true);
                }
            }

            String color = null;
            if (pipeGetColorization != null) {
                byte dye = ((Number) pipeGetColorization.invoke(te)).byteValue();
                color = dyeColorHex(dye);
            }
            if (color == null) color = readMaterialHex(mte);
            if (color != null) obj.addProperty("color", color);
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

            int facing = gtGetFrontFacing != null ? parseFacing(gtGetFrontFacing.invoke(te)) : 3;
            boolean active = gtIsActive != null && Boolean.TRUE.equals(gtIsActive.invoke(te));

            JsonObject obj = new JsonObject();
            obj.addProperty("idx", localIdx);
            obj.addProperty("type", "gt_machine");
            obj.addProperty("tier", tier);
            obj.addProperty("facing", facing);
            if (active) obj.addProperty("active", true);
            obj.addProperty("overlay", classifyGtOverlay(clsName, localName));

            if (gtGetColorization != null) {
                byte dye = ((Number) gtGetColorization.invoke(te)).byteValue();
                String color = dyeColorHex(dye);
                if (color != null) obj.addProperty("color", color);
            }

            // Call GregTech's OWN BaseMetaTileEntity.getTexture(block, side) for all 6 faces!
            // Captures exact machine facing, active/glow overlays, covers, AND formed multiblock hatch casings!
            if (gtGetTexture != null && gtGetTexture.getDeclaringClass().isInstance(te)) {
                Block block = te.getBlockType();
                JsonArray sidesArr = new JsonArray();
                boolean anyResolved = false;
                for (int s = 0; s < 6; s++) {
                    JsonArray layerArr = new JsonArray();
                    try {
                        Object rawTex = gtGetTexture.invoke(te, block, ForgeDirection.getOrientation(s));
                        if (rawTex instanceof Object[]) {
                            List<String> layers = new ArrayList<String>(4);
                            for (Object t : (Object[]) rawTex) {
                                unwrapGtTexture(t, s, layers, 0);
                            }
                            for (String l : layers) {
                                layerArr.add(new JsonPrimitive(l));
                                anyResolved = true;
                            }
                        }
                    } catch (Throwable ignored) {}
                    sidesArr.add(layerArr);
                }
                if (anyResolved) {
                    obj.add("sides", sidesArr);
                }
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
}
