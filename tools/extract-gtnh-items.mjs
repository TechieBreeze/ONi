#!/usr/bin/env node
/**
 * Zero-dependency GTNH 2.9.3 + Vanilla 1.7.10 Real Item Icon Atlas Extractor.
 * Packs real 16x16 item textures (`assets/<domain>/textures/items/<path>.png`)
 * into `backend/data/world/item-atlas.png` + `item-atlas-map.json` for StorageDrawers
 * 3D front-face item rendering!
 */

import fs from "fs"
import path from "path"
import zlib from "zlib"

const TILE = 16

function parseArgs(argv) {
  const args = {
    client: "",
    vanilla: "",
    out: path.resolve(process.cwd(), "backend/data/world"),
  }
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--client" && argv[i + 1]) args.client = argv[++i]
    else if (argv[i] === "--vanilla" && argv[i + 1]) args.vanilla = argv[++i]
    else if (argv[i] === "--out" && argv[i + 1]) args.out = path.resolve(argv[++i])
  }
  return args
}

function readZipEntries(filePath) {
  const buf = fs.readFileSync(filePath)
  const entries = []
  let eocd = -1
  for (let i = Math.max(0, buf.length - 65557); i <= buf.length - 22; i++) {
    if (buf.readUInt32LE(i) === 0x06054b50) eocd = i
  }
  if (eocd < 0) return entries
  const cdCount = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  for (let i = 0; i < cdCount && off + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break
    const method = buf.readUInt16LE(off + 10)
    const compSize = buf.readUInt32LE(off + 20)
    const nameLen = buf.readUInt16LE(off + 28)
    const extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32)
    const localOff = buf.readUInt32LE(off + 42)
    const name = buf.toString("utf8", off + 46, off + 46 + nameLen)
    off += 46 + nameLen + extraLen + commentLen
    entries.push({
      name,
      readData() {
        if (buf.readUInt32LE(localOff) !== 0x04034b50) return null
        const lName = buf.readUInt16LE(localOff + 26)
        const lExtra = buf.readUInt16LE(localOff + 28)
        const slice = buf.subarray(localOff + 30 + lName + lExtra, localOff + 30 + lName + lExtra + compSize)
        if (method === 0) return Buffer.from(slice)
        if (method === 8) return zlib.inflateRawSync(slice)
        return null
      },
    })
  }
  return entries
}

function decodePng(png) {
  if (!png || png.length < 33) return null
  if (png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) return null
  let width = 0, height = 0, bitDepth = 8, colorType = 6, interlace = 0
  let palette = null, trns = null
  const idats = []
  let pos = 8
  while (pos + 8 <= png.length) {
    const len = png.readUInt32BE(pos)
    const type = png.toString("ascii", pos + 4, pos + 8)
    const data = png.subarray(pos + 8, pos + 8 + len)
    pos += 12 + len
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === "PLTE") palette = data
    else if (type === "tRNS") trns = data
    else if (type === "IDAT") idats.push(data)
    else if (type === "IEND") break
  }
  if (!width || !height || interlace !== 0 || (bitDepth !== 8 && bitDepth !== 4 && bitDepth !== 2 && bitDepth !== 1)) return null
  const bppMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
  const ch = bppMap[colorType]
  if (!ch) return null
  let raw
  try { raw = zlib.inflateSync(Buffer.concat(idats)) } catch { return null }
  const stride = Math.ceil((width * ch * bitDepth) / 8)
  const bpp = Math.max(1, Math.floor((ch * bitDepth) / 8))
  const unfilt = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const rowOff = y * stride
    const rawRow = y * (stride + 1) + 1
    for (let x = 0; x < stride; x++) {
      let v = raw[rawRow + x]
      const a = x >= bpp ? unfilt[rowOff + x - bpp] : 0
      const b = y > 0 ? unfilt[rowOff - stride + x] : 0
      const c = (x >= bpp && y > 0) ? unfilt[rowOff - stride + x - bpp] : 0
      if (f === 1) v = (v + a) & 255
      else if (f === 2) v = (v + b) & 255
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255
      else if (f === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c)
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255
      }
      unfilt[rowOff + x] = v
    }
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4
      if (colorType === 6 && bitDepth === 8) {
        const s = y * stride + x * 4
        rgba[dst] = unfilt[s]; rgba[dst + 1] = unfilt[s + 1]; rgba[dst + 2] = unfilt[s + 2]; rgba[dst + 3] = unfilt[s + 3]
      } else if (colorType === 2 && bitDepth === 8) {
        const s = y * stride + x * 3
        rgba[dst] = unfilt[s]; rgba[dst + 1] = unfilt[s + 1]; rgba[dst + 2] = unfilt[s + 2]; rgba[dst + 3] = 255
      } else if (colorType === 0 && bitDepth === 8) {
        const g = unfilt[y * stride + x]
        rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g; rgba[dst + 3] = 255
      } else if (colorType === 4 && bitDepth === 8) {
        const s = y * stride + x * 2
        const g = unfilt[s]
        rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g; rgba[dst + 3] = unfilt[s + 1]
      } else if (colorType === 3 && palette) {
        let idx = 0
        if (bitDepth === 8) idx = unfilt[y * stride + x]
        else {
          const ppb = 8 / bitDepth
          const b = unfilt[y * stride + Math.floor(x / ppb)]
          const shift = 8 - bitDepth * ((x % ppb) + 1)
          idx = (b >> shift) & ((1 << bitDepth) - 1)
        }
        rgba[dst] = palette[idx * 3] || 0
        rgba[dst + 1] = palette[idx * 3 + 1] || 0
        rgba[dst + 2] = palette[idx * 3 + 2] || 0
        rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255
      }
    }
  }
  return { width, height, rgba }
}

function resample16(dec) {
  // Handle animated vertical strips (e.g. 16x512 -> crop top frame width x width)
  const srcW = dec.width
  const srcH = dec.height >= dec.width * 2 && dec.height % dec.width === 0 ? dec.width : dec.height
  const out = new Uint8Array(TILE * TILE * 4)
  for (let y = 0; y < TILE; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / TILE))
    for (let x = 0; x < TILE; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / TILE))
      const so = (sy * dec.width + sx) * 4
      const doff = (y * TILE + x) * 4
      out[doff] = dec.rgba[so]
      out[doff + 1] = dec.rgba[so + 1]
      out[doff + 2] = dec.rgba[so + 2]
      out[doff + 3] = dec.rgba[so + 3]
    }
  }
  return out
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type, data) {
  const b = Buffer.alloc(12 + data.length)
  b.writeUInt32BE(data.length, 0)
  b.write(type, 4, 4, "ascii")
  data.copy(b, 8)
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length)
  return b
}
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (1 + width * 4) + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
}

const KEEP_DOMAINS = new Set([
  "minecraft", "gregtech", "gtpp", "miscutils", "bartworks", "goodgenerator", "gtnhlanth", "tectech",
  "ic2", "appliedenergistics2", "ae2fc", "enderio", "forestry", "extrabees", "magicbees", "binnie", "gendustry",
  "thaumcraft", "thaumictinkerer", "botania", "tinker", "tconstruct", "railcraft", "buildcraftcore",
  "buildcraftenergy", "buildcraftfactory", "buildcraftsilicon", "buildcrafttransport", "logisticspipes",
  "extrautilities", "opencomputers", "galacticraftcore", "galacticraftmars", "galacticraftasteroids",
  "galaxyspace", "etfuturum", "harvestcraft", "natura", "biomesoplenty", "twilightforest", "projectred",
  "cropsnh", "witchery", "bibliocraft", "ironchest", "storagedrawers", "chisel", "openblocks",
])

function main() {
  const args = parseArgs(process.argv)
  const modsDir = path.join(args.client, ".minecraft", "mods")
  const jars = []
  if (args.vanilla && fs.existsSync(args.vanilla)) jars.push(args.vanilla)
  if (fs.existsSync(modsDir)) {
    for (const f of fs.readdirSync(modsDir)) {
      if (f.endsWith(".jar")) jars.push(path.join(modsDir, f))
    }
  }

  const icons = new Map()
  for (const jar of jars) {
    let entries
    try { entries = readZipEntries(jar) } catch { continue }
    for (const e of entries) {
      const m = e.name.match(/^assets\/([^/]+)\/textures\/items\/(.+)\.png$/i)
      if (!m) continue
      const dom = m[1].toLowerCase()
      const rel = m[2].toLowerCase()
      if (!KEEP_DOMAINS.has(dom)) continue
      // Skip redundant GT materialicon style duplicates (keep METALLIC + DULL + NONE + GEM_VERTICAL + gt.metaitem.*!)
      if (
        dom === "gregtech" &&
        rel.startsWith("materialicons/") &&
        !rel.startsWith("materialicons/metallic/") &&
        !rel.startsWith("materialicons/dull/") &&
        !rel.startsWith("materialicons/none/") &&
        !rel.startsWith("materialicons/gem_vertical/")
      ) {
        continue
      }
      if (rel.endsWith("_overlay") || rel.includes("/overlay")) continue
      const key = `${dom}:${rel}`
      if (icons.has(key)) continue
      try {
        const dec = decodePng(e.readData())
        if (!dec) continue
        icons.set(key, resample16(dec))
      } catch {}
    }
  }

  const keys = [...icons.keys()].sort()
  const cols = Math.ceil(Math.sqrt(keys.length))
  const rows = Math.ceil(keys.length / cols)
  const W = cols * TILE
  const H = rows * TILE
  const atlas = new Uint8Array(W * H * 4)
  const tiles = {}

  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    const cx = (i % cols) * TILE
    const cy = Math.floor(i / cols) * TILE
    const rgba = icons.get(k)
    for (let y = 0; y < TILE; y++) {
      const srcOff = y * TILE * 4
      const dstOff = ((cy + y) * W + cx) * 4
      atlas.set(rgba.subarray(srcOff, srcOff + TILE * 4), dstOff)
    }
    tiles[k] = [cx, cy]
  }

  fs.mkdirSync(args.out, { recursive: true })
  const pngBuf = encodePng(W, H, atlas)
  fs.writeFileSync(path.join(args.out, "item-atlas.png"), pngBuf)
  fs.writeFileSync(
    path.join(args.out, "item-atlas-map.json"),
    JSON.stringify({ tileSize: TILE, width: W, height: H, count: keys.length, tiles })
  )
  console.log(`[ItemAtlas] Packed ${keys.length} real item icons into ${W}x${H} (${(pngBuf.length / 1024).toFixed(1)} KB)`)
}

main()
