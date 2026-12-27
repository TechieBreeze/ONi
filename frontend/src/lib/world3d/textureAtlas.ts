import * as THREE from "three"
import { getBlockVisual } from "./blockPalette"

export interface AtlasBlockDef {
  all?: string
  top?: string
  bottom?: string
  side?: string
  front?: string
  north?: string
  south?: string
  east?: string
  west?: string
  tint?: string
  topTint?: string
  transparent?: boolean
  cutout?: boolean
  emissive?: boolean
  renderType?: number
  bounds?: [number, number, number, number, number, number]
}

export interface RemoteAtlasMap {
  version: number
  tileSize: number
  padding: number
  cellSize: number
  atlasWidth: number
  atlasHeight: number
  tileCount: number
  generatedAt?: string
  tiles: Record<string, [number, number]>
  blocks: Record<string, AtlasBlockDef>
}

export interface AtlasStatusInfo {
  loaded: boolean
  isRealAtlas: boolean
  tileCount: number
  blockCount: number
}

export interface FaceUV {
  u0: number
  v0: number // bottom
  u1: number
  v1: number // top
  tint: [number, number, number]
  /** Optional 90-degree CW UV rotation steps (0..3) for rotated barrels, logs, ExtendedFacing machines */
  rot?: 0 | 1 | 2 | 3
  /** Optional horizontal/vertical UV flips (for GT5u ExtendedFacing Flip) */
  flipU?: boolean
  flipV?: boolean
}

export type BlockShape =
  | "invisible"
  | "cube"
  | "slab_bottom"
  | "slab_top"
  | "stair"
  | "cross"
  | "berry_bush"
  | "torch"
  | "layer"
  | "vine"
  | "ladder"
  | "pipe"
  | "frame"
  | "fence"
  | "pane"
  | "chest"
  | "hopper"
  | "tank"
  | "trashcan"
  | "trophy"
  | "skull"
  | "faucet"
  | "jar"
  | "pedestal"
  | "aura_node"
  | "anvil"
  | "door"
  | "lever"
  | "sign_wall"
  | "sign_standing"
  | "table"
  | "casting_basin"
  | "cauldron"
  | "mana_pool"
  | "lantern"
  | "flower_pot"
  | "bed"
  | "drying_rack"
  | "pattern_chest"
  | "cactus"
  | "low_block"
  | "forestry_machine"
  | "launch_pad"
  | "nasa_workbench"
  | "custom_model"

export interface ResolvedBlockAppearance {
  /** 0:+Y(top), 1:-Y(bottom), 2:+X(east), 3:-X(west), 4:+Z(south), 5:-Z(north) */
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV]
  layer: "opaque" | "cutout" | "transparent"
  shape: BlockShape
  meta: number
  emissive: boolean
  /** True ONLY when block is a full opaque 1x1x1 cube for face culling & AO */
  occludes: boolean
  /** Optional exact client-dumped bounding box [minX, minY, minZ, maxX, maxY, maxZ] */
  customBounds?: [number, number, number, number, number, number]
}

const TILE_SIZE = 16
const PADDING = 1
const CELL_SIZE = TILE_SIZE + PADDING * 2 // 18

const PROCEDURAL_TILES = [
  "noise",      // 0 generic stone/block grain (tinted by block color)
  "grass_top",  // 1
  "grass_side", // 2
  "dirt",       // 3
  "stone",      // 4
  "cobble",     // 5
  "moon_rock",  // 6
  "ore",        // 7
  "wood_plank", // 8
  "log_side",   // 9
  "leaves",     // 10
  "casing",     // 11 GT metallic casing with riveted frame
  "coil",       // 12 GT heating coil stripes
  "machine",    // 13 GT machine hull + screen
  "ae2",        // 14 AE2 dark tech + purple grid
  "factory",    // 15 Chisel industrial tile
  "lab",        // 16 Chisel clean lab panel
  "glass",      // 17 glass frame + specular diagonal
  "water",      // 18 translucent water ripples
  "lava",       // 19 glowing lava crust
  "glow",       // 20 glowstone/lamp crystalline
  "bedrock",    // 21 dark speckled bedrock
  "netherrack", // 22 rough crimson stone
  "concrete",   // 23 smooth concrete grain
  "pipe_metal", // 24 metallic shaded pipe tube
  "pipe_open",  // 25 hollow dark pipe opening with metal rim
] as const

type ProcTileName = (typeof PROCEDURAL_TILES)[number]

function parseHexTint(hex?: string): [number, number, number] {
  if (!hex) return [1, 1, 1]
  const clean = hex.replace(/^#/, "")
  if (clean.length !== 6) return [1, 1, 1]
  const n = parseInt(clean, 16)
  if (!Number.isFinite(n)) return [1, 1, 1]
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function parseBlockMeta(blockId: string): { base: string; meta: number } {
  const first = blockId.indexOf(":")
  const last = blockId.lastIndexOf(":")
  if (last > first) {
    const m = Number(blockId.slice(last + 1))
    return { base: blockId.slice(0, last), meta: Number.isFinite(m) ? m : 0 }
  }
  return { base: blockId, meta: 0 }
}

/**
 * Classifies Minecraft 1.7.10 + GTNH 2.9.3 block IDs into accurate non-full 3D shapes
 * so plants, snow layers, slabs, stairs, torches, ivy/vines, pipes, fences, panes,
 * chests, and invisible technical blocks render cleanly instead of solid 1x1x1 cubes.
 */
export function classifyBlockShape(blockId: string): { shape: BlockShape; meta: number } {
  const { base, meta } = parseBlockMeta(blockId)
  const lower = base.toLowerCase()

  // 1. Invisible air / aura / gas / heat / multiblock dummy blocks (never render!)
  // NOTE: Thaumcraft:blockAiry:0 is Aura Node, :1 is Nitor, :5 is Energized Aura Node (all visible luminous orbs!),
  // while other metas (e.g. :3 arcane lamp invisible light) are invisible technical air blocks!
  if (
    lower === "minecraft:air" ||
    lower === "minecraft:barrier" ||
    (lower === "thaumcraft:blockairy" && meta !== 0 && meta !== 1 && meta !== 5) ||
    lower === "galacticraftcore:tile.dummyblock" ||
    lower === "galacticraftmars:tile.cryodummy" ||
    lower === "minecraft:tripwire" ||
    lower === "draconicevolution:placeditem" ||
    lower === "hardcoreenderexpansion:corrupted_energy_low" ||
    lower === "forgemultipart:block" ||
    lower.includes("breatheableair") ||
    lower.includes("brightair") ||
    lower === "railcraft:residual.heat" ||
    lower === "appliedenergistics2:tile.blockpaint" ||
    lower === "openblocks:imagination"
  ) {
    return { shape: "invisible", meta }
  }

  // 1a. Thaumcraft Aura Node (:0), Nitor (:1), and Energized Aura Node (:5) luminous magic orbs
  if (lower === "thaumcraft:blockairy" && (meta === 0 || meta === 1 || meta === 5)) {
    return { shape: "aura_node", meta }
  }
  if (lower === "minecraft:cactus") {
    return { shape: "cactus", meta }
  }

  // 1b. Non-full specialized 3D models (Forestry TESR, Launch Pad, NASA Workbench, Trash Can, Trophies, Skulls, Faucet, Jars, Pedestals, BiblioCraft, Thaumcraft, ThaumicTinkerer, Botania)
  if (lower === "forestry:factory") {
    return { shape: "forestry_machine", meta }
  }
  if (
    lower === "bibliocraft:biblioclipboard" ||
    lower === "thaumictinkerer:repairer" ||
    (lower === "thaumcraft:blockmetaldevice" && (meta === 1 || meta === 10)) ||
    (lower === "thaumcraft:blockstonedevice" && (meta === 3 || meta === 9 || meta === 11)) ||
    (lower === "thaumcraft:blocktable" && (meta === 0 || (meta >= 2 && meta <= 5) || meta === 15)) ||
    lower === "botania:pool" ||
    lower === "botania:spreader" ||
    lower === "botania:altar"
  ) {
    return { shape: "custom_model", meta }
  }
  // 2-block multiblock dummy halves whose primary block already renders the full 2-block .obj model!
  if (
    (lower === "thaumcraft:blockmetaldevice" && meta === 11) ||
    (lower === "thaumcraft:blockstonedevice" && meta === 4) ||
    (lower === "thaumcraft:blocktable" && meta >= 6 && meta <= 9)
  ) {
    return { shape: "invisible", meta }
  }
  if (
    lower === "galacticraftcore:tile.landingpad" ||
    lower === "galacticraftcore:tile.landingpadfull" ||
    lower === "galacticraftcore:tile.buggypad"
  ) {
    return { shape: "launch_pad", meta }
  }
  if (lower === "galacticraftcore:tile.rocketworkbench") {
    return { shape: "nasa_workbench", meta }
  }
  if (lower === "extrautilities:trashcan") {
    return { shape: "trashcan", meta }
  }
  if (
    lower === "amazingtrophies:trophy" ||
    lower === "twilightforest:tile.tftrophy" ||
    lower === "openblocks:trophy"
  ) {
    return { shape: "trophy", meta }
  }
  if (lower === "minecraft:skull" || lower === "enderio:blockendermanskull") {
    return { shape: "skull", meta }
  }
  if ((lower === "tconstruct:searedblock" || lower === "tconstruct:searedblocknether") && meta === 1) {
    return { shape: "faucet", meta }
  }
  if ((lower === "tconstruct:searedblock" || lower === "tconstruct:searedblocknether") && meta === 0) {
    return { shape: "table", meta }
  }
  if ((lower === "tconstruct:searedblock" || lower === "tconstruct:searedblocknether") && meta === 2) {
    return { shape: "casting_basin", meta }
  }
  if (lower === "tconstruct:toolstationblock" && meta === 5) {
    return { shape: "pattern_chest", meta }
  }
  if (
    lower === "tconstruct:craftingstation" ||
    lower === "tconstruct:toolforgeblock" ||
    (lower === "tconstruct:toolstationblock" && meta !== 5) ||
    lower === "thaumcraft:blocktable"
  ) {
    return { shape: "table", meta }
  }
  if (lower === "tconstruct:armor.dryingrack") {
    return { shape: "drying_rack", meta }
  }
  if (lower === "minecraft:lever") {
    return { shape: "lever", meta }
  }
  if (lower === "minecraft:wall_sign" || (lower.includes("wall_sign") && lower.startsWith("etfuturum:"))) {
    return { shape: "sign_wall", meta }
  }
  if (lower === "minecraft:standing_sign" || lower.startsWith("etfuturum:sign_")) {
    return { shape: "sign_standing", meta }
  }
  if (lower === "minecraft:cauldron" || (lower === "thaumcraft:blockmetaldevice" && meta === 0)) {
    return { shape: "cauldron", meta }
  }
  if (
    (lower === "thaumcraft:blockmetaldevice" && (meta === 2 || meta === 7 || meta === 8)) ||
    (lower === "thaumcraft:blockstonedevice" && meta === 2)
  ) {
    return { shape: "lantern", meta }
  }
  if (lower === "minecraft:flower_pot") {
    return { shape: "flower_pot", meta }
  }
  if (lower === "minecraft:bed" || lower.endsWith("_bed")) {
    return { shape: "bed", meta }
  }
  if (lower === "thaumcraft:blockjar" || lower === "magicbees:effectjar") {
    return { shape: "jar", meta }
  }
  if (lower === "thaumcraft:blockstonedevice" && meta === 1) {
    return { shape: "pedestal", meta }
  }

  // 2. Stairs (authentic 2-step L geometry oriented by meta)
  if (lower.includes("stairs")) {
    return { shape: "stair", meta }
  }

  // 3. Half slabs (skip double_* full blocks!)
  if ((lower.includes("slab") || lower.includes("half")) && !lower.includes("double")) {
    return { shape: (meta & 8) !== 0 ? "slab_top" : "slab_bottom", meta }
  }

  // 4b. Natura 3D leafy berry bushes (NOT flat X!)
  if (lower === "natura:berrybush" || lower === "natura:netherberrybush") {
    return { shape: "berry_bush", meta }
  }

  // 4. Crossed-X plants, tallgrass, flowers, crops, saplings, mushrooms, gardens
  if (
    lower === "minecraft:tallgrass" ||
    lower === "minecraft:yellow_flower" ||
    lower === "minecraft:red_flower" ||
    lower === "minecraft:double_plant" ||
    lower === "minecraft:deadbush" ||
    lower === "minecraft:sapling" ||
    lower === "minecraft:reeds" ||
    lower === "minecraft:wheat" ||
    lower === "minecraft:carrots" ||
    lower === "minecraft:potatoes" ||
    lower === "minecraft:nether_wart" ||
    lower === "minecraft:brown_mushroom" ||
    lower === "minecraft:red_mushroom" ||
    lower === "minecraft:web" ||
    lower === "biomesoplenty:foliage" ||
    lower === "biomesoplenty:flowers" ||
    lower === "biomesoplenty:flowers2" ||
    lower === "biomesoplenty:plants" ||
    lower === "biomesoplenty:saplings" ||
    lower === "biomesoplenty:mushrooms" ||
    lower === "thaumcraft:blockcustomplant" ||
    lower === "botania:flower" ||
    lower === "botania:shinyflower" ||
    lower === "botania:specialflower" ||
    lower === "etfuturum:lily_of_the_valley" ||
    lower === "etfuturum:amethyst_cluster_2" ||
    lower === "etfuturum:cave_vine" ||
    lower === "etfuturum:cave_vine_plant" ||
    lower === "fether:glow_flower" ||
    lower === "fether:nether_garden" ||
    lower === "natura:purpleglowshroom" ||
    lower === "minecraft:fire" ||
    lower === "cropsnh:cropsticks" ||
    lower.includes("garden") ||
    lower.includes("sapling") ||
    lower.includes("flower") ||
    lower.includes("lily") ||
    lower.includes("crop")
  ) {
    return { shape: "cross", meta }
  }

  // 5. Torches & candles
  if (
    lower === "minecraft:torch" ||
    lower === "minecraft:redstone_torch" ||
    lower === "minecraft:unlit_redstone_torch" ||
    lower === "thaumcraft:blockcandle" ||
    lower.includes("torch") ||
    lower.includes("candle")
  ) {
    return { shape: "torch", meta }
  }

  // 6. Wall-hugging vines & ivy (bitmask meta) vs Ladders (enum meta 2/3/4/5!)
  if (lower === "minecraft:ladder") {
    return { shape: "ladder", meta }
  }
  if (lower === "minecraft:vine" || lower === "biomesoplenty:ivy") {
    return { shape: "vine", meta }
  }

  // 7. Thin floor layers (snow_layer, carpet, rails, pressure plates, waterlily, trapdoor, OC keyboard)
  if (
    lower === "minecraft:snow_layer" ||
    lower === "minecraft:carpet" ||
    lower === "minecraft:waterlily" ||
    lower === "biomesoplenty:lilybop" ||
    lower === "minecraft:trapdoor" ||
    lower === "opencomputers:keyboard" ||
    lower === "etfuturum:glow_lichen" ||
    lower.includes("pressure_plate") ||
    lower.includes("_rail") ||
    lower === "minecraft:rail" ||
    lower === "minecraft:redstone_wire"
  ) {
    return { shape: "layer", meta }
  }

  // 8. GT Metal Frame Boxes (hollow 12-edge frame)
  if (lower === "gregtech:gt.blockframes") {
    return { shape: "frame", meta }
  }

  // 8b. Pipes, cables, wires, conduits (GT blockmachines meta 2..6 are GT pipes/wires/frames!)
  if (
    lower === "enderio:blockconduitbundle" ||
    lower === "galacticraftcore:tile.oxygenpipe" ||
    lower === "ic2:blockminingpipe" ||
    lower === "thaumcraft:blocktube" ||
    lower === "logisticspipes:logisticspipeblock" ||
    lower === "appliedenergistics2:tile.blockcablebus" ||
    lower.includes("conduit") ||
    lower.includes("pipe") ||
    lower.includes("cable") ||
    (lower === "gregtech:gt.blockmachines" && meta >= 2 && meta <= 6)
  ) {
    return { shape: "pipe", meta }
  }

  // 9. Fences & cobblestone walls
  if (lower.includes("fence") || lower.includes("cobblestone_wall")) {
    return { shape: "fence", meta }
  }

  // 10. Glass panes, iron bars, doors, anvils
  if (lower === "minecraft:anvil") {
    return { shape: "anvil", meta }
  }
  if (lower === "ic2:blockdooralloy" || lower === "malisisdoors:null" || lower.includes("_door")) {
    return { shape: "door", meta }
  }
  if (lower.includes("pane") || lower === "minecraft:iron_bars") {
    return { shape: "pane", meta }
  }

  // 11. Chests (inset box with facing latch), Hoppers (3-part directional funnel), & Non-full Tanks
  if (lower === "minecraft:hopper") {
    return { shape: "hopper", meta }
  }
  if (lower === "buildcraft|factory:tankblock") {
    return { shape: "tank", meta }
  }
  if (lower.includes("chest") && !lower.includes("chestnut")) {
    return { shape: "chest", meta }
  }

  // 12. Slightly recessed blocks (farmland, grass_path, enchanting_table)
  if (
    lower === "minecraft:farmland" ||
    lower === "etfuturum:grass_path" ||
    lower === "minecraft:enchanting_table"
  ) {
    return { shape: "low_block", meta }
  }

  return { shape: "cube", meta }
}

function hash2d(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function drawProceduralTile(ctx: CanvasRenderingContext2D, name: ProcTileName, ox: number, oy: number) {
  const img = ctx.createImageData(TILE_SIZE, TILE_SIZE)
  const d = img.data

  const setPx = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    const i = (y * TILE_SIZE + x) * 4
    d[i] = Math.max(0, Math.min(255, Math.round(r)))
    d[i + 1] = Math.max(0, Math.min(255, Math.round(g)))
    d[i + 2] = Math.max(0, Math.min(255, Math.round(b)))
    d[i + 3] = Math.max(0, Math.min(255, Math.round(a)))
  }

  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const n = hash2d(x, y, name.length * 31)
      const n2 = hash2d(x >> 1, y >> 1, 97)
      const border = x === 0 || x === 15 || y === 0 || y === 15
      const innerBorder = x === 1 || x === 14 || y === 1 || y === 14

      if (name === "noise") {
        const v = 212 + (n - 0.5) * 42 + (border ? -10 : 0)
        setPx(x, y, v, v, v)
      } else if (name === "grass_top") {
        const g = 148 + (n - 0.5) * 44
        setPx(x, y, g * 0.58, g, g * 0.44)
      } else if (name === "grass_side") {
        const grassDepth = 3 + Math.floor(hash2d(x, 0, 17) * 3)
        if (y < grassDepth) {
          const g = 146 + (n - 0.5) * 38
          setPx(x, y, g * 0.56, g, g * 0.42)
        } else {
          const v = 115 + (n - 0.5) * 40
          setPx(x, y, v * 1.05, v * 0.74, v * 0.5)
        }
      } else if (name === "dirt") {
        const v = 118 + (n - 0.5) * 46
        const pebble = n > 0.9 ? 25 : 0
        setPx(x, y, v * 1.05 + pebble, v * 0.74 + pebble, v * 0.5 + pebble)
      } else if (name === "stone") {
        const streak = hash2d(x >> 1, y, 41)
        const v = 128 + (n - 0.5) * 26 + (streak - 0.5) * 22
        setPx(x, y, v, v, v + 2)
      } else if (name === "cobble") {
        const mortar = (y % 4 === 0) || ((x + (y >> 2) * 3) % 5 === 0)
        const v = mortar ? 86 + n * 16 : 126 + (n2 - 0.5) * 38 + (n - 0.5) * 18
        setPx(x, y, v, v, v + 2)
      } else if (name === "moon_rock") {
        const crater = Math.hypot(x - 5.5, y - 6.5) < 2.6 || Math.hypot(x - 11.5, y - 11.5) < 2.1
        const v = (crater ? 105 : 138) + (n - 0.5) * 30
        setPx(x, y, v, v + 2, v + 8)
      } else if (name === "ore") {
        const vein = n > 0.82 && x > 1 && x < 14 && y > 1 && y < 14
        if (vein) setPx(x, y, 225, 200, 145)
        else {
          const v = 124 + (n - 0.5) * 28
          setPx(x, y, v, v, v + 3)
        }
      } else if (name === "wood_plank") {
        const seam = y % 4 === 0 || (x === ((y >> 2) * 5 + 4) % 16)
        const grain = (hash2d(x >> 2, y, 13) - 0.5) * 24
        const base = seam ? 115 : 164 + grain + (n - 0.5) * 14
        setPx(x, y, base, base * 0.78, base * 0.48)
      } else if (name === "log_side") {
        const bark = (hash2d(x, y >> 1, 29) - 0.5) * 36
        const v = 104 + bark + (n - 0.5) * 14
        setPx(x, y, v, v * 0.76, v * 0.48)
      } else if (name === "leaves") {
        if (n < 0.22) setPx(x, y, 0, 0, 0, 0)
        else {
          const g = 122 + (n - 0.5) * 52
          setPx(x, y, g * 0.52, g, g * 0.44, 255)
        }
      } else if (name === "casing") {
        const rivet = (x === 2 || x === 13) && (y === 2 || y === 13)
        const v = border ? 135 : innerBorder ? 205 : rivet ? 118 : 196 + (n - 0.5) * 18
        setPx(x, y, v, v, v + 4)
      } else if (name === "coil") {
        const band = y % 4 === 1 || y % 4 === 2
        if (band) {
          const glow = 215 + (n - 0.5) * 30
          setPx(x, y, glow, glow * 0.56, glow * 0.2)
        } else {
          const v = 72 + (n - 0.5) * 22
          setPx(x, y, v, v * 0.9, v * 0.85)
        }
      } else if (name === "machine") {
        const screen = x >= 4 && x <= 11 && y >= 4 && y <= 9
        if (screen) setPx(x, y, 56, 178, 224)
        else {
          const v = border ? 115 : innerBorder ? 185 : 162 + (n - 0.5) * 18
          setPx(x, y, v, v + 4, v + 10)
        }
      } else if (name === "ae2") {
        const circuit = (x === 4 || x === 11 || y === 4 || y === 11) && x >= 2 && x <= 13 && y >= 2 && y <= 13
        if (circuit) setPx(x, y, 168, 95, 255)
        else {
          const v = border ? 48 : 66 + (n - 0.5) * 18
          setPx(x, y, v, v + 3, v + 12)
        }
      } else if (name === "factory") {
        const hazard = border && ((x + y) % 4 < 2)
        if (hazard) setPx(x, y, 175, 138, 42)
        else {
          const grid = x === 7 || x === 8 || y === 7 || y === 8
          const v = grid ? 62 : 96 + (n - 0.5) * 20
          setPx(x, y, v, v + 4, v + 8)
        }
      } else if (name === "lab") {
        const seam = x === 0 || y === 0 || x === 8 || y === 8
        const v = seam ? 168 : 224 + (n - 0.5) * 12
        setPx(x, y, v - 4, v, v + 6)
      } else if (name === "glass") {
        const sheen = (x + y === 6 || x + y === 7) && x >= 2 && x <= 5
        if (border) setPx(x, y, 195, 232, 245, 210)
        else if (sheen) setPx(x, y, 235, 250, 255, 175)
        else setPx(x, y, 160, 215, 240, 68)
      } else if (name === "water") {
        const wave = Math.sin((x + y * 2) * 0.7) * 16
        setPx(x, y, 52 + wave * 0.4, 128 + wave * 0.7, 224 + wave, 182)
      } else if (name === "lava") {
        const hot = n2 > 0.45
        if (hot) setPx(x, y, 252, 164 + n * 55, 36)
        else setPx(x, y, 212 + n * 28, 72 + n * 30, 18)
      } else if (name === "glow") {
        const bright = n > 0.35
        setPx(x, y, bright ? 250 : 190, bright ? 225 : 152, bright ? 150 : 88)
      } else if (name === "bedrock") {
        const v = 32 + (n2 > 0.5 ? 42 : 0) + (n - 0.5) * 28
        setPx(x, y, v, v, v + 4)
      } else if (name === "netherrack") {
        const v = 108 + (n - 0.5) * 44
        setPx(x, y, v * 1.18, v * 0.48, v * 0.46)
      } else if (name === "concrete") {
        const v = 216 + (n - 0.5) * 16
        setPx(x, y, v, v, v)
      } else if (name === "pipe_metal") {
        // Clean metallic brushed pipe tile (bright interior + subtle outer rivet bevel)
        const bevel = border ? -26 : innerBorder ? 14 : 0
        const highlight = (x === 4 || x === 5 || y === 4 || y === 5) ? 14 : 0
        const v = 212 + bevel + highlight + (n - 0.5) * 14
        setPx(x, y, v, v, v + 3)
      } else if (name === "pipe_open") {
        const isHollow = x >= 4 && x <= 11 && y >= 4 && y <= 11
        const isInnerRim = (x === 3 || x === 12 || y === 3 || y === 12) && x >= 3 && x <= 12 && y >= 3 && y <= 12
        if (isHollow) {
          const v = 42 + (n - 0.5) * 12
          setPx(x, y, v, v, v + 4)
        } else if (isInnerRim) {
          const v = 148 + (n - 0.5) * 14
          setPx(x, y, v, v, v + 4)
        } else {
          const v = (border ? 178 : 222) + (n - 0.5) * 14
          setPx(x, y, v, v, v + 4)
        }
      }
    }
  }

  ctx.putImageData(img, ox, oy)

  // Extrude 1px padding border on all 4 sides + corners
  ctx.drawImage(ctx.canvas, ox, oy, TILE_SIZE, 1, ox, oy - 1, TILE_SIZE, 1)
  ctx.drawImage(ctx.canvas, ox, oy + TILE_SIZE - 1, TILE_SIZE, 1, ox, oy + TILE_SIZE, TILE_SIZE, 1)
  ctx.drawImage(ctx.canvas, ox, oy, 1, TILE_SIZE, ox - 1, oy, 1, TILE_SIZE)
  ctx.drawImage(ctx.canvas, ox + TILE_SIZE - 1, oy, 1, TILE_SIZE, ox + TILE_SIZE, oy, 1, TILE_SIZE)
  ctx.drawImage(ctx.canvas, ox, oy, 1, 1, ox - 1, oy - 1, 1, 1)
  ctx.drawImage(ctx.canvas, ox + TILE_SIZE - 1, oy, 1, 1, ox + TILE_SIZE, oy - 1, 1, 1)
  ctx.drawImage(ctx.canvas, ox, oy + TILE_SIZE - 1, 1, 1, ox - 1, oy + TILE_SIZE, 1, 1)
  ctx.drawImage(ctx.canvas, ox + TILE_SIZE - 1, oy + TILE_SIZE - 1, 1, 1, ox + TILE_SIZE, oy + TILE_SIZE, 1, 1)
}

export class TextureAtlasManager {
  public texture: THREE.CanvasTexture
  public status: AtlasStatusInfo = {
    loaded: true,
    isRealAtlas: false,
    tileCount: PROCEDURAL_TILES.length,
    blockCount: 0,
  }

  private canvas: HTMLCanvasElement
  private atlasWidth = 0
  private atlasHeight = 0

  private remoteMap: RemoteAtlasMap | null = null
  private remoteTileCoords = new Map<string, [number, number]>()
  private remoteExactDomainIndex = new Map<string, Map<string, string>>()
  private procTileCoords = new Map<ProcTileName, [number, number]>()
  private procRowOffsetY = 0
  private resolvedCache = new Map<string, ResolvedBlockAppearance | null>()

  constructor() {
    this.canvas = document.createElement("canvas")
    this.buildProceduralOnlyAtlas()
    this.texture = this.makeTexture(this.canvas)
  }

  private makeTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas)
    tex.magFilter = THREE.NearestFilter
    tex.minFilter = THREE.NearestFilter
    tex.generateMipmaps = false
    tex.wrapS = THREE.ClampToEdgeWrapping
    tex.wrapT = THREE.ClampToEdgeWrapping
    tex.colorSpace = THREE.SRGBColorSpace
    tex.needsUpdate = true
    return tex
  }

  private buildProceduralOnlyAtlas() {
    const cols = 8
    const rows = Math.ceil(PROCEDURAL_TILES.length / cols)
    this.atlasWidth = cols * CELL_SIZE
    this.atlasHeight = rows * CELL_SIZE
    this.canvas.width = this.atlasWidth
    this.canvas.height = this.atlasHeight
    this.procRowOffsetY = 0
    this.procTileCoords.clear()

    const ctx = this.canvas.getContext("2d")!
    ctx.clearRect(0, 0, this.atlasWidth, this.atlasHeight)
    for (let i = 0; i < PROCEDURAL_TILES.length; i++) {
      const col = i % cols
      const row = Math.floor(i / cols)
      const ox = col * CELL_SIZE + PADDING
      const oy = row * CELL_SIZE + PADDING
      drawProceduralTile(ctx, PROCEDURAL_TILES[i], ox, oy)
      this.procTileCoords.set(PROCEDURAL_TILES[i], [ox, oy])
    }
    this.resolvedCache.clear()
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas
  }

  /**
   * Returns pixel rect `(x, y, w, h)` in `this.canvas` for a block's representative front/side face
   * (used to draw real block icons on StorageDrawers front faces!).
   */
  public getBlockFacePixelRect(blockId: string, faceIdx = 4): { x: number; y: number; w: number; h: number; tint: [number, number, number] } | null {
    const app = this.resolveBlock(blockId)
    if (!app) return null
    const uv = app.faces[faceIdx] || app.faces[4] || app.faces[0]
    if (!uv || this.atlasWidth <= 0 || this.atlasHeight <= 0) return null
    const x = Math.round(uv.u0 * this.atlasWidth)
    const y = Math.round((1 - uv.v1) * this.atlasHeight)
    const w = Math.max(1, Math.round((uv.u1 - uv.u0) * this.atlasWidth))
    const h = Math.max(1, Math.round((uv.v1 - uv.v0) * this.atlasHeight))
    return { x, y, w, h, tint: uv.tint }
  }

  public getTilePixelRect(tileKey: string): { x: number; y: number; w: number; h: number } | null {
    const c = this.remoteTileCoords.get(tileKey.toLowerCase())
    if (!c) return null
    return { x: c[0], y: c[1], w: TILE_SIZE, h: TILE_SIZE }
  }

  public async loadRemoteAtlas(httpBase: string): Promise<boolean> {
    try {
      const mapRes = await fetch(`${httpBase}/api/world/atlas-map.json`, { cache: "no-cache" })
      if (!mapRes.ok) return false
      const mapData = (await mapRes.json()) as RemoteAtlasMap
      if (!mapData || !mapData.tiles || !mapData.atlasWidth || !mapData.atlasHeight) return false

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.crossOrigin = "anonymous"
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error("Failed to load atlas.png"))
        el.src = `${httpBase}/api/world/atlas.png?v=${encodeURIComponent(mapData.generatedAt || String(Date.now()))}`
      })

      const cellSize = mapData.cellSize || CELL_SIZE
      const pad = mapData.padding ?? PADDING
      const procCols = Math.max(8, Math.floor(mapData.atlasWidth / CELL_SIZE))
      const procRows = Math.ceil(PROCEDURAL_TILES.length / procCols)
      const extraH = procRows * CELL_SIZE

      this.atlasWidth = Math.max(mapData.atlasWidth, procCols * CELL_SIZE)
      this.atlasHeight = mapData.atlasHeight + extraH
      this.procRowOffsetY = mapData.atlasHeight

      this.canvas.width = this.atlasWidth
      this.canvas.height = this.atlasHeight
      const ctx = this.canvas.getContext("2d")!
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(0, 0, this.atlasWidth, this.atlasHeight)
      ctx.drawImage(img, 0, 0)

      this.procTileCoords.clear()
      for (let i = 0; i < PROCEDURAL_TILES.length; i++) {
        const col = i % procCols
        const row = Math.floor(i / procCols)
        const ox = col * CELL_SIZE + PADDING
        const oy = this.procRowOffsetY + row * CELL_SIZE + PADDING
        drawProceduralTile(ctx, PROCEDURAL_TILES[i], ox, oy)
        this.procTileCoords.set(PROCEDURAL_TILES[i], [ox, oy])
      }

      this.remoteMap = mapData
      this.remoteTileCoords.clear()
      this.remoteExactDomainIndex.clear()
      for (const [key, [col, row]] of Object.entries(mapData.tiles)) {
        const pxX = col * cellSize + pad
        const pxY = row * cellSize + pad
        this.remoteTileCoords.set(key, [pxX, pxY])

        const colon = key.indexOf(":")
        if (colon > 0) {
          const dom = key.slice(0, colon)
          const rel = key.slice(colon + 1)
          const base = rel.includes("/") ? rel.slice(rel.lastIndexOf("/") + 1) : rel
          const cleanBase = base.replace(/[^a-z0-9]/gi, "").toLowerCase()
          let map = this.remoteExactDomainIndex.get(dom)
          if (!map) {
            map = new Map()
            this.remoteExactDomainIndex.set(dom, map)
          }
          if (!map.has(cleanBase)) map.set(cleanBase, key)
        }
      }

      this.resolvedCache.clear()
      this.texture.dispose()
      this.texture = this.makeTexture(this.canvas)

      this.status = {
        loaded: true,
        isRealAtlas: true,
        tileCount: mapData.tileCount || Object.keys(mapData.tiles).length,
        blockCount: Object.keys(mapData.blocks || {}).length,
      }
      return true
    } catch {
      return false
    }
  }

  private rectToUv(pxX: number, pxY: number, tint: [number, number, number]): FaceUV {
    const eps = 0.04
    const u0 = (pxX + eps) / this.atlasWidth
    const u1 = (pxX + TILE_SIZE - eps) / this.atlasWidth
    const v1 = 1 - (pxY + eps) / this.atlasHeight
    const v0 = 1 - (pxY + TILE_SIZE - eps) / this.atlasHeight
    return { u0, v0, u1, v1, tint }
  }

  private procUv(tile: ProcTileName, tint: [number, number, number] = [1, 1, 1]): FaceUV {
    const coord = this.procTileCoords.get(tile) || this.procTileCoords.get("noise")!
    return this.rectToUv(coord[0], coord[1], tint)
  }

  /**
   * Resolves a single GT5u texture layer string emitted by TileVisualInspector:
   * - "i:<domain>:<path>[#<rrggbb>][!]" (icon directly in atlas)
   * - "b:<modid:block:meta>[@side][#<rrggbb>]" (copied multiblock casing block!)
   */
  public resolveGtLayer(spec: string, faceIdx: number): { uv: FaceUV; glow: boolean; extFacing: boolean } | null {
    if (!spec || spec.length < 3) return null
    let raw = spec
    let extFacing = false
    let glow = false
    if (raw.endsWith("^")) {
      extFacing = true
      raw = raw.slice(0, -1)
    }
    if (raw.endsWith("!")) {
      glow = true
      raw = raw.slice(0, -1)
    }

    let tintHex: string | undefined
    const hashIdx = raw.lastIndexOf("#")
    if (hashIdx > 1 && raw.length - hashIdx === 7) {
      tintHex = raw.slice(hashIdx)
      raw = raw.slice(0, hashIdx)
    }
    const tint = parseHexTint(tintHex)

    if (raw.startsWith("i:")) {
      const iconKey = raw.slice(2).toLowerCase()
      const coord = this.remoteTileCoords.get(iconKey)
      if (coord) {
        return { uv: this.rectToUv(coord[0], coord[1], tint), glow, extFacing }
      }
      // Try stripping _glow fallback if glow texture wasn't packed separately
      if (iconKey.endsWith("_glow")) {
        const baseCoord = this.remoteTileCoords.get(iconKey.slice(0, -5))
        if (baseCoord) return { uv: this.rectToUv(baseCoord[0], baseCoord[1], tint), glow: true, extFacing }
      }
      // CropsNH smart stage & cross-mod crop sprite fallback (3-stage crops, StoneLilies, Vanilla & Natura crops!)
      const cropMatch = iconKey.match(/^cropsnh:crops\/([a-z0-9_]+)\/(\d+)$/)
      if (cropMatch) {
        const cName = cropMatch[1]
        const stage = Number(cropMatch[2])
        const tryKeys: string[] = []
        // 1. StoneLilies live under cropsnh:crops/stonelilies/<stone>/<stage>
        if (cName.endsWith("lily")) {
          const stone = cName.slice(0, -4)
          for (let s = stage; s >= 1; s--) tryKeys.push(`cropsnh:crops/stonelilies/${stone}/${s}`)
        }
        // 2. Vanilla & Natura crop aliases
        if (cName === "cotton") tryKeys.push(`natura:cotton_${Math.min(5, stage + 1)}`, "natura:cotton_5")
        else if (cName === "barley") tryKeys.push(`natura:barley_${Math.min(4, stage)}`, "natura:barley_4")
        else if (cName === "wheat") tryKeys.push(`minecraft:wheat_stage_${Math.min(7, stage * 2 - 1)}`, "minecraft:wheat_stage_7")
        else if (cName === "potato") tryKeys.push(`minecraft:potatoes_stage_${Math.min(3, stage - 1)}`, "minecraft:potatoes_stage_3")
        else if (cName === "carrot") tryKeys.push(`minecraft:carrots_stage_${Math.min(3, stage - 1)}`, "minecraft:carrots_stage_3")
        else if (cName === "netherwart") tryKeys.push(`minecraft:nether_wart_stage_${Math.min(2, stage - 1)}`, "minecraft:nether_wart_stage_2")
        else if (cName === "reed" || cName === "sugarcane") tryKeys.push("minecraft:reeds")
        // 3. Lower-stage fallback (many CropsNH crops like saltyRoot, papyrus, bonsaiSpruce have 3 stages instead of 4!)
        for (let s = stage - 1; s >= 1; s--) tryKeys.push(`cropsnh:crops/${cName}/${s}`)
        for (const k of tryKeys) {
          const c = this.remoteTileCoords.get(k)
          if (c) return { uv: this.rectToUv(c[0], c[1], tint), glow, extFacing }
        }
      }
      return null
    }

    if (raw.startsWith("b:")) {
      let blockSpec = raw.slice(2)
      let useFace = faceIdx
      const atIdx = blockSpec.lastIndexOf("@")
      if (atIdx > 0) {
        const fd = Number(blockSpec.slice(atIdx + 1))
        blockSpec = blockSpec.slice(0, atIdx)
        // Map ForgeDirection (0=-Y,1=+Y,2=-Z,3=+Z,4=-X,5=+X) -> FACES index
        const map = [1, 0, 5, 4, 3, 2]
        if (fd >= 0 && fd < 6) useFace = map[fd]
      }
      const app = this.resolveBlock(blockSpec)
      if (!app) return null
      const fuv = app.faces[useFace] || app.faces[4]
      if (!tintHex) return { uv: fuv, glow: glow || app.emissive, extFacing }
      return {
        uv: {
          ...fuv,
          tint: [fuv.tint[0] * tint[0], fuv.tint[1] * tint[1], fuv.tint[2] * tint[2]],
        },
        glow: glow || app.emissive,
        extFacing,
      }
    }

    return null
  }
  /**
   * Returns real GT5u Frame Box cutout texture (`gregtech:materialicons/none/framegt`) tinted by material hex.
   */
  public getGtFrameUv(hex?: string): FaceUV {
    const tint = parseHexTint(hex || "#94a3b8")
    const coord = this.remoteTileCoords.get("gregtech:materialicons/none/framegt")
    if (coord) return this.rectToUv(coord[0], coord[1], tint)
    return this.procUv("pipe_metal", tint)
  }

  /**
   * Returns true if this block supports real Connected Textures (CTM):
   * - EnderIO Reservoir (real reservoirMb* connected textures)
   * - Minecraft Glass & Stained Glass (real Angelica CTM glass)
   * - GT5u Heating Coils gt.blockcasings5:0..13 (real GT5u CTM coils)
   * - Forestry Alveary (real alveary.left / alveary.plain / alveary.right / alveary.entrance side panels)
   */
  public hasCtm(blockId: string): boolean {
    const { base, meta } = parseBlockMeta(blockId)
    const lower = base.toLowerCase()
    return (
      lower === "enderio:blockreservoir" ||
      lower === "minecraft:glass" ||
      lower === "minecraft:stained_glass" ||
      lower === "gregtech:gt.blockcasings5" ||
      (lower === "forestry:alveary" && meta === 0)
    )
  }

  /**
   * Resolves a real Connected Texture (CTM) tile UV given the 4 co-planar neighbors
   * `(up, right, down, left)` in face UV space (plus `faceIdx` for side-specific CTM like Alveary).
   */
  public getConnectedFaceUv(
    blockId: string,
    up: boolean,
    right: boolean,
    down: boolean,
    left: boolean,
    faceIdx = 4
  ): FaceUV | null {
    const { base, meta } = parseBlockMeta(blockId)
    const lower = base.toLowerCase()

    // Forestry 3x3x3 Alveary real side panels: ONLY the top layer (!up && down) gets the curved
    // honeycomb entrance band (left / entrance / right); lower layers MUST stay alveary.plain!
    if (lower === "forestry:alveary" && meta === 0) {
      if (faceIdx === 0 || faceIdx === 1) return null
      let key = "forestry:apiculture/alveary.plain"
      if (!up && down) {
        if (left && right) key = "forestry:apiculture/alveary.entrance"
        else if (!left && right) key = "forestry:apiculture/alveary.left"
        else if (left && !right) key = "forestry:apiculture/alveary.right"
      }
      const c = this.remoteTileCoords.get(key)
      return c ? this.rectToUv(c[0], c[1], [1, 1, 1]) : null
    }

    if (lower === "enderio:blockreservoir") {
      let key = "enderio:reservoir"
      if (right && down && !up && !left) key = "enderio:reservoirmbtl"
      else if (left && down && !up && !right) key = "enderio:reservoirmbtr"
      else if (right && up && !down && !left) key = "enderio:reservoirmbbl"
      else if (left && up && !down && !right) key = "enderio:reservoirmbbr"
      else if (!up && down && left && right) key = "enderio:reservoirmbt"
      else if (up && !down && left && right) key = "enderio:reservoirmbb"
      else if (up && down && !left && right) key = "enderio:reservoirmbl"
      else if (up && down && left && !right) key = "enderio:reservoirmbr"
      else if (right && !left && !up && !down) key = "enderio:reservoirmbl"
      else if (left && !right && !up && !down) key = "enderio:reservoirmbr"
      else if (down && !up && !left && !right) key = "enderio:reservoirmbt"
      else if (up && !down && !left && !right) key = "enderio:reservoirmbb"
      const c = this.remoteTileCoords.get(key)
      return c ? this.rectToUv(c[0], c[1], [1, 1, 1]) : null
    }

    const mask = (up ? 1 : 0) | (right ? 2 : 0) | (down ? 4 : 0) | (left ? 8 : 0)

    if (lower === "minecraft:glass") {
      const c = this.remoteTileCoords.get(`ctm:minecraft:glass:${mask}`)
      return c ? this.rectToUv(c[0], c[1], [1, 1, 1]) : null
    }

    if (lower === "minecraft:stained_glass") {
      const glassColors = [
        "white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray",
        "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black",
      ]
      const cname = glassColors[meta & 15] || "white"
      const c = this.remoteTileCoords.get(`ctm:minecraft:stained_glass/glass_${cname}:${mask}`)
      return c ? this.rectToUv(c[0], c[1], [1, 1, 1]) : null
    }

    if (lower === "gregtech:gt.blockcasings5") {
      const c = this.remoteTileCoords.get(`ctm:gregtech:coil_${meta}:${mask}`)
      return c ? this.rectToUv(c[0], c[1], [1, 1, 1]) : null
    }

    return null
  }

  /**
   * Returns seamless left/right half 6-face UVs for a Vanilla Double Chest (normal or trapped).
   * facing: 2=North(-Z), 3=South(+Z), 4=West(-X), 5=East(+X); isRightHalf is from viewer looking at chest front.
   */
  public getDoubleChestHalfFaces(
    kind: "normal" | "trapped",
    isRightHalf: boolean,
    facing: number
  ): [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV] | null {
    const suf = isRightHalf ? "r" : "l"
    const oppSuf = isRightHalf ? "l" : "r"
    const topC = this.remoteTileCoords.get(`minecraft:chest_${kind}_dbl_top_${suf}`)
    const frontC = this.remoteTileCoords.get(`minecraft:chest_${kind}_dbl_front_${suf}`)
    const backC = this.remoteTileCoords.get(`minecraft:chest_${kind}_dbl_back_${oppSuf}`)
    const sideC = this.remoteTileCoords.get(`minecraft:chest_${kind}_side`)
    if (!topC || !frontC || !backC || !sideC) return null
    const topUv = this.rectToUv(topC[0], topC[1], [1, 1, 1])
    const frontUv = this.rectToUv(frontC[0], frontC[1], [1, 1, 1])
    const backUv = this.rectToUv(backC[0], backC[1], [1, 1, 1])
    const sideUv = this.rectToUv(sideC[0], sideC[1], [1, 1, 1])
    // FACES order: [0:+Y, 1:-Y, 2:+X, 3:-X, 4:+Z, 5:-Z]
    if (facing === 2) {
      return [{ ...topUv, rot: 2 }, { ...topUv, rot: 2 }, sideUv, sideUv, backUv, frontUv]
    }
    if (facing === 4) {
      return [{ ...topUv, rot: 1 }, { ...topUv, rot: 1 }, backUv, frontUv, sideUv, sideUv]
    }
    if (facing === 5) {
      return [{ ...topUv, rot: 3 }, { ...topUv, rot: 3 }, frontUv, backUv, sideUv, sideUv]
    }
    // facing === 3 (+Z south)
    return [topUv, topUv, sideUv, sideUv, frontUv, backUv]
  }

  /**
   * Returns real Minecraft Hopper interior texture (`minecraft:hopper_inside`) for recessed basin floor.
   */
  public getHopperInsideUv(): FaceUV {
    const c = this.remoteTileCoords.get("minecraft:hopper_inside") || this.remoteTileCoords.get("minecraft:hopper_outside")
    return c ? this.rectToUv(c[0], c[1], [0.85, 0.85, 0.88]) : this.procUv("pipe_metal", [0.35, 0.36, 0.4])
  }

  /**
   * Returns real BuildCraft stacked tank side UV (`buildcraftfactory:tankblock/side_stacked`).
   */
  public getBuildCraftStackedTankSideUv(): FaceUV | null {
    const c = this.remoteTileCoords.get("buildcraftfactory:tankblock/side_stacked")
    return c ? this.rectToUv(c[0], c[1], [1, 1, 1]) : null
  }

  /**
   * Returns real GT5u pipe/wire/cable or LogisticsPipes/OC Cable side texture UV!
   * Note: LogisticsPipes `new_texture/*.png` are 18x18 overlay masks; the actual complete 16x16
   * rendered textures live under `logisticspipes:pipes/overlay_gen/<subpath>/powered-pipe`!
   * Note: GT5u `insulation_full` is a grayscale mask modulated by `Dyes.CABLE_INSULATION` (#3c4048 dark rubber)
   * or the spray-paint dye color — NEVER white [1,1,1]!
   */
  public getGtPipeSideUv(
    hex?: string,
    pipeKind?: string,
    insulated = false,
    sprayColor?: string,
    pipeTex?: string
  ): FaceUV {
    if (pipeTex) {
      // Automatically map `i:logisticspipes:pipes/new_texture/<subpath>` -> real pre-rendered `overlay_gen/<subpath>/powered-pipe`!
      const lpMatch = pipeTex.toLowerCase().match(/^i:logisticspipes:pipes\/new_texture\/(.+)$/)
      if (lpMatch) {
        const sub = lpMatch[1]
        const genCoord =
          this.remoteTileCoords.get(`logisticspipes:pipes/overlay_gen/${sub}/powered-pipe`) ||
          this.remoteTileCoords.get(`logisticspipes:pipes/overlay_gen/${sub}/un-powered-pipe`) ||
          this.remoteTileCoords.get(`logisticspipes:pipes/overlay_gen/${sub}/un-overlayed`)
        if (genCoord) return this.rectToUv(genCoord[0], genCoord[1], [1, 1, 1])
      }
      const resolved = this.resolveGtLayer(pipeTex, 4)
      if (resolved) return resolved.uv
    }
    if (pipeKind === "logistics") {
      const lpCoord =
        this.remoteTileCoords.get("logisticspipes:pipes/overlay_gen/basic/powered-pipe") ||
        this.remoteTileCoords.get("logisticspipes:pipes/overlay_gen/basic/un-overlayed")
      if (lpCoord) return this.rectToUv(lpCoord[0], lpCoord[1], [1, 1, 1])
    }
    if (pipeKind === "oc_cable") {
      const ocCoord = this.remoteTileCoords.get("opencomputers:cablepart") || this.remoteTileCoords.get("opencomputers:cablecap")
      if (ocCoord) return this.rectToUv(ocCoord[0], ocCoord[1], [1, 1, 1])
    }
    if (insulated) {
      const rubberTint = parseHexTint(sprayColor || "#3c4048")
      const insCoord = this.remoteTileCoords.get("gregtech:iconsets/insulation_full")
      if (insCoord) return this.rectToUv(insCoord[0], insCoord[1], rubberTint)
      return this.procUv("pipe_metal", rubberTint)
    }
    const tint = parseHexTint(sprayColor || hex || "#b4bcc8")
    if (pipeKind === "cable") {
      const wireCoord = this.remoteTileCoords.get("gregtech:materialicons/none/wire")
      if (wireCoord) return this.rectToUv(wireCoord[0], wireCoord[1], tint)
    }
    const pipeCoord = this.remoteTileCoords.get("gregtech:materialicons/none/pipeside")
    if (pipeCoord) return this.rectToUv(pipeCoord[0], pipeCoord[1], tint)
    return this.procUv("pipe_metal", tint)
  }

  /**
   * Returns conductor metal core UV for open ends of GT5u insulated cables.
   */
  public getGtCableEndUv(conductorHex?: string): FaceUV {
    const tint = parseHexTint(conductorHex || "#b4bcc8")
    const wireCoord = this.remoteTileCoords.get("gregtech:materialicons/none/wire")
    if (wireCoord) return this.rectToUv(wireCoord[0], wireCoord[1], tint)
    return this.procUv("pipe_metal", tint)
  }

  /**
   * Returns real GT5u hollow pipe opening UV (tiny/small/medium/large/huge) tinted by material hex.
   */
  public getGtPipeOpenUv(hex?: string, thickness = 0.5): FaceUV {
    const tint = parseHexTint(hex || "#b4bcc8")
    const sizeKey =
      thickness <= 0.28
        ? "gregtech:materialicons/none/pipetiny"
        : thickness <= 0.42
        ? "gregtech:materialicons/none/pipesmall"
        : thickness <= 0.58
        ? "gregtech:materialicons/none/pipemedium"
        : thickness <= 0.74
        ? "gregtech:materialicons/none/pipelarge"
        : "gregtech:materialicons/none/pipehuge"
    const coord = this.remoteTileCoords.get(sizeKey) || this.remoteTileCoords.get("gregtech:materialicons/none/pipemedium")
    if (coord) return this.rectToUv(coord[0], coord[1], tint)
    return this.procUv("pipe_open", tint)
  }

  /**
   * Returns clean dark metallic EnderIO conduit body UV + authentic colored sleeve accent UV!
   * Note: EnderIO's itemConduit/liquidConduit/powerConduit PNGs are 32x32 sparse UV sheets,
   * NOT 16x16 full tiles — using conduitConnector + muted accent collars matches in-game EnderIO!
   */
  public getEioConduitUv(kind: string): FaceUV {
    const connCoord =
      kind === "connector"
        ? this.remoteTileCoords.get("enderio:conduitconnectorexternal") || this.remoteTileCoords.get("enderio:conduitconnector")
        : this.remoteTileCoords.get("enderio:conduitconnector")
    const bodyTints: Record<string, string> = {
      power: "#574838",
      item: "#3e4e44",
      fluid: "#3b505c",
      redstone: "#5c3b3b",
      me: "#4d3e5e",
      gas: "#59543a",
      connector: "#646d7a",
    }
    const tint = parseHexTint(bodyTints[kind] || "#475569")
    if (connCoord) return this.rectToUv(connCoord[0], connCoord[1], tint)
    return this.procUv("pipe_metal", tint)
  }

  public getEioAccentUv(kind: string): FaceUV {
    const accentHex: Record<string, string> = {
      power: "#d99b38",
      item: "#4ea864",
      fluid: "#38a3cc",
      redstone: "#d14949",
      me: "#9c6ade",
      gas: "#ccb84b",
    }
    return this.procUv("pipe_metal", parseHexTint(accentHex[kind] || "#94a3b8"))
  }

  /**
   * Returns a metallic shaded UV (fallback for stakes/latches).
   */
  public getTintedMetalUv(hex?: string): FaceUV {
    const tint = parseHexTint(hex)
    return this.procUv("pipe_metal", tint)
  }

  /**
   * Returns a hollow dark-interior pipe opening UV with metallic rim (fallback).
   */
  public getTintedPipeOpenUv(hex?: string): FaceUV {
    const tint = parseHexTint(hex)
    return this.procUv("pipe_open", tint)
  }

  /**
   * Resolves exact GT5u tier hull 6-face UVs (ULV..UV, Bronze, Steel) with optional spray-paint tint.
   */
  public getGtTierHull(tier = 1, sprayHex?: string): [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV] {
    const tierNames: Record<number, string> = {
      [-2]: "steel",
      [-1]: "bronze",
      0: "ulv",
      1: "lv",
      2: "mv",
      3: "hv",
      4: "ev",
      5: "iv",
      6: "luv",
      7: "zpm",
      8: "uv",
    }
    const tierFallbackHex: Record<number, string> = {
      [-2]: "#94a3b8",
      [-1]: "#d97706",
      0: "#9ca3af",
      1: "#cbd5e1",
      2: "#fb923c",
      3: "#facc15",
      4: "#a855f7",
      5: "#38bdf8",
      6: "#f472b6",
      7: "#34d399",
      8: "#e2e8f0",
    }
    const tName = tierNames[tier] || (tier > 8 ? "uv" : "lv")
    const tint = parseHexTint(sprayHex)

    const pick = (face: "top" | "bottom" | "side"): FaceUV => {
      const key = `gregtech:iconsets/machine_${tName}_${face}`
      const coord = this.remoteTileCoords.get(key)
      if (coord) return this.rectToUv(coord[0], coord[1], tint)
      const fallbackTint = sprayHex ? tint : parseHexTint(tierFallbackHex[tier] || "#cbd5e1")
      return this.procUv("casing", fallbackTint)
    }

    const top = pick("top")
    const bottom = pick("bottom")
    const side = pick("side")
    return [top, bottom, side, side, side, side]
  }

  /**
   * Resolves exact GT5u front overlay decal UV for a machine/hatch/bus/tank/controller.
   */
  public getGtOverlayUv(overlay?: string, active = false): FaceUV | null {
    const keyMap: Record<string, string[]> = {
      energy_in: ["gregtech:iconsets/overlay_energy_in"],
      energy_out: ["gregtech:iconsets/overlay_energy_out"],
      pipe_in: ["gregtech:iconsets/overlay_pipe_in"],
      pipe_out: ["gregtech:iconsets/overlay_pipe_out"],
      maintenance: ["gregtech:iconsets/overlay_maintenance"],
      muffler: ["gregtech:iconsets/overlay_muffler"],
      tank: ["gregtech:iconsets/overlay_qtank"],
      chest: ["gregtech:iconsets/overlay_qchest"],
      coke: active
        ? ["gregtech:iconsets/coke_oven_overlay_active", "gregtech:iconsets/coke_oven_overlay_inactive"]
        : ["gregtech:iconsets/coke_oven_overlay_inactive"],
      ebf: active
        ? ["gregtech:iconsets/overlay_front_electric_blast_furnace_active", "gregtech:iconsets/overlay_front_electric_blast_furnace"]
        : ["gregtech:iconsets/overlay_front_electric_blast_furnace"],
      diesel: active
        ? ["gregtech:iconsets/overlay_front_diesel_engine_active", "gregtech:iconsets/overlay_front_diesel_engine"]
        : ["gregtech:iconsets/overlay_front_diesel_engine"],
      chemical: active
        ? ["gregtech:iconsets/overlay_front_chemical_reactor_active", "gregtech:iconsets/overlay_front_chemical_reactor", "gregtech:iconsets/overlay_screen"]
        : ["gregtech:iconsets/overlay_front_chemical_reactor", "gregtech:iconsets/overlay_screen"],
      steam: active
        ? ["gregtech:iconsets/overlay_front_steam_turbine_active", "gregtech:iconsets/overlay_front_steam_turbine"]
        : ["gregtech:iconsets/overlay_front_steam_turbine"],
      battery: ["gregtech:iconsets/overlay_energy_out", "gregtech:iconsets/overlay_energy_in"],
      pump: ["gregtech:iconsets/overlay_pipe_out"],
      machine: ["gregtech:iconsets/overlay_screen"],
    }
    const candidates = keyMap[overlay || "machine"] || keyMap.machine
    for (const k of candidates) {
      const coord = this.remoteTileCoords.get(k)
      if (coord) return this.rectToUv(coord[0], coord[1], [1, 1, 1])
    }
    return null
  }

  /**
   * Resolves GT5u ore stone type dynamically from 16-bit metadata (meta % 16000) / 1000
   * so Overworld, Nether, End, Granite, Deepslate, and Moon ores match their exact host stone!
   */
  private resolveGtOreDef(meta: number): AtlasBlockDef | null {
    const st = Math.floor((meta % 16000) / 1000)
    const pickFirst = (keys: string[]): string | null => {
      for (const k of keys) {
        if (this.remoteTileCoords.has(k)) return k
      }
      return null
    }
    let tex: string | null = null
    if (st === 1 || st === 9) {
      tex = pickFirst(["minecraft:quartz_ore", "minecraft:netherrack"])
    } else if (st === 2 || st === 10) {
      tex = pickFirst(["minecraft:end_stone"])
    } else if (st === 3 || st === 11) {
      tex = pickFirst(["gregtech:iconsets/granite_black_stone", "minecraft:deepslate", "minecraft:stone"])
    } else if (st === 4 || st === 12) {
      tex = pickFirst(["gregtech:iconsets/granite_red_stone", "minecraft:stone"])
    } else if (st === 5 || st === 13) {
      tex = pickFirst(["minecraft:deepslate", "gregtech:iconsets/marble_stone", "minecraft:stone"])
    } else if (st === 6 || st === 14) {
      tex = pickFirst(["gregtech:iconsets/basalt_stone", "minecraft:deepslate", "minecraft:stone"])
    } else if (st === 15) {
      tex = pickFirst(["galacticraftmoon:bottom", "minecraft:stone"])
    } else {
      tex = pickFirst(["minecraft:iron_ore", "minecraft:stone"])
    }
    return tex ? { all: tex } : null
  }

  private resolveRemoteDef(blockId: string, base: string, meta: number): AtlasBlockDef | null {
    if (!this.remoteMap) return null

    // Dynamic GT5u ore host stone matching
    if (base.startsWith("gregtech:gt.blockores")) {
      const oreDef = this.resolveGtOreDef(meta)
      if (oreDef) return oreDef
    }

    const blocks = this.remoteMap.blocks
    if (blocks[blockId]) return blocks[blockId]
    if (blocks[base]) return blocks[base]

    // STRICT exact normalized name match ONLY (never loose substring matching!)
    const firstColon = base.indexOf(":")
    if (firstColon > 0) {
      const dom = base.slice(0, firstColon).toLowerCase()
      const rawName = base.slice(firstColon + 1)
      const clean = rawName
        .replace(/^tile\./i, "")
        .replace(/^block[._-]?/i, "")
        .replace(/[^a-z0-9]/gi, "")
        .toLowerCase()
      const domMap = this.remoteExactDomainIndex.get(dom)
      if (domMap && clean.length >= 4) {
        const hit = domMap.get(clean)
        if (hit) return { all: hit }
      }
    }

    return null
  }

  public resolveBlock(blockId: string): ResolvedBlockAppearance | null {
    if (this.resolvedCache.has(blockId)) {
      return this.resolvedCache.get(blockId) ?? null
    }

    const { base, meta } = parseBlockMeta(blockId)
    const { shape } = classifyBlockShape(blockId)
    if (shape === "invisible") {
      this.resolvedCache.set(blockId, null)
      return null
    }

    // 1. Try verified real GTNH texture atlas first
    const remoteDef = this.resolveRemoteDef(blockId, base, meta)
    if (remoteDef) {
      const baseTint = parseHexTint(remoteDef.tint)
      const topTint = remoteDef.topTint ? parseHexTint(remoteDef.topTint) : baseTint

      const pickFace = (
        faceKey: keyof AtlasBlockDef,
        fallbackKeys: Array<keyof AtlasBlockDef>,
        tint: [number, number, number]
      ): FaceUV | null => {
        const candidates = [remoteDef[faceKey], ...fallbackKeys.map((k) => remoteDef[k]), remoteDef.all]
        for (const c of candidates) {
          if (typeof c === "string") {
            const coord = this.remoteTileCoords.get(c)
            if (coord) return this.rectToUv(coord[0], coord[1], tint)
          }
        }
        return null
      }

      let top = pickFace("top", ["side"], topTint)
      let bottom = pickFace("bottom", ["top", "side"], baseTint)
      let east = pickFace("east", ["side"], baseTint)
      let west = pickFace("west", ["side"], baseTint)
      let south = pickFace("south", ["front", "side"], baseTint)
      let north = pickFace("north", ["side"], baseTint)

      // Rotate 6-way Et Futurum barrels (wooden/iron/gold/diamond/...) WITH exact 90°/180° UV rotation
      // so barrel staves & horizontal metal bands ALWAYS align with the barrel axis!
      if (base.toLowerCase().endsWith("barrel") && top && bottom && east) {
        const lid = top
        const btm = bottom
        const side = east
        const rotUv = (u: FaceUV, rot: 0 | 1 | 2 | 3): FaceUV => ({ ...u, rot })
        const dir = meta & 7
        if (dir === 0) {
          // Facing DOWN (-Y): flip vertical sides 180° so lid band sits at bottom
          top = btm
          bottom = lid
          north = rotUv(side, 2)
          south = rotUv(side, 2)
          west = rotUv(side, 2)
          east = rotUv(side, 2)
        } else if (dir === 2) {
          // Facing NORTH (-Z): lid on -Z, staves run along Z
          top = rotUv(side, 0)
          bottom = rotUv(side, 2)
          north = lid
          south = btm
          west = rotUv(side, 3)
          east = rotUv(side, 1)
        } else if (dir === 3) {
          // Facing SOUTH (+Z): lid on +Z, staves run along Z
          top = rotUv(side, 2)
          bottom = rotUv(side, 0)
          north = btm
          south = lid
          west = rotUv(side, 1)
          east = rotUv(side, 3)
        } else if (dir === 4) {
          // Facing WEST (-X): lid on -X, staves run along X
          top = rotUv(side, 3)
          bottom = rotUv(side, 3)
          north = rotUv(side, 1)
          south = rotUv(side, 3)
          west = lid
          east = btm
        } else if (dir === 5) {
          // Facing EAST (+X): lid on +X, staves run along X
          top = rotUv(side, 1)
          bottom = rotUv(side, 1)
          north = rotUv(side, 3)
          south = rotUv(side, 1)
          west = btm
          east = lid
        }
      }

      // Rotate directional blocks' front face using Minecraft 1.7.10 metadata facing (2=N, 3=S, 4=W, 5=E)
      if (remoteDef.front && !remoteDef.north && !remoteDef.south && !remoteDef.east && !remoteDef.west) {
        const frontUv = pickFace("front", ["side"], baseTint)
        const sideUv = pickFace("side", ["front"], baseTint)
        const dir = meta & 7
        if (frontUv && sideUv && dir >= 2 && dir <= 5) {
          north = dir === 2 ? frontUv : sideUv
          south = dir === 3 ? frontUv : sideUv
          west = dir === 4 ? frontUv : sideUv
          east = dir === 5 ? frontUv : sideUv
        }
      }

      if (top && bottom && east && west && south && north) {
        let finalShape = shape
        // Respect Minecraft's exact renderType from client dump when block wasn't specially classified
        if (finalShape === "cube" && typeof remoteDef.renderType === "number") {
          if (remoteDef.renderType === 1 || remoteDef.renderType === 6) finalShape = "cross"
          else if (remoteDef.renderType === 2) finalShape = "torch"
          else if (remoteDef.renderType === 10) finalShape = "stair"
          else if (remoteDef.renderType === 11) finalShape = "fence"
          else if (remoteDef.renderType === 18) finalShape = "pane"
          else if (remoteDef.renderType === 20) finalShape = "vine"
        }
        const hasCustomBounds =
          finalShape === "cube" &&
          Array.isArray(remoteDef.bounds) &&
          remoteDef.bounds.length === 6 &&
          (remoteDef.bounds[0] > 0.001 ||
            remoteDef.bounds[1] > 0.001 ||
            remoteDef.bounds[2] > 0.001 ||
            remoteDef.bounds[3] < 0.999 ||
            remoteDef.bounds[4] < 0.999 ||
            remoteDef.bounds[5] < 0.999)

        let layer: "opaque" | "cutout" | "transparent" = remoteDef.transparent
          ? "transparent"
          : remoteDef.cutout || finalShape === "cross" || finalShape === "vine" || finalShape === "ladder"
          ? "cutout"
          : "opaque"
        if (finalShape === "torch" && remoteDef.cutout) layer = "cutout"
        const res: ResolvedBlockAppearance = {
          faces: [top, bottom, east, west, south, north],
          layer,
          shape: finalShape,
          meta,
          emissive: Boolean(remoteDef.emissive),
          occludes: finalShape === "cube" && !hasCustomBounds && layer === "opaque",
          customBounds: hasCustomBounds ? remoteDef.bounds : undefined,
        }
        this.resolvedCache.set(blockId, res)
        return res
      }
    }

    // 2. Clean procedural pixel fallback (never wrong textures!)
    const res = this.resolveProceduralBlock(blockId, shape, meta)
    this.resolvedCache.set(blockId, res)
    return res
  }

  private resolveProceduralBlock(
    blockId: string,
    shape: BlockShape,
    meta: number
  ): ResolvedBlockAppearance {
    const vis = getBlockVisual(blockId)
    const id = blockId.toLowerCase()

    const same = (
      tile: ProcTileName,
      tint: [number, number, number] = [1, 1, 1],
      layer: "opaque" | "cutout" | "transparent" = "opaque",
      emissive = false
    ): ResolvedBlockAppearance => {
      const uv = this.procUv(tile, tint)
      const finalLayer = shape === "cross" || shape === "vine" ? "cutout" : layer
      return {
        faces: [uv, uv, uv, uv, uv, uv],
        layer: finalLayer,
        shape,
        meta,
        emissive,
        occludes: shape === "cube" && finalLayer === "opaque",
      }
    }

    if (id.startsWith("minecraft:grass")) {
      const top = this.procUv("grass_top")
      const bot = this.procUv("dirt")
      const side = this.procUv("grass_side")
      return { faces: [top, bot, side, side, side, side], layer: "opaque", shape, meta, emissive: false, occludes: shape === "cube" }
    }
    if (id.includes("moonblock")) return same("moon_rock")
    if (id.includes("water") || id.includes("oil")) return same("water", id.includes("oil") ? [0.16, 0.16, 0.2] : [1, 1, 1], "transparent", false)
    if (id.includes("lava") || id.includes("magma")) return same("lava", [1, 1, 1], "opaque", true)
    if (id.includes("glass") || id.includes("window") || id.includes("pane")) return same("glass", vis.color, "transparent", false)
    if (id.includes("leaves") || shape === "cross" || shape === "vine") return same("leaves", [1, 1, 1], "cutout", false)
    if (id.includes("glowstone") || id.includes("lamp") || id.includes("lantern") || shape === "torch") return same("glow", [1, 1, 1], "opaque", true)
    if (id.includes("blockcasings5") || id.includes("coil")) return same("coil", [1, 1, 1], "opaque", true)
    if (id.includes("blockmachines")) return same(shape === "pipe" ? "casing" : "machine", [1, 1, 1], "opaque", false)
    if (id.includes("blockcasings") || id.includes("lsc_casing")) return same("casing", vis.color, "opaque", false)
    if (id.includes("blockcontroller")) return same("ae2", [1, 1, 1], "opaque", true)
    if (id.includes("appliedenergistics2") || id.includes("ae2fc")) return same("ae2", [0.85, 0.85, 0.92], "opaque", false)
    if (id.includes("factoryblock")) return same("factory", [1, 1, 1], "opaque", false)
    if (id.includes("laboratoryblock")) return same("lab", [1, 1, 1], "opaque", false)
    if (id.includes("blockores") || id.includes("_ore")) return same("ore", [1, 1, 1], "opaque", false)
    if (id.includes("cobblestone")) return same("cobble")
    if (id.includes("bedrock")) return same("bedrock")
    if (id.includes("netherrack")) return same("netherrack")
    if (id.includes("dirt") || id.includes("farmland")) return same("dirt")
    if (id.includes("stone") || id.includes("deepslate") || id.includes("tuff") || id.includes("gravel")) {
      return same("stone", id.includes("deepslate") ? [0.58, 0.6, 0.65] : [1, 1, 1])
    }
    if (id.includes("concrete")) return same("concrete", vis.color)
    if (id.includes("planks")) return same("wood_plank")
    if (id.includes("log")) return same("log_side")

    return same("noise", vis.color, vis.transparent ? "transparent" : "opaque", Boolean(vis.emissive))
  }

  public dispose() {
    this.texture.dispose()
  }
}
