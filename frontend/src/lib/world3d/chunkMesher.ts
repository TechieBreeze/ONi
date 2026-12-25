import * as THREE from "three"
import type { worldModel } from "@oni/interface"
import type { ResolvedBlockAppearance, TextureAtlasManager } from "./textureAtlas"

interface FaceDef {
  dir: [number, number, number]
  shade: number
  corners: [number, number, number][]
  uAxis: [number, number, number]
  vAxis: [number, number, number]
  cornerSigns: [number, number][]
}

const FACES: FaceDef[] = [
  {
    // 0: +Y (top)
    dir: [0, 1, 0],
    shade: 1.0,
    corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
    uAxis: [1, 0, 0],
    vAxis: [0, 0, -1],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 1: -Y (bottom)
    dir: [0, -1, 0],
    shade: 0.54,
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    uAxis: [1, 0, 0],
    vAxis: [0, 0, 1],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 2: +X (east)
    dir: [1, 0, 0],
    shade: 0.78,
    corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
    uAxis: [0, 0, -1],
    vAxis: [0, 1, 0],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 3: -X (west)
    dir: [-1, 0, 0],
    shade: 0.73,
    corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    uAxis: [0, 0, 1],
    vAxis: [0, 1, 0],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 4: +Z (south)
    dir: [0, 0, 1],
    shade: 0.87,
    corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    uAxis: [1, 0, 0],
    vAxis: [0, 1, 0],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 5: -Z (north)
    dir: [0, 0, -1],
    shade: 0.82,
    corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
    uAxis: [-1, 0, 0],
    vAxis: [0, 1, 0],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
]

const AO_CURVE = [0.52, 0.72, 0.87, 1.0]

export function decodeSubChunkRle(rle: number[]): Uint16Array {
  const out = new Uint16Array(4096)
  let offset = 0
  for (let i = 0; i + 1 < rle.length && offset < 4096; i += 2) {
    const val = rle[i]
    const count = rle[i + 1]
    const end = Math.min(4096, offset + count)
    out.fill(val, offset, end)
    offset = end
  }
  return out
}

export interface DecodedSubChunk {
  subChunk: worldModel.WorldSubChunk
  voxels: Uint16Array
  appearances: (ResolvedBlockAppearance | null)[]
  highestNonAirY: number
}

export function decodeSubChunk(
  subChunk: worldModel.WorldSubChunk,
  atlas: TextureAtlasManager
): DecodedSubChunk {
  const voxels = decodeSubChunkRle(subChunk.rle)
  const appearances = subChunk.palette.map((id, idx) =>
    idx === 0 || id.startsWith("minecraft:air") ? null : atlas.resolveBlock(id)
  )
  let highestNonAirY = -1
  for (let y = 15; y >= 0; y--) {
    const start = y * 256
    for (let i = start; i < start + 256; i++) {
      if (voxels[i] !== 0 && appearances[voxels[i]] !== null) {
        highestNonAirY = y
        break
      }
    }
    if (highestNonAirY >= 0) break
  }
  return { subChunk, voxels, appearances, highestNonAirY }
}

export interface BuiltSubChunkGeometry {
  opaque: THREE.BufferGeometry | null
  cutout: THREE.BufferGeometry | null
  transparent: THREE.BufferGeometry | null
  solidCount: number
}

interface MeshBuffers {
  pos: number[]
  norm: number[]
  uv: number[]
  col: number[]
  idx: number[]
}

function newBuffers(): MeshBuffers {
  return { pos: [], norm: [], uv: [], col: [], idx: [] }
}

function finalizeGeometry(buf: MeshBuffers): THREE.BufferGeometry | null {
  if (buf.pos.length === 0) return null
  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(buf.pos, 3))
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(buf.norm, 3))
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(buf.uv, 2))
  geo.setAttribute("color", new THREE.Float32BufferAttribute(buf.col, 3))
  geo.setIndex(buf.idx)
  geo.computeBoundingSphere()
  return geo
}

/**
 * Emits an axis-aligned sub-box [x0..x1, y0..y1, z0..z1] inside a voxel at (wx, wy, wz)
 * with properly cropped UVs so slabs, stairs, pipes, fences, torches, and chests never distort!
 */
function emitSubBox(
  buf: MeshBuffers,
  app: ResolvedBlockAppearance,
  wx: number,
  wy: number,
  wz: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number
) {
  const dx = x1 - x0
  const dy = y1 - y0
  const dz = z1 - z0

  for (let f = 0; f < 6; f++) {
    const face = FACES[f]
    const uv = app.faces[f]
    const vStart = buf.pos.length / 3
    const shade = app.emissive ? Math.min(1.18, face.shade + 0.25) : face.shade

    // Crop tile UV proportionally to sub-box dimensions
    const du = uv.u1 - uv.u0
    const dv = uv.v1 - uv.v0
    let su0 = uv.u0, su1 = uv.u1, sv0 = uv.v0, sv1 = uv.v1
    if (f === 0 || f === 1) {
      su0 = uv.u0 + du * x0
      su1 = uv.u0 + du * x1
      sv0 = uv.v0 + dv * z0
      sv1 = uv.v0 + dv * z1
    } else if (f === 2 || f === 3) {
      su0 = uv.u0 + du * z0
      su1 = uv.u0 + du * z1
      sv0 = uv.v0 + dv * y0
      sv1 = uv.v0 + dv * y1
    } else {
      su0 = uv.u0 + du * x0
      su1 = uv.u0 + du * x1
      sv0 = uv.v0 + dv * y0
      sv1 = uv.v0 + dv * y1
    }

    const cornerUvs: [number, number][] = [
      [su0, sv0],
      [su1, sv0],
      [su1, sv1],
      [su0, sv1],
    ]

    const r = Math.min(1.25, uv.tint[0] * shade)
    const g = Math.min(1.25, uv.tint[1] * shade)
    const b = Math.min(1.25, uv.tint[2] * shade)

    for (let c = 0; c < 4; c++) {
      const k = face.corners[c]
      buf.pos.push(wx + x0 + k[0] * dx, wy + y0 + k[1] * dy, wz + z0 + k[2] * dz)
      buf.norm.push(face.dir[0], face.dir[1], face.dir[2])
      buf.uv.push(cornerUvs[c][0], cornerUvs[c][1])
      buf.col.push(r, g, b)
    }
    buf.idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3)
  }
}

/**
 * Emits a crossed-X billboard (2 diagonal double-sided quads) for tallgrass, flowers, crops, saplings.
 */
function emitCrossBillboard(
  buf: MeshBuffers,
  app: ResolvedBlockAppearance,
  wx: number,
  wy: number,
  wz: number
) {
  const uv = app.faces[4]
  const shade = app.emissive ? 1.1 : 0.92
  const r = Math.min(1.2, uv.tint[0] * shade)
  const g = Math.min(1.2, uv.tint[1] * shade)
  const b = Math.min(1.2, uv.tint[2] * shade)

  const quads: Array<[number, number, number][]> = [
    [
      [0.15, 0, 0.15],
      [0.85, 0, 0.85],
      [0.85, 0.95, 0.85],
      [0.15, 0.95, 0.15],
    ],
    [
      [0.15, 0, 0.85],
      [0.85, 0, 0.15],
      [0.85, 0.95, 0.15],
      [0.15, 0.95, 0.85],
    ],
  ]
  const uvs: [number, number][] = [
    [uv.u0, uv.v0],
    [uv.u1, uv.v0],
    [uv.u1, uv.v1],
    [uv.u0, uv.v1],
  ]

  for (const q of quads) {
    const vStart = buf.pos.length / 3
    for (let c = 0; c < 4; c++) {
      buf.pos.push(wx + q[c][0], wy + q[c][1], wz + q[c][2])
      buf.norm.push(0, 1, 0)
      buf.uv.push(uvs[c][0], uvs[c][1])
      buf.col.push(r, g, b)
    }
    buf.idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3)
  }
}

/**
 * Builds hidden-face-culled, UV-mapped, smooth-AO voxel geometry for one 16x16x16 subchunk,
 * supporting full cubes PLUS accurate non-full Minecraft/GTNH block shapes.
 */
export function buildSubChunkGeometry(
  decoded: DecodedSubChunk,
  getNeighborSubChunk: (cx: number, cy: number, cz: number) => DecodedSubChunk | undefined,
  enableAO = true
): BuiltSubChunkGeometry {
  const { subChunk, voxels, appearances } = decoded
  const { cx, cy, cz } = subChunk

  const neigh: (DecodedSubChunk | undefined)[] = new Array(27)
  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const slot = (dy + 1) * 9 + (dz + 1) * 3 + (dx + 1)
        neigh[slot] =
          dx === 0 && dy === 0 && dz === 0
            ? decoded
            : getNeighborSubChunk(cx + dx, cy + dy, cz + dz)
      }
    }
  }

  const getBlockAtLocal = (
    lx: number,
    ly: number,
    lz: number
  ): { app: ResolvedBlockAppearance | null; id: string } => {
    let sc: DecodedSubChunk | undefined
    let x = lx
    let y = ly
    let z = lz
    if (x >= 0 && x < 16 && y >= 0 && y < 16 && z >= 0 && z < 16) {
      sc = decoded
    } else {
      const dx = x < 0 ? -1 : x >= 16 ? 1 : 0
      const dy = y < 0 ? -1 : y >= 16 ? 1 : 0
      const dz = z < 0 ? -1 : z >= 16 ? 1 : 0
      sc = neigh[(dy + 1) * 9 + (dz + 1) * 3 + (dx + 1)]
      if (!sc) return { app: null, id: "" }
      x = ((x % 16) + 16) % 16
      y = ((y % 16) + 16) % 16
      z = ((z % 16) + 16) % 16
    }
    const pid = sc.voxels[y * 256 + z * 16 + x]
    if (pid === 0) return { app: null, id: "" }
    return { app: sc.appearances[pid] ?? null, id: sc.subChunk.palette[pid] || "" }
  }

  const isOccluderAt = (lx: number, ly: number, lz: number): number => {
    const n = getBlockAtLocal(lx, ly, lz)
    return n.app && n.app.occludes ? 1 : 0
  }

  const connectsTo = (lx: number, ly: number, lz: number, matchShape: string): boolean => {
    const n = getBlockAtLocal(lx, ly, lz)
    if (!n.app) return false
    return n.app.occludes || n.app.shape === matchShape
  }

  const opBuf = newBuffers()
  const cutBuf = newBuffers()
  const trBuf = newBuffers()

  const baseX = cx * 16
  const baseY = cy * 16
  const baseZ = cz * 16
  let solidCount = 0

  for (let y = 0; y < 16; y++) {
    const yOff = y * 256
    for (let z = 0; z < 16; z++) {
      const yzOff = yOff + z * 16
      for (let x = 0; x < 16; x++) {
        const pid = voxels[yzOff + x]
        if (pid === 0) continue
        const app = appearances[pid]
        if (!app || app.shape === "invisible") continue
        const selfId = subChunk.palette[pid]
        solidCount++

        const wx = baseX + x
        const wy = baseY + y
        const wz = baseZ + z
        const buf = app.layer === "opaque" ? opBuf : app.layer === "cutout" ? cutBuf : trBuf

        // --- NON-FULL BLOCK 3D GEOMETRY ---
        if (app.shape !== "cube") {
          switch (app.shape) {
            case "cross":
              emitCrossBillboard(cutBuf, app, wx, wy, wz)
              break

            case "slab_bottom":
              emitSubBox(buf, app, wx, wy, wz, 0, 0, 0, 1, 0.5, 1)
              break

            case "slab_top":
              emitSubBox(buf, app, wx, wy, wz, 0, 0.5, 0, 1, 1, 1)
              break

            case "stair": {
              const upsideDown = (app.meta & 4) !== 0
              const dir = app.meta & 3 // 0=+X east, 1=-X west, 2=+Z south, 3=-Z north
              // Base slab
              emitSubBox(buf, app, wx, wy, wz, 0, upsideDown ? 0.5 : 0, 0, 1, upsideDown ? 1 : 0.5, 1)
              // Step half
              const sy0 = upsideDown ? 0 : 0.5
              const sy1 = upsideDown ? 0.5 : 1
              if (dir === 0) emitSubBox(buf, app, wx, wy, wz, 0.5, sy0, 0, 1, sy1, 1)
              else if (dir === 1) emitSubBox(buf, app, wx, wy, wz, 0, sy0, 0, 0.5, sy1, 1)
              else if (dir === 2) emitSubBox(buf, app, wx, wy, wz, 0, sy0, 0.5, 1, sy1, 1)
              else emitSubBox(buf, app, wx, wy, wz, 0, sy0, 0, 1, sy1, 0.5)
              break
            }

            case "torch": {
              // Slender torch / candle stick
              emitSubBox(buf, app, wx, wy, wz, 0.4375, 0, 0.4375, 0.5625, 0.625, 0.5625)
              break
            }

            case "layer": {
              // Snow layer height = ((meta & 7) + 1) / 8; carpets/rails/plates = 0.0625
              const isSnow = selfId.startsWith("minecraft:snow_layer")
              const h = isSnow ? Math.min(1, ((app.meta & 7) + 1) / 8) : 0.0625
              emitSubBox(buf, app, wx, wy, wz, 0, 0, 0, 1, h, 1)
              break
            }

            case "vine": {
              // Wall-hugging vine/ivy/ladder sheet based on bitmask meta (or adjacent solid walls)
              const t = 0.06
              const m = app.meta
              let placed = false
              if ((m & 1) !== 0) { emitSubBox(cutBuf, app, wx, wy, wz, 0, 0, 1 - t, 1, 1, 1); placed = true }
              if ((m & 2) !== 0) { emitSubBox(cutBuf, app, wx, wy, wz, 0, 0, 0, t, 1, 1); placed = true }
              if ((m & 4) !== 0) { emitSubBox(cutBuf, app, wx, wy, wz, 0, 0, 0, 1, 1, t); placed = true }
              if ((m & 8) !== 0) { emitSubBox(cutBuf, app, wx, wy, wz, 1 - t, 0, 0, 1, 1, 1); placed = true }
              if (!placed) emitSubBox(cutBuf, app, wx, wy, wz, 0, 0, 0, 1, 1, t)
              break
            }

            case "pipe": {
              // Slender centered pipe/cable hub + auto-connected arms to adjacent pipes/machines/blocks
              const lo = 0.3125
              const hi = 0.6875
              emitSubBox(buf, app, wx, wy, wz, lo, lo, lo, hi, hi, hi)
              if (connectsTo(x + 1, y, z, "pipe")) emitSubBox(buf, app, wx, wy, wz, hi, lo, lo, 1, hi, hi)
              if (connectsTo(x - 1, y, z, "pipe")) emitSubBox(buf, app, wx, wy, wz, 0, lo, lo, lo, hi, hi)
              if (connectsTo(x, y + 1, z, "pipe")) emitSubBox(buf, app, wx, wy, wz, lo, hi, lo, hi, 1, hi)
              if (connectsTo(x, y - 1, z, "pipe")) emitSubBox(buf, app, wx, wy, wz, lo, 0, lo, hi, lo, hi)
              if (connectsTo(x, y, z + 1, "pipe")) emitSubBox(buf, app, wx, wy, wz, lo, lo, hi, hi, hi, 1)
              if (connectsTo(x, y, z - 1, "pipe")) emitSubBox(buf, app, wx, wy, wz, lo, lo, 0, hi, hi, lo)
              break
            }

            case "fence": {
              emitSubBox(buf, app, wx, wy, wz, 0.375, 0, 0.375, 0.625, 1, 0.625)
              if (connectsTo(x + 1, y, z, "fence")) emitSubBox(buf, app, wx, wy, wz, 0.625, 0.35, 0.4375, 1, 0.85, 0.5625)
              if (connectsTo(x - 1, y, z, "fence")) emitSubBox(buf, app, wx, wy, wz, 0, 0.35, 0.4375, 0.375, 0.85, 0.5625)
              if (connectsTo(x, y, z + 1, "fence")) emitSubBox(buf, app, wx, wy, wz, 0.4375, 0.35, 0.625, 0.5625, 0.85, 1)
              if (connectsTo(x, y, z - 1, "fence")) emitSubBox(buf, app, wx, wy, wz, 0.4375, 0.35, 0, 0.5625, 0.85, 0.375)
              break
            }

            case "pane": {
              const pLo = 0.4375
              const pHi = 0.5625
              const cxPos = connectsTo(x + 1, y, z, "pane")
              const cxNeg = connectsTo(x - 1, y, z, "pane")
              const czPos = connectsTo(x, y, z + 1, "pane")
              const czNeg = connectsTo(x, y, z - 1, "pane")
              if (!cxPos && !cxNeg && !czPos && !czNeg) {
                emitSubBox(buf, app, wx, wy, wz, pLo, 0, pLo, pHi, 1, pHi)
              } else {
                emitSubBox(buf, app, wx, wy, wz, pLo, 0, pLo, pHi, 1, pHi)
                if (cxPos) emitSubBox(buf, app, wx, wy, wz, pHi, 0, pLo, 1, 1, pHi)
                if (cxNeg) emitSubBox(buf, app, wx, wy, wz, 0, 0, pLo, pLo, 1, pHi)
                if (czPos) emitSubBox(buf, app, wx, wy, wz, pLo, 0, pHi, pHi, 1, 1)
                if (czNeg) emitSubBox(buf, app, wx, wy, wz, pLo, 0, 0, pHi, 1, pLo)
              }
              break
            }

            case "chest":
              emitSubBox(buf, app, wx, wy, wz, 0.0625, 0, 0.0625, 0.9375, 0.875, 0.9375)
              break

            case "low_block":
              emitSubBox(buf, app, wx, wy, wz, 0, 0, 0, 1, 0.9375, 1)
              break
          }
          continue
        }

        // --- FULL 1x1x1 CUBE (with cross-chunk culling + smooth Voxel AO) ---
        for (let f = 0; f < 6; f++) {
          const face = FACES[f]
          const nx = x + face.dir[0]
          const ny = y + face.dir[1]
          const nz = z + face.dir[2]

          const neighbor = getBlockAtLocal(nx, ny, nz)
          if (neighbor.app) {
            if (neighbor.app.occludes && app.layer !== "cutout") continue
            if (app.layer === "transparent" && neighbor.app.layer === "transparent" && neighbor.id === selfId) {
              continue
            }
          }

          const uv = app.faces[f]
          const vStart = buf.pos.length / 3
          const baseShade = app.emissive ? Math.min(1.18, face.shade + 0.25) : face.shade

          const cornerUvs: [number, number][] = [
            [uv.u0, uv.v0],
            [uv.u1, uv.v0],
            [uv.u1, uv.v1],
            [uv.u0, uv.v1],
          ]

          const aoVals = [3, 3, 3, 3]
          for (let c = 0; c < 4; c++) {
            const corner = face.corners[c]
            buf.pos.push(wx + corner[0], wy + corner[1], wz + corner[2])
            buf.norm.push(face.dir[0], face.dir[1], face.dir[2])
            buf.uv.push(cornerUvs[c][0], cornerUvs[c][1])

            let aoMul = 1.0
            if (enableAO && !app.emissive && app.layer === "opaque") {
              const [su, sv] = face.cornerSigns[c]
              const s1 = isOccluderAt(
                nx + face.uAxis[0] * su,
                ny + face.uAxis[1] * su,
                nz + face.uAxis[2] * su
              )
              const s2 = isOccluderAt(
                nx + face.vAxis[0] * sv,
                ny + face.vAxis[1] * sv,
                nz + face.vAxis[2] * sv
              )
              const cn =
                s1 && s2
                  ? 1
                  : isOccluderAt(
                      nx + face.uAxis[0] * su + face.vAxis[0] * sv,
                      ny + face.uAxis[1] * su + face.vAxis[1] * sv,
                      nz + face.uAxis[2] * su + face.vAxis[2] * sv
                    )
              const level = s1 && s2 ? 0 : 3 - (s1 + s2 + cn)
              aoVals[c] = level
              aoMul = AO_CURVE[level]
            }

            const light = baseShade * aoMul
            buf.col.push(
              Math.min(1.25, uv.tint[0] * light),
              Math.min(1.25, uv.tint[1] * light),
              Math.min(1.25, uv.tint[2] * light)
            )
          }

          if (aoVals[0] + aoVals[2] > aoVals[1] + aoVals[3]) {
            buf.idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3)
          } else {
            buf.idx.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart)
          }
        }
      }
    }
  }

  return {
    opaque: finalizeGeometry(opBuf),
    cutout: finalizeGeometry(cutBuf),
    transparent: finalizeGeometry(trBuf),
    solidCount,
  }
}
