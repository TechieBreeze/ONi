#!/usr/bin/env node
/**
 * Zero-dependency Minecraft 1.7.10 + GTNH 2.9.3 Real Texture Atlas Extractor.
 *
 * Reads vanilla 1.7.10.jar and GTNH mods/*.jar directly from a local GTNH client
 * folder and packs real 16x16 block textures (with 1px extruded edge padding)
 * into `atlas.png` + `atlas-map.json` for ONi's 3D World Live Preview.
 *
 * Usage:
 *   node tools/extract-gtnh-atlas.mjs --client "D:/Games/GTNH/.minecraft"
 *   node tools/extract-gtnh-atlas.mjs --client "D:/Games/GTNH" --out backend/data/world
 *   node tools/extract-gtnh-atlas.mjs --client "D:/Games/GTNH" --snapshot http://43.142.59.245:5600/api/world/snapshot --token <USER_TOKEN>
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

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end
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
  ihdr[8] = 8 // bitDepth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const stride = width * 4
  const raw = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1)
    raw[dst] = 0 // Filter: None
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

/**
 * Normalizes any block PNG (including vertical animated strips like water_still 16x512
 * or HD 32x32 textures) into a crisp 16x16 RGBA tile.
 */
function normalizeToTile16(img) {
  const { width, height, rgba } = img
  // Animated Minecraft strip (height is a multiple of width, e.g., 16x512) -> take frame 0
  const srcH = height >= width && height % width === 0 ? width : height
  const srcW = width

  const out = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  if (srcW === TILE_SIZE && srcH === TILE_SIZE) {
    out.set(rgba.subarray(0, TILE_SIZE * TILE_SIZE * 4))
    return out
  }

  for (let y = 0; y < TILE_SIZE; y++) {
    const sy0 = Math.floor((y * srcH) / TILE_SIZE)
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * srcH) / TILE_SIZE))
    for (let x = 0; x < TILE_SIZE; x++) {
      const sx0 = Math.floor((x * srcW) / TILE_SIZE)
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * srcW) / TILE_SIZE))
      let r = 0, g = 0, b = 0, a = 0, cnt = 0
      for (let sy = sy0; sy < sy1 && sy < srcH; sy++) {
        for (let sx = sx0; sx < sx1 && sx < srcW; sx++) {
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
// 3. Comprehensive Vanilla 1.7.10 + GTNH 2.9.3 Block -> Texture Rules
// ============================================================================

const DYE_COLORS_1710 = [
  "white", "orange", "magenta", "light_blue",
  "yellow", "lime", "pink", "gray",
  "silver", "cyan", "purple", "blue",
  "brown", "green", "red", "black",
]

const WOOD_NAMES_1 = ["oak", "spruce", "birch", "jungle"]
const WOOD_NAMES_2 = ["acacia", "big_oak"]
const PLANKS_NAMES = ["oak", "spruce", "birch", "jungle", "acacia", "big_oak"]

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
  simple("bookshelf", "bookshelf")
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
  simple("redstone_lamp", "redstone_lamp_off")
  simple("lit_redstone_lamp", "redstone_lamp_on", { emissive: true })
  simple("water", "water_still", { transparent: true, tint: "#3f76e4" })
  simple("flowing_water", "water_flow", { transparent: true, tint: "#3f76e4" })
  simple("lava", "lava_still", { emissive: true })
  simple("flowing_lava", "lava_flow", { emissive: true })
  simple("torch", "torch_on", { cutout: true, emissive: true })
  simple("tallgrass", "tallgrass", { cutout: true, tint: "#6ab04c" })
  simple("yellow_flower", "flower_dandelion", { cutout: true })
  simple("red_flower", "flower_rose", { cutout: true })
  simple("reeds", "reeds", { cutout: true, tint: "#7cc254" })
  simple("vine", "vine", { cutout: true, tint: "#4f8f3b" })
  simple("waterlily", "waterlily", { cutout: true, tint: "#4f8f3b" })
  simple("double_plant", "double_plant_grass_top", { cutout: true, tint: "#6ab04c" })
  simple("stone_slab", "stone_slab_top")
  simple("double_stone_slab", "stone_slab_side")
  simple("wooden_slab", "planks_oak")
  simple("oak_stairs", "planks_oak")
  simple("stone_stairs", "cobblestone")
  simple("stone_brick_stairs", "stonebrick")
  simple("fence", "planks_oak")
  simple("nether_brick_fence", "nether_brick")
  simple("iron_bars", "iron_bars", { cutout: true })
  simple("chest", "planks_oak")
  simple("trapped_chest", "planks_oak")
  simple("ender_chest", "obsidian")
  simple("piston", "piston_side")
  simple("sticky_piston", "piston_top_sticky")
  simple("hopper", "hopper_outside")
  simple("anvil", "anvil_base")
  simple("enchanting_table", "enchanting_table_top")
  simple("beacon", "beacon", { emissive: true })
  simple("portal", "portal", { transparent: true, emissive: true })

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
// 4. Modded GTNH 2.9.3 Block Resolution (Galacticraft, GregTech, EtFuturum, AE2, Chisel, ...)
// ============================================================================

function findTextureByCandidates(texIndex, domains, candidates) {
  for (const domain of domains) {
    const domLower = domain.toLowerCase()
    for (const cand of candidates) {
      const key = `${domLower}:${cand.toLowerCase()}`
      if (texIndex.has(key)) return key
    }
  }
  return null
}

function buildModdedBlockRules(texIndex, extraBlockIds) {
  const blocks = {}

  // Helper to list all texture keys in a domain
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
        const hit = list.find((e) => re.test(e.rel) || re.test(e.base))
        if (hit) return hit.key
      }
    }
    return null
  }

  // --- GalacticraftCore (Moon / Mars / Space Base) ---
  const gcMoonDoms = ["galacticraftmoon"]
  const gcCoreDoms = ["galacticraftcore", "galacticraftmoon", "galacticraftmars", "galacticraftplanets"]
  const moonTop = pick(gcMoonDoms, [/^top$/i])
  const moonTopSide = pick(gcMoonDoms, [/^top_side$/i]) || moonTop
  const moonMid = pick(gcMoonDoms, [/^middle$/i])
  const moonRock = pick(gcMoonDoms, [/^bottom$/i])
  const moonBrick = pick(gcMoonDoms, [/^brick$/i])
  if (moonRock) {
    blocks["GalacticraftCore:tile.moonBlock:3"] = { all: moonMid || moonRock } // Moon Dirt
    blocks["GalacticraftCore:tile.moonBlock:4"] = { all: moonRock } // Moon Rock
    blocks["GalacticraftCore:tile.moonBlock:5"] = { top: moonTop || moonRock, bottom: moonMid || moonRock, side: moonTopSide || moonMid || moonRock } // Moon Turf
    blocks["GalacticraftCore:tile.moonBlock:0"] = { all: pick(gcMoonDoms, [/moonore_copper/i]) || moonRock }
    blocks["GalacticraftCore:tile.moonBlock:1"] = { all: pick(gcMoonDoms, [/moonore_tin/i]) || moonRock }
    blocks["GalacticraftCore:tile.moonBlock:2"] = { all: pick(gcMoonDoms, [/moonore_cheese/i]) || moonRock }
    if (moonBrick) blocks["GalacticraftCore:tile.moonBlock:14"] = { all: moonBrick }
    blocks["GalacticraftCore:tile.moonBlock"] = { all: moonRock }
  }
  const gcTinDeco = pick(gcCoreDoms, [/deco_aluminium_4/i, /deco_aluminium/i])
  if (gcTinDeco) blocks["GalacticraftCore:tile.gcBlockCore"] = { all: gcTinDeco }
  const gcPad = pick(gcCoreDoms, [/launch_pad/i, /landingpad/i])
  if (gcPad) blocks["GalacticraftCore:tile.landingPadFull"] = { all: gcPad }

  // --- Et Futurum Requiem (Concrete, Deepslate, Tuff, Blackstone, Basalt) ---
  const efDoms = ["etfuturum", "minecraft"]
  for (let i = 0; i < 16; i++) {
    const c = DYE_COLORS_1710[i]
    const alt = c === "silver" ? "light_gray" : c
    const tex = pick(efDoms, [new RegExp(`^${alt}_concrete$`, "i"), new RegExp(`^${c}_concrete$`, "i"), new RegExp(`concrete.*${alt}`, "i")])
    if (tex) blocks[`etfuturum:concrete:${i}`] = { all: tex }
    const pow = pick(efDoms, [new RegExp(`^${alt}_concrete_powder$`, "i"), new RegExp(`^${c}_concrete_powder$`, "i")])
    if (pow) blocks[`etfuturum:concrete_powder:${i}`] = { all: pow }
  }
  const efWhiteConcrete = blocks["etfuturum:concrete:0"]?.all
  if (efWhiteConcrete) blocks["etfuturum:concrete"] = { all: efWhiteConcrete }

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
  const efGrassPathTop = pick(efDoms, [/^grass_path_top$/i, /^dirt_path_top$/i])
  const efGrassPathSide = pick(efDoms, [/^grass_path_side$/i, /^dirt_path_side$/i]) || efGrassPathTop
  if (efGrassPathTop) blocks["etfuturum:grass_path"] = { top: efGrassPathTop, bottom: "minecraft:dirt", side: efGrassPathSide }

  // --- GregTech 5u (Casings, Coils, Machines, Stones, Concretes, Ores) ---
  const gtDoms = ["gregtech"]
  const gtBronze = pick(gtDoms, [/casing.*bronze/i, /machine_bronze_side/i, /iconsets\/machine_bronze_side/i])
  const gtSteel = pick(gtDoms, [/casing.*steel/i, /machine_steel_side/i, /iconsets\/machine_steel_side/i])
  const gtStainless = pick(gtDoms, [/casing.*stainless/i, /machine_stainless/i, /iconsets\/machine_casing_clean_stainlesssteel/i])
  const gtTitanium = pick(gtDoms, [/casing.*titanium/i, /machine_casing_stable_titanium/i])
  const gtTungsten = pick(gtDoms, [/casing.*tungstensteel/i, /machine_casing_robust_tungstensteel/i])
  const gtPtfe = pick(gtDoms, [/casing.*ptfe/i, /chemically_inert/i, /machine_casing_chemically_inert/i])
  const gtCoilKanthal = pick(gtDoms, [/coil.*kanthal/i, /machine_coil_kanthal/i])
  const gtCoilCupro = pick(gtDoms, [/coil.*cupronickel/i, /machine_coil_cupronickel/i])
  const gtCoilNichrome = pick(gtDoms, [/coil.*nichrome/i, /machine_coil_nichrome/i])
  const gtMachineTop = pick(gtDoms, [/machine_8v_top/i, /machine_lv_top/i, /machine_mv_top/i, /machine_hv_top/i, /machine_casing_solid_steel/i])
  const gtMachineSide = pick(gtDoms, [/machine_8v_side/i, /machine_lv_side/i, /machine_mv_side/i, /machine_hv_side/i, /machine_casing_solid_steel/i])
  const gtMachineBottom = pick(gtDoms, [/machine_8v_bottom/i, /machine_lv_bottom/i, /machine_mv_bottom/i]) || gtMachineSide
  const gtAssLine = pick(gtDoms, [/machine_casing_assembly/i, /machine_casing_grate/i])
  const gtGraniteBlack = pick(gtDoms, [/granite_black_stone/i, /stone_granite_black/i])
  const gtGraniteRed = pick(gtDoms, [/granite_red_stone/i, /stone_granite_red/i])
  const gtMarble = pick(gtDoms, [/marble_stone/i, /marble$/i])
  const gtBasaltGt = pick(gtDoms, [/basalt_stone/i, /basalt$/i])
  const gtConcreteLight = pick(gtDoms, [/concrete_light_stone/i, /concrete_light/i])
  const gtConcreteDark = pick(gtDoms, [/concrete_dark_stone/i, /concrete_dark/i])
  const gtOreOverlay = pick(gtDoms, [/iconsets\/metallic\/ore$/i, /iconsets\/dull\/ore$/i, /iconsets\/shiny\/ore$/i])

  if (gtMachineSide) {
    blocks["gregtech:gt.blockmachines"] = {
      top: gtMachineTop || gtMachineSide,
      bottom: gtMachineBottom || gtMachineSide,
      side: gtMachineSide,
    }
  }
  if (gtBronze || gtSteel) {
    blocks["gregtech:gt.blockcasings"] = { all: gtSteel || gtBronze }
    blocks["gregtech:gt.blockcasings:10"] = { all: gtBronze || gtSteel }
  }
  if (gtSteel || gtAssLine) {
    blocks["gregtech:gt.blockcasings2"] = { all: gtSteel || gtAssLine }
    if (gtAssLine) blocks["gregtech:gt.blockcasings2:14"] = { all: gtAssLine }
  }
  if (gtStainless) {
    blocks["gregtech:gt.blockcasings4"] = { all: gtStainless }
    if (gtTitanium) blocks["gregtech:gt.blockcasings4:2"] = { all: gtTitanium }
    if (gtTungsten) blocks["gregtech:gt.blockcasings4:0"] = { all: gtTungsten }
  }
  if (gtCoilCupro || gtCoilKanthal) {
    blocks["gregtech:gt.blockcasings5"] = { all: gtCoilKanthal || gtCoilCupro, emissive: true }
    if (gtCoilCupro) blocks["gregtech:gt.blockcasings5:0"] = { all: gtCoilCupro, emissive: true }
    if (gtCoilKanthal) blocks["gregtech:gt.blockcasings5:1"] = { all: gtCoilKanthal, emissive: true }
    if (gtCoilNichrome) blocks["gregtech:gt.blockcasings5:2"] = { all: gtCoilNichrome, emissive: true }
  }
  if (gtPtfe) {
    blocks["gregtech:gt.blockcasings8"] = { all: gtPtfe }
  }
  if (gtGraniteBlack) blocks["gregtech:gt.blockgranites"] = { all: gtGraniteBlack }
  if (gtGraniteRed) blocks["gregtech:gt.blockgranites:8"] = { all: gtGraniteRed }
  if (gtMarble) blocks["gregtech:gt.blockstones"] = { all: gtMarble }
  if (gtBasaltGt) blocks["gregtech:gt.blockstones:8"] = { all: gtBasaltGt }
  if (gtConcreteLight) blocks["gregtech:gt.blockconcretes"] = { all: gtConcreteLight }
  if (gtConcreteDark) blocks["gregtech:gt.blockconcretes:0"] = { all: gtConcreteDark }
  // GT5u Ores: gt.blockores2 (stone/moon/etc. ores)
  const stoneTex = texIndex.has("minecraft:stone") ? "minecraft:stone" : null
  const oreFallback = texIndex.has("minecraft:iron_ore") ? "minecraft:iron_ore" : (gtOreOverlay || stoneTex)
  if (oreFallback) {
    blocks["gregtech:gt.blockores"] = { all: oreFallback }
    blocks["gregtech:gt.blockores2"] = { all: moonRock || oreFallback }
    blocks["gregtech:gt.blockores3"] = { all: oreFallback }
    blocks["gregtech:gt.blockores7"] = { all: oreFallback }
    blocks["gregtech:gt.blockores8"] = { all: oreFallback }
  }

  // --- KekzTech (LSC) ---
  const kzCasing = pick(["kekztech"], [/lsc.*casing/i, /capacitor/i, /tfft/i])
  const kzGlass = pick(["kekztech"], [/glass/i])
  if (kzCasing) blocks["kekztech:kekztech_lsc_casing"] = { all: kzCasing }
  if (kzGlass) blocks["kekztech:kekztech_lsc_glass"] = { all: kzGlass, transparent: true }

  // --- Applied Energistics 2 ---
  const aeDoms = ["appliedenergistics2", "ae2fc"]
  const aeCtrl = pick(aeDoms, [/blockcontrollerpowered/i, /blockcontrollerlights/i, /blockcontroller$/i])
  const aeDrive = pick(aeDoms, [/blockdrive/i])
  const aeCraft = pick(aeDoms, [/blockcraftingunit/i, /blockcraftingstorage/i])
  const aeGlass = pick(aeDoms, [/blockquartzglass/i])
  const aeFluix = pick(aeDoms, [/blockfluix/i])
  const aeIface = pick(aeDoms, [/blockinterface/i])
  if (aeCtrl) blocks["appliedenergistics2:tile.BlockController"] = { all: aeCtrl, emissive: true }
  if (aeDrive) blocks["appliedenergistics2:tile.BlockDrive"] = { all: aeDrive }
  if (aeCraft) blocks["appliedenergistics2:tile.BlockCraftingUnit"] = { all: aeCraft }
  if (aeGlass) blocks["appliedenergistics2:tile.BlockQuartzGlass"] = { all: aeGlass, transparent: true }
  if (aeFluix) blocks["appliedenergistics2:tile.BlockFluix"] = { all: aeFluix }
  if (aeIface) blocks["appliedenergistics2:tile.BlockInterface"] = { all: aeIface }

  // --- Chisel (Factory, Laboratory, Technical, Tyrian, Futura) ---
  const chDoms = ["chisel"]
  const chFactory = pick(chDoms, [/factory\/dots/i, /factory\/hazard/i, /factory\/platex/i, /factory\//i])
  const chFactory6 = pick(chDoms, [/factory\/metalbox/i, /factory\/plate/i, /factory\/wireframe/i]) || chFactory
  const chLab = pick(chDoms, [/laboratory\/wallpanel/i, /laboratory\/largeTile/i, /laboratory\/smalltile/i, /laboratory\//i])
  const chTech = pick(chDoms, [/technical\/scaffold/i, /technical\/pipes/i, /technical\//i])
  if (chFactory) blocks["chisel:factoryblock"] = { all: chFactory }
  if (chFactory6) blocks["chisel:factoryblock:6"] = { all: chFactory6 }
  if (chLab) blocks["chisel:laboratoryblock"] = { all: chLab }
  if (chTech) blocks["chisel:technical"] = { all: chTech }

  // --- EnderIO ---
  const eioConduit = pick(["enderio"], [/conduit/i, /machinechassis/i])
  if (eioConduit) blocks["EnderIO:blockConduitBundle"] = { all: eioConduit }

  // --- BiomesOPlenty ---
  const bopAsh = pick(["biomesoplenty"], [/^ash$/i, /ashblock/i])
  if (bopAsh) blocks["BiomesOPlenty:ash"] = { all: bopAsh }
  const bopFoliage = pick(["biomesoplenty"], [/shortgrass/i, /mediumgrass/i, /foliage/i])
  if (bopFoliage) blocks["BiomesOPlenty:foliage"] = { all: bopFoliage, cutout: true, tint: "#6ab04c" }
  const bopIvy = pick(["biomesoplenty"], [/^ivy$/i])
  if (bopIvy) blocks["BiomesOPlenty:ivy"] = { all: bopIvy, cutout: true, tint: "#4f8f3b" }
  const bopLeaves = pick(["biomesoplenty"], [/leaves_.*_fancy/i, /leaves_/i])
  if (bopLeaves) {
    blocks["BiomesOPlenty:leaves1"] = { all: bopLeaves, cutout: true, tint: "#5a9c42" }
    blocks["BiomesOPlenty:leaves2"] = { all: bopLeaves, cutout: true, tint: "#5a9c42" }
    blocks["BiomesOPlenty:leaves3"] = { all: bopLeaves, cutout: true, tint: "#5a9c42" }
    blocks["BiomesOPlenty:leaves4"] = { all: bopLeaves, cutout: true, tint: "#5a9c42" }
    blocks["BiomesOPlenty:colorizedLeaves1"] = { all: bopLeaves, cutout: true, tint: "#4d943a" }
    blocks["BiomesOPlenty:colorizedLeaves2"] = { all: bopLeaves, cutout: true, tint: "#4d943a" }
  }
  const bopLog = pick(["biomesoplenty"], [/log_.*_side/i, /^log_/i])
  const bopLogTop = pick(["biomesoplenty"], [/log_.*_heart/i, /log_.*_top/i]) || bopLog
  if (bopLog) {
    for (const n of ["logs1", "logs2", "logs3", "logs4"]) {
      blocks[`BiomesOPlenty:${n}`] = { top: bopLogTop, bottom: bopLogTop, side: bopLog }
    }
  }
  const bopFlower = pick(["biomesoplenty"], [/flower_/i, /clover/i, /daisy/i])
  if (bopFlower) {
    blocks["BiomesOPlenty:flowers"] = { all: bopFlower, cutout: true }
    blocks["BiomesOPlenty:flowers2"] = { all: bopFlower, cutout: true }
  }

  // --- Tinkers' Construct, StorageDrawers, Forestry / ExtraBees, IronChest ---
  const tcSeared = pick(["tinker"], [/smeltery\/searedbrick/i, /searedbrick/i, /searedstone/i])
  if (tcSeared) blocks["TConstruct:SearedBrick"] = { all: tcSeared }
  const sdFront = pick(["storagedrawers"], [/drawers_oak_front_1/i, /drawers_.*front/i])
  const sdSide = pick(["storagedrawers"], [/drawers_oak_side/i, /drawers_.*side/i]) || sdFront
  if (sdFront) {
    for (const k of ["fullDrawers1", "fullDrawers2", "fullDrawers4", "halfDrawers2", "halfDrawers4", "fullCustom1", "fullCustom2", "fullCustom4"]) {
      blocks[`StorageDrawers:${k}`] = { top: sdSide, bottom: sdSide, side: sdSide, front: sdFront }
    }
  }
  const hiveSide = pick(["extrabees", "forestry"], [/hive.*side/i, /beehive/i, /apiary/i])
  const hiveTop = pick(["extrabees", "forestry"], [/hive.*top/i, /apiary.*top/i]) || hiveSide
  if (hiveSide) {
    blocks["ExtraBees:hive"] = { top: hiveTop, bottom: hiveTop, side: hiveSide }
    blocks["Forestry:beehives"] = { top: hiveTop, bottom: hiveTop, side: hiveSide }
    blocks["Forestry:apiculture"] = { top: hiveTop, bottom: hiveTop, side: hiveSide }
  }
  if (texIndex.has("minecraft:iron_block")) {
    blocks["IronChest:BlockIronChest"] = { all: "minecraft:iron_block" }
  }

  // --- Auto-match any extra block IDs from live server snapshot or common mod textures ---
  for (const fullId of extraBlockIds) {
    if (!fullId || fullId.startsWith("minecraft:air")) continue
    const parts = fullId.split(":")
    if (parts.length < 2) continue
    const modid = parts[0]
    const rawName = parts[1]
    const baseKey = `${modid}:${rawName}`
    if (blocks[fullId] || blocks[baseKey]) continue

    const dom = modid.toLowerCase()
    const list = byDomain.get(dom)
    if (!list || list.length === 0) continue

    const clean = rawName
      .replace(/^tile\./i, "")
      .replace(/^block[._-]?/i, "")
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase()
    if (!clean || clean.length < 3) continue

    const exact = list.find((e) => e.base.replace(/[^a-z0-9]/gi, "").toLowerCase() === clean)
    const partial =
      exact ||
      list.find((e) => e.base.replace(/[^a-z0-9]/gi, "").toLowerCase().includes(clean)) ||
      list.find((e) => clean.includes(e.base.replace(/[^a-z0-9]/gi, "").toLowerCase()) && e.base.length >= 4)

    if (partial) {
      // Check for _top / _side / _bottom companions
      const stem = partial.rel.replace(/(_side|_top|_bottom|_front)$/i, "")
      const top = texIndex.has(`${dom}:${stem}_top`) ? `${dom}:${stem}_top` : null
      const bottom = texIndex.has(`${dom}:${stem}_bottom`) ? `${dom}:${stem}_bottom` : null
      const side = texIndex.has(`${dom}:${stem}_side`) ? `${dom}:${stem}_side` : null
      if (top || bottom || side) {
        blocks[baseKey] = {
          top: top || partial.key,
          bottom: bottom || top || partial.key,
          side: side || partial.key,
        }
      } else {
        blocks[baseKey] = { all: partial.key }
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
    if (e.isDirectory()) {
      walkFiles(full, maxDepth, depth + 1, out)
    } else if (e.isFile()) {
      out.push(full)
    }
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

  // Also check parent directories (MultiMC / PrismLauncher puts libraries/ next to instances/)
  const parentDirs = [
    path.resolve(clientRoot, ".."),
    path.resolve(clientRoot, "../.."),
    path.resolve(clientRoot, "../../.."),
  ].filter((p, idx, arr) => fs.existsSync(p) && arr.indexOf(p) === idx)

  for (const root of searchRoots) {
    // 1. Mods
    const modsDir = path.join(root, "mods")
    if (fs.existsSync(modsDir)) {
      for (const f of walkFiles(modsDir, 3)) {
        if (/\.(jar|zip)$/i.test(f)) modJars.push(f)
      }
    }
    // 2. Versions 1.7.10 jar (HMCL / PCL2 / official launcher)
    const versionsDir = path.join(root, "versions")
    if (fs.existsSync(versionsDir)) {
      for (const f of walkFiles(versionsDir, 3)) {
        if (/1\.7\.10.*\.jar$/i.test(path.basename(f)) || /gtnh.*\.jar$/i.test(path.basename(f))) {
          vanillaCandidates.push(f)
        }
      }
    }
    // 3. Libraries (Prism / MultiMC / official)
    const libsDir = path.join(root, "libraries", "com", "mojang", "minecraft")
    const libsDir2 = path.join(root, "libraries", "net", "minecraft")
    for (const ld of [libsDir, libsDir2]) {
      if (fs.existsSync(ld)) {
        for (const f of walkFiles(ld, 4)) {
          if (/1\.7\.10.*client.*\.jar$/i.test(f) || /minecraft-1\.7\.10\.jar$/i.test(f)) {
            vanillaCandidates.push(f)
          }
        }
      }
    }
    // 4. Resource packs (optional override)
    const rpDir = path.join(root, "resourcepacks")
    if (fs.existsSync(rpDir)) {
      for (const f of walkFiles(rpDir, 2)) {
        if (/\.zip$/i.test(f)) resourcePacks.push(f)
      }
    }
  }

  // Check Prism/MultiMC shared libraries directory
  for (const pd of parentDirs) {
    const sharedLib = path.join(pd, "libraries", "com", "mojang", "minecraft", "1.7.10", "minecraft-1.7.10-client.jar")
    if (fs.existsSync(sharedLib)) vanillaCandidates.push(sharedLib)
    const sharedLib2 = path.join(pd, "libraries", "net", "minecraft", "client", "1.7.10", "client-1.7.10.jar")
    if (fs.existsSync(sharedLib2)) vanillaCandidates.push(sharedLib2)
    const versionsDir = path.join(pd, "versions")
    if (fs.existsSync(versionsDir)) {
      for (const f of walkFiles(versionsDir, 2)) {
        if (/1\.7\.10.*\.jar$/i.test(path.basename(f))) vanillaCandidates.push(f)
      }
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
    out: path.resolve(process.cwd(), "backend/data/world"),
    snapshot: "",
    token: "",
    maxTiles: 2500,
    includeResourcePacks: false,
  }
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--client" && argv[i + 1]) args.client = argv[++i]
    else if (a === "--vanilla" && argv[i + 1]) args.vanilla = argv[++i]
    else if (a === "--out" && argv[i + 1]) args.out = path.resolve(argv[++i])
    else if (a === "--snapshot" && argv[i + 1]) args.snapshot = argv[++i]
    else if (a === "--token" && argv[i + 1]) args.token = argv[++i]
    else if (a === "--max-tiles" && argv[i + 1]) args.maxTiles = Number(argv[++i]) || 2500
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
    console.error("Usage: node tools/extract-gtnh-atlas.mjs --client <GTNH_CLIENT_DIR> [--vanilla <1.7.10.jar>] [--out backend/data/world] [--snapshot <url> --token <token>]")
    process.exit(1)
  }

  console.log(`[Atlas] Scanning GTNH client at: ${args.client}`)
  const { vanillaJars, modJars, resourcePacks } = discoverClientJars(args.client, args.vanilla)
  console.log(`[Atlas] Found ${vanillaJars.length} vanilla jar(s), ${modJars.length} mod jar(s), ${resourcePacks.length} resourcepack(s).`)

  const snapshotBlocks = await fetchSnapshotBlockIds(args.snapshot, args.token)

  // texIndex: "domain:rel/path/without/ext" -> { rgba16: Uint8Array, meta: { hasTransparency, isTranslucent, isCutout } }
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

    for (const entry of entries) {
      const m = entry.name.match(/^assets\/([^/]+)\/textures\/blocks\/(.+)\.png$/i)
      if (!m) continue
      const domain = m[1].toLowerCase()
      const rel = m[2].toLowerCase()
      const key = `${domain}:${rel}`

      // Skip huge unneeded overlay subfolders that bloat atlas (keep core gregtech iconsets selectively)
      if (domain === "gregtech" && rel.startsWith("iconsets/")) {
        const keepIconset =
          /^(iconsets\/(machine_|metallic\/ore$|dull\/ore$|shiny\/ore$|gem|lapis|quartz))/i.test(rel) ||
          /casing|coil|granite|marble|basalt|concrete/i.test(rel)
        if (!keepIconset) continue
      }

      // Don't overwrite vanilla textures unless from resourcepack
      if (texIndex.has(key) && item.kind !== "rp") continue

      try {
        const rawPng = entry.readData()
        if (!rawPng) continue
        const decoded = decodePng(rawPng)
        if (!decoded) {
          skippedPngs++
          continue
        }
        const rgba16 = normalizeToTile16(decoded)
        const alphaInfo = analyzeTileAlpha(rgba16)
        texIndex.set(key, { rgba16, ...alphaInfo })
        parsedPngs++
      } catch {
        skippedPngs++
      }
    }
  }

  console.log(`[Atlas] Decoded ${parsedPngs} real block textures (skipped ${skippedPngs} unsupported/corrupt).`)
  if (texIndex.size === 0) {
    console.error("[Atlas] ERROR: No block textures found! Please verify --client points to a GTNH/.minecraft folder containing mods/ and versions/1.7.10/.")
    process.exit(1)
  }

  // Build block mapping rules (vanilla + GTNH modded + live snapshot auto-match)
  const vanillaRules = buildVanillaBlockRules()
  const moddedRules = buildModdedBlockRules(texIndex, snapshotBlocks)
  const rawBlocks = { ...vanillaRules, ...moddedRules }

  // Keep only block rules whose referenced textures actually exist in texIndex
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
    validBlocks[blockId] = cleaned
  }

  // Also include extra textures (priority: minecraft, gregtech, galacticraftcore, etfuturum, chisel, appliedenergistics2, kekztech, biomesoplenty, enderio)
  // up to args.maxTiles so the frontend can fuzzy-resolve newly discovered blocks at runtime too!
  const PRIORITY_DOMAINS = [
    "minecraft", "galacticraftmoon", "galacticraftcore", "galacticraftmars", "galacticraftplanets",
    "gregtech", "etfuturum", "appliedenergistics2", "ae2fc", "chisel",
    "kekztech", "enderio", "biomesoplenty", "tinker", "storagedrawers", "railcraft", "thaumcraft",
    "forestry", "extrabees", "opencomputers", "twilightforest",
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

    // Copy 16x16 interior
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        copyPixel(rgba16, x, y, baseX + x, baseY + y)
      }
    }
    // Extrude 1px padding border on all 4 edges + 4 corners (eliminates texture bleeding seams!)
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
    version: 1,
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
