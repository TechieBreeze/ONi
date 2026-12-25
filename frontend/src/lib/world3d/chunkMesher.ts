import * as THREE from "three"
import type { worldModel } from "@oni/interface"
import type { ResolvedBlockAppearance, TextureAtlasManager } from "./textureAtlas"

interface FaceDef {
  dir: [number, number, number]
  shade: number
  /** Corners ordered counter-clockwise when viewed from outside: bottom-left, bottom-right, top-right, top-left */
  corners: [number, number, number][]
  /** Tangent vectors for computing smooth Voxel Ambient Occlusion per corner */
  uAxis: [number, number, number]
  vAxis: [number, number, number]
  /** Sign of (uAxis, vAxis) at each of the 4 corners */
  cornerSigns: [number, number][]
}

// 6 voxel faces with counter-clockwise winding (outward normals) and AO tangent frames
const FACES: FaceDef[] = [
  {
    // 0: +Y (top)
    dir: [0, 1, 0],
    shade: 1.0,
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 0, -1],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 1: -Y (bottom)
    dir: [0, -1, 0],
    shade: 0.54,
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 0, 1],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 2: +X (east)
    dir: [1, 0, 0],
    shade: 0.78,
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    uAxis: [0, 0, -1],
    vAxis: [0, 1, 0],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 3: -X (west)
    dir: [-1, 0, 0],
    shade: 0.73,
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    uAxis: [0, 0, 1],
    vAxis: [0, 1, 0],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 4: +Z (south)
    dir: [0, 0, 1],
    shade: 0.87,
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 1, 0],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
  {
    // 5: -Z (north)
    dir: [0, 0, -1],
    shade: 0.82,
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    uAxis: [-1, 0, 0],
    vAxis: [0, 1, 0],
    cornerSigns: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  },
]

// Vanilla-style smooth lighting ambient occlusion brightness curve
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
  highestNonAirY: number // local 0..15, or -1 if empty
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
 * Builds hidden-face-culled, UV-mapped, smooth-AO voxel geometry for one 16x16x16 subchunk.
 * Cross-chunk neighbor lookup eliminates seams and interior faces between adjacent subchunks.
 */
export function buildSubChunkGeometry(
  decoded: DecodedSubChunk,
  getNeighborSubChunk: (cx: number, cy: number, cz: number) => DecodedSubChunk | undefined,
  enableAO = true
): BuiltSubChunkGeometry {
  const { subChunk, voxels, appearances } = decoded
  const { cx, cy, cz } = subChunk

  // Pre-fetch the 27-cell neighborhood (3x3x3 around cx,cy,cz) for fast O(1) lookups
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

  const getBlockAtLocal = (lx: number, ly: number, lz: number): { app: ResolvedBlockAppearance | null; id: string } => {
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
        if (!app) continue
        const selfId = subChunk.palette[pid]
        solidCount++

        const buf = app.layer === "opaque" ? opBuf : app.layer === "cutout" ? cutBuf : trBuf

        for (let f = 0; f < 6; f++) {
          const face = FACES[f]
          const nx = x + face.dir[0]
          const ny = y + face.dir[1]
          const nz = z + face.dir[2]

          const neighbor = getBlockAtLocal(nx, ny, nz)
          if (neighbor.app) {
            // Cull interior face if neighbor is solid opaque
            if (neighbor.app.occludes && app.layer !== "cutout") continue
            // Cull shared face between identical translucent blocks (e.g. water-water, glass-glass)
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
            buf.pos.push(baseX + x + corner[0], baseY + y + corner[1], baseZ + z + corner[2])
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

          // Flip quad diagonal when needed to prevent smooth-lighting AO anisotropy artifacts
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
