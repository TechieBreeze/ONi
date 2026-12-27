#!/usr/bin/env node
/**
 * Zero-dependency Minecraft 1.7.10 + GTNH 2.9.3 Real Texture Atlas Extractor.
 *
 * Reads vanilla 1.7.10.jar and GTNH mods/*.jar directly from a local GTNH client
 * folder and packs real 16x16 block textures (with 1px extruded edge padding)
 * into `atlas.png` + `atlas-map.json` for ONi's 3D World Live Preview.
 */

import fs from "fs"
import path from "path"
import zlib from "zlib"

const TILE_SIZE = 16
const PADDING = 1
const CELL_SIZE = TILE_SIZE + PADDING * 2 // 18px per cell (1px border bleed guard)

// ============================================================================
// 1. Minimal ZIP Central Directory Reader (Stored + Deflate, zero deps)
// ============================================================================

function readZipEntries(filePath) {
  const buf = fs.readFileSync(filePath)
  const entries = []

  let eocdPos = -1
  const minPos = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdPos = i
      break
    }
  }
  if (eocdPos === -1) return entries

  const cdCount = buf.readUInt16LE(eocdPos + 10)
  const cdOffset = buf.readUInt32LE(eocdPos + 16)

  let offset = cdOffset
  for (let i = 0; i < cdCount && offset + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break
    const method = buf.readUInt16LE(offset + 10)
    const compSize = buf.readUInt32LE(offset + 20)
    const nameLen = buf.readUInt16LE(offset + 28)
    const extraLen = buf.readUInt16LE(offset + 30)
    const commentLen = buf.readUInt16LE(offset + 32)
    const localHeaderOffset = buf.readUInt32LE(offset + 42)
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8")

    entries.push({
      name,
      method,
      compSize,
      localHeaderOffset,
      readData() {
        const lh = localHeaderOffset
        if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) return null
        const lhNameLen = buf.readUInt16LE(lh + 26)
        const lhExtraLen = buf.readUInt16LE(lh + 28)
        const dataStart = lh + 30 + lhNameLen + lhExtraLen
        const compressed = buf.subarray(dataStart, dataStart + compSize)
        if (method === 0) return compressed
        if (method === 8) return zlib.inflateRawSync(compressed)
        return null
      },
    })

    offset += 46 + nameLen + extraLen + commentLen
  }

  return entries
}

// ============================================================================
// 2. Minimal PNG Decoder & Encoder (RGBA, supports all MC color types)
// ============================================================================

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function paethPredictor(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function decodePng(buf) {
  if (!buf || buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) return null

  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let palette = null
  let trns = null
  const idatChunks = []

  let pos = 8
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.subarray(pos + 4, pos + 8).toString("ascii")
    const data = buf.subarray(pos + 8, pos + 8 + len)
    pos += 12 + len

    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === "PLTE") {
      palette = data
    } else if (type === "tRNS") {
      trns = data
    } else if (type === "IDAT") {
      idatChunks.push(data)
    } else if (type === "IEND") {
      break
    }
  }

  if (width <= 0 || height <= 0 || interlace !== 0 || idatChunks.length === 0) return null

  let raw
  try {
    raw = zlib.inflateSync(Buffer.concat(idatChunks))
  } catch {
    return null
  }

  const channels =
    colorType === 0 ? 1 :
    colorType === 2 ? 3 :
    colorType === 3 ? 1 :
    colorType === 4 ? 2 :
    colorType === 6 ? 4 : 0
  if (channels === 0) return null

  const bitsPerPixel = channels * bitDepth
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8))
  const stride = Math.ceil((width * bitsPerPixel) / 8)
  if (raw.length < height * (stride + 1)) return null

  const recon = new Uint8Array(height * stride)
  let inOff = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[inOff++]
    const rowOff = y * stride
    const prevOff = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const f = raw[inOff++]
      const a = x >= bpp ? recon[rowOff + x - bpp] : 0
      const b = y > 0 ? recon[prevOff + x] : 0
      const c = x >= bpp && y > 0 ? recon[prevOff + x - bpp] : 0
      let val = f
      if (filter === 1) val = (f + a) & 0xff
      else if (filter === 2) val = (f + b) & 0xff
      else if (filter === 3) val = (f + ((a + b) >> 1)) & 0xff
      else if (filter === 4) val = (f + paethPredictor(a, b, c)) & 0xff
      recon[rowOff + x] = val
    }
  }

  const rgba = new Uint8Array(width * height * 4)

  const readSample = (rowOff, pxIdx, chIdx) => {
    if (bitDepth === 8) return recon[rowOff + pxIdx * channels + chIdx]
    if (bitDepth === 16) return recon[rowOff + (pxIdx * channels + chIdx) * 2]
    const bitIndex = (pxIdx * channels + chIdx) * bitDepth
    const byte = recon[rowOff + (bitIndex >> 3)]
    const shift = 8 - bitDepth - (bitIndex & 7)
    const mask = (1 << bitDepth) - 1
    return (byte >> shift) & mask
  }

  const scaleGray = (v) => {
    if (bitDepth === 8 || bitDepth === 16) return v
    const maxV = (1 << bitDepth) - 1
    return Math.round((v * 255) / maxV)
  }

  for (let y = 0; y < height; y++) {
    const rowOff = y * stride
    for (let x = 0; x < width; x++) {
      const outOff = (y * width + x) * 4
      if (colorType === 6) {
        rgba[outOff] = readSample(rowOff, x, 0)
        rgba[outOff + 1] = readSample(rowOff, x, 1)
        rgba[outOff + 2] = readSample(rowOff, x, 2)
        rgba[outOff + 3] = readSample(rowOff, x, 3)
      } else if (colorType === 2) {
        const r = readSample(rowOff, x, 0)
        const g = readSample(rowOff, x, 1)
        const b = readSample(rowOff, x, 2)
        let a = 255
        if (trns && trns.length >= 6) {
          const tr = trns.readUInt16BE(0) & 0xff
          const tg = trns.readUInt16BE(2) & 0xff
          const tb = trns.readUInt16BE(4) & 0xff
          if (r === tr && g === tg && b === tb) a = 0
        }
        rgba[outOff] = r
        rgba[outOff + 1] = g
        rgba[outOff + 2] = b
        rgba[outOff + 3] = a
      } else if (colorType === 3) {
        const idx = readSample(rowOff, x, 0)
        if (palette && idx * 3 + 2 < palette.length) {
          rgba[outOff] = palette[idx * 3]
          rgba[outOff + 1] = palette[idx * 3 + 1]
          rgba[outOff + 2] = palette[idx * 3 + 2]
          rgba[outOff + 3] = trns && idx < trns.length ? trns[idx] : 255
        }
      } else if (colorType === 0) {
        const g = scaleGray(readSample(rowOff, x, 0))
        let a = 255
        if (trns && trns.length >= 2 && g === (trns.readUInt16BE(0) & 0xff)) a = 0
        rgba[outOff] = g
        rgba[outOff + 1] = g
        rgba[outOff + 2] = g
        rgba[outOff + 3] = a
      } else if (colorType === 4) {
        const g = scaleGray(readSample(rowOff, x, 0))
        const a = scaleGray(readSample(rowOff, x, 1))
        rgba[outOff] = g
        rgba[outOff + 1] = g
        rgba[outOff + 2] = g
        rgba[outOff + 3] = a
      }
    }
  }

  return { width, height, rgba }
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii")
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([lenBuf, body, crcBuf])
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const stride = width * 4
  const raw = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1)
    raw[dst] = 0
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), dst + 1)
  }
  const compressed = zlib.deflateSync(raw, { level: 6 })
  return Buffer.concat([
    PNG_SIG,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ])
}

function normalizeToTile16(img, tileIndex = 0) {
  const { width, height, rgba } = img
  // Vertical animated strip (e.g. water_still 16x512) -> take frame 0
  // Horizontal multi-state strip (e.g. Railcraft 32x16, 48x16, 64x16) -> slice exact horizontal square tile!
  const isHorizStrip = width > height && width % height === 0
  const isVertStrip = height >= width && height % width === 0
  const srcH = isVertStrip ? width : height
  const srcW = isHorizStrip ? height : width
  const offsetX = isHorizStrip ? Math.min(tileIndex, Math.floor(width / height) - 1) * srcW : 0

  const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  if (srcW === TILE_SIZE && srcH === TILE_SIZE && offsetX === 0 && width === TILE_SIZE) {
    out.set(rgba.subarray(0, TILE_SIZE * TILE_SIZE * 4))
    return out
  }

  for (let y = 0; y < TILE_SIZE; y++) {
    const sy0 = Math.floor((y * srcH) / TILE_SIZE)
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * srcH) / TILE_SIZE))
    for (let x = 0; x < TILE_SIZE; x++) {
      const sx0 = offsetX + Math.floor((x * srcW) / TILE_SIZE)
      const sx1 = Math.max(sx0 + 1, offsetX + Math.floor(((x + 1) * srcW) / TILE_SIZE))
      let r = 0, g = 0, b = 0, a = 0, cnt = 0
      for (let sy = sy0; sy < sy1 && sy < srcH; sy++) {
        for (let sx = sx0; sx < sx1 && sx < width; sx++) {
          const i = (sy * width + sx) * 4
          const alpha = rgba[i + 3]
          r += rgba[i] * alpha
          g += rgba[i + 1] * alpha
          b += rgba[i + 2] * alpha
          a += alpha
          cnt++
        }
      }
      const o = (y * TILE_SIZE + x) * 4
      const avgA = cnt > 0 ? Math.round(a / cnt) : 0
      if (a > 0) {
        out[o] = Math.round(r / a)
        out[o + 1] = Math.round(g / a)
        out[o + 2] = Math.round(b / a)
        out[o + 3] = avgA
      } else {
        out[o + 3] = 0
      }
    }
  }
  return out
}

function analyzeTileAlpha(tile) {
  let transparentCount = 0
  let semiTransparentCount = 0
  for (let i = 3; i < tile.length; i += 4) {
    const a = tile[i]
    if (a < 250) transparentCount++
    if (a > 10 && a < 245) semiTransparentCount++
  }
  return {
    hasTransparency: transparentCount > 0,
    isTranslucent: semiTransparentCount > 12,
    isCutout: transparentCount > 0 && semiTransparentCount <= 12,
  }
}

// ============================================================================
// 3. Exact Vanilla 1.7.10 Block -> Texture Rules (NEVER overwritten by fuzzy!)
// ============================================================================

const DYE_COLORS_1710 = [
  "white", "orange", "magenta", "light_blue",
  "yellow", "lime", "pink", "gray",
  "silver", "cyan", "purple", "blue",
  "brown", "green", "red", "black",
]

const DYE_HEX = [
  "#f1f5f9", "#f97316", "#d946ef", "#38bdf8",
  "#facc15", "#84cc16", "#f472b6", "#475569",
  "#94a3b8", "#06b6d4", "#9333ea", "#2563eb",
  "#854d0e", "#16a34a", "#dc2626", "#1e293b",
]

const WOOD_NAMES_1 = ["oak", "spruce", "birch", "jungle"]
const WOOD_NAMES_2 = ["acacia", "big_oak"]
const PLANKS_NAMES = ["oak", "spruce", "birch", "jungle", "acacia", "big_oak"]

const STONE_SLAB_TEXTURES = [
  { top: "minecraft:stone_slab_top", bottom: "minecraft:stone_slab_top", side: "minecraft:stone_slab_side" },
  { top: "minecraft:sandstone_top", bottom: "minecraft:sandstone_bottom", side: "minecraft:sandstone_normal" },
  { all: "minecraft:planks_oak" },
  { all: "minecraft:cobblestone" },
  { all: "minecraft:brick" },
  { all: "minecraft:stonebrick" },
  { all: "minecraft:nether_brick" },
  { top: "minecraft:quartz_block_top", bottom: "minecraft:quartz_block_bottom", side: "minecraft:quartz_block_side" },
]

function buildVanillaBlockRules() {
  const m = {}
  const simple = (block, tex, extra = {}) => {
    m[`minecraft:${block}`] = { all: `minecraft:${tex}`, ...extra }
  }

  m["minecraft:grass"] = { top: "minecraft:grass_top", bottom: "minecraft:dirt", side: "minecraft:grass_side", topTint: "#79c05a" }
  m["minecraft:mycelium"] = { top: "minecraft:mycelium_top", bottom: "minecraft:dirt", side: "minecraft:mycelium_side" }
  m["minecraft:dirt:0"] = { all: "minecraft:dirt" }
  m["minecraft:dirt:1"] = { all: "minecraft:coarse_dirt" }
  m["minecraft:dirt:2"] = { top: "minecraft:dirt_podzol_top", bottom: "minecraft:dirt", side: "minecraft:dirt_podzol_side" }
  m["minecraft:dirt"] = { all: "minecraft:dirt" }

  simple("stone", "stone")
  simple("cobblestone", "cobblestone")
  simple("mossy_cobblestone", "cobblestone_mossy")
  simple("bedrock", "bedrock")
  simple("gravel", "gravel")
  simple("sand:0", "sand")
  simple("sand:1", "red_sand")
  simple("sand", "sand")
  simple("clay", "clay")
  simple("obsidian", "obsidian")
  simple("netherrack", "netherrack")
  simple("soul_sand", "soul_sand")
  simple("glowstone", "glowstone", { emissive: true })
  simple("nether_brick", "nether_brick")
  simple("end_stone", "end_stone")
  simple("brick_block", "brick")
  simple("hardened_clay", "hardened_clay")
  simple("snow", "snow")
  simple("snow_layer", "snow")
  simple("ice", "ice", { transparent: true })
  simple("packed_ice", "ice_packed")
  simple("glass", "glass", { cutout: true })
  simple("glass_pane", "glass", { cutout: true })
  simple("iron_block", "iron_block")
  simple("gold_block", "gold_block")
  simple("diamond_block", "diamond_block")
  simple("emerald_block", "emerald_block")
  simple("lapis_block", "lapis_block")
  simple("redstone_block", "redstone_block")
  simple("coal_block", "coal_block")
  simple("coal_ore", "coal_ore")
  simple("iron_ore", "iron_ore")
  simple("gold_ore", "gold_ore")
  simple("diamond_ore", "diamond_ore")
  simple("emerald_ore", "emerald_ore")
  simple("lapis_ore", "lapis_ore")
  simple("redstone_ore", "redstone_ore")
  simple("lit_redstone_ore", "redstone_ore", { emissive: true })
  simple("quartz_ore", "quartz_ore")
  simple("sponge", "sponge")
  m["minecraft:bookshelf"] = { top: "minecraft:planks_oak", bottom: "minecraft:planks_oak", side: "minecraft:bookshelf" }
  m["minecraft:crafting_table"] = { top: "minecraft:crafting_table_top", bottom: "minecraft:planks_oak", side: "minecraft:crafting_table_side", front: "minecraft:crafting_table_front" }
  m["minecraft:furnace"] = { top: "minecraft:furnace_top", bottom: "minecraft:furnace_top", side: "minecraft:furnace_side", front: "minecraft:furnace_front_off" }
  m["minecraft:lit_furnace"] = { top: "minecraft:furnace_top", bottom: "minecraft:furnace_top", side: "minecraft:furnace_side", front: "minecraft:furnace_front_on", emissive: true }
  m["minecraft:sandstone"] = { top: "minecraft:sandstone_top", bottom: "minecraft:sandstone_bottom", side: "minecraft:sandstone_normal" }
  m["minecraft:sandstone:1"] = { top: "minecraft:sandstone_top", bottom: "minecraft:sandstone_bottom", side: "minecraft:sandstone_carved" }
  m["minecraft:sandstone:2"] = { top: "minecraft:sandstone_top", bottom: "minecraft:sandstone_bottom", side: "minecraft:sandstone_smooth" }
  m["minecraft:quartz_block"] = { top: "minecraft:quartz_block_top", bottom: "minecraft:quartz_block_bottom", side: "minecraft:quartz_block_side" }
  m["minecraft:quartz_block:1"] = { top: "minecraft:quartz_block_chiseled_top", bottom: "minecraft:quartz_block_chiseled_top", side: "minecraft:quartz_block_chiseled" }
  m["minecraft:quartz_block:2"] = { top: "minecraft:quartz_block_lines_top", bottom: "minecraft:quartz_block_lines_top", side: "minecraft:quartz_block_lines" }
  m["minecraft:tnt"] = { top: "minecraft:tnt_top", bottom: "minecraft:tnt_bottom", side: "minecraft:tnt_side" }
  m["minecraft:pumpkin"] = { top: "minecraft:pumpkin_top", bottom: "minecraft:pumpkin_top", side: "minecraft:pumpkin_side", front: "minecraft:pumpkin_face_off" }
  m["minecraft:lit_pumpkin"] = { top: "minecraft:pumpkin_top", bottom: "minecraft:pumpkin_top", side: "minecraft:pumpkin_side", front: "minecraft:pumpkin_face_on", emissive: true }
  m["minecraft:melon_block"] = { top: "minecraft:melon_top", bottom: "minecraft:melon_top", side: "minecraft:melon_side" }
  m["minecraft:cactus"] = { top: "minecraft:cactus_top", bottom: "minecraft:cactus_bottom", side: "minecraft:cactus_side" }
  m["minecraft:hay_block"] = { top: "minecraft:hay_block_top", bottom: "minecraft:hay_block_top", side: "minecraft:hay_block_side" }
  m["minecraft:farmland"] = { top: "minecraft:farmland_wet", bottom: "minecraft:dirt", side: "minecraft:dirt" }
  m["minecraft:farmland:0"] = { top: "minecraft:farmland_dry", bottom: "minecraft:dirt", side: "minecraft:dirt" }
  simple("redstone_lamp", "redstone_lamp_off")
  simple("lit_redstone_lamp", "redstone_lamp_on", { emissive: true })
  // Vanilla 1.7.10 water_still.png is already blue (not grayscale), so keep light tint
  simple("water", "water_still", { transparent: true })
  simple("flowing_water", "water_flow", { transparent: true })
  simple("lava", "lava_still", { emissive: true })
  simple("flowing_lava", "lava_flow", { emissive: true })
  simple("torch", "torch_on", { cutout: true, emissive: true })
  simple("redstone_torch", "redstone_torch_on", { cutout: true, emissive: true })
  simple("unlit_redstone_torch", "redstone_torch_off", { cutout: true })
  simple("tallgrass", "tallgrass", { cutout: true, tint: "#6ab04c" })
  simple("tallgrass:2", "fern", { cutout: true, tint: "#5ea344" })
  simple("deadbush", "deadbush", { cutout: true })
  simple("yellow_flower", "flower_dandelion", { cutout: true })
  simple("red_flower", "flower_rose", { cutout: true })
  simple("red_flower:1", "flower_blue_orchid", { cutout: true })
  simple("red_flower:2", "flower_allium", { cutout: true })
  simple("red_flower:3", "flower_houstonia", { cutout: true })
  simple("red_flower:4", "flower_tulip_red", { cutout: true })
  simple("red_flower:5", "flower_tulip_orange", { cutout: true })
  simple("red_flower:6", "flower_tulip_white", { cutout: true })
  simple("red_flower:7", "flower_tulip_pink", { cutout: true })
  simple("red_flower:8", "flower_oxeye_daisy", { cutout: true })
  simple("brown_mushroom", "mushroom_brown", { cutout: true })
  simple("red_mushroom", "mushroom_red", { cutout: true })
  simple("sapling", "sapling_oak", { cutout: true })
  simple("sapling:1", "sapling_spruce", { cutout: true })
  simple("sapling:2", "sapling_birch", { cutout: true })
  simple("sapling:3", "sapling_jungle", { cutout: true })
  simple("reeds", "reeds", { cutout: true, tint: "#7cc254" })
  simple("vine", "vine", { cutout: true, tint: "#4f8f3b" })
  simple("ladder", "ladder", { cutout: true })
  simple("web", "web", { cutout: true })
  simple("waterlily", "waterlily", { cutout: true, tint: "#4f8f3b" })
  simple("double_plant", "double_plant_grass_top", { cutout: true, tint: "#6ab04c" })
  for (let i = 0; i <= 7; i++) {
    m[`minecraft:wheat:${i}`] = { all: `minecraft:wheat_stage_${i}`, cutout: true }
    const cpStage = i >= 7 ? 3 : i >= 4 ? 2 : i >= 2 ? 1 : 0
    m[`minecraft:carrots:${i}`] = { all: `minecraft:carrots_stage_${cpStage}`, cutout: true }
    m[`minecraft:potatoes:${i}`] = { all: `minecraft:potatoes_stage_${cpStage}`, cutout: true }
  }
  m["minecraft:wheat"] = { all: "minecraft:wheat_stage_7", cutout: true }
  m["minecraft:carrots"] = { all: "minecraft:carrots_stage_3", cutout: true }
  m["minecraft:potatoes"] = { all: "minecraft:potatoes_stage_3", cutout: true }
  for (let i = 0; i <= 3; i++) {
    const nwStage = i >= 3 ? 2 : i >= 1 ? 1 : 0
    m[`minecraft:nether_wart:${i}`] = { all: `minecraft:nether_wart_stage_${nwStage}`, cutout: true }
  }
  m["minecraft:nether_wart"] = { all: "minecraft:nether_wart_stage_2", cutout: true }

  // Slabs (exact per-meta for bottom 0..7 and top 8..15)
  for (let i = 0; i < 8; i++) {
    m[`minecraft:stone_slab:${i}`] = { ...STONE_SLAB_TEXTURES[i] }
    m[`minecraft:stone_slab:${i + 8}`] = { ...STONE_SLAB_TEXTURES[i] }
    m[`minecraft:double_stone_slab:${i}`] = { ...STONE_SLAB_TEXTURES[i] }
  }
  m["minecraft:stone_slab"] = { ...STONE_SLAB_TEXTURES[0] }
  m["minecraft:double_stone_slab"] = { ...STONE_SLAB_TEXTURES[0] }

  for (let i = 0; i < PLANKS_NAMES.length; i++) {
    m[`minecraft:wooden_slab:${i}`] = { all: `minecraft:planks_${PLANKS_NAMES[i]}` }
    m[`minecraft:wooden_slab:${i + 8}`] = { all: `minecraft:planks_${PLANKS_NAMES[i]}` }
    m[`minecraft:double_wooden_slab:${i}`] = { all: `minecraft:planks_${PLANKS_NAMES[i]}` }
  }
  m["minecraft:wooden_slab"] = { all: "minecraft:planks_oak" }
  m["minecraft:double_wooden_slab"] = { all: "minecraft:planks_oak" }

  // Stairs (exact matching base material!)
  simple("oak_stairs", "planks_oak")
  simple("spruce_stairs", "planks_spruce")
  simple("birch_stairs", "planks_birch")
  simple("jungle_stairs", "planks_jungle")
  simple("acacia_stairs", "planks_acacia")
  simple("dark_oak_stairs", "planks_big_oak")
  simple("stone_stairs", "cobblestone")
  simple("brick_stairs", "brick")
  simple("stone_brick_stairs", "stonebrick")
  simple("nether_brick_stairs", "nether_brick")
  simple("sandstone_stairs", "sandstone_normal")
  simple("quartz_stairs", "quartz_block_side")

  simple("fence", "planks_oak")
  simple("fence_gate", "planks_oak")
  simple("nether_brick_fence", "nether_brick")
  simple("cobblestone_wall", "cobblestone")
  simple("cobblestone_wall:1", "cobblestone_mossy")
  simple("iron_bars", "iron_bars", { cutout: true })
  simple("wooden_door", "door_wood_upper", { cutout: true })
  simple("iron_door", "door_iron_upper", { cutout: true })
  simple("trapdoor", "trapdoor", { cutout: true })
  simple("rail", "rail_normal", { cutout: true })
  simple("golden_rail", "rail_golden", { cutout: true })
  simple("detector_rail", "rail_detector", { cutout: true })
  simple("activator_rail", "rail_activator", { cutout: true })
  simple("stone_pressure_plate", "stone")
  simple("wooden_pressure_plate", "planks_oak")
  m["minecraft:chest"] = { top: "minecraft:chest_normal_top", bottom: "minecraft:chest_normal_top", side: "minecraft:chest_normal_side", front: "minecraft:chest_normal_front" }
  m["minecraft:trapped_chest"] = { top: "minecraft:chest_trapped_top", bottom: "minecraft:chest_trapped_top", side: "minecraft:chest_trapped_side", front: "minecraft:chest_trapped_front" }
  m["minecraft:ender_chest"] = { top: "minecraft:chest_ender_top", bottom: "minecraft:chest_ender_top", side: "minecraft:chest_ender_side", front: "minecraft:chest_ender_front" }
  simple("piston", "piston_side")
  simple("sticky_piston", "piston_top_sticky")
  m["minecraft:hopper"] = { top: "minecraft:hopper_top", bottom: "minecraft:hopper_outside", side: "minecraft:hopper_outside" }
  simple("anvil", "anvil_base")
  simple("enchanting_table", "enchanting_table_top")
  simple("beacon", "beacon", { emissive: true })
  simple("portal", "portal", { transparent: true, emissive: true })
  simple("mob_spawner", "mob_spawner", { cutout: true })

  // Stone bricks
  m["minecraft:stonebrick:0"] = { all: "minecraft:stonebrick" }
  m["minecraft:stonebrick:1"] = { all: "minecraft:stonebrick_mossy" }
  m["minecraft:stonebrick:2"] = { all: "minecraft:stonebrick_cracked" }
  m["minecraft:stonebrick:3"] = { all: "minecraft:stonebrick_carved" }
  m["minecraft:stonebrick"] = { all: "minecraft:stonebrick" }

  // Planks
  for (let i = 0; i < PLANKS_NAMES.length; i++) {
    m[`minecraft:planks:${i}`] = { all: `minecraft:planks_${PLANKS_NAMES[i]}` }
  }
  m["minecraft:planks"] = { all: "minecraft:planks_oak" }

  // Logs
  for (let i = 0; i < 4; i++) {
    const w = WOOD_NAMES_1[i]
    for (const rot of [0, 4, 8, 12]) {
      m[`minecraft:log:${i + rot}`] = { top: `minecraft:log_${w}_top`, bottom: `minecraft:log_${w}_top`, side: `minecraft:log_${w}` }
    }
  }
  m["minecraft:log"] = { top: "minecraft:log_oak_top", bottom: "minecraft:log_oak_top", side: "minecraft:log_oak" }

  for (let i = 0; i < 2; i++) {
    const w = WOOD_NAMES_2[i]
    for (const rot of [0, 4, 8, 12]) {
      m[`minecraft:log2:${i + rot}`] = { top: `minecraft:log_${w}_top`, bottom: `minecraft:log_${w}_top`, side: `minecraft:log_${w}` }
    }
  }
  m["minecraft:log2"] = { top: "minecraft:log_acacia_top", bottom: "minecraft:log_acacia_top", side: "minecraft:log_acacia" }

  // Leaves
  for (let i = 0; i < 4; i++) {
    const w = WOOD_NAMES_1[i]
    for (const flag of [0, 4, 8, 12]) {
      m[`minecraft:leaves:${i + flag}`] = { all: `minecraft:leaves_${w}`, cutout: true, tint: w === "spruce" ? "#508050" : w === "birch" ? "#6da155" : "#4b993a" }
    }
  }
  m["minecraft:leaves"] = { all: "minecraft:leaves_oak", cutout: true, tint: "#4b993a" }

  for (let i = 0; i < 2; i++) {
    const w = WOOD_NAMES_2[i]
    for (const flag of [0, 4, 8, 12]) {
      m[`minecraft:leaves2:${i + flag}`] = { all: `minecraft:leaves_${w}`, cutout: true, tint: "#55943c" }
    }
  }
  m["minecraft:leaves2"] = { all: "minecraft:leaves_acacia", cutout: true, tint: "#55943c" }

  // Colored Wool, Stained Glass, Stained Clay, Carpet
  for (let i = 0; i < 16; i++) {
    const c = DYE_COLORS_1710[i]
    m[`minecraft:wool:${i}`] = { all: `minecraft:wool_colored_${c}` }
    m[`minecraft:carpet:${i}`] = { all: `minecraft:wool_colored_${c}` }
    m[`minecraft:stained_hardened_clay:${i}`] = { all: `minecraft:hardened_clay_stained_${c}` }
    m[`minecraft:stained_glass:${i}`] = { all: `minecraft:glass_${c}`, transparent: true }
    m[`minecraft:stained_glass_pane:${i}`] = { all: `minecraft:glass_${c}`, transparent: true }
  }
  m["minecraft:wool"] = { all: "minecraft:wool_colored_white" }
  m["minecraft:stained_glass"] = { all: "minecraft:glass_white", transparent: true }
  m["minecraft:stained_hardened_clay"] = { all: "minecraft:hardened_clay" }

  return m
}

// ============================================================================
// 4. Verified Modded GTNH 2.9.3 Block Rules (Exact only — NO sloppy substring!)
// ============================================================================

function buildModdedBlockRules(texIndex, existingRules, extraBlockIds) {
  const blocks = {}

  // Index non-CTM textures by domain
  const byDomain = new Map()
  for (const key of texIndex.keys()) {
    const idx = key.indexOf(":")
    const dom = key.slice(0, idx)
    const rel = key.slice(idx + 1)
    if (!byDomain.has(dom)) byDomain.set(dom, [])
    byDomain.get(dom).push({ key, rel, base: path.posix.basename(rel) })
  }

  const pick = (domains, patterns) => {
    for (const dom of domains) {
      const list = byDomain.get(dom.toLowerCase())
      if (!list) continue
      for (const pat of patterns) {
        const re = pat instanceof RegExp ? pat : new RegExp(`^${pat}$`, "i")
        const hit = list.find((e) => !/-ctm/i.test(e.rel) && (re.test(e.rel) || re.test(e.base)))
        if (hit) return hit.key
      }
    }
    return null
  }

  // --- Galacticraft (Moon / Mars / Core) ---
  const gcMoonDoms = ["galacticraftmoon"]
  const gcCoreDoms = ["galacticraftcore", "galacticraftmoon", "galacticraftmars", "galacticraftplanets"]
  const moonTop = pick(gcMoonDoms, [/^top$/i])
  const moonTopSide = pick(gcMoonDoms, [/^top_side$/i]) || moonTop
  const moonMid = pick(gcMoonDoms, [/^middle$/i])
  const moonRock = pick(gcMoonDoms, [/^bottom$/i])
  const moonBrick = pick(gcMoonDoms, [/^brick$/i])
  if (moonRock) {
    blocks["GalacticraftCore:tile.moonBlock:0"] = { all: pick(gcMoonDoms, [/^moonore_copper$/i]) || moonRock }
    blocks["GalacticraftCore:tile.moonBlock:1"] = { all: pick(gcMoonDoms, [/^moonore_tin$/i]) || moonRock }
    blocks["GalacticraftCore:tile.moonBlock:2"] = { all: pick(gcMoonDoms, [/^moonore_cheese$/i]) || moonRock }
    blocks["GalacticraftCore:tile.moonBlock:3"] = { all: moonMid || moonRock }
    blocks["GalacticraftCore:tile.moonBlock:4"] = { all: moonRock }
    blocks["GalacticraftCore:tile.moonBlock:5"] = { top: moonTop || moonRock, bottom: moonMid || moonRock, side: moonTopSide || moonMid || moonRock }
    if (moonBrick) blocks["GalacticraftCore:tile.moonBlock:14"] = { all: moonBrick }
    blocks["GalacticraftCore:tile.moonBlock"] = { all: moonRock }
  }
  const gcTinDeco = pick(gcCoreDoms, [/^deco_aluminium_4$/i, /^deco_aluminium_1$/i])
  if (gcTinDeco) blocks["GalacticraftCore:tile.gcBlockCore"] = { all: gcTinDeco }
  const gcPad = pick(gcCoreDoms, [/^launch_pad$/i])
  if (gcPad) blocks["GalacticraftCore:tile.landingPadFull"] = { all: gcPad }
  const gcOxPipe = pick(["galacticraftcore"], [/^enclosed_oxygen_pipe$/i, /^pipe_oxygen_white$/i])
  if (gcOxPipe) blocks["GalacticraftCore:tile.oxygenPipe"] = { all: gcOxPipe }
  const gcFuel = pick(["galacticraftcore"], [/^machine_fuelloader$/i])
  if (gcFuel) blocks["GalacticraftCore:tile.fuelLoader"] = { all: gcFuel }
  const gcComp = pick(["galacticraftcore"], [/^compressor$/i])
  if (gcComp) blocks["GalacticraftCore:tile.oxygenCompressor"] = { all: gcComp }

  // --- Et Futurum Requiem ---
  const efDoms = ["etfuturum", "minecraft"]
  for (let i = 0; i < 16; i++) {
    const c = DYE_COLORS_1710[i]
    const alt = c === "silver" ? "light_gray" : c
    const tex = pick(efDoms, [new RegExp(`^${alt}_concrete$`, "i"), new RegExp(`^${c}_concrete$`, "i")])
    if (tex) blocks[`etfuturum:concrete:${i}`] = { all: tex }
    const pow = pick(efDoms, [new RegExp(`^${alt}_concrete_powder$`, "i"), new RegExp(`^${c}_concrete_powder$`, "i")])
    if (pow) blocks[`etfuturum:concrete_powder:${i}`] = { all: pow }
  }
  if (blocks["etfuturum:concrete:0"]?.all) blocks["etfuturum:concrete"] = { all: blocks["etfuturum:concrete:0"].all }

  const efDeepslate = pick(efDoms, [/^deepslate$/i])
  const efDeepslateTop = pick(efDoms, [/^deepslate_top$/i]) || efDeepslate
  if (efDeepslate) blocks["etfuturum:deepslate"] = { top: efDeepslateTop, bottom: efDeepslateTop, side: efDeepslate }
  const efTuff = pick(efDoms, [/^tuff$/i])
  if (efTuff) blocks["etfuturum:tuff"] = { all: efTuff }
  const efBlackstone = pick(efDoms, [/^blackstone$/i])
  if (efBlackstone) blocks["etfuturum:blackstone"] = { all: efBlackstone }
  const efBasalt = pick(efDoms, [/^basalt_side$/i, /^basalt$/i])
  const efBasaltTop = pick(efDoms, [/^basalt_top$/i]) || efBasalt
  if (efBasalt) blocks["etfuturum:basalt"] = { top: efBasaltTop, bottom: efBasaltTop, side: efBasalt }
  const efCobbledDeep = pick(efDoms, [/^cobbled_deepslate$/i])
  if (efCobbledDeep) blocks["etfuturum:cobbled_deepslate"] = { all: efCobbledDeep }
  const efCopper = pick(efDoms, [/^copper_block$/i])
  if (efCopper) blocks["etfuturum:copper_block"] = { all: efCopper }
  const efMagma = pick(efDoms, [/^magma$/i])
  if (efMagma) blocks["etfuturum:magma"] = { all: efMagma, emissive: true }
  const efCalcite = pick(efDoms, [/^calcite$/i])
  if (efCalcite) blocks["etfuturum:calcite"] = { all: efCalcite }
  const efAmethyst = pick(efDoms, [/^amethyst_block$/i])
  if (efAmethyst) blocks["etfuturum:amethyst_block"] = { all: efAmethyst }
  const efGrassPathTop = pick(efDoms, [/^dirt_path_top$/i, /^grass_path_top$/i])
  const efGrassPathSide = pick(efDoms, [/^dirt_path_side$/i, /^grass_path_side$/i]) || efGrassPathTop
  if (efGrassPathTop) blocks["etfuturum:grass_path"] = { top: efGrassPathTop, bottom: "minecraft:dirt", side: efGrassPathSide }
  const efBarrelTop = pick(efDoms, [/^barrel_top$/i])
  const efBarrelSide = pick(efDoms, [/^barrel_side$/i])
  const efBarrelBot = pick(efDoms, [/^barrel_bottom$/i]) || efBarrelTop
  if (efBarrelSide) blocks["etfuturum:barrel"] = { top: efBarrelTop || efBarrelSide, bottom: efBarrelBot || efBarrelSide, side: efBarrelSide }

  // Et Futurum Metal Barrels (copper, iron, silver, gold, diamond, obsidian, netherite, darksteel)
  const metalBarrelDoms = ["etfuturum", "metalbarrels"]
  for (const tier of ["copper", "iron", "silver", "gold", "diamond", "obsidian", "netherite", "darksteel"]) {
    const bTop = pick(metalBarrelDoms, [new RegExp(`^(metalbarrels/)?${tier}_barrel_top$`, "i")])
    const bSide = pick(metalBarrelDoms, [new RegExp(`^(metalbarrels/)?${tier}_barrel_side$`, "i")])
    const bBot = pick(metalBarrelDoms, [new RegExp(`^(metalbarrels/)?${tier}_barrel_bottom$`, "i")]) || bTop
    if (bSide) {
      blocks[`etfuturum:${tier}_barrel`] = { top: bTop || bSide, bottom: bBot || bSide, side: bSide }
    }
  }

  // --- GregTech 5u (EXACT BlockCasings1..12 verified from GT5u bytecode) ---
  const gtDoms = ["gregtech"]
  const gtBronze = pick(gtDoms, [/^iconsets\/machine_bronze_side$/i])
  const gtBronzePlatedBricks = pick(gtDoms, [/^iconsets\/machine_bronzeplatedbricks$/i]) || gtBronze
  const gtHeatProof = pick(gtDoms, [/^iconsets\/machine_heatproofcasing$/i])
  const gtSteel = pick(gtDoms, [/^iconsets\/machine_casing_solid_steel$/i, /^iconsets\/machine_steel_side$/i])
  const gtFrost = pick(gtDoms, [/^iconsets\/machine_casing_frost_proof$/i])
  const gtStainless = pick(gtDoms, [/^iconsets\/machine_casing_clean_stainlesssteel$/i])
  const gtTitanium = pick(gtDoms, [/^iconsets\/machine_casing_stable_titanium$/i])
  const gtTungsten = pick(gtDoms, [/^iconsets\/machine_casing_robust_tungstensteel$/i])
  const gtPtfe = pick(gtDoms, [/^iconsets\/machine_casing_chemically_inert$/i])
  const gtPtfePipe = pick(gtDoms, [/^iconsets\/machine_casing_pipe_polytetrafluoroethylene$/i]) || gtPtfe
  const gtPbiPipe = pick(gtDoms, [/^iconsets\/machine_casing_pipe_polybenzimidazole$/i]) || gtPtfe
  const gtVent = pick(gtDoms, [/^iconsets\/machine_casing_vent$/i])
  const gtVentT2 = pick(gtDoms, [/^iconsets\/machine_casing_vent_t2$/i]) || gtVent
  const gtDenseBricks = pick(gtDoms, [/^iconsets\/machine_casing_densebricks$/i])
  const gtPrimWoodSide = pick(gtDoms, [/^iconsets\/primitive_wooden_casing_side$/i])
  const gtPrimWoodTop = pick(gtDoms, [/^iconsets\/primitive_wooden_casing_top$/i]) || gtPrimWoodSide
  const gtRadProof = pick(gtDoms, [/^iconsets\/machine_casing_radiationproof$/i])
  const gtFusionGlass = pick(gtDoms, [/^iconsets\/machine_casing_fusion_glass$/i])
  const gtFireboxBronze = pick(gtDoms, [/^iconsets\/machine_casing_firebox_bronze$/i])
  const gtFireboxBronzeTop = pick(gtDoms, [/^iconsets\/machine_casing_firebox_bronze_top$/i]) || gtBronzePlatedBricks
  const gtFireboxSteel = pick(gtDoms, [/^iconsets\/machine_casing_firebox_steel$/i])
  const gtFireboxSteelTop = pick(gtDoms, [/^iconsets\/machine_casing_firebox_steel_top$/i]) || gtSteel
  const gtFireboxTitanium = pick(gtDoms, [/^iconsets\/machine_casing_firebox_titanium$/i])
  const gtFireboxTitaniumTop = pick(gtDoms, [/^iconsets\/machine_casing_firebox_titanium_top$/i]) || gtTitanium
  const gtFireboxTungsten = pick(gtDoms, [/^iconsets\/machine_casing_firebox_tungstensteel$/i])
  const gtFireboxTungstenTop = pick(gtDoms, [/^iconsets\/machine_casing_firebox_tungstensteel_top$/i]) || gtTungsten
  const gtGearBronze = pick(gtDoms, [/^iconsets\/machine_casing_gearbox_bronze$/i])
  const gtGearSteel = pick(gtDoms, [/^iconsets\/machine_casing_gearbox_steel$/i])
  const gtGearTitanium = pick(gtDoms, [/^iconsets\/machine_casing_gearbox_titanium$/i])
  const gtGearTungsten = pick(gtDoms, [/^iconsets\/machine_casing_gearbox_tungstensteel$/i])
  const gtPipeBronze = pick(gtDoms, [/^iconsets\/machine_casing_pipe_bronze$/i])
  const gtPipeSteel = pick(gtDoms, [/^iconsets\/machine_casing_pipe_steel$/i])
  const gtPipeTitanium = pick(gtDoms, [/^iconsets\/machine_casing_pipe_titanium$/i])
  const gtPipeTungsten = pick(gtDoms, [/^iconsets\/machine_casing_pipe_tungstensteel$/i])
  const gtMachineTop = pick(gtDoms, [/^iconsets\/machine_lv_top$/i, /^iconsets\/machine_mv_top$/i, /^iconsets\/machine_8v_top$/i])
  const gtMachineSide = pick(gtDoms, [/^iconsets\/machine_lv_side$/i, /^iconsets\/machine_mv_side$/i, /^iconsets\/machine_8v_side$/i])
  const gtMachineBottom = pick(gtDoms, [/^iconsets\/machine_lv_bottom$/i, /^iconsets\/machine_mv_bottom$/i]) || gtMachineSide
  const gtGrate = pick(gtDoms, [/^iconsets\/machine_casing_grate$/i])
  const gtReinfConcrete = pick(gtDoms, [/^iconsets\/block_reinforced_concrete$/i])
  const gtPlascrete = pick(gtDoms, [/^iconsets\/block_plascrete$/i, /^iconsets\/machine_casing_clean_stainlesssteel$/i])
  const gtCokeOven = pick(gtDoms, [/^iconsets\/coke_oven_casing$/i])
  const gtGraniteBlack = pick(gtDoms, [/^iconsets\/granite_black_stone$/i])
  const gtGraniteRed = pick(gtDoms, [/^iconsets\/granite_red_stone$/i])
  const gtMarble = pick(gtDoms, [/^iconsets\/marble_stone$/i])
  const gtBasaltGt = pick(gtDoms, [/^iconsets\/basalt_stone$/i])
  const gtConcreteLight = pick(gtDoms, [/^iconsets\/concrete_light_stone$/i])
  const gtConcreteDark = pick(gtDoms, [/^iconsets\/concrete_dark_stone$/i])

  if (gtMachineSide) {
    blocks["gregtech:gt.blockmachines"] = { top: gtMachineTop || gtMachineSide, bottom: gtMachineBottom || gtMachineSide, side: gtMachineSide }
    if (gtSteel) {
      for (const pm of [2, 3, 4, 5, 6]) {
        blocks[`gregtech:gt.blockmachines:${pm}`] = { all: gtSteel }
      }
    }
  }

  // BlockCasings1 (gt.blockcasings:0..15): 0..9 = ULV..UV tier hulls, 10 = Bronze Plated Bricks, 11 = Heat Proof Invar
  const tierHullNames = ["ulv", "lv", "mv", "hv", "ev", "iv", "luv", "zpm", "uv"]
  for (let i = 0; i < tierHullNames.length; i++) {
    const tn = tierHullNames[i]
    const side = pick(gtDoms, [new RegExp(`^iconsets/machine_${tn}_side$`, "i")])
    const top = pick(gtDoms, [new RegExp(`^iconsets/machine_${tn}_top$`, "i")]) || side
    const bot = pick(gtDoms, [new RegExp(`^iconsets/machine_${tn}_bottom$`, "i")]) || side
    if (side) blocks[`gregtech:gt.blockcasings:${i}`] = { top, bottom: bot, side }
  }
  if (gtSteel || gtBronzePlatedBricks) {
    blocks["gregtech:gt.blockcasings"] = { all: gtSteel || gtBronzePlatedBricks }
    if (gtBronzePlatedBricks) blocks["gregtech:gt.blockcasings:10"] = { all: gtBronzePlatedBricks }
    if (gtHeatProof) blocks["gregtech:gt.blockcasings:11"] = { all: gtHeatProof }
  }

  // BlockCasings2 (gt.blockcasings2:0..15)
  if (gtSteel) {
    blocks["gregtech:gt.blockcasings2"] = { all: gtSteel }
    blocks["gregtech:gt.blockcasings2:0"] = { all: gtSteel }
    if (gtFrost) blocks["gregtech:gt.blockcasings2:1"] = { all: gtFrost }
    if (gtGearBronze) blocks["gregtech:gt.blockcasings2:2"] = { all: gtGearBronze }
    if (gtGearSteel) blocks["gregtech:gt.blockcasings2:3"] = { all: gtGearSteel }
    if (gtGearTitanium) blocks["gregtech:gt.blockcasings2:4"] = { all: gtGearTitanium }
    if (gtGearTungsten) blocks["gregtech:gt.blockcasings2:5"] = { all: gtGearTungsten }
    if (gtPipeBronze) blocks["gregtech:gt.blockcasings2:12"] = { all: gtPipeBronze }
    if (gtPipeSteel) blocks["gregtech:gt.blockcasings2:13"] = { all: gtPipeSteel }
    if (gtPipeTitanium) blocks["gregtech:gt.blockcasings2:14"] = { all: gtPipeTitanium }
    if (gtPipeTungsten) blocks["gregtech:gt.blockcasings2:15"] = { all: gtPipeTungsten }
  }

  // GT5u Frame Boxes (real GregTech frameGt cutout lattice + material RGB tint!)
  const gtFrameTex = texIndex.has("gregtech:materialicons/none/framegt")
    ? "gregtech:materialicons/none/framegt"
    : gtSteel
  if (gtFrameTex) {
    const frameMaterials = {
      19: "#80c8f0",  // Aluminium
      28: "#dca0f0",  // Titanium
      32: "#c8c8c8",  // Iron
      35: "#ff6400",  // Copper
      86: "#ffff1e",  // Gold
      300: "#e0842a", // Bronze
      301: "#ffb400", // Brass
      302: "#b4b478", // Invar
      304: "#80c8f0", // Aluminium alloy
      305: "#8c96a4", // Steel
      306: "#c8c8dc", // Stainless Steel
      316: "#6464a0", // TungstenSteel
      324: "#383838", // Naquadah
    }
    blocks["gregtech:gt.blockframes"] = { all: gtFrameTex, cutout: true, tint: "#94a3b8" }
    for (const [metaId, hex] of Object.entries(frameMaterials)) {
      blocks[`gregtech:gt.blockframes:${metaId}`] = { all: gtFrameTex, cutout: true, tint: hex }
    }
  }

  // BlockCasings3 (gt.blockcasings3:0..15): 10=Grate, 11=Cleanroom Filter Vent, 12=RadProof, 13..15=Fireboxes
  if (gtSteel) blocks["gregtech:gt.blockcasings3"] = { all: gtSteel }
  if (gtGrate) blocks["gregtech:gt.blockcasings3:10"] = { all: gtGrate }
  if (gtVent) blocks["gregtech:gt.blockcasings3:11"] = { all: gtVent }
  if (gtRadProof) blocks["gregtech:gt.blockcasings3:12"] = { all: gtRadProof }
  if (gtFireboxBronze) blocks["gregtech:gt.blockcasings3:13"] = { top: gtFireboxBronzeTop, bottom: gtFireboxBronzeTop, side: gtFireboxBronze }
  if (gtFireboxSteel) blocks["gregtech:gt.blockcasings3:14"] = { top: gtFireboxSteelTop, bottom: gtFireboxSteelTop, side: gtFireboxSteel }
  if (gtFireboxTungsten) blocks["gregtech:gt.blockcasings3:15"] = { top: gtFireboxTungstenTop, bottom: gtFireboxTungstenTop, side: gtFireboxTungsten }

  // BlockCasings4 (gt.blockcasings4:0..15): 0=Tungsten, 1=Stainless, 2=Titanium, 3=Ti Firebox, 4..5=Fusion Glass, 15=BBF Dense Firebricks!
  if (gtStainless) blocks["gregtech:gt.blockcasings4"] = { all: gtStainless }
  if (gtTungsten) blocks["gregtech:gt.blockcasings4:0"] = { all: gtTungsten }
  if (gtStainless) blocks["gregtech:gt.blockcasings4:1"] = { all: gtStainless }
  if (gtTitanium) blocks["gregtech:gt.blockcasings4:2"] = { all: gtTitanium }
  if (gtFireboxTitanium) blocks["gregtech:gt.blockcasings4:3"] = { top: gtFireboxTitaniumTop, bottom: gtFireboxTitaniumTop, side: gtFireboxTitanium }
  if (gtFusionGlass) {
    blocks["gregtech:gt.blockcasings4:4"] = { all: gtFusionGlass, transparent: true }
    blocks["gregtech:gt.blockcasings4:5"] = { all: gtFusionGlass, transparent: true }
  }
  if (gtDenseBricks) blocks["gregtech:gt.blockcasings4:15"] = { all: gtDenseBricks }

  // BlockCasings5 (gt.blockcasings5:0..11): Exact EBF Heating Coils
  const coilNames = [
    "cupronickel", "kanthal", "nichrome", "tungstensteel",
    "hssg", "naquadah", "naquadahalloy", "electrumflux",
    "awakeneddraconium", "hsss", "trinium", "infinity",
  ]
  for (let i = 0; i < coilNames.length; i++) {
    const tex = pick(gtDoms, [new RegExp(`^iconsets/machine_coil_${coilNames[i]}$`, "i")])
    if (tex) blocks[`gregtech:gt.blockcasings5:${i}`] = { all: tex, emissive: true }
  }
  if (blocks["gregtech:gt.blockcasings5:1"]) blocks["gregtech:gt.blockcasings5"] = blocks["gregtech:gt.blockcasings5:1"]

  // BlockCasings8 (PTFE & PTFE Pipe)
  if (gtPtfe) {
    blocks["gregtech:gt.blockcasings8"] = { all: gtPtfe }
    blocks["gregtech:gt.blockcasings8:0"] = { all: gtPtfe }
  }
  if (gtPtfePipe) blocks["gregtech:gt.blockcasings8:1"] = { all: gtPtfePipe }

  // BlockCasings9 (0=PBI Pipe, 1=Vent T2, 2=Primitive Wooden Casing)
  if (gtSteel) blocks["gregtech:gt.blockcasings9"] = { all: gtSteel }
  if (gtPbiPipe) blocks["gregtech:gt.blockcasings9:0"] = { all: gtPbiPipe }
  if (gtVentT2) blocks["gregtech:gt.blockcasings9:1"] = { all: gtVentT2 }
  if (gtPrimWoodSide) blocks["gregtech:gt.blockcasings9:2"] = { top: gtPrimWoodTop, bottom: gtPrimWoodTop, side: gtPrimWoodSide }

  // BlockCasings12 (0=Coke Oven Casing)
  if (gtCokeOven) {
    blocks["gregtech:gt.blockcasings12"] = { all: gtCokeOven }
    blocks["gregtech:gt.blockcasings12:0"] = { all: gtCokeOven }
  }

  if (gtBronze) blocks["gregtech:gt.blockreinforced:0"] = { all: gtBronze }
  if (gtTungsten) blocks["gregtech:gt.blockreinforced:1"] = { all: gtTungsten }
  if (gtPlascrete) blocks["gregtech:gt.blockreinforced:2"] = { all: gtPlascrete }
  if (gtReinfConcrete) blocks["gregtech:gt.blockreinforced"] = { all: gtReinfConcrete }
  if (gtGraniteBlack) blocks["gregtech:gt.blockgranites"] = { all: gtGraniteBlack }
  if (gtGraniteRed) blocks["gregtech:gt.blockgranites:8"] = { all: gtGraniteRed }
  if (gtMarble) blocks["gregtech:gt.blockstones"] = { all: gtMarble }
  if (gtBasaltGt) blocks["gregtech:gt.blockstones:8"] = { all: gtBasaltGt }
  if (gtConcreteLight) blocks["gregtech:gt.blockconcretes"] = { all: gtConcreteLight }
  if (gtConcreteDark) blocks["gregtech:gt.blockconcretes:0"] = { all: gtConcreteDark }

  // Default fallback for GT ores (stone type is dynamically resolved in textureAtlas.ts by meta/1000!)
  if (texIndex.has("minecraft:iron_ore")) {
    for (const k of ["gregtech:gt.blockores", "gregtech:gt.blockores2", "gregtech:gt.blockores3", "gregtech:gt.blockores7", "gregtech:gt.blockores8"]) {
      blocks[k] = { all: "minecraft:iron_ore" }
    }
  }

  // --- KekzTech (LSC) ---
  const kzCasing = pick(["kekztech", "gregtech"], [/lsc.*casing/i, /tfft/i])
  const kzGlass = pick(["kekztech", "gregtech"], [/lsc.*glass/i])
  if (kzCasing) blocks["kekztech:kekztech_lsc_casing"] = { all: kzCasing }
  if (kzGlass) blocks["kekztech:kekztech_lsc_glass"] = { all: kzGlass, transparent: true }

  // --- Applied Energistics 2 ---
  const aeDoms = ["appliedenergistics2", "ae2fc"]
  const aeCtrl = pick(aeDoms, [/^blockcontrollerpowered$/i, /^blockcontrollerlights$/i, /^blockcontroller$/i])
  const aeDrive = pick(aeDoms, [/^blockdrive$/i])
  const aeCraft = pick(aeDoms, [/^blockcraftingunit$/i, /^blockcraftingstorage$/i])
  const aeGlass = pick(aeDoms, [/^blockquartzglass$/i])
  const aeFluix = pick(aeDoms, [/^blockfluix$/i])
  const aeIface = pick(aeDoms, [/^blockinterface$/i])
  if (aeCtrl) blocks["appliedenergistics2:tile.BlockController"] = { all: aeCtrl, emissive: true }
  if (aeDrive) blocks["appliedenergistics2:tile.BlockDrive"] = { all: aeDrive }
  if (aeCraft) blocks["appliedenergistics2:tile.BlockCraftingUnit"] = { all: aeCraft }
  if (aeGlass) blocks["appliedenergistics2:tile.BlockQuartzGlass"] = { all: aeGlass, transparent: true }
  if (aeFluix) blocks["appliedenergistics2:tile.BlockFluix"] = { all: aeFluix }
  if (aeIface) blocks["appliedenergistics2:tile.BlockInterface"] = { all: aeIface }

  // --- Chisel (EXACT meta-to-variant mapping, non-CTM single tiles!) ---
  const chiselFactoryVariants = [
    "factory/dots", "factory/rust2", "factory/rust", "factory/platex",
    "factory/wireframewhite", "factory/wireframe", "factory/hazard", "factory/hazardorange",
    "factory/circuit", "factory/metalbox-side", "factory/goldplate", "factory/goldplating",
    "factory/grinder", "factory/plating", "factory/rustplates", "factory/column-top",
  ]
  for (let i = 0; i < chiselFactoryVariants.length; i++) {
    const k = `chisel:${chiselFactoryVariants[i]}`
    if (texIndex.has(k)) blocks[`chisel:factoryblock:${i}`] = { all: k }
  }
  if (texIndex.has("chisel:factory/dots")) blocks["chisel:factoryblock"] = { all: "chisel:factory/dots" }

  const chLab = pick(["chisel"], [/^laboratory\/wallpanel$/i, /^laboratory\/largetile$/i, /^laboratory\/smalltile$/i])
  if (chLab) blocks["chisel:laboratoryblock"] = { all: chLab }
  const chCobble = pick(["chisel"], [/^cobblestone\/terrain-cob-brickaligned$/i, /^cobblestone\/terrain-cob-detailedbrick$/i])
  if (chCobble) blocks["chisel:cobblestone"] = { all: chCobble }
  if (texIndex.has("minecraft:torch_on")) blocks["chisel:torch10"] = { all: "minecraft:torch_on", cutout: true, emissive: true }

  // --- BuildCraft Oil ---
  const bcOil = pick(["buildcraftenergy"], [/^fluids\/oil_still$/i])
  if (bcOil) blocks["BuildCraft|Energy:blockOil"] = { all: bcOil, transparent: true }

  // --- Thaumcraft ---
  const tcGwLeaf = pick(["thaumcraft"], [/^greatwoodleaves$/i])
  const tcSwLeaf = pick(["thaumcraft"], [/^silverwoodleaves$/i])
  const tcGwSide = pick(["thaumcraft"], [/^greatwoodside$/i])
  const tcGwTop = pick(["thaumcraft"], [/^greatwoodtop$/i]) || tcGwSide
  const tcSwSide = pick(["thaumcraft"], [/^silverwoodside$/i])
  const tcSwTop = pick(["thaumcraft"], [/^silverwoodtop$/i]) || tcSwSide
  const tcSwKnotSide = pick(["thaumcraft"], [/^silverwoodknotside$/i]) || tcSwSide
  const tcSwKnotTop = pick(["thaumcraft"], [/^silverwoodknottop$/i]) || tcSwTop
  if (tcGwLeaf) blocks["Thaumcraft:blockMagicalLeaves:0"] = { all: tcGwLeaf, cutout: true }
  if (tcSwLeaf) blocks["Thaumcraft:blockMagicalLeaves:1"] = { all: tcSwLeaf, cutout: true }
  if (tcGwLeaf) blocks["Thaumcraft:blockMagicalLeaves"] = { all: tcGwLeaf, cutout: true }
  // Thaumcraft:blockMagicalLog meta 0..15:
  // (meta & 3): 0 = Greatwood, 1 = Silverwood, 2 = Silverwood Node Knot
  // (meta & 12): 0 = Y-vertical, 4 = X-horizontal, 8 = Z-horizontal, 12 = all-bark
  const tcLogTypes = [
    { top: tcGwTop, side: tcGwSide },
    { top: tcSwTop, side: tcSwSide },
    { top: tcSwKnotTop, side: tcSwKnotSide },
  ]
  for (let species = 0; species < tcLogTypes.length; species++) {
    const t = tcLogTypes[species]
    if (!t.side) continue
    blocks[`Thaumcraft:blockMagicalLog:${species}`] = { top: t.top, bottom: t.top, side: t.side }
    blocks[`Thaumcraft:blockMagicalLog:${species | 4}`] = { top: t.side, bottom: t.side, north: t.side, south: t.side, east: t.top, west: t.top }
    blocks[`Thaumcraft:blockMagicalLog:${species | 8}`] = { top: t.side, bottom: t.side, north: t.top, south: t.top, east: t.side, west: t.side }
    blocks[`Thaumcraft:blockMagicalLog:${species | 12}`] = { all: t.side }
  }
  if (tcGwSide) blocks["Thaumcraft:blockMagicalLog"] = { top: tcGwTop, bottom: tcGwTop, side: tcGwSide }
  const tcCandle = pick(["thaumcraft"], [/^candle$/i])
  if (tcCandle) blocks["Thaumcraft:blockCandle"] = { all: tcCandle, emissive: true }

  // --- Natura Clouds & Berry Bushes ---
  const natWhite = pick(["natura"], [/^cloud_white$/i])
  const natGray = pick(["natura"], [/^cloud_gray$/i])
  const natDark = pick(["natura"], [/^cloud_dark$/i])
  const natSulfur = pick(["natura"], [/^cloud_sulfur$/i])
  if (natWhite) blocks["Natura:Cloud:0"] = { all: natWhite, transparent: true }
  if (natGray) blocks["Natura:Cloud:1"] = { all: natGray, transparent: true }
  if (natDark) blocks["Natura:Cloud:2"] = { all: natDark, transparent: true }
  if (natSulfur) blocks["Natura:Cloud:3"] = { all: natSulfur, transparent: true }
  if (natWhite) blocks["Natura:Cloud"] = { all: natWhite, transparent: true }

  const owBerries = ["raspberry", "blueberry", "blackberry", "maloberry"]
  const netherBerries = ["blightberry", "duskberry", "skyberry", "stingberry"]
  for (let meta = 0; meta < 16; meta++) {
    const ripe = meta >= 12
    const owName = owBerries[meta & 3]
    const owTex = pick(["natura"], [new RegExp(`^${owName}${ripe ? "_ripe" : ""}_fancy$`, "i"), new RegExp(`^${owName}_fancy$`, "i")])
    if (owTex) blocks[`Natura:BerryBush:${meta}`] = { all: owTex, cutout: true }
    const nbName = netherBerries[meta & 3]
    const nbTex = pick(["natura"], [new RegExp(`^${nbName}${ripe ? "_ripe" : ""}_fancy$`, "i"), new RegExp(`^${nbName}_fancy$`, "i")])
    if (nbTex) blocks[`Natura:NetherBerryBush:${meta}`] = { all: nbTex, cutout: true }
  }
  if (blocks["Natura:BerryBush:12"]) blocks["Natura:BerryBush"] = blocks["Natura:BerryBush:12"]
  if (blocks["Natura:NetherBerryBush:12"]) blocks["Natura:NetherBerryBush"] = blocks["Natura:NetherBerryBush:12"]

  // --- ExtraUtilities Lapis Caelestis / Greenscreen (0..15 dye colors) ---
  const euGreen = pick(["extrautils"], [/^greenscreen$/i])
  if (euGreen) {
    for (let i = 0; i < 16; i++) {
      blocks[`ExtraUtilities:greenscreen:${i}`] = { all: euGreen, tint: DYE_HEX[i], emissive: true }
    }
    blocks["ExtraUtilities:greenscreen"] = { all: euGreen, emissive: true }
  }

  // --- BiomesOPlenty ---
  const bopAsh = pick(["biomesoplenty"], [/^ashblock$/i, /^ash$/i])
  if (bopAsh) blocks["BiomesOPlenty:ash"] = { all: bopAsh }
  const bopOvergrown = pick(["biomesoplenty"], [/^overgrownnetherrack/i])
  if (bopOvergrown) blocks["BiomesOPlenty:overgrownNetherrack"] = { all: bopOvergrown }
  const bopFoliage = pick(["biomesoplenty"], [/^shortgrass$/i, /^mediumgrass$/i])
  if (bopFoliage) blocks["BiomesOPlenty:foliage"] = { all: bopFoliage, cutout: true, tint: "#6ab04c" }
  const bopIvy = pick(["biomesoplenty"], [/^ivy$/i])
  if (bopIvy) blocks["BiomesOPlenty:ivy"] = { all: bopIvy, cutout: true, tint: "#4f8f3b" }
  const bopLeaves = pick(["biomesoplenty"], [/^leaves_pine_fancy$/i, /^leaves_fir_fancy$/i, /^leaves_.*_fancy$/i])
  if (bopLeaves) {
    for (const k of ["leaves1", "leaves2", "leaves3", "leaves4", "colorizedLeaves1", "colorizedLeaves2"]) {
      blocks[`BiomesOPlenty:${k}`] = { all: bopLeaves, cutout: true, tint: "#4f943c" }
    }
  }
  const bopLogSide = pick(["biomesoplenty"], [/^log_fir_side$/i, /^log_pine_side$/i, /^log_.*_side$/i])
  const bopLogTop = pick(["biomesoplenty"], [/^log_fir_heart$/i, /^log_pine_heart$/i, /^log_.*_heart$/i]) || bopLogSide
  if (bopLogSide) {
    for (const n of ["logs1", "logs2", "logs3", "logs4"]) {
      blocks[`BiomesOPlenty:${n}`] = { top: bopLogTop, bottom: bopLogTop, side: bopLogSide }
    }
  }
  // --- Biomes O' Plenty exact flowers (0..15), flowers2 (0..8), plants (0..15), lilies, mud, mushrooms ---
  const bopFlowers = [
    "clover", "swampflower", "deadbloom", "glowflower", "hydrangea", "cosmos", "daffodil", "wildflower",
    "violet", "anemone", "lilyflower", "enderlotus", "bromeliad", "eyebulbbottom", "eyebulbtop", "dandelion",
  ]
  for (let i = 0; i < bopFlowers.length; i++) {
    const tk = pick(["biomesoplenty"], [new RegExp(`^${bopFlowers[i]}$`, "i")])
    if (tk) blocks[`BiomesOPlenty:flowers:${i}`] = { all: tk, cutout: true, ...(i === 3 ? { emissive: true } : {}) }
  }
  if (blocks["BiomesOPlenty:flowers:5"]) blocks["BiomesOPlenty:flowers"] = blocks["BiomesOPlenty:flowers:5"]

  const bopFlowers2 = [
    "hibiscus", "lilyofthevalley", "burningblossom", "lavender", "goldenrod", "bluebells", "minersdelight", "icyiris", "rose",
  ]
  for (let i = 0; i < bopFlowers2.length; i++) {
    const tk = pick(["biomesoplenty"], [new RegExp(`^${bopFlowers2[i]}$`, "i")])
    if (tk) blocks[`BiomesOPlenty:flowers2:${i}`] = { all: tk, cutout: true, ...(i === 2 ? { emissive: true } : {}) }
  }
  if (blocks["BiomesOPlenty:flowers2:0"]) blocks["BiomesOPlenty:flowers2"] = blocks["BiomesOPlenty:flowers2:0"]

  const bopPlants = [
    "deadgrass", "desertgrass", "desertsprouts", "dunegrass", "spectralfern", "thorn", "wildrice", "cattail",
    "rivercane", "cattailtop", "cattailbottom", "wildcarrot", "cactus", "witherwart", "reed", "root",
  ]
  for (let i = 0; i < bopPlants.length; i++) {
    const tk = pick(["biomesoplenty"], [new RegExp(`^${bopPlants[i]}$`, "i")])
    if (tk) blocks[`BiomesOPlenty:plants:${i}`] = { all: tk, cutout: true }
  }
  if (blocks["BiomesOPlenty:plants:0"]) blocks["BiomesOPlenty:plants"] = blocks["BiomesOPlenty:plants:0"]
  const bopLily = pick(["biomesoplenty"], [/^mediumlily$/i, /^smalllily$/i, /^tinylily$/i])
  if (bopLily) blocks["BiomesOPlenty:lilyBop"] = { all: bopLily, cutout: true }
  const bopMud = pick(["biomesoplenty"], [/^mud$/i])
  if (bopMud) blocks["BiomesOPlenty:mud"] = { all: bopMud }
  const bopGrassTop = pick(["biomesoplenty"], [/^grass_top$/i, /^origingrass1$/i])
  if (bopGrassTop) blocks["BiomesOPlenty:bopGrass"] = { all: bopGrassTop }
  const bopMush = pick(["biomesoplenty"], [/^glowshroom$/i, /^flatmushroom$/i, /^bluemilk$/i])
  if (bopMush) blocks["BiomesOPlenty:mushrooms"] = { all: bopMush, cutout: true, emissive: true }

  // --- Tinkers' Construct (Smeltery, Drain, Faucet, Casting Table/Basin, Tool Station/Forge, Slime) ---
  const tcSearedBrick = pick(["tinker"], [/^searedbrick$/i, /^nether_searedbrick$/i])
  const tcSearedStone = pick(["tinker"], [/^searedstone$/i, /^nether_searedstone$/i]) || tcSearedBrick
  const tcSearedCobble = pick(["tinker"], [/^searedcobble$/i]) || tcSearedStone
  const tcSearedPaver = pick(["tinker"], [/^searedpaver$/i]) || tcSearedStone
  const tcSearedCracked = pick(["tinker"], [/^searedbrickcracked$/i]) || tcSearedBrick
  const tcSearedRoad = pick(["tinker"], [/^searedroad$/i]) || tcSearedStone
  const tcSearedFancy = pick(["tinker"], [/^searedbrickfancy$/i]) || tcSearedBrick
  const tcSearedSquare = pick(["tinker"], [/^searedbricksquare$/i]) || tcSearedBrick
  const tcSearedWindow = pick(["tinker"], [/^searedwindow_side$/i])
  const tcSearedWindowTop = pick(["tinker"], [/^searedwindow_top$/i]) || tcSearedWindow
  const tcSearedGauge = pick(["tinker"], [/^searedgague_side$/i]) || tcSearedWindow
  const tcSearedGaugeTop = pick(["tinker"], [/^searedgague_top$/i]) || tcSearedGauge
  const tcSmelteryCtrl = pick(["tinker"], [/^smeltery_inactive$/i, /^nether_smeltery_inactive$/i]) || tcSearedBrick
  const tcSmelterySide = pick(["tinker"], [/^smeltery_side$/i, /^nether_smeltery_side$/i]) || tcSearedBrick
  const tcDrainOut = pick(["tinker"], [/^drain_out$/i, /^nether_drain_out$/i]) || tcSearedStone
  const tcDrainSide = pick(["tinker"], [/^drain_side$/i, /^nether_drain_side$/i]) || tcSearedBrick
  const tcDrainBasin = pick(["tinker"], [/^drain_basin$/i, /^nether_drain_basin$/i]) || tcDrainOut
  const tcCastTop = pick(["tinker"], [/^castingtable_top$/i]) || tcSearedStone
  const tcCastSide = pick(["tinker"], [/^castingtable_side$/i]) || tcSearedStone
  const tcCastBot = pick(["tinker"], [/^castingtable_bottom$/i]) || tcSearedStone
  const tcBasinTop = pick(["tinker"], [/^blockcast_top$/i]) || tcSearedStone
  const tcBasinSide = pick(["tinker"], [/^blockcast_side$/i]) || tcSearedStone
  const tcBasinBot = pick(["tinker"], [/^blockcast_bottom$/i]) || tcSearedStone
  const tcFaucet = pick(["tinker"], [/^faucet$/i, /^nether_faucet$/i]) || tcSearedStone
  if (tcSearedBrick) {
    blocks["TConstruct:SearedBrick"] = { all: tcSearedBrick }
    blocks["TConstruct:Smeltery"] = { all: tcSearedBrick }
    blocks["TConstruct:Smeltery:0"] = { top: tcSearedStone, bottom: tcSearedStone, side: tcSmelterySide, front: tcSmelteryCtrl }
    blocks["TConstruct:Smeltery:1"] = { top: tcDrainSide, bottom: tcDrainSide, side: tcDrainSide, front: tcDrainOut, north: tcDrainBasin }
    blocks["TConstruct:Smeltery:2"] = { all: tcSearedBrick }
    if (tcSearedGauge) blocks["TConstruct:Smeltery:3"] = { top: tcSearedGaugeTop, bottom: tcSearedGaugeTop, side: tcSearedGauge, cutout: true }
    if (tcSearedWindow) blocks["TConstruct:Smeltery:4"] = { top: tcSearedWindowTop, bottom: tcSearedWindowTop, side: tcSearedWindow, cutout: true }
    blocks["TConstruct:Smeltery:5"] = { all: tcSearedStone }
    blocks["TConstruct:Smeltery:6"] = { all: tcSearedCobble }
    blocks["TConstruct:Smeltery:7"] = { all: tcSearedPaver }
    blocks["TConstruct:Smeltery:8"] = { all: tcSearedCracked }
    blocks["TConstruct:Smeltery:9"] = { all: tcSearedRoad }
    blocks["TConstruct:Smeltery:10"] = { all: tcSearedFancy }
    blocks["TConstruct:Smeltery:11"] = { all: tcSearedSquare }
    blocks["TConstruct:SearedBlock"] = { top: tcCastTop, bottom: tcCastBot, side: tcCastSide }
    blocks["TConstruct:SearedBlock:0"] = { top: tcCastTop, bottom: tcCastBot, side: tcCastSide }
    blocks["TConstruct:SearedBlock:1"] = { all: tcFaucet }
    blocks["TConstruct:SearedBlock:2"] = { top: tcBasinTop, bottom: tcBasinBot, side: tcBasinSide }
    blocks["TConstruct:SearedBlockNether:0"] = { top: tcCastTop, bottom: tcCastBot, side: tcCastSide }
    blocks["TConstruct:SearedBlockNether:1"] = { all: tcFaucet }
    blocks["TConstruct:SearedBlockNether:2"] = { top: tcBasinTop, bottom: tcBasinBot, side: tcBasinSide }
    blocks["TConstruct:CraftedSoil"] = { all: tcSearedCobble }
  }
  const tcCraftTop = pick(["tinker"], [/^craftingstation_top$/i])
  const tcCraftSide = pick(["tinker"], [/^craftingstation_side$/i])
  const tcCraftBot = pick(["tinker"], [/^craftingstation_bottom$/i]) || tcCraftSide
  const tcTsTop = pick(["tinker"], [/^toolstation_top$/i]) || tcCraftTop
  const tcTsSide = pick(["tinker"], [/^toolstation_side$/i]) || tcCraftSide
  const tcTsBot = pick(["tinker"], [/^toolstation_bottom$/i]) || tcTsSide
  const tcTfTop = pick(["tinker"], [/^toolforge_top$/i]) || tcTsTop
  const tcTfSide = pick(["tinker"], [/^toolforge_iron$/i, /^toolforge_steel$/i]) || tcSearedBrick || tcTsSide
  if (tcCraftTop && tcCraftSide) {
    blocks["TConstruct:CraftingStation"] = { top: tcCraftTop, bottom: tcCraftBot, side: tcCraftSide }
    blocks["TConstruct:CraftingSlab"] = { top: tcCraftTop, bottom: tcCraftBot, side: pick(["tinker"], [/^craftingstation_slab_side$/i]) || tcCraftSide }
    blocks["TConstruct:ToolStationBlock"] = { top: tcTsTop, bottom: tcTsBot, side: tcTsSide }
    blocks["TConstruct:ToolStationBlock:0"] = { top: tcTsTop, bottom: tcTsBot, side: tcTsSide }
    const woods = ["oak", "spruce", "birch", "jungle"]
    for (let i = 0; i < 4; i++) {
      const pbT = pick(["tinker"], [new RegExp(`^partbuilder_${woods[i]}_top$`, "i")]) || tcTsTop
      const pbS = pick(["tinker"], [new RegExp(`^partbuilder_${woods[i]}_side$`, "i")]) || tcTsSide
      const pbB = pick(["tinker"], [new RegExp(`^partbuilder_${woods[i]}_bottom$`, "i")]) || pbS
      blocks[`TConstruct:ToolStationBlock:${1 + i}`] = { top: pbT, bottom: pbB, side: pbS }
      const stT = pick(["tinker"], [new RegExp(`^stenciltable_${woods[i]}_top$`, "i")]) || tcTsTop
      const stS = pick(["tinker"], [new RegExp(`^stenciltable_${woods[i]}_side$`, "i")]) || tcTsSide
      const stB = pick(["tinker"], [new RegExp(`^stenciltable_${woods[i]}_bottom$`, "i")]) || stS
      blocks[`TConstruct:ToolStationBlock:${10 + i}`] = { top: stT, bottom: stB, side: stS }
    }
    const pcT = pick(["tinker"], [/^patternchest_top$/i]) || tcTsTop
    const pcS = pick(["tinker"], [/^patternchest_side$/i]) || tcTsSide
    const pcB = pick(["tinker"], [/^patternchest_bottom$/i]) || pcS
    blocks["TConstruct:ToolStationBlock:5"] = { top: pcT, bottom: pcB, side: pcS }
    blocks["TConstruct:ToolForgeBlock"] = { top: tcTfTop, bottom: tcTsBot, side: tcTfSide }
    blocks["TConstruct:Armor.DryingRack"] = { all: tcCraftSide }
  }
  const tcSlimeBlue = pick(["tinker"], [/^slime_blue$/i])
  if (tcSlimeBlue) blocks["TConstruct:slime.gel"] = { all: tcSlimeBlue, transparent: true }
  const tcLavaTankTop = pick(["tinker"], [/^lavatank_top$/i])
  const tcLavaTankSide = pick(["tinker"], [/^lavatank_side$/i])
  if (tcLavaTankSide) {
    blocks["TConstruct:LavaTank"] = { top: tcLavaTankTop || tcLavaTankSide, bottom: tcLavaTankTop || tcLavaTankSide, side: tcLavaTankSide, cutout: true }
  }
  const tcSlimeLeaf = pick(["tinker"], [/^slimeleaves/i]) || (texIndex.has("minecraft:leaves_oak") ? "minecraft:leaves_oak" : null)
  if (tcSlimeLeaf) blocks["TConstruct:slime.leaves"] = { all: tcSlimeLeaf, cutout: true, tint: "#4cd9c0" }

  const sdFront1 = pick(["storagedrawers"], [/^drawers_oak_front_1$/i])
  const sdFront2 = pick(["storagedrawers"], [/^drawers_oak_front_2$/i]) || sdFront1
  const sdFront4 = pick(["storagedrawers"], [/^drawers_oak_front_4$/i]) || sdFront1
  const sdSide = pick(["storagedrawers"], [/^drawers_oak_side$/i]) || sdFront1
  const sdCompSide = pick(["storagedrawers"], [/^drawers_comp_side$/i]) || sdSide
  const sdCtrl = pick(["storagedrawers"], [/^drawers_controller_front$/i]) || sdCompSide
  if (sdFront1) {
    blocks["StorageDrawers:fullDrawers1"] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront1 }
    blocks["StorageDrawers:fullDrawers2"] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront2 }
    blocks["StorageDrawers:fullDrawers4"] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront4 }
    blocks["StorageDrawers:halfDrawers2"] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront2 }
    blocks["StorageDrawers:halfDrawers4"] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront4 }
    blocks["StorageDrawers:fullCustom1"] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront1 }
    blocks["StorageDrawers:fullCustom2"] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront2 }
    blocks["StorageDrawers:fullCustom4"] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront4 }
    blocks["StorageDrawers:controller"] = { top: sdCompSide, bottom: sdCompSide, side: sdCompSide, front: sdCtrl }
    blocks["StorageDrawers:controllerSlave"] = { all: sdCompSide }
  }

  // --- Forestry (Trees, Leaves, Hives, Apiary, Alveary, Factory Machines) ---
  const forBark = pick(["forestry"], [/^wood\/bark\.larch$/i, /^wood\/bark\.pine$/i, /^wood\/bark\.oak$/i, /^wood\/bark\./i])
  const forHeart = pick(["forestry"], [/^wood\/heart\.larch$/i, /^wood\/heart\.pine$/i, /^wood\/heart\./i]) || forBark
  if (forBark) {
    for (const k of ["Forestry:logs", "Forestry:logsFireproof", "Forestry:planks", "Forestry:planksFireproof"]) {
      blocks[k] = { top: forHeart, bottom: forHeart, side: forBark }
    }
  }
  const forLeaves = pick(["forestry"], [/^leaves\/deciduous\.fancy$/i, /^leaves\/conifers\.fancy$/i, /^leaves\/deciduous\.plain$/i])
  if (forLeaves) {
    blocks["Forestry:leaves"] = { all: forLeaves, cutout: true, tint: "#4e9a3d" }
  } else if (texIndex.has("minecraft:leaves_oak")) {
    blocks["Forestry:leaves"] = { all: "minecraft:leaves_oak", cutout: true, tint: "#4e9a3d" }
  }
  const forAlvPlain = pick(["forestry"], [/^apiculture\/alveary\.plain$/i])
  const forAlvBot = pick(["forestry"], [/^apiculture\/alveary\.bottom$/i]) || forAlvPlain
  const forAlvEnt = pick(["forestry"], [/^apiculture\/alveary\.entrance$/i]) || forAlvPlain
  const forAlvSwarm = pick(["forestry"], [/^apiculture\/alveary\.swarmer\.off$/i]) || forAlvPlain
  const forAlvFan = pick(["forestry"], [/^apiculture\/alveary\.fan\.off$/i]) || forAlvPlain
  const forAlvHeat = pick(["forestry"], [/^apiculture\/alveary\.heater\.off$/i]) || forAlvPlain
  const forAlvValve = pick(["forestry"], [/^apiculture\/alveary\.valve$/i]) || forAlvPlain
  const forAlvStab = pick(["forestry"], [/^apiculture\/alveary\.stabiliser$/i]) || forAlvPlain
  const forAlvSieve = pick(["forestry"], [/^apiculture\/alveary\.sieve$/i]) || forAlvPlain
  if (forAlvPlain) {
    blocks["Forestry:alveary"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvPlain }
    blocks["Forestry:alveary:0"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvPlain }
    blocks["Forestry:alveary:1"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvEnt }
    blocks["Forestry:alveary:2"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvSwarm }
    blocks["Forestry:alveary:3"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvFan }
    blocks["Forestry:alveary:4"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvHeat }
    blocks["Forestry:alveary:5"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvValve }
    blocks["Forestry:alveary:6"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvStab }
    blocks["Forestry:alveary:7"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvSieve }
    // ExtraBees Alveary extensions (meta 0..7) use REAL 64x32 Techne ModelBlock sheets sliced into 16x16 faces!
    const ebMetaNames = [
      "mutator",      // 0: AlvearyMutator.png
      "frame",        // 1: AlvearyFrame.png
      "rainshield",   // 2: AlvearyRainShield.png
      "lighting",     // 3: AlvearyLighting.png
      "stimulator",   // 4: AlvearyStimulator.png
      "hatchery",     // 5: AlvearyHatchery.png
      "transmission", // 6: AlvearyTransmission.png
      "unlighting",   // 7: AlvearyUnlighting.png
    ]
    blocks["ExtraBees:alveary"] = { top: forAlvBot, bottom: forAlvBot, side: forAlvPlain }
    for (let mi = 0; mi < ebMetaNames.length; mi++) {
      const nm = ebMetaNames[mi]
      const tTop = texIndex.has(`extrabees:alveary_${nm}_top`) ? `extrabees:alveary_${nm}_top` : forAlvBot
      const tBot = texIndex.has(`extrabees:alveary_${nm}_bottom`) ? `extrabees:alveary_${nm}_bottom` : tTop
      const tSide = texIndex.has(`extrabees:alveary_${nm}_side`) ? `extrabees:alveary_${nm}_side` : forAlvPlain
      blocks[`ExtraBees:alveary:${mi}`] = { top: tTop, bottom: tBot, side: tSide }
    }
  }
  const hiveSide = pick(["forestry"], [/^beehives\/beehive\.1\.side$/i])
  const hiveTop = pick(["forestry"], [/^beehives\/beehive\.1\.top$/i]) || hiveSide
  if (hiveSide) {
    blocks["ExtraBees:hive"] = { top: hiveTop, bottom: hiveTop, side: hiveSide }
    blocks["Forestry:beehives"] = { top: hiveTop, bottom: hiveTop, side: hiveSide }
  }
  const apiaryBot = pick(["forestry"], [/^apiary\.0$/i])
  const apiaryTop = pick(["forestry"], [/^apiary\.1$/i]) || apiaryBot
  const apiarySide = pick(["forestry"], [/^apiary\.2$/i, /^apiary\.4$/i]) || apiaryTop
  const apiaryFront = pick(["forestry"], [/^apiary\.4$/i, /^apiary\.2$/i]) || apiarySide
  if (apiarySide) {
    blocks["Forestry:apiculture"] = { top: apiaryTop, bottom: apiaryBot || apiaryTop, side: apiarySide, front: apiaryFront }
    blocks["Forestry:apiculture:0"] = { top: apiaryTop, bottom: apiaryBot || apiaryTop, side: apiarySide, front: apiaryFront }
  }
  const bhBot = pick(["forestry"], [/^beehouse\.0$/i])
  const bhTop = pick(["forestry"], [/^beehouse\.1$/i]) || bhBot
  const bhSide = pick(["forestry"], [/^beehouse\.2$/i, /^beehouse\.4$/i]) || bhTop
  const bhFront = pick(["forestry"], [/^beehouse\.4$/i, /^beehouse\.2$/i]) || bhSide
  if (bhSide) {
    blocks["Forestry:apiculture:2"] = { top: bhTop, bottom: bhBot || bhTop, side: bhSide, front: bhFront }
  }
  // Forestry Factory TESR machines (Forestry:factory:0..7)
  const forFactoryNames = ["bottler", "carpenter", "centrifuge", "fermenter", "moistener", "squeezer", "still", "rainmaker"]
  for (let i = 0; i < forFactoryNames.length; i++) {
    const nm = forFactoryNames[i]
    const tBase = pick(["forestry"], [new RegExp(`^${nm}_base$`, "i"), new RegExp(`^${nm}\\.0$`, "i")])
    const tSide = pick(["forestry"], [new RegExp(`^${nm}\\.0$`, "i"), new RegExp(`^${nm}_base$`, "i")]) || tBase
    if (tBase) blocks[`Forestry:factory:${i}`] = { top: tBase, bottom: tBase, side: tSide, front: tSide }
  }
  if (blocks["Forestry:factory:1"]) blocks["Forestry:factory"] = blocks["Forestry:factory:1"]
  // Forestry Factory Plain machines (Forestry:factory2:0=fabricator, 1=raintank, 2=worktable)
  const fabBot = pick(["forestry"], [/^fabricator\.0$/i])
  const fabTop = pick(["forestry"], [/^fabricator\.1$/i]) || fabBot
  const fabSide = pick(["forestry"], [/^fabricator\.2$/i]) || fabTop
  const fabFront = pick(["forestry"], [/^fabricator\.3$/i, /^fabricator\.4$/i]) || fabSide
  if (fabSide) blocks["Forestry:factory2:0"] = { top: fabTop, bottom: fabBot || fabTop, side: fabSide, front: fabFront }
  const rtTop = pick(["forestry"], [/^raintank\.0$/i])
  const rtSide = pick(["forestry"], [/^raintank\.1$/i]) || rtTop
  if (rtSide) blocks["Forestry:factory2:1"] = { top: rtTop, bottom: rtTop, side: rtSide }
  const wtBot = pick(["forestry"], [/^worktable\.0$/i])
  const wtTop = pick(["forestry"], [/^worktable\.1$/i]) || wtBot
  const wtSide = pick(["forestry"], [/^worktable\.2$/i]) || wtTop
  const wtFront = pick(["forestry"], [/^worktable\.3$/i, /^worktable\.4$/i]) || wtSide
  if (wtSide) blocks["Forestry:factory2:2"] = { top: wtTop, bottom: wtBot || wtTop, side: wtSide, front: wtFront }
  if (blocks["Forestry:factory2:0"]) blocks["Forestry:factory2"] = blocks["Forestry:factory2:0"]

  // --- OpenComputers (Cases, Screens, Keyboards, Racks, Cables, Peripherals) ---
  const ocPick = (name) => pick(["opencomputers"], [new RegExp(`^${name}$`, "i")])
  const ocCaseTop = ocPick("casetop") || ocPick("generictop")
  const ocCaseSide = ocPick("caseside") || ocPick("genericside")
  const ocCaseFront = ocPick("casefront") || ocCaseSide
  const ocTierTints = ["#cbd5e1", "#facc15", "#38bdf8", "#c084fc"]
  const ocCaseBlocks = ["OpenComputers:case1", "OpenComputers:case2", "OpenComputers:case3", "OpenComputers:caseCreative"]
  if (ocCaseSide) {
    for (let i = 0; i < ocCaseBlocks.length; i++) {
      blocks[ocCaseBlocks[i]] = {
        top: ocCaseTop || ocCaseSide,
        bottom: ocCaseTop || ocCaseSide,
        side: ocCaseSide,
        front: ocCaseFront,
        tint: ocTierTints[i],
      }
    }
  }
  const ocScrFront = ocPick("screen/f") || ocCaseFront
  const ocScrBack = ocPick("screen/b") || ocCaseSide
  const ocScrSide = ocPick("screen/b2") || ocScrBack
  const ocScreenBlocks = ["OpenComputers:screen1", "OpenComputers:screen2", "OpenComputers:screen3"]
  if (ocScrFront) {
    for (let i = 0; i < ocScreenBlocks.length; i++) {
      blocks[ocScreenBlocks[i]] = {
        top: ocScrSide,
        bottom: ocScrSide,
        side: ocScrSide,
        front: ocScrFront,
        tint: ocTierTints[i],
      }
    }
  }
  const ocKb = ocPick("keyboard") || ocCaseTop
  if (ocKb) blocks["OpenComputers:keyboard"] = { all: ocKb }
  const ocCable = ocPick("cablepart") || ocPick("cablecap")
  if (ocCable) blocks["OpenComputers:cable"] = { all: ocCable }
  const ocSimpleMap = [
    ["OpenComputers:adapter", "adaptertop", "adapterside", "adapterside"],
    ["OpenComputers:assembler", "assemblertop", "assemblerside", "assemblerside"],
    ["OpenComputers:capacitor", "capacitortop", "capacitorside", "capacitorside"],
    ["OpenComputers:charger", "generictop", "chargerside", "chargerfront"],
    ["OpenComputers:disassembler", "disassemblertop", "disassemblerside", "disassemblerside"],
    ["OpenComputers:diskDrive", "generictop", "diskdriveside", "diskdrivefront"],
    ["OpenComputers:geolyzer", "geolyzertop", "geolyzerside", "geolyzerside"],
    ["OpenComputers:hologram1", "hologramtop0", "hologramside", "hologramside"],
    ["OpenComputers:hologram2", "hologramtop1", "hologramside", "hologramside"],
    ["OpenComputers:microcontroller", "microcontrollertop", "microcontrollerside", "microcontrollerfront"],
    ["OpenComputers:motionSensor", "motionsensortop", "motionsensorside", "motionsensorside"],
    ["OpenComputers:netSplitter", "netsplittertop", "netsplitterside", "netsplitterside"],
    ["OpenComputers:powerConverter", "generictop", "powerconverterside", "powerconverterside"],
    ["OpenComputers:powerDistributor", "powerdistributortop", "powerdistributorside", "powerdistributorside"],
    ["OpenComputers:printer", "printertop", "printerside", "printerside"],
    ["OpenComputers:rack", "generictop", "rackside", "rackfront"],
    ["OpenComputers:raid", "generictop", "raidside", "raidfront"],
    ["OpenComputers:redstone", "redstonetop", "redstonesouth", "redstonenorth"],
    ["OpenComputers:relay", "switchtop", "switchside", "switchside"],
    ["OpenComputers:switch", "switchtop", "switchside", "switchside"],
    ["OpenComputers:transposer", "transposertop", "transposerside", "transposerside"],
  ]
  for (const [bId, tTop, tSide, tFront] of ocSimpleMap) {
    const s = ocPick(tSide) || ocCaseSide
    const t = ocPick(tTop) || s
    const f = ocPick(tFront) || s
    if (s) blocks[bId] = { top: t, bottom: t, side: s, front: f }
  }

  // --- Galacticraft Core / Mars / Asteroids / GalaxySpace / VendingMachine ---
  const gcPick = (dom, name) => pick([dom], [new RegExp(`^${name}$`, "i")])
  const gcMachTop = gcPick("galacticraftcore", "machine") || gcPick("galacticraftcore", "machine_side")
  const gcMachSide = gcPick("galacticraftcore", "machine_side") || gcMachTop
  const gcColFan = gcPick("galacticraftcore", "machine_collector_fan") || gcMachSide
  const gcOxyOut = gcPick("galacticraftcore", "machine_oxygen_output") || gcMachSide
  const gcOxyIn = gcPick("galacticraftcore", "machine_oxygen_input") || gcMachSide
  const gcComp1 = gcPick("galacticraftcore", "machine_compressor_1") || gcPick("galacticraftcore", "compressor") || gcMachSide
  const gcDecomp1 = gcPick("galacticraftcore", "machine_decompressor_1") || gcComp1
  const gcFuelLoad = gcPick("galacticraftcore", "machine_fuelloader") || gcMachSide
  const gcSealer = gcPick("galacticraftcore", "machine_sealer") || gcMachSide
  const gcDistFan = gcPick("galacticraftcore", "machine_distributor_fan") || gcMachSide
  const gcLaunchPad = gcPick("galacticraftcore", "launch_pad") || gcMachTop
  const gcCargoPad = gcPick("galacticraftcore", "cargo_pad") || gcLaunchPad
  const gcOxyPipe = gcPick("galacticraftcore", "enclosed_oxygen_pipe") || gcMachSide
  const gcAlWire = gcPick("galacticraftcore", "aluminumwire") || gcMachSide
  const gcAlWireH = gcPick("galacticraftcore", "aluminumwireheavy") || gcAlWire
  const gcAirlock = gcPick("galacticraftcore", "airlock_off") || gcMachSide
  const gcAirlockCtrl = gcPick("galacticraftcore", "airlock_control_off") || gcAirlock
  const gcAirlockSeal = gcPick("galacticraftcore", "airlock_on_1") || gcAirlock
  const gcOxyTank = gcPick("galacticraftcore", "oxygenstoragemodule_16") || gcMachSide
  const gcEnergyMod = gcPick("galacticraftcore", "energystoragemodule_16") || gcMachSide
  const gcCoalGen = gcPick("galacticraftcore", "coalgenerator") || gcMachSide
  const gcElecComp = gcPick("galacticraftcore", "electric_compressor") || gcComp1
  const gcElecFurn = gcPick("galacticraftcore", "electricfurnace") || gcMachSide
  const gcCircFab = gcPick("galacticraftcore", "circuit_fabricator") || gcMachSide
  const gcCargoLoad = gcPick("galacticraftcore", "machine_cargoloader") || gcMachSide
  const gcCargoUnload = gcPick("galacticraftcore", "machine_cargounloader") || gcMachSide
  const gcDecoAl = gcPick("galacticraftcore", "deco_aluminium_1") || gcMachTop
  if (gcMachTop) {
    blocks["GalacticraftCore:tile.oxygenCollector"] = { top: gcMachTop, bottom: gcMachTop, side: gcColFan, front: gcOxyOut }
    blocks["GalacticraftCore:tile.oxygenCompressor"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcComp1 }
    blocks["GalacticraftCore:tile.oxygenCompressor:4"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcDecomp1 }
    blocks["GalacticraftCore:tile.oxygenCompressor:5"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcDecomp1 }
    blocks["GalacticraftCore:tile.oxygenCompressor:6"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcDecomp1 }
    blocks["GalacticraftCore:tile.oxygenCompressor:7"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcDecomp1 }
    blocks["GalacticraftCore:tile.oxygenDistributor"] = { top: gcMachTop, bottom: gcMachTop, side: gcDistFan, front: gcDistFan }
    blocks["GalacticraftCore:tile.oxygenSealer"] = { top: gcSealer, bottom: gcMachTop, side: gcMachSide, front: gcOxyIn }
    blocks["GalacticraftCore:tile.fuelLoader"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcFuelLoad }
    blocks["GalacticraftCore:tile.refinery"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcFuelLoad }
    blocks["GalacticraftCore:tile.landingPad"] = { all: gcLaunchPad }
    blocks["GalacticraftCore:tile.landingPadFull"] = { all: gcLaunchPad }
    blocks["GalacticraftCore:tile.landingPadFull:1"] = { all: gcCargoPad }
    blocks["GalacticraftCore:tile.rocketWorkbench"] = { top: gcMachTop, bottom: gcDecoAl, side: gcMachSide, front: gcCircFab }
    blocks["GalacticraftCore:tile.oxygenPipe"] = { all: gcOxyPipe, cutout: true }
    blocks["GalacticraftCore:tile.aluminumWire"] = { all: gcAlWire }
    blocks["GalacticraftCore:tile.aluminumWire:1"] = { all: gcAlWireH }
    blocks["GalacticraftCore:tile.airLockFrame"] = { all: gcAirlock }
    blocks["GalacticraftCore:tile.airLockFrame:1"] = { all: gcAirlockCtrl }
    blocks["GalacticraftCore:tile.airLockSeal"] = { all: gcAirlockSeal, transparent: true }
    blocks["GalacticraftCore:tile.machine"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcCoalGen }
    blocks["GalacticraftCore:tile.machine2"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcElecComp }
    blocks["GalacticraftCore:tile.machine2:4"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcCircFab }
    blocks["GalacticraftCore:tile.machine2:8"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcOxyTank }
    blocks["GalacticraftCore:tile.machineTiered"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcEnergyMod }
    blocks["GalacticraftCore:tile.machineTiered:4"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcElecFurn }
    blocks["GalacticraftCore:tile.cargo"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcCargoLoad }
    blocks["GalacticraftCore:tile.cargo:4"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcCargoUnload }
    blocks["GalacticraftCore:tile.solar"] = { top: gcMachTop, bottom: gcDecoAl, side: gcMachSide }
  }
  const gcMarsLaunch = gcPick("galacticraftmars", "launchcontroller")
  if (gcMarsLaunch && gcMachTop) {
    blocks["GalacticraftMars:tile.marsMachine"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcMarsLaunch }
    blocks["GalacticraftMars:tile.marsMachine:8"] = { top: gcMachTop, bottom: gcMachTop, side: gcMachSide, front: gcMarsLaunch }
  }
  const vmCasing = pick(["vendingmachine"], [/^vending_machine_casing$/i])
  const vmFrontOn = pick(["vendingmachine"], [/^vending_machine_front_on$/i])
  if (vmCasing) {
    blocks["vendingmachine:casing"] = { all: vmCasing }
    blocks["vendingmachine:casing:0"] = { all: vmCasing }
    if (vmFrontOn) blocks["vendingmachine:vendingmachine"] = { top: vmCasing, bottom: vmCasing, side: vmCasing, front: vmFrontOn }
  }

  // --- Railcraft (EXACT EnumMachineAlpha & EnumMachineBeta with sliced horizontal tiles #0=top, #1=side!) ---
  const rcSlice = (baseKey, idx) => (texIndex.has(`${baseKey}#${idx}`) ? `${baseKey}#${idx}` : baseKey)
  const rcCoke = pick(["railcraft"], [/^coke\.oven$/i])
  const rcBlast = pick(["railcraft"], [/^blast\.furnace$/i])
  const rcWaterTank = pick(["railcraft"], [/^tank\.water$/i])
  const rcIronWall = pick(["railcraft"], [/^tank\.iron\.wall$/i])
  const rcIronGauge = pick(["railcraft"], [/^tank\.iron\.gauge$/i])
  const rcIronValve = pick(["railcraft"], [/^tank\.iron\.valve$/i])
  const rcBoilerLow = pick(["railcraft"], [/^boiler\.tank\.pressure\.low$/i])
  const rcBoilerHigh = pick(["railcraft"], [/^boiler\.tank\.pressure\.high$/i])
  const rcFireSolid = pick(["railcraft"], [/^boiler\.firebox\.solid$/i])
  const rcFireFluid = pick(["railcraft"], [/^boiler\.firebox\.liquid$/i])
  if (rcCoke) blocks["Railcraft:machine.alpha:7"] = { top: rcSlice(rcCoke, 0), bottom: rcSlice(rcCoke, 0), side: rcSlice(rcCoke, 1) }
  if (rcBlast) blocks["Railcraft:machine.alpha:12"] = { top: rcSlice(rcBlast, 0), bottom: rcSlice(rcBlast, 0), side: rcSlice(rcBlast, 1) }
  if (rcWaterTank) blocks["Railcraft:machine.alpha:14"] = { top: rcSlice(rcWaterTank, 0), bottom: rcSlice(rcWaterTank, 0), side: rcSlice(rcWaterTank, 1) }
  else if (texIndex.has("minecraft:planks_oak")) blocks["Railcraft:machine.alpha:14"] = { all: "minecraft:planks_oak" }
  if (rcCoke) blocks["Railcraft:machine.alpha"] = { top: rcSlice(rcCoke, 0), bottom: rcSlice(rcCoke, 0), side: rcSlice(rcCoke, 1) }
  if (rcIronWall) blocks["Railcraft:machine.beta:0"] = { top: rcSlice(rcIronWall, 0), bottom: rcSlice(rcIronWall, 0), side: rcSlice(rcIronWall, 1) }
  if (rcIronGauge) blocks["Railcraft:machine.beta:1"] = { all: rcIronGauge, transparent: true }
  if (rcIronValve) blocks["Railcraft:machine.beta:2"] = { top: rcSlice(rcIronValve, 0), bottom: rcSlice(rcIronValve, 0), side: rcSlice(rcIronValve, 1) }
  if (rcBoilerLow) blocks["Railcraft:machine.beta:3"] = { top: rcSlice(rcBoilerLow, 0), bottom: rcSlice(rcBoilerLow, 0), side: rcSlice(rcBoilerLow, 1) }
  if (rcBoilerHigh) blocks["Railcraft:machine.beta:4"] = { top: rcSlice(rcBoilerHigh, 0), bottom: rcSlice(rcBoilerHigh, 0), side: rcSlice(rcBoilerHigh, 1) }
  if (rcFireSolid) blocks["Railcraft:machine.beta:5"] = { top: rcSlice(rcFireSolid, 0), bottom: rcSlice(rcFireSolid, 0), side: rcSlice(rcFireSolid, 1) }
  if (rcFireFluid) blocks["Railcraft:machine.beta:6"] = { top: rcSlice(rcFireFluid, 0), bottom: rcSlice(rcFireFluid, 0), side: rcSlice(rcFireFluid, 1) }
  if (rcIronWall) blocks["Railcraft:machine.beta"] = { top: rcSlice(rcIronWall, 0), bottom: rcSlice(rcIronWall, 0), side: rcSlice(rcIronWall, 1) }

  // --- BuildCraft Tanks & OpenBlocks Elevator/Tank & ExtraUtilities Pipes ---
  const bcTankSide = pick(["buildcraftfactory"], [/^tankblock\/side$/i])
  const bcTankTop = pick(["buildcraftfactory"], [/^tankblock\/topbottom$/i]) || bcTankSide
  if (bcTankSide) {
    blocks["BuildCraft|Factory:tankBlock"] = { top: bcTankTop, bottom: bcTankTop, side: bcTankSide, cutout: true }
  }
  const obElev = pick(["openblocks"], [/^elevator$/i])
  const obElevRot = pick(["openblocks"], [/^elevator_rot$/i]) || obElev
  const obTank = pick(["openblocks"], [/^tank$/i])
  if (obElev) {
    blocks["OpenBlocks:elevator"] = { all: obElev }
    for (let i = 0; i < 16; i++) {
      blocks[`OpenBlocks:elevator:${i}`] = i === 0 ? { all: obElev } : { all: obElev, tint: DYE_HEX[i] }
    }
  }
  if (obElevRot) blocks["OpenBlocks:elevator_rotating"] = { all: obElevRot }
  if (obTank) blocks["OpenBlocks:tank"] = { all: obTank, cutout: true }

  // --- ExtraUtilities (Trash Cans 0=Item, 1=Fluid, 2=Energy, Pipes, Transfer Nodes) ---
  const euPipe = pick(["extrautils"], [/^pipes$/i])
  if (euPipe) {
    blocks["ExtraUtilities:pipes"] = { all: euPipe }
    blocks["ExtraUtilities:extractor_base"] = { all: euPipe }
  }
  const euTrashSide = pick(["extrautils"], [/^trashcan$/i])
  const euTrashTop = pick(["extrautils"], [/^trashcan_top$/i]) || euTrashSide
  const euTrashBot = pick(["extrautils"], [/^trashcan_bottom$/i]) || euTrashSide
  const euTrash1Side = pick(["extrautils"], [/^trashcan1$/i]) || euTrashSide
  const euTrash1Top = pick(["extrautils"], [/^trashcan1_top$/i]) || euTrashTop
  const euTrash1Bot = pick(["extrautils"], [/^trashcan1_bottom$/i]) || euTrashBot
  const euTrash2Side = pick(["extrautils"], [/^trashcan2$/i]) || euTrashSide
  const euTrash2Top = pick(["extrautils"], [/^trashcan2_top$/i]) || euTrashTop
  const euTrash2Bot = pick(["extrautils"], [/^trashcan2_bottom$/i]) || euTrashBot
  if (euTrashSide) {
    blocks["ExtraUtilities:trashcan"] = { top: euTrashTop, bottom: euTrashBot, side: euTrashSide }
    blocks["ExtraUtilities:trashcan:0"] = { top: euTrashTop, bottom: euTrashBot, side: euTrashSide }
    blocks["ExtraUtilities:trashcan:1"] = { top: euTrash1Top, bottom: euTrash1Bot, side: euTrash1Side }
    blocks["ExtraUtilities:trashcan:2"] = { top: euTrash2Top, bottom: euTrash2Bot, side: euTrash2Side }
  }

  // --- Thaumcraft (Aura Nodes, Nitor, Warded Jars, Pedestals, Runic Matrix, Crucible, Alembics, Lamps, Tables, Plants, Tubes) ---
  const tcPick = (name) => pick(["thaumcraft"], [new RegExp(`^${name}$`, "i")])
  const tcJarSide = tcPick("jar_side") || (texIndex.has("minecraft:glass") ? "minecraft:glass" : null)
  const tcJarTop = tcPick("jar_top") || tcJarSide
  const tcJarBot = tcPick("jar_bottom") || tcJarTop
  const tcJarVoidSide = tcPick("jar_side_void") || tcJarSide
  const tcJarVoidTop = tcPick("jar_top_void") || tcJarTop
  if (tcJarSide) {
    blocks["Thaumcraft:blockJar"] = { top: tcJarTop, bottom: tcJarBot, side: tcJarSide, cutout: true }
    blocks["Thaumcraft:blockJar:0"] = { top: tcJarTop, bottom: tcJarBot, side: tcJarSide, cutout: true }
    blocks["Thaumcraft:blockJar:3"] = { top: tcJarVoidTop, bottom: tcJarBot, side: tcJarVoidSide, cutout: true }
    blocks["MagicBees:effectJar"] = { top: tcJarTop, bottom: tcJarBot, side: tcJarSide, cutout: true }
  }
  const tcGlow = tcPick("animatedglow") || tcPick("crystal") || (texIndex.has("minecraft:glowstone") ? "minecraft:glowstone" : null)
  if (tcGlow) {
    blocks["Thaumcraft:blockAiry:0"] = { all: tcGlow, emissive: true, transparent: true, tint: "#a8e6ff" }
    blocks["Thaumcraft:blockAiry:1"] = { all: tcGlow, emissive: true, transparent: true, tint: "#ffd166" }
  }
  const tcArcStone = tcPick("arcane_stone")
  const tcPedSide = tcPick("pedestal_side") || tcArcStone
  const tcPedTop = tcPick("pedestal_top") || tcArcStone
  const tcAlFurnFront = tcPick("al_furnace_front_off") || tcArcStone
  const tcAlFurnSide = tcPick("al_furnace_side") || tcArcStone
  const tcAlFurnTop = tcPick("al_furnace_top") || tcArcStone
  const tcMatrix = tcPick("crystalframe") || tcArcStone
  const tcInfFurn = tcPick("furnace0") || tcArcStone
  if (tcArcStone) {
    blocks["Thaumcraft:blockStoneDevice"] = { all: tcArcStone }
    blocks["Thaumcraft:blockStoneDevice:0"] = { top: tcAlFurnTop, bottom: tcAlFurnTop, side: tcAlFurnSide, front: tcAlFurnFront }
    blocks["Thaumcraft:blockStoneDevice:1"] = { top: tcPedTop, bottom: tcPedTop, side: tcPedSide }
    blocks["Thaumcraft:blockStoneDevice:2"] = { all: tcMatrix, emissive: true }
    blocks["Thaumcraft:blockStoneDevice:3"] = { top: tcPedTop, bottom: tcPedTop, side: tcPedSide }
    blocks["Thaumcraft:blockStoneDevice:4"] = { all: tcArcStone }
    blocks["Thaumcraft:blockStoneDevice:9"] = { all: tcInfFurn }
    blocks["Thaumcraft:blockStoneDevice:11"] = { top: tcPedTop, bottom: tcPedTop, side: tcPedSide }
    blocks["ThaumicTinkerer:repairer"] = { top: tcPedTop, bottom: tcPedTop, side: tcPedSide }
    blocks["thaumicbases:blockSalisMundus"] = { all: tcArcStone, tint: "#c084fc", emissive: true }
  }
  const tcMetal = tcPick("metalbase") || (texIndex.has("minecraft:iron_block") ? "minecraft:iron_block" : null)
  const tcCrucSide = tcPick("crucible2") || tcPick("crucible1") || tcMetal
  const tcCrucTop = tcPick("crucible1") || tcCrucSide
  const tcCrucBot = tcPick("crucible3") || tcCrucSide
  const tcAlch = tcPick("alchemyblock") || tcMetal
  const tcAlchAdv = tcPick("alchemyblockadv") || tcAlch
  const tcLampSide = tcPick("lamp_side") || tcMetal
  const tcLampTop = tcPick("lamp_top") || tcLampSide
  const tcLampGrowSide = tcPick("lamp_grow_side") || tcLampSide
  const tcLampGrowTop = tcPick("lamp_grow_top") || tcLampTop
  const tcLampFertSide = tcPick("lamp_fert_side") || tcLampSide
  const tcLampFertTop = tcPick("lamp_fert_top") || tcLampTop
  if (tcMetal) {
    blocks["Thaumcraft:blockMetalDevice"] = { all: tcMetal }
    blocks["Thaumcraft:blockMetalDevice:0"] = { top: tcCrucTop, bottom: tcCrucBot, side: tcCrucSide }
    blocks["Thaumcraft:blockMetalDevice:1"] = { top: tcAlch, bottom: tcAlch, side: tcAlch }
    blocks["Thaumcraft:blockMetalDevice:2"] = { top: tcLampTop, bottom: tcLampTop, side: tcLampSide, emissive: true }
    blocks["Thaumcraft:blockMetalDevice:7"] = { top: tcLampGrowTop, bottom: tcLampGrowTop, side: tcLampGrowSide, emissive: true }
    blocks["Thaumcraft:blockMetalDevice:8"] = { top: tcLampFertTop, bottom: tcLampFertTop, side: tcLampFertSide, emissive: true }
    blocks["Thaumcraft:blockMetalDevice:9"] = { all: tcAlch }
    blocks["Thaumcraft:blockMetalDevice:10"] = { all: tcAlch }
    blocks["Thaumcraft:blockMetalDevice:11"] = { all: tcAlchAdv }
    blocks["Thaumcraft:blockTube"] = { all: tcPick("es_1") || tcMetal }
  }
  const tcWoodPlain = tcPick("woodplain") || (texIndex.has("minecraft:planks_oak") ? "minecraft:planks_oak" : null)
  const tcTableQuill = tcPick("tablequill") || tcWoodPlain
  if (tcWoodPlain) {
    blocks["Thaumcraft:blockTable"] = { top: tcTableQuill, bottom: tcWoodPlain, side: tcWoodPlain }
    blocks["Thaumcraft:blockTable:15"] = { top: tcArcStone || tcTableQuill, bottom: tcWoodPlain, side: tcWoodPlain }
    blocks["WitchingGadgets:WG_WoodenDevice"] = { all: tcWoodPlain }
  }
  const tcShimmer = tcPick("shimmerleaf")
  const tcCinder = tcPick("cinderpearl")
  const tcFlower = tcPick("flower") || tcShimmer
  if (tcShimmer) blocks["Thaumcraft:blockCustomPlant:2"] = { all: tcShimmer, cutout: true, emissive: true }
  if (tcCinder) blocks["Thaumcraft:blockCustomPlant:3"] = { all: tcCinder, cutout: true, emissive: true }
  if (tcFlower) blocks["Thaumcraft:blockCustomPlant"] = { all: tcFlower, cutout: true }

  // --- Botania (Mystical Flowers 0..15, Special Flowers, Mana Pool, Spreader, Petal Apothecary) ---
  for (let i = 0; i < 16; i++) {
    const bf = pick(["botania"], [new RegExp(`^alt/flower${i}$`, "i"), new RegExp(`^flower${i}$`, "i")])
    if (bf) {
      blocks[`Botania:flower:${i}`] = { all: bf, cutout: true }
      blocks[`Botania:shinyFlower:${i}`] = { all: bf, cutout: true, emissive: true }
    }
  }
  const botSpecial = pick(["botania"], [/^alt\/flowerglimmering0$/i, /^alt\/flower0$/i, /^flower0$/i])
  if (botSpecial) {
    blocks["Botania:flower"] = { all: botSpecial, cutout: true }
    blocks["Botania:specialFlower"] = { all: botSpecial, cutout: true, emissive: true }
  }
  const botLivingRock = pick(["botania"], [/^livingrock0$/i, /^livingrock$/i]) || (texIndex.has("minecraft:stone") ? "minecraft:stone" : null)
  const botLivingWood = pick(["botania"], [/^livingwood0$/i, /^livingwood$/i]) || (texIndex.has("minecraft:planks_spruce") ? "minecraft:planks_spruce" : null)
  if (botLivingRock) {
    blocks["Botania:pool"] = { all: botLivingRock }
    blocks["Botania:altar"] = { all: botLivingRock }
  }
  if (botLivingWood) blocks["Botania:spreader"] = { all: botLivingWood }

  // --- Trophies & Skulls (AmazingTrophies, TwilightForest, Vanilla Skull) ---
  const atPedestal = pick(["amazingtrophies"], [/^trophy_pedestal$/i]) || (texIndex.has("minecraft:stone_slab_top") ? "minecraft:stone_slab_top" : null)
  if (atPedestal) blocks["amazingtrophies:trophy"] = { all: atPedestal }
  if (texIndex.has("minecraft:planks_dark_oak") || texIndex.has("minecraft:planks_oak")) {
    blocks["TwilightForest:tile.TFTrophy"] = { all: texIndex.has("minecraft:planks_dark_oak") ? "minecraft:planks_dark_oak" : "minecraft:planks_oak" }
  }
  if (texIndex.has("minecraft:water_still")) {
    blocks["TwilightForest:tile.TFPortal"] = { all: "minecraft:water_still", transparent: true, emissive: true, tint: "#60a5fa" }
    blocks["personalspace:personalPortal"] = { all: "minecraft:water_still", transparent: true, emissive: true, tint: "#38bdf8" }
  }

  // --- EnderIO Capacitor Bank / Machines, IC2 Rubber, CookingForBlockheads, Et Futurum, Draconic, HEE, MagicBees, Misc ---
  const eioCapBank = pick(["enderio"], [/^capacitorbank$/i, /^capacitorbanksimple$/i])
  const eioCapSimple = pick(["enderio"], [/^capacitorbanksimple$/i]) || eioCapBank
  if (eioCapBank) {
    blocks["EnderIO:blockCapBank"] = { all: eioCapBank }
    blocks["EnderIO:blockCapBank:1"] = { all: eioCapSimple }
    blocks["EnderIO:blockCapBank:2"] = { all: eioCapBank }
  }
  const eioMach = pick(["enderio"], [/^machineside$/i, /^machinechassis$/i])
  if (eioMach) {
    blocks["EnderIO:blockSoulBinder"] = { all: eioMach }
    blocks["EnderIO:blockSliceAndSplice"] = { all: eioMach }
  }
  const ic2RubWood = pick(["ic2"], [/^blockrubwood$/i])
  const ic2RubLeaves = pick(["ic2"], [/^blockrubleaves$/i])
  const ic2MiningTip = pick(["ic2"], [/^machine\/blockminingtip$/i])
  const ic2DoorBot = pick(["ic2"], [/^blockdooralloy\.bottom$/i])
  const ic2DoorTop = pick(["ic2"], [/^blockdooralloy\.top$/i]) || ic2DoorBot
  if (ic2RubWood) blocks["IC2:blockRubWood"] = { all: ic2RubWood }
  if (ic2RubLeaves) blocks["IC2:blockRubLeaves"] = { all: ic2RubLeaves, cutout: true, tint: "#4f8f3c" }
  if (ic2MiningTip) blocks["IC2:blockMiningTip"] = { all: ic2MiningTip }
  if (ic2DoorBot) {
    blocks["IC2:blockDoorAlloy"] = { all: ic2DoorBot }
    for (let m = 0; m < 8; m++) blocks[`IC2:blockDoorAlloy:${m}`] = { all: ic2DoorBot }
    for (let m = 8; m < 16; m++) blocks[`IC2:blockDoorAlloy:${m}`] = { all: ic2DoorTop }
  }
  const ic2ItntTop = pick(["ic2"], [/^blockitnt_top$/i])
  const ic2ItntBot = pick(["ic2"], [/^blockitnt_bottom$/i]) || ic2ItntTop
  const ic2ItntSide = pick(["ic2"], [/^blockitnt_side$/i]) || ic2ItntTop
  if (ic2ItntSide) {
    blocks["IC2:blockITNT"] = { top: ic2ItntTop || ic2ItntSide, bottom: ic2ItntBot || ic2ItntSide, side: ic2ItntSide }
    blocks["IC2:blockITNT:0"] = { top: ic2ItntTop || ic2ItntSide, bottom: ic2ItntBot || ic2ItntSide, side: ic2ItntSide }
  }
  const ic2NukeTop = pick(["ic2"], [/^blocknuke_top$/i])
  const ic2NukeBot = pick(["ic2"], [/^blocknuke_bottom$/i]) || ic2NukeTop
  const ic2NukeSide = pick(["ic2"], [/^blocknuke_side$/i]) || ic2NukeTop
  if (ic2NukeSide) {
    blocks["IC2:blockNuke"] = { top: ic2NukeTop || ic2NukeSide, bottom: ic2NukeBot || ic2NukeSide, side: ic2NukeSide }
  }
  const rcBoneBrick = pick(["railcraft"], [/^brick\.bleachedbone$/i])
  if (rcBoneBrick) blocks["Railcraft:brick.bleachedbone"] = { all: rcBoneBrick }
  const malDoor = pick(["malisisdoors"], [/^door_factory$/i, /^door_iron_lower$/i])
  if (malDoor) blocks["malisisdoors:null"] = { all: malDoor }
  const gtMetalBlk = pick(["gregtech"], [/^materialicons\/none\/block1$/i])
  if (gtMetalBlk) {
    blocks["gregtech:gt.blockmetal7"] = { all: gtMetalBlk }
    blocks["gregtech:gt.blockmetal8"] = { all: gtMetalBlk }
  }
  const sdWork = pick(["storagedrawers"], [/^drawers_oak_side$/i])
  if (sdWork) blocks["StorageDrawers:framingTable"] = { all: sdWork }
  const genAlv = pick(["genetics"], [/^alveary$/i]) || forAlvPlain
  if (genAlv) blocks["Genetics:labMachine"] = { all: genAlv }
  const decChest = pick(["ironchest"], [/^obsidian_side$/i]) || (texIndex.has("minecraft:chest_normal_side") ? "minecraft:chest_normal_side" : null)
  if (decChest) blocks["miscutils:blockDecayablesChest"] = { all: decChest }
  if (ocCaseSide) blocks["pico8:pico8"] = { top: ocCaseTop || ocCaseSide, bottom: ocCaseTop || ocCaseSide, side: ocCaseSide, front: ocCaseFront || ocCaseSide }
  if (texIndex.has("minecraft:planks_oak")) blocks["BiblioCraft:BiblioClipboard"] = { all: "minecraft:planks_oak" }
  if (texIndex.has("minecraft:leaves_oak")) {
    for (const k of ["harvestcraft:pamPlum", "harvestcraft:pamWalnut", "harvestcraft:pamApple", "BiomesOPlenty:fruitBop"]) {
      blocks[k] = { all: "minecraft:leaves_oak", cutout: true, tint: "#65a30d" }
    }
  }

  const cfbTop = pick(["cookingforblockheads"], [/^cooking_table_top$/i])
  const cfbSide = pick(["cookingforblockheads"], [/^cooking_table_side$/i]) || cfbTop
  const cfbFront = pick(["cookingforblockheads"], [/^cooking_table_front$/i]) || cfbSide
  const cfbFloor = pick(["cookingforblockheads"], [/^white_kitchen_floor$/i])
  if (cfbTop) {
    blocks["cookingforblockheads:cookingtable"] = { top: cfbTop, bottom: cfbSide, side: cfbSide, front: cfbFront }
    for (const k of ["sink", "counter", "countercorner", "cookingoven", "fridge", "toaster", "toolrack"]) {
      blocks[`cookingforblockheads:${k}`] = { top: cfbTop, bottom: cfbSide, side: cfbSide, front: cfbFront }
    }
  }
  if (cfbFloor) blocks["cookingforblockheads:white_kitchen_floor"] = { all: cfbFloor }

  const efPick = (name) => pick(["etfuturum", "minecraft"], [new RegExp(`^${name}$`, "i")])
  const efAncientTop = efPick("ancient_debris_top")
  const efAncientSide = efPick("ancient_debris_side")
  if (efAncientSide) blocks["etfuturum:ancient_debris"] = { top: efAncientTop || efAncientSide, bottom: efAncientTop || efAncientSide, side: efAncientSide }
  const efBudAmethyst = efPick("budding_amethyst") || efPick("amethyst_block")
  const efBudCluster = efPick("amethyst_cluster") || efBudAmethyst
  if (efBudAmethyst) blocks["etfuturum:budding_amethyst"] = { all: efBudAmethyst }
  if (efBudCluster) blocks["etfuturum:amethyst_cluster_2"] = { all: efBudCluster, cutout: true, emissive: true }
  const efDeepRedstone = efPick("deepslate_redstone_ore")
  if (efDeepRedstone) blocks["etfuturum:deepslate_redstone_ore"] = { all: efDeepRedstone }
  const efChorusPlant = efPick("chorus_plant")
  const efChorusFlower = efPick("chorus_flower")
  if (efChorusPlant) blocks["etfuturum:chorus_plant"] = { all: efChorusPlant }
  if (efChorusFlower) blocks["etfuturum:chorus_flower"] = { all: efChorusFlower }
  const efLilyVal = efPick("lily_of_the_valley")
  if (efLilyVal) blocks["etfuturum:lily_of_the_valley"] = { all: efLilyVal, cutout: true }
  const efGlowLichen = efPick("glow_lichen")
  if (efGlowLichen) blocks["etfuturum:glow_lichen"] = { all: efGlowLichen, cutout: true, emissive: true }
  const efCaveVine = efPick("cave_vines") || efPick("cave_vines_plant")
  if (efCaveVine) {
    blocks["etfuturum:cave_vine"] = { all: efCaveVine, cutout: true }
    blocks["etfuturum:cave_vine_plant"] = { all: efCaveVine, cutout: true }
  }
  if (texIndex.has("minecraft:wool_colored_white")) blocks["etfuturum:white_bed"] = { all: "minecraft:wool_colored_white" }
  if (texIndex.has("minecraft:wool_colored_orange")) blocks["etfuturum:orange_bed"] = { all: "minecraft:wool_colored_orange" }
  if (texIndex.has("minecraft:planks_spruce")) blocks["etfuturum:sign_spruce"] = { all: "minecraft:planks_spruce" }

  const deOre = pick(["draconicevolution"], [/^draconium_ore/i, /^draconiumore/i])
  if (deOre) blocks["DraconicEvolution:draconiumOre"] = { all: deOre, emissive: true }
  const heeOre = pick(["hardcoreenderexpansion"], [/^end_powder_ore$/i])
  if (heeOre) blocks["HardcoreEnderExpansion:end_powder_ore"] = { all: heeOre, emissive: true }
  const heeObs = pick(["hardcoreenderexpansion"], [/^obsidian_special/i]) || (texIndex.has("minecraft:obsidian") ? "minecraft:obsidian" : null)
  if (heeObs) {
    blocks["HardcoreEnderExpansion:obsidian_special_glow"] = { all: heeObs, emissive: true }
    blocks["HardcoreEnderExpansion:essence_altar"] = { all: heeObs }
  }
  if (hiveSide) blocks["MagicBees:hive"] = { top: hiveTop, bottom: hiveTop, side: hiveSide }
  const natGlow = pick(["natura"], [/glowshroom/i]) || bopMush
  if (natGlow) blocks["Natura:purpleGlowshroom"] = { all: natGlow, cutout: true, emissive: true }
  if (texIndex.has("minecraft:flower_pot")) blocks["minecraft:flower_pot"] = { all: "minecraft:flower_pot" }
  if (texIndex.has("minecraft:cauldron_side")) {
    blocks["minecraft:cauldron"] = { top: "minecraft:cauldron_top", bottom: "minecraft:cauldron_bottom", side: "minecraft:cauldron_side" }
  }
  if (texIndex.has("minecraft:wool_colored_red")) blocks["minecraft:bed"] = { all: "minecraft:wool_colored_red" }
  if (texIndex.has("minecraft:lever")) blocks["minecraft:lever"] = { all: "minecraft:lever", cutout: true }
  if (texIndex.has("minecraft:fire_layer_0")) blocks["minecraft:fire"] = { all: "minecraft:fire_layer_0", cutout: true, emissive: true }
  if (texIndex.has("minecraft:stone")) blocks["minecraft:monster_egg"] = { all: "minecraft:stone" }
  if (texIndex.has("minecraft:flower_dandelion")) {
    blocks["fether:glow_flower"] = { all: "minecraft:flower_dandelion", cutout: true, emissive: true }
    blocks["fether:nether_garden"] = { all: "minecraft:flower_rose", cutout: true }
    blocks["ProjRed|Exploration:projectred.exploration.lily"] = { all: "minecraft:flower_blue_orchid", cutout: true }
  }

  const eioReservoir = pick(["enderio"], [/^reservoir$/i, /^reservoirmb$/i])
  if (eioReservoir) {
    blocks["EnderIO:blockReservoir"] = { all: eioReservoir, cutout: true }
  } else if (texIndex.has("minecraft:stonebrick")) {
    blocks["EnderIO:blockReservoir"] = { all: "minecraft:stonebrick" }
  }
  if (texIndex.has("minecraft:dirt")) blocks["Ztones:cleanDirt"] = { all: "minecraft:dirt" }
  if (texIndex.has("minecraft:farmland_wet")) blocks["RandomThings:fertilizedDirt_tilled"] = { top: "minecraft:farmland_wet", bottom: "minecraft:dirt", side: "minecraft:dirt" }
  if (texIndex.has("minecraft:end_stone")) blocks["Botania:endStoneBrick"] = { all: "minecraft:end_stone" }
  const lpBasic = pick(["logisticspipes"], [/^pipes\/new_texture\/basic$/i])
  if (lpBasic) blocks["LogisticsPipes:logisticsPipeBlock"] = { all: lpBasic, cutout: true }
  else if (gtSteel) blocks["LogisticsPipes:logisticsPipeBlock"] = { all: gtSteel }

  const eioConduit = pick(["enderio"], [/^conduitconnector$/i, /^machinechassis$/i])
  if (eioConduit) blocks["EnderIO:blockConduitBundle"] = { all: eioConduit }

  const ic2Pipe = pick(["ic2"], [/^machine\/blockminingpipe$/i])
  if (ic2Pipe) blocks["IC2:blockMiningPipe"] = { all: ic2Pipe }

  // --- IronChest (exact real textures per chest tier 0..9!) ---
  const ironChestMetaTiers = [
    "iron", "gold", "diamond", "copper", "silver",
    "crystal", "obsidian", "dirtchest9000", "netherite", "darksteel",
  ]
  for (let i = 0; i < ironChestMetaTiers.length; i++) {
    const t = ironChestMetaTiers[i]
    const front = pick(["ironchest"], [new RegExp(`^${t}_front$`, "i")])
    const side = pick(["ironchest"], [new RegExp(`^${t}_side$`, "i")]) || front
    const top = pick(["ironchest"], [new RegExp(`^${t}_top$`, "i")]) || side
    if (front) {
      blocks[`IronChest:BlockIronChest:${i}`] = {
        top,
        bottom: top,
        side,
        front,
        ...(t === "crystal" ? { transparent: true } : {}),
      }
    }
  }
  if (blocks["IronChest:BlockIronChest:0"]) {
    blocks["IronChest:BlockIronChest"] = blocks["IronChest:BlockIronChest:0"]
  } else if (texIndex.has("minecraft:iron_block")) {
    blocks["IronChest:BlockIronChest"] = { all: "minecraft:iron_block" }
  }

  // --- CropsNH Crop Sticks ---
  const cnhSticks = pick(["cropsnh"], [/^cropsticks$/i])
  if (cnhSticks) {
    blocks["cropsnh:cropSticks"] = { all: cnhSticks, cutout: true }
  } else if (texIndex.has("minecraft:planks_oak")) {
    blocks["cropsnh:cropSticks"] = { all: "minecraft:planks_oak", cutout: true }
  }

  // --- LogisticsPipes Solid Blocks ---
  const lpSolidBase = pick(["logisticspipes"], [/^lpsolidblock\/basetexture$/i, /^lpsolidblock\/1$/i])
  if (lpSolidBase) blocks["LogisticsPipes:logisticsSolidBlock"] = { all: lpSolidBase }

  // --- HarvestCraft gardens & ALL pam*Crop stages (0..7 -> crop_0..3) ---
  for (const g of ["grassgarden", "leafygarden", "tropicalgarden", "mushroomgarden", "textilegarden", "berrygarden"]) {
    const tk = `harvestcraft:${g}0`
    if (texIndex.has(tk)) blocks[`harvestcraft:${g}`] = { all: tk, cutout: true }
  }
  const hcCropNames = new Set()
  for (const k of texIndex.keys()) {
    const m = k.match(/^harvestcraft:([a-z0-9_]+)crop_[0-3]$/)
    if (m) hcCropNames.add(m[1])
  }
  for (const crop of hcCropNames) {
    for (let meta = 0; meta <= 7; meta++) {
      const stage = meta >= 7 ? 3 : meta >= 4 ? 2 : meta >= 2 ? 1 : 0
      const tk = texIndex.has(`harvestcraft:${crop}crop_${stage}`)
        ? `harvestcraft:${crop}crop_${stage}`
        : `harvestcraft:${crop}crop_3`
      if (texIndex.has(tk)) {
        blocks[`harvestcraft:pam${crop}Crop:${meta}`] = { all: tk, cutout: true }
      }
    }
    const maxTk = `harvestcraft:${crop}crop_3`
    if (texIndex.has(maxTk)) blocks[`harvestcraft:pam${crop}Crop`] = { all: maxTk, cutout: true }
  }

  // --- STRICT EXACT-NAME-ONLY auto-match for any extra snapshot blocks (NEVER overwrites vanilla/mod rules, NEVER substring!) ---
  for (const fullId of extraBlockIds) {
    if (!fullId || fullId.startsWith("minecraft:")) continue
    const parts = fullId.split(":")
    if (parts.length < 2) continue
    const modid = parts[0]
    const rawName = parts[1]
    const baseKey = `${modid}:${rawName}`
    if (existingRules[fullId] || existingRules[baseKey] || blocks[fullId] || blocks[baseKey]) continue

    const dom = modid.toLowerCase()
    const list = byDomain.get(dom)
    if (!list || list.length === 0) continue

    const clean = rawName
      .replace(/^tile\./i, "")
      .replace(/^block[._-]?/i, "")
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase()
    if (!clean || clean.length < 4) continue

    const exact = list.find((e) => !/-ctm/i.test(e.rel) && e.base.replace(/[^a-z0-9]/gi, "").toLowerCase() === clean)
    if (exact) {
      const stem = exact.rel.replace(/(_side|_top|_bottom|_front)$/i, "")
      const top = texIndex.has(`${dom}:${stem}_top`) ? `${dom}:${stem}_top` : null
      const bottom = texIndex.has(`${dom}:${stem}_bottom`) ? `${dom}:${stem}_bottom` : null
      const side = texIndex.has(`${dom}:${stem}_side`) ? `${dom}:${stem}_side` : null
      if (top || bottom || side) {
        blocks[baseKey] = { top: top || exact.key, bottom: bottom || top || exact.key, side: side || exact.key }
      } else {
        blocks[baseKey] = { all: exact.key }
      }
    }
  }

  return blocks
}

// ============================================================================
// 5. Client JAR Discovery & Extraction Pipeline
// ============================================================================

function walkFiles(dir, maxDepth = 4, depth = 0, out = []) {
  if (depth > maxDepth || !fs.existsSync(dir)) return out
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walkFiles(full, maxDepth, depth + 1, out)
    else if (e.isFile()) out.push(full)
  }
  return out
}

function discoverClientJars(clientRoot, explicitVanillaJar) {
  const vanillaCandidates = []
  const modJars = []
  const resourcePacks = []

  if (explicitVanillaJar && fs.existsSync(explicitVanillaJar)) {
    vanillaCandidates.push(explicitVanillaJar)
  }

  const searchRoots = [
    clientRoot,
    path.join(clientRoot, ".minecraft"),
    path.join(clientRoot, "minecraft"),
  ].filter((p, idx, arr) => fs.existsSync(p) && arr.indexOf(p) === idx)

  const parentDirs = [
    path.resolve(clientRoot, ".."),
    path.resolve(clientRoot, "../.."),
    path.resolve(clientRoot, "../../.."),
  ].filter((p, idx, arr) => fs.existsSync(p) && arr.indexOf(p) === idx)

  for (const root of searchRoots) {
    const modsDir = path.join(root, "mods")
    if (fs.existsSync(modsDir)) {
      for (const f of walkFiles(modsDir, 3)) {
        if (/\.(jar|zip)$/i.test(f)) modJars.push(f)
      }
    }
    const versionsDir = path.join(root, "versions")
    if (fs.existsSync(versionsDir)) {
      for (const f of walkFiles(versionsDir, 3)) {
        if (/1\.7\.10.*\.jar$/i.test(path.basename(f)) || /gtnh.*\.jar$/i.test(path.basename(f))) {
          vanillaCandidates.push(f)
        }
      }
    }
    for (const ld of [path.join(root, "libraries", "com", "mojang", "minecraft"), path.join(root, "libraries", "net", "minecraft")]) {
      if (fs.existsSync(ld)) {
        for (const f of walkFiles(ld, 4)) {
          if (/1\.7\.10.*client.*\.jar$/i.test(f) || /minecraft-1\.7\.10\.jar$/i.test(f)) vanillaCandidates.push(f)
        }
      }
    }
    const rpDir = path.join(root, "resourcepacks")
    if (fs.existsSync(rpDir)) {
      for (const f of walkFiles(rpDir, 2)) {
        if (/\.zip$/i.test(f)) resourcePacks.push(f)
      }
    }
  }

  for (const pd of parentDirs) {
    for (const p of [
      path.join(pd, "libraries", "com", "mojang", "minecraft", "1.7.10", "minecraft-1.7.10-client.jar"),
      path.join(pd, "libraries", "net", "minecraft", "client", "1.7.10", "client-1.7.10.jar"),
    ]) {
      if (fs.existsSync(p)) vanillaCandidates.push(p)
    }
  }

  return {
    vanillaJars: [...new Set(vanillaCandidates)],
    modJars: [...new Set(modJars)],
    resourcePacks: [...new Set(resourcePacks)],
  }
}

function parseArgs(argv) {
  const args = {
    client: "",
    vanilla: "",
    dump: "",
    out: path.resolve(process.cwd(), "backend/data/world"),
    snapshot: "",
    token: "",
    maxTiles: 9600,
    includeResourcePacks: false,
  }
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--client" && argv[i + 1]) args.client = argv[++i]
    else if (a === "--vanilla" && argv[i + 1]) args.vanilla = argv[++i]
    else if (a === "--dump" && argv[i + 1]) args.dump = path.resolve(argv[++i])
    else if (a === "--out" && argv[i + 1]) args.out = path.resolve(argv[++i])
    else if (a === "--snapshot" && argv[i + 1]) args.snapshot = argv[++i]
    else if (a === "--token" && argv[i + 1]) args.token = argv[++i]
    else if (a === "--max-tiles" && argv[i + 1]) args.maxTiles = Number(argv[++i]) || 4500
    else if (a === "--resourcepacks") args.includeResourcePacks = true
  }
  return args
}

async function fetchSnapshotBlockIds(snapshotArg, token) {
  const ids = new Set()
  if (!snapshotArg) return ids
  try {
    let data
    if (/^https?:\/\//i.test(snapshotArg)) {
      const headers = token ? { "x-oni-token": token } : {}
      const res = await fetch(snapshotArg, { headers })
      data = await res.json()
    } else {
      data = JSON.parse(fs.readFileSync(snapshotArg, "utf8"))
    }
    const snap = data.snapshot || data
    for (const sc of snap.subChunks || []) {
      for (const b of sc.palette || []) ids.add(b)
    }
    console.log(`[Atlas] Loaded ${ids.size} unique block IDs from live snapshot.`)
  } catch (err) {
    console.warn(`[Atlas] Warning: failed to read snapshot (${err.message}); continuing without snapshot hints.`)
  }
  return ids
}

async function main() {
  const args = parseArgs(process.argv)
  if (!args.client) {
    console.error("Usage: node tools/extract-gtnh-atlas.mjs --client <GTNH_CLIENT_DIR> [--out backend/data/world]")
    process.exit(1)
  }

  console.log(`[Atlas] Scanning GTNH client at: ${args.client}`)
  const { vanillaJars, modJars, resourcePacks } = discoverClientJars(args.client, args.vanilla)
  console.log(`[Atlas] Found ${vanillaJars.length} vanilla jar(s), ${modJars.length} mod jar(s), ${resourcePacks.length} resourcepack(s).`)

  const snapshotBlocks = await fetchSnapshotBlockIds(args.snapshot, args.token)

  const texIndex = new Map()
  const scanOrder = [
    ...vanillaJars.map((f) => ({ file: f, kind: "vanilla" })),
    ...modJars.map((f) => ({ file: f, kind: "mod" })),
    ...(args.includeResourcePacks ? resourcePacks.map((f) => ({ file: f, kind: "rp" })) : []),
  ]

  let parsedPngs = 0
  let skippedPngs = 0

  for (const item of scanOrder) {
    let entries
    try {
      entries = readZipEntries(item.file)
    } catch {
      continue
    }

    const ctmCoilsRaw = new Map() // coilName -> { 0?: rgba16, 1?: rgba16 }
    const ctmGlassRaw = new Map() // glassKey -> { 0..3: rgba16 }
    for (const entry of entries) {
      // Collect real Angelica Connected Glass (mcpatcher/ctm/glass & stained_glass)
      const gm = entry.name.match(/^assets\/minecraft\/mcpatcher\/ctm\/(glass|stained_glass\/[^/]+)\/([0-3])\.png$/i)
      if (gm) {
        try {
          const rawPng = entry.readData()
          const dec = rawPng ? decodePng(rawPng) : null
          if (dec) {
            const gKey = gm[1].toLowerCase()
            if (!ctmGlassRaw.has(gKey)) ctmGlassRaw.set(gKey, {})
            ctmGlassRaw.get(gKey)[Number(gm[2])] = normalizeToTile16(dec, 0)
          }
        } catch {}
        continue
      }
      // Collect real GT5u Connected Heating Coils (mcpatcher/ctm/coils/<name>/{0,1}.png)
      const cmCoil = entry.name.match(/^assets\/gregtech\/mcpatcher\/ctm\/coils\/([^/]+)\/([01])\.png$/i)
      if (cmCoil) {
        try {
          const rawPng = entry.readData()
          const dec = rawPng ? decodePng(rawPng) : null
          if (dec) {
            const cName = cmCoil[1].toLowerCase()
            if (!ctmCoilsRaw.has(cName)) ctmCoilsRaw.set(cName, {})
            ctmCoilsRaw.get(cName)[Number(cmCoil[2])] = normalizeToTile16(dec, 0)
          }
        } catch {}
        continue
      }
      // Also composite authentic 16x16 Vanilla Chest faces from 64x64 entity sheets (normal/trapped/ender)!
      const cm = entry.name.match(/^assets\/minecraft\/textures\/entity\/chest\/(normal|trapped|ender)\.png$/i)
      if (cm) {
        try {
          const rawPng = entry.readData()
          const dec = rawPng ? decodePng(rawPng) : null
          if (dec && dec.width >= 64 && dec.height >= 64) {
            const kind = cm[1].toLowerCase()
            const scale = dec.width / 64
            const sample = (sx, sy) => {
              const px = Math.max(0, Math.min(dec.width - 1, Math.floor(sx * scale)))
              const py = Math.max(0, Math.min(dec.height - 1, Math.floor(sy * scale)))
              const o = (py * dec.width + px) * 4
              return [dec.rgba[o], dec.rgba[o + 1], dec.rgba[o + 2], dec.rgba[o + 3]]
            }
            const makeFace = (fn) => {
              const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
              for (let y = 0; y < 16; y++) {
                for (let x = 0; x < 16; x++) {
                  const [r, g, b, a] = fn(x, y)
                  const o = (y * 16 + x) * 4
                  out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a
                }
              }
              return out
            }
            // Top lid (14x14 at 14,0)
            const topRgba = makeFace((x, y) => sample(14 + Math.min(13, Math.floor((x * 14) / 16)), Math.min(13, Math.floor((y * 14) / 16))))
            // Side (lid 14x5 at 0,14 + base 14x10 at 0,33)
            const sideRgba = makeFace((x, y) => {
              const u = Math.min(13, Math.floor((x * 14) / 16))
              if (y < 5) return sample(u, 14 + y)
              if (y === 5) return sample(u, 18) // dark lid seam
              return sample(u, 33 + Math.min(9, Math.floor(((y - 6) * 10) / 10)))
            })
            // Front (lid 14x5 at 14,14 + base 14x10 at 14,33 + center metal latch from 1,1)
            const frontRgba = makeFace((x, y) => {
              if (x >= 7 && x <= 8 && y >= 4 && y <= 7) {
                return sample(1 + (x - 7), 1 + (y - 4))
              }
              const u = Math.min(13, Math.floor((x * 14) / 16))
              if (y < 5) return sample(14 + u, 14 + y)
              if (y === 5) return sample(14 + u, 18)
              return sample(14 + u, 33 + Math.min(9, Math.floor(((y - 6) * 10) / 10)))
            })
            texIndex.set(`minecraft:chest_${kind}_top`, { rgba16: topRgba, ...analyzeTileAlpha(topRgba) })
            texIndex.set(`minecraft:chest_${kind}_side`, { rgba16: sideRgba, ...analyzeTileAlpha(sideRgba) })
            texIndex.set(`minecraft:chest_${kind}_front`, { rgba16: frontRgba, ...analyzeTileAlpha(frontRgba) })
            parsedPngs += 3
          }
        } catch {}
        continue
      }
      // Also composite seamless Vanilla Double Chest left/right 16x16 faces from 128x64 entity sheets!
      const dcm = entry.name.match(/^assets\/minecraft\/textures\/entity\/chest\/(normal|trapped)_double\.png$/i)
      if (dcm) {
        try {
          const rawPng = entry.readData()
          const dec = rawPng ? decodePng(rawPng) : null
          if (dec && dec.width >= 128 && dec.height >= 64) {
            const kind = dcm[1].toLowerCase()
            const sxScale = dec.width / 128
            const syScale = dec.height / 64
            const sample = (sx, sy) => {
              const px = Math.max(0, Math.min(dec.width - 1, Math.floor(sx * sxScale)))
              const py = Math.max(0, Math.min(dec.height - 1, Math.floor(sy * syScale)))
              const o = (py * dec.width + px) * 4
              return [dec.rgba[o], dec.rgba[o + 1], dec.rgba[o + 2], dec.rgba[o + 3]]
            }
            const makeFace = (fn) => {
              const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
              for (let y = 0; y < 16; y++) {
                for (let x = 0; x < 16; x++) {
                  const [r, g, b, a] = fn(x, y)
                  const o = (y * 16 + x) * 4
                  out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a
                }
              }
              return out
            }
            // Double chest width = 30px (left 15px, right 15px), depth = 14px
            const topL = makeFace((x, y) => sample(14 + Math.min(14, Math.floor((x * 15) / 16)), Math.min(13, Math.floor((y * 14) / 16))))
            const topR = makeFace((x, y) => sample(29 + Math.min(14, Math.floor((x * 15) / 16)), Math.min(13, Math.floor((y * 14) / 16))))
            const frontL = makeFace((x, y) => {
              const u = 14 + Math.min(14, Math.floor((x * 15) / 16))
              if (y < 5) return sample(u, 14 + y)
              if (y === 5) return sample(u, 18)
              return sample(u, 33 + Math.min(9, y - 6))
            })
            const frontR = makeFace((x, y) => {
              const u = 29 + Math.min(14, Math.floor((x * 15) / 16))
              if (y < 5) return sample(u, 14 + y)
              if (y === 5) return sample(u, 18)
              return sample(u, 33 + Math.min(9, y - 6))
            })
            const backL = makeFace((x, y) => {
              const u = 58 + Math.min(14, Math.floor((x * 15) / 16))
              if (y < 5) return sample(u, 14 + y)
              if (y === 5) return sample(u, 18)
              return sample(u, 33 + Math.min(9, y - 6))
            })
            const backR = makeFace((x, y) => {
              const u = 73 + Math.min(14, Math.floor((x * 15) / 16))
              if (y < 5) return sample(u, 14 + y)
              if (y === 5) return sample(u, 18)
              return sample(u, 33 + Math.min(9, y - 6))
            })
            texIndex.set(`minecraft:chest_${kind}_dbl_top_l`, { rgba16: topL, ...analyzeTileAlpha(topL) })
            texIndex.set(`minecraft:chest_${kind}_dbl_top_r`, { rgba16: topR, ...analyzeTileAlpha(topR) })
            texIndex.set(`minecraft:chest_${kind}_dbl_front_l`, { rgba16: frontL, ...analyzeTileAlpha(frontL) })
            texIndex.set(`minecraft:chest_${kind}_dbl_front_r`, { rgba16: frontR, ...analyzeTileAlpha(frontR) })
            texIndex.set(`minecraft:chest_${kind}_dbl_back_l`, { rgba16: backL, ...analyzeTileAlpha(backL) })
            texIndex.set(`minecraft:chest_${kind}_dbl_back_r`, { rgba16: backR, ...analyzeTileAlpha(backR) })
            parsedPngs += 6
          }
        } catch {}
        continue
      }
      // Also slice ExtraBees 64x32 Techne ModelBlock Alveary textures into authentic 16x16 top/bottom/side tiles!
      const ebm = entry.name.match(/^assets\/extrabees\/textures\/tile\/alveary\/Alveary([A-Za-z0-9_]+)\.png$/i)
      if (ebm) {
        try {
          const rawPng = entry.readData()
          const dec = rawPng ? decodePng(rawPng) : null
          if (dec && dec.width >= 64 && dec.height >= 32) {
            const name = ebm[1].toLowerCase()
            const sxScale = dec.width / 64
            const syScale = dec.height / 32
            const slice16 = (ox, oy) => {
              const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
              for (let y = 0; y < 16; y++) {
                for (let x = 0; x < 16; x++) {
                  const px = Math.max(0, Math.min(dec.width - 1, Math.floor((ox + x) * sxScale)))
                  const py = Math.max(0, Math.min(dec.height - 1, Math.floor((oy + y) * syScale)))
                  const srcO = (py * dec.width + px) * 4
                  const dstO = (y * 16 + x) * 4
                  out[dstO] = dec.rgba[srcO]
                  out[dstO + 1] = dec.rgba[srcO + 1]
                  out[dstO + 2] = dec.rgba[srcO + 2]
                  out[dstO + 3] = 255
                }
              }
              return out
            }
            const topRgba = slice16(16, 0)
            const botRgba = slice16(32, 0)
            const sideRgba = slice16(16, 16)
            texIndex.set(`extrabees:alveary_${name}_top`, { rgba16: topRgba, ...analyzeTileAlpha(topRgba) })
            texIndex.set(`extrabees:alveary_${name}_bottom`, { rgba16: botRgba, ...analyzeTileAlpha(botRgba) })
            texIndex.set(`extrabees:alveary_${name}_side`, { rgba16: sideRgba, ...analyzeTileAlpha(sideRgba) })
            parsedPngs += 3
          }
        } catch {}
        continue
      }

      // Slice IC2 6-face horizontal spritesheets (width == height * 6, e.g. blockITNT.png 96x16, blockNuke.png 192x32)
      const ic2Strip = entry.name.match(/^assets\/ic2\/textures\/blocks\/(blockITNT|blockNuke)\.png$/i)
      if (ic2Strip) {
        try {
          const rawPng = entry.readData()
          const dec = rawPng ? decodePng(rawPng) : null
          if (dec && dec.width === dec.height * 6) {
            const base = ic2Strip[1].toLowerCase()
            const fh = dec.height
            const sliceFace = (faceIdx) => {
              const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
              const ox = faceIdx * fh
              for (let y = 0; y < TILE_SIZE; y++) {
                const sy = Math.min(fh - 1, Math.floor((y * fh) / TILE_SIZE))
                for (let x = 0; x < TILE_SIZE; x++) {
                  const sx = ox + Math.min(fh - 1, Math.floor((x * fh) / TILE_SIZE))
                  const sO = (sy * dec.width + sx) * 4
                  const dO = (y * TILE_SIZE + x) * 4
                  out[dO] = dec.rgba[sO]
                  out[dO + 1] = dec.rgba[sO + 1]
                  out[dO + 2] = dec.rgba[sO + 2]
                  out[dO + 3] = dec.rgba[sO + 3]
                }
              }
              return out
            }
            // IC2 6-face strip order: 0=bottom, 1=top, 2=north/side, 3=south, 4=west, 5=east
            const botRgba = sliceFace(0)
            const topRgba = sliceFace(1)
            const sideRgba = sliceFace(2)
            texIndex.set(`ic2:${base}_bottom`, { rgba16: botRgba, ...analyzeTileAlpha(botRgba) })
            texIndex.set(`ic2:${base}_top`, { rgba16: topRgba, ...analyzeTileAlpha(topRgba) })
            texIndex.set(`ic2:${base}_side`, { rgba16: sideRgba, ...analyzeTileAlpha(sideRgba) })
            parsedPngs += 3
          }
        } catch {}
        continue
      }

      const m = entry.name.match(/^assets\/([^/]+)\/textures\/blocks\/(.+)\.png$/i)
      if (!m) continue
      const domain = m[1].toLowerCase()
      const rel = m[2].toLowerCase()
      // Skip multi-tile CTM connected texture sheets (they are 2x2 or 47-tile grids, not single 16x16 tiles!)
      if (/-ctm/i.test(rel)) continue
      const key = `${domain}:${rel}`

      if (domain === "gregtech" && rel.startsWith("iconsets/")) {
        // Keep ALL GT5u iconsets (machines, hulls, overlays, hatches, covers, casings, coils, stones)
        // Skip only massive per-material item/ore sub-folders except key ore/block textures
        const isMaterialSubfolder = rel.split("/").length > 2
        if (isMaterialSubfolder) {
          const keepSub = /^(iconsets\/(metallic|dull|shiny)\/ore$)/i.test(rel)
          if (!keepSub) continue
        }
      }

      if (texIndex.has(key) && item.kind !== "rp") continue

      try {
        const rawPng = entry.readData()
        if (!rawPng) continue
        const decoded = decodePng(rawPng)
        if (!decoded) {
          skippedPngs++
          continue
        }
        const rgba16 = normalizeToTile16(decoded, 0)
        const alphaInfo = analyzeTileAlpha(rgba16)
        texIndex.set(key, { rgba16, ...alphaInfo })
        // Also slice horizontal multi-tile strips (e.g. Railcraft 32x16, 48x16, 64x16) into key#0, key#1, ...
        if (decoded.width > decoded.height && decoded.width % decoded.height === 0) {
          const count = Math.min(6, Math.floor(decoded.width / decoded.height))
          for (let ti = 0; ti < count; ti++) {
            const sliceRgba = normalizeToTile16(decoded, ti)
            texIndex.set(`${key}#${ti}`, { rgba16: sliceRgba, ...analyzeTileAlpha(sliceRgba) })
          }
        }
        parsedPngs++
      } catch {
        skippedPngs++
      }
    }

    // Compose 16-state OptiFine method=compact CTM tiles for any real Angelica glass / GT coils found in this JAR
    const composeCompact16 = (prefix, t0, t1, t2, t3) => {
      for (let mask = 0; mask < 16; mask++) {
        const up = (mask & 1) !== 0
        const right = (mask & 2) !== 0
        const down = (mask & 4) !== 0
        const left = (mask & 8) !== 0
        const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
        // OptiFine method=compact exact quadrant mapping:
        // t0 = unconnected (!vert && !horiz), t1 = connected both (vert && horiz),
        // t2 = connected VERTICALLY (vert && !horiz -> open top/bottom, closed left/right),
        // t3 = connected HORIZONTALLY (!vert && horiz -> open left/right, closed top/bottom)!
        const pickSrc = (vert, horiz) => (!vert && !horiz ? t0 : vert && horiz ? t1 : vert && !horiz ? t2 : t3)
        const qTL = pickSrc(up, left)
        const qTR = pickSrc(up, right)
        const qBL = pickSrc(down, left)
        const qBR = pickSrc(down, right)
        for (let y = 0; y < 16; y++) {
          for (let x = 0; x < 16; x++) {
            const src = y < 8 ? (x < 8 ? qTL : qTR) : (x < 8 ? qBL : qBR)
            const o = (y * 16 + x) * 4
            out[o] = src[o]; out[o + 1] = src[o + 1]; out[o + 2] = src[o + 2]; out[o + 3] = src[o + 3]
          }
        }
        texIndex.set(`${prefix}:${mask}`, { rgba16: out, ...analyzeTileAlpha(out) })
        parsedPngs++
      }
    }
    for (const [gKey, tiles] of ctmGlassRaw.entries()) {
      if (tiles[0] && tiles[1] && tiles[2] && tiles[3]) {
        composeCompact16(`ctm:minecraft:${gKey}`, tiles[0], tiles[1], tiles[2], tiles[3])
      }
    }
    const COIL_META_MAP = {
      cupronickel: 0, kanthal: 1, nichrome: 2, tpv: 3, hssg: 4,
      naq: 5, naqalloy: 6, hsss: 7, trinium: 8, electrumflux: 9,
      awakened: 10, infinity: 11, hypogen: 12, eternal: 13,
    }
    for (const [cName, tiles] of ctmCoilsRaw.entries()) {
      if (tiles[0] && tiles[1] && COIL_META_MAP[cName] !== undefined) {
        // GT5u coil.properties uses method=compact, tiles=0 1 1 0 1 (t0=0, t1=1, t2=1, t3=0)
        composeCompact16(`ctm:gregtech:coil_${COIL_META_MAP[cName]}`, tiles[0], tiles[1], tiles[1], tiles[0])
      }
    }
  }

  console.log(`[Atlas] Decoded ${parsedPngs} real block textures (skipped ${skippedPngs} unsupported/corrupt).`)
  if (texIndex.size === 0) {
    console.error("[Atlas] ERROR: No block textures found!")
    process.exit(1)
  }

  // Build vanilla rules FIRST, then modded rules, then optional 100% ground-truth client `/onidumpatlas` dump!
  const vanillaRules = buildVanillaBlockRules()
  const moddedRules = buildModdedBlockRules(texIndex, vanillaRules, snapshotBlocks)
  let dumpRules = {}
  if (args.dump && fs.existsSync(args.dump)) {
    try {
      const dumped = JSON.parse(fs.readFileSync(args.dump, "utf8"))
      dumpRules = dumped.blocks || dumped || {}
      console.log(`[Atlas] Loaded ${Object.keys(dumpRules).length} exact 6-face block entries from client dump: ${args.dump}`)
    } catch (err) {
      console.warn(`[Atlas] Warning: failed to parse --dump (${err.message})`)
    }
  }
  // Client dump is ground-truth from Minecraft's own Block.getIcon(side, meta); vanilla/modded rules fill any gaps
  const rawBlocks = { ...moddedRules, ...vanillaRules, ...dumpRules }

  const usedTileKeys = new Set()
  const validBlocks = {}
  const faceFields = ["all", "top", "bottom", "side", "front", "north", "south", "east", "west"]

  for (const [blockId, def] of Object.entries(rawBlocks)) {
    const cleaned = {}
    let hasAnyTex = false
    let detectedCutout = Boolean(def.cutout)
    let detectedTrans = Boolean(def.transparent)

    for (const f of faceFields) {
      if (def[f] && texIndex.has(def[f])) {
        cleaned[f] = def[f]
        usedTileKeys.add(def[f])
        hasAnyTex = true
        const tInfo = texIndex.get(def[f])
        if (tInfo.isTranslucent) detectedTrans = true
        else if (tInfo.isCutout) detectedCutout = true
      }
    }
    if (!hasAnyTex) continue
    if (def.tint) cleaned.tint = def.tint
    if (def.topTint) cleaned.topTint = def.topTint
    if (detectedTrans) cleaned.transparent = true
    else if (detectedCutout) cleaned.cutout = true
    if (def.emissive) cleaned.emissive = true
    if (typeof def.renderType === "number" && def.renderType !== 0) cleaned.renderType = def.renderType
    if (Array.isArray(def.bounds) && def.bounds.length === 6) cleaned.bounds = def.bounds
    validBlocks[blockId] = cleaned
  }

  // Always pack ALL GT5u / GTNH addon iconset + basicmachines overlays + Forestry + OpenComputers + EnderIO conduits + LogisticsPipes + CropsNH + IronChest + Vanilla Chests!
  for (const k of texIndex.keys()) {
    const mustKeep =
      k.startsWith("ctm:") ||
      (k.includes(":iconsets/") && !k.includes("_glow")) ||
      (k.startsWith("gregtech:basicmachines/") && !k.includes("_glow")) ||
      k.startsWith("gregtech:materialicons/none/") ||
      k.startsWith("minecraft:chest_") ||
      k.startsWith("forestry:wood/") ||
      k.startsWith("forestry:leaves/") ||
      k.startsWith("forestry:apiculture/") ||
      k.startsWith("extrabees:") ||
      /^forestry:(apiary|beehouse|carpenter|centrifuge|squeezer|fermenter|still|bottler|moistener|fabricator|raintank|worktable|analyzer)/.test(k) ||
      k.startsWith("opencomputers:") ||
      k.startsWith("vendingmachine:") ||
      k.startsWith("galacticraftcore:") ||
      k.startsWith("galacticraftmars:") ||
      k.startsWith("galacticraftasteroids:") ||
      k.startsWith("galaxyspace:") ||
      k.startsWith("amunra:") ||
      (k.startsWith("enderio:") && (k.includes("conduit") || k.includes("reservoir"))) ||
      k.startsWith("logisticspipes:pipes/") ||
      k.startsWith("cropsnh:") ||
      k.startsWith("ironchest:") ||
      k.startsWith("openblocks:") ||
      k.startsWith("buildcraftfactory:") ||
      k.startsWith("thaumcraft:") ||
      k.startsWith("extrautils:trashcan") ||
      k.startsWith("amazingtrophies:") ||
      k.startsWith("tinker:") ||
      k.startsWith("storagedrawers:") ||
      k.startsWith("ic2:blockdooralloy") ||
      k.startsWith("ic2:blockitnt") ||
      k.startsWith("ic2:blocknuke") ||
      k.startsWith("railcraft:brick.bleachedbone") ||
      k.startsWith("malisisdoors:door_") ||
      k.startsWith("metalbarrels:") ||
      k.startsWith("etfuturum:metalbarrels/") ||
      /^natura:(barley|cotton)_\d+$/.test(k)
    if (mustKeep && usedTileKeys.size < args.maxTiles) {
      usedTileKeys.add(k)
    }
  }

  // Ensure GT ore stone-types, ALL GT tier hulls, and GT front overlays are always packed in atlas!
  const requiredTiles = [
    "minecraft:stone", "minecraft:iron_ore", "minecraft:quartz_ore", "minecraft:netherrack",
    "minecraft:end_stone", "minecraft:deepslate", "galacticraftmoon:bottom",
    "gregtech:iconsets/granite_black_stone", "gregtech:iconsets/granite_red_stone",
    "gregtech:iconsets/marble_stone", "gregtech:iconsets/basalt_stone",
    "gregtech:iconsets/overlay_energy_in", "gregtech:iconsets/overlay_energy_out",
    "gregtech:iconsets/overlay_pipe_in", "gregtech:iconsets/overlay_pipe_out",
    "gregtech:iconsets/overlay_maintenance", "gregtech:iconsets/overlay_muffler",
    "gregtech:iconsets/overlay_qtank", "gregtech:iconsets/overlay_qchest",
    "gregtech:iconsets/overlay_screen",
    "gregtech:iconsets/coke_oven_overlay_inactive", "gregtech:iconsets/coke_oven_overlay_active",
    "gregtech:iconsets/overlay_front_electric_blast_furnace", "gregtech:iconsets/overlay_front_electric_blast_furnace_active",
    "gregtech:iconsets/overlay_front_diesel_engine", "gregtech:iconsets/overlay_front_diesel_engine_active",
    "gregtech:iconsets/overlay_front_chemical_reactor", "gregtech:iconsets/overlay_front_chemical_reactor_active",
    "gregtech:iconsets/overlay_front_steam_turbine", "gregtech:iconsets/overlay_front_steam_turbine_active",
  ]
  for (const tier of ["ulv", "lv", "mv", "hv", "ev", "iv", "luv", "zpm", "uv", "bronze", "steel"]) {
    requiredTiles.push(
      `gregtech:iconsets/machine_${tier}_top`,
      `gregtech:iconsets/machine_${tier}_side`,
      `gregtech:iconsets/machine_${tier}_bottom`
    )
  }
  for (const requiredKey of requiredTiles) {
    if (texIndex.has(requiredKey)) usedTileKeys.add(requiredKey)
  }

  const PRIORITY_DOMAINS = [
    "minecraft", "galacticraftmoon", "galacticraftcore", "galacticraftmars", "galacticraftplanets",
    "gregtech", "etfuturum", "appliedenergistics2", "ae2fc", "chisel",
    "opencomputers", "forestry", "cropsnh", "ironchest", "logisticspipes",
    "buildcraftenergy", "thaumcraft", "natura", "extrautils", "tinker",
    "storagedrawers", "railcraft", "biomesoplenty", "enderio", "ic2", "harvestcraft",
  ]
  const sortedExtraKeys = [...texIndex.keys()].sort((a, b) => {
    const da = a.slice(0, a.indexOf(":"))
    const db = b.slice(0, b.indexOf(":"))
    const pa = PRIORITY_DOMAINS.indexOf(da)
    const pb = PRIORITY_DOMAINS.indexOf(db)
    const ra = pa === -1 ? 999 : pa
    const rb = pb === -1 ? 999 : pb
    if (ra !== rb) return ra - rb
    return a.localeCompare(b)
  })

  for (const k of sortedExtraKeys) {
    if (usedTileKeys.size >= args.maxTiles) break
    usedTileKeys.add(k)
  }

  const tileList = [...usedTileKeys]
  const cols = Math.ceil(Math.sqrt(tileList.length))
  const rows = Math.ceil(tileList.length / cols)
  const atlasWidth = cols * CELL_SIZE
  const atlasHeight = rows * CELL_SIZE
  const atlasRgba = new Uint8Array(atlasWidth * atlasHeight * 4)
  const tilesMap = {}

  const copyPixel = (src, sx, sy, dstX, dstY) => {
    const s = (sy * TILE_SIZE + sx) * 4
    const d = (dstY * atlasWidth + dstX) * 4
    atlasRgba[d] = src[s]
    atlasRgba[d + 1] = src[s + 1]
    atlasRgba[d + 2] = src[s + 2]
    atlasRgba[d + 3] = src[s + 3]
  }

  for (let i = 0; i < tileList.length; i++) {
    const key = tileList[i]
    const col = i % cols
    const row = Math.floor(i / cols)
    const baseX = col * CELL_SIZE + PADDING
    const baseY = row * CELL_SIZE + PADDING
    const { rgba16 } = texIndex.get(key)

    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        copyPixel(rgba16, x, y, baseX + x, baseY + y)
      }
    }
    for (let x = 0; x < TILE_SIZE; x++) {
      copyPixel(rgba16, x, 0, baseX + x, baseY - 1)
      copyPixel(rgba16, x, TILE_SIZE - 1, baseX + x, baseY + TILE_SIZE)
    }
    for (let y = 0; y < TILE_SIZE; y++) {
      copyPixel(rgba16, 0, y, baseX - 1, baseY + y)
      copyPixel(rgba16, TILE_SIZE - 1, y, baseX + TILE_SIZE, baseY + y)
    }
    copyPixel(rgba16, 0, 0, baseX - 1, baseY - 1)
    copyPixel(rgba16, TILE_SIZE - 1, 0, baseX + TILE_SIZE, baseY - 1)
    copyPixel(rgba16, 0, TILE_SIZE - 1, baseX - 1, baseY + TILE_SIZE)
    copyPixel(rgba16, TILE_SIZE - 1, TILE_SIZE - 1, baseX + TILE_SIZE, baseY + TILE_SIZE)

    tilesMap[key] = [col, row]
  }

  fs.mkdirSync(args.out, { recursive: true })
  const pngPath = path.join(args.out, "atlas.png")
  const mapPath = path.join(args.out, "atlas-map.json")

  const pngBuf = encodePng(atlasWidth, atlasHeight, atlasRgba)
  fs.writeFileSync(pngPath, pngBuf)

  const atlasMap = {
    version: 2,
    tileSize: TILE_SIZE,
    padding: PADDING,
    cellSize: CELL_SIZE,
    atlasWidth,
    atlasHeight,
    tileCount: tileList.length,
    generatedAt: new Date().toISOString(),
    tiles: tilesMap,
    blocks: validBlocks,
  }
  fs.writeFileSync(mapPath, JSON.stringify(atlasMap))

  console.log(`[Atlas] SUCCESS!`)
  console.log(`  -> ${pngPath} (${atlasWidth}x${atlasHeight}, ${(pngBuf.length / 1024).toFixed(1)} KB, ${tileList.length} real tiles)`)
  console.log(`  -> ${mapPath} (${Object.keys(validBlocks).length} mapped block rules)`)
}

main().catch((err) => {
  console.error("[Atlas] Fatal error:", err)
  process.exit(1)
})
