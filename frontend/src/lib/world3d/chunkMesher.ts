import * as THREE from "three"
import type { worldModel } from "@oni/interface"
import { getBlockVisual } from "./blockPalette"

interface FaceDef {
  dir: [number, number, number]
  shade: number
  corners: [number, number, number][]
}

// 6 voxel faces with counter-clockwise winding (outward normals) and subtle directional shading
const FACES: FaceDef[] = [
  {
    // +Y (top)
    dir: [0, 1, 0],
    shade: 1.0,
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
  },
  {
    // -Y (bottom)
    dir: [0, -1, 0],
    shade: 0.58,
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
  },
  {
    // +X (east)
    dir: [1, 0, 0],
    shade: 0.78,
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
  },
  {
    // -X (west)
    dir: [-1, 0, 0],
    shade: 0.74,
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
  },
  {
    // +Z (south)
    dir: [0, 0, 1],
    shade: 0.88,
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
  },
  {
    // -Z (north)
    dir: [0, 0, -1],
    shade: 0.82,
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
  },
]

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

export interface BuiltSubChunkGeometry {
  opaque: THREE.BufferGeometry | null
  transparent: THREE.BufferGeometry | null
  solidCount: number
}

function createGeometry(positions: number[], normals: number[], colors: number[], indices: number[]): THREE.BufferGeometry | null {
  if (positions.length === 0) return null
  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeBoundingSphere()
  return geo
}

/**
 * Builds a hidden-face-culled mesh for one 16x16x16 subchunk.
 * Separates opaque blocks from transparent glass/fluids for proper WebGL alpha sorting.
 */
export function buildSubChunkGeometry(subChunk: worldModel.WorldSubChunk): BuiltSubChunkGeometry {
  const voxels = decodeSubChunkRle(subChunk.rle)
  const visuals = subChunk.palette.map((id, idx) =>
    idx === 0 || id.startsWith("minecraft:air") ? null : getBlockVisual(id)
  )

  const opPos: number[] = []
  const opNorm: number[] = []
  const opCol: number[] = []
  const opIdx: number[] = []

  const trPos: number[] = []
  const trNorm: number[] = []
  const trCol: number[] = []
  const trIdx: number[] = []

  const baseX = subChunk.cx * 16
  const baseY = subChunk.cy * 16
  const baseZ = subChunk.cz * 16

  let solidCount = 0

  for (let y = 0; y < 16; y++) {
    const yOff = y * 256
    for (let z = 0; z < 16; z++) {
      const yzOff = yOff + z * 16
      for (let x = 0; x < 16; x++) {
        const pid = voxels[yzOff + x]
        if (pid === 0) continue
        const vis = visuals[pid]
        if (!vis) continue
        solidCount++

        const posArr = vis.transparent ? trPos : opPos
        const normArr = vis.transparent ? trNorm : opNorm
        const colArr = vis.transparent ? trCol : opCol
        const idxArr = vis.transparent ? trIdx : opIdx

        for (let f = 0; f < 6; f++) {
          const face = FACES[f]
          const nx = x + face.dir[0]
          const ny = y + face.dir[1]
          const nz = z + face.dir[2]

          // Cull interior faces between opaque blocks or identical transparent blocks
          if (nx >= 0 && nx < 16 && ny >= 0 && ny < 16 && nz >= 0 && nz < 16) {
            const npid = voxels[ny * 256 + nz * 16 + nx]
            if (npid !== 0) {
              const nvis = visuals[npid]
              if (nvis) {
                if (!vis.transparent && !nvis.transparent) continue
                if (vis.transparent && nvis.transparent && npid === pid) continue
              }
            }
          }

          const vStart = posArr.length / 3
          const shade = vis.emissive ? Math.min(1.12, face.shade + 0.18) : face.shade
          const r = Math.min(1, vis.color[0] * shade)
          const g = Math.min(1, vis.color[1] * shade)
          const b = Math.min(1, vis.color[2] * shade)

          for (let c = 0; c < 4; c++) {
            const corner = face.corners[c]
            posArr.push(baseX + x + corner[0], baseY + y + corner[1], baseZ + z + corner[2])
            normArr.push(face.dir[0], face.dir[1], face.dir[2])
            colArr.push(r, g, b)
          }

          idxArr.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3)
        }
      }
    }
  }

  return {
    opaque: createGeometry(opPos, opNorm, opCol, opIdx),
    transparent: createGeometry(trPos, trNorm, trCol, trIdx),
    solidCount,
  }
}
