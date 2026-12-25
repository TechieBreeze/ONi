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
}

export interface ResolvedBlockAppearance {
  /** 0:+Y(top), 1:-Y(bottom), 2:+X(east), 3:-X(west), 4:+Z(south), 5:-Z(north) */
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV]
  layer: "opaque" | "cutout" | "transparent"
  emissive: boolean
  /** True when block is full solid cube for face culling & AO */
  occludes: boolean
}

const TILE_SIZE = 16
const PADDING = 1
const CELL_SIZE = TILE_SIZE + PADDING * 2 // 18

// Built-in procedural pixel-art tiles (used before real GTNH atlas is uploaded, and as fallback for unmapped mod blocks)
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
        if (vein) {
          setPx(x, y, 225, 200, 145)
        } else {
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
        if (n < 0.22) {
          setPx(x, y, 0, 0, 0, 0)
        } else {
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
        if (screen) {
          setPx(x, y, 56, 178, 224)
        } else {
          const v = border ? 115 : innerBorder ? 185 : 162 + (n - 0.5) * 18
          setPx(x, y, v, v + 4, v + 10)
        }
      } else if (name === "ae2") {
        const circuit = (x === 4 || x === 11 || y === 4 || y === 11) && x >= 2 && x <= 13 && y >= 2 && y <= 13
        if (circuit) {
          setPx(x, y, 168, 95, 255)
        } else {
          const v = border ? 48 : 66 + (n - 0.5) * 18
          setPx(x, y, v, v + 3, v + 12)
        }
      } else if (name === "factory") {
        const hazard = border && ((x + y) % 4 < 2)
        if (hazard) {
          setPx(x, y, 175, 138, 42)
        } else {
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
  private remoteDomainIndex = new Map<string, Array<{ key: string; cleanBase: string }>>()
  private procTileCoords = new Map<ProcTileName, [number, number]>()
  private procRowOffsetY = 0
  private resolvedCache = new Map<string, ResolvedBlockAppearance>()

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

  /**
   * Attempts to load real Minecraft + GTNH 2.9.3 texture atlas from ONi backend.
   * Composites procedural fallback tiles below the real atlas so every block always
   * renders inside one single GPU texture draw call.
   */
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

      // Append procedural fallback tiles at bottom for any unmapped mod blocks
      this.procTileCoords.clear()
      for (let i = 0; i < PROCEDURAL_TILES.length; i++) {
        const col = i % procCols
        const row = Math.floor(i / procCols)
        const ox = col * CELL_SIZE + PADDING
        const oy = this.procRowOffsetY + row * CELL_SIZE + PADDING
        drawProceduralTile(ctx, PROCEDURAL_TILES[i], ox, oy)
        this.procTileCoords.set(PROCEDURAL_TILES[i], [ox, oy])
      }

      // Build remote tile pixel coordinate lookup + domain fuzzy index
      this.remoteMap = mapData
      this.remoteTileCoords.clear()
      this.remoteDomainIndex.clear()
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
          let arr = this.remoteDomainIndex.get(dom)
          if (!arr) {
            arr = []
            this.remoteDomainIndex.set(dom, arr)
          }
          arr.push({ key, cleanBase })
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
    // Small half-texel inset prevents floating-point edge sampling flicker
    const eps = 0.04
    const u0 = (pxX + eps) / this.atlasWidth
    const u1 = (pxX + TILE_SIZE - eps) / this.atlasWidth
    // CanvasTexture uses flipY = true: top of canvas (pxY) maps to v1 near 1.0
    const v1 = 1 - (pxY + eps) / this.atlasHeight
    const v0 = 1 - (pxY + TILE_SIZE - eps) / this.atlasHeight
    return { u0, v0, u1, v1, tint }
  }

  private procUv(tile: ProcTileName, tint: [number, number, number] = [1, 1, 1]): FaceUV {
    const coord = this.procTileCoords.get(tile) || this.procTileCoords.get("noise")!
    return this.rectToUv(coord[0], coord[1], tint)
  }

  private resolveRemoteDef(blockId: string): AtlasBlockDef | null {
    if (!this.remoteMap) return null
    const blocks = this.remoteMap.blocks
    if (blocks[blockId]) return blocks[blockId]

    // Strip trailing :meta
    const lastColon = blockId.lastIndexOf(":")
    const firstColon = blockId.indexOf(":")
    if (lastColon > firstColon) {
      const base = blockId.slice(0, lastColon)
      if (blocks[base]) return blocks[base]
    }

    // Runtime fuzzy lookup against indexed real mod textures
    if (firstColon > 0) {
      const dom = blockId.slice(0, firstColon).toLowerCase()
      const rawName = (lastColon > firstColon ? blockId.slice(firstColon + 1, lastColon) : blockId.slice(firstColon + 1))
      const clean = rawName
        .replace(/^tile\./i, "")
        .replace(/^block[._-]?/i, "")
        .replace(/[^a-z0-9]/gi, "")
        .toLowerCase()
      const list = this.remoteDomainIndex.get(dom)
      if (list && clean.length >= 3) {
        const hit =
          list.find((e) => e.cleanBase === clean) ||
          list.find((e) => e.cleanBase.includes(clean)) ||
          list.find((e) => e.cleanBase.length >= 4 && clean.includes(e.cleanBase))
        if (hit) {
          return { all: hit.key }
        }
      }
    }

    return null
  }

  public resolveBlock(blockId: string): ResolvedBlockAppearance {
    const cached = this.resolvedCache.get(blockId)
    if (cached) return cached

    // 1. Try real GTNH texture atlas first
    const remoteDef = this.resolveRemoteDef(blockId)
    if (remoteDef) {
      const baseTint = parseHexTint(remoteDef.tint)
      const topTint = remoteDef.topTint ? parseHexTint(remoteDef.topTint) : baseTint

      const pickFace = (faceKey: keyof AtlasBlockDef, fallbackKeys: Array<keyof AtlasBlockDef>, tint: [number, number, number]): FaceUV | null => {
        const candidates = [remoteDef[faceKey], ...fallbackKeys.map((k) => remoteDef[k]), remoteDef.all]
        for (const c of candidates) {
          if (typeof c === "string") {
            const coord = this.remoteTileCoords.get(c)
            if (coord) return this.rectToUv(coord[0], coord[1], tint)
          }
        }
        return null
      }

      const top = pickFace("top", ["side"], topTint)
      const bottom = pickFace("bottom", ["top", "side"], baseTint)
      const east = pickFace("east", ["side"], baseTint)
      const west = pickFace("west", ["side"], baseTint)
      const south = pickFace("south", ["front", "side"], baseTint)
      const north = pickFace("north", ["side"], baseTint)

      if (top && bottom && east && west && south && north) {
        const layer: "opaque" | "cutout" | "transparent" = remoteDef.transparent
          ? "transparent"
          : remoteDef.cutout
          ? "cutout"
          : "opaque"
        const res: ResolvedBlockAppearance = {
          faces: [top, bottom, east, west, south, north],
          layer,
          emissive: Boolean(remoteDef.emissive),
          occludes: layer === "opaque",
        }
        this.resolvedCache.set(blockId, res)
        return res
      }
    }

    // 2. Fallback to rich built-in pixel-art procedural tiles
    const res = this.resolveProceduralBlock(blockId)
    this.resolvedCache.set(blockId, res)
    return res
  }

  private resolveProceduralBlock(blockId: string): ResolvedBlockAppearance {
    const vis = getBlockVisual(blockId)
    const id = blockId.toLowerCase()

    const same = (
      tile: ProcTileName,
      tint: [number, number, number] = [1, 1, 1],
      layer: "opaque" | "cutout" | "transparent" = "opaque",
      emissive = false
    ): ResolvedBlockAppearance => {
      const uv = this.procUv(tile, tint)
      return {
        faces: [uv, uv, uv, uv, uv, uv],
        layer,
        emissive,
        occludes: layer === "opaque",
      }
    }

    if (id.startsWith("minecraft:grass")) {
      const top = this.procUv("grass_top")
      const bot = this.procUv("dirt")
      const side = this.procUv("grass_side")
      return { faces: [top, bot, side, side, side, side], layer: "opaque", emissive: false, occludes: true }
    }
    if (id.includes("moonblock:5")) {
      const top = this.procUv("moon_rock", [1.08, 1.08, 1.12])
      const bot = this.procUv("moon_rock", [0.85, 0.85, 0.9])
      const side = this.procUv("moon_rock", [0.95, 0.95, 1.0])
      return { faces: [top, bot, side, side, side, side], layer: "opaque", emissive: false, occludes: true }
    }
    if (id.includes("moonblock")) return same("moon_rock", id.endsWith(":3") ? [0.95, 0.92, 0.9] : [0.82, 0.84, 0.88])
    if (id.includes("water")) return same("water", [1, 1, 1], "transparent", false)
    if (id.includes("lava")) return same("lava", [1, 1, 1], "opaque", true)
    if (id.includes("glass") || id.includes("window") || id.includes("pane")) {
      return same("glass", vis.color, "transparent", false)
    }
    if (id.includes("leaves") || id.includes("tallgrass") || id.includes("foliage") || id.includes("vine") || id.includes("ivy") || id.includes("flower")) {
      return same("leaves", [1, 1, 1], "cutout", false)
    }
    if (id.includes("glowstone") || id.includes("lamp") || id.includes("lantern") || id.includes("torch")) {
      return same("glow", [1, 1, 1], "opaque", true)
    }
    if (id.includes("blockcasings5") || id.includes("coil")) return same("coil", [1, 1, 1], "opaque", true)
    if (id.includes("blockmachines")) return same("machine", [1, 1, 1], "opaque", false)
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

    // Default: crisp stone-grain pixel texture tinted by block palette color
    return same("noise", vis.color, vis.transparent ? "transparent" : "opaque", Boolean(vis.emissive))
  }

  public dispose() {
    this.texture.dispose()
  }
}
