import * as THREE from "three"
import type { worldModel } from "@oni/interface"
import type { FaceUV, ResolvedBlockAppearance, TextureAtlasManager } from "./textureAtlas"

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

// Maps ForgeDirection ordinal (0=-Y, 1=+Y, 2=-Z, 3=+Z, 4=-X, 5=+X) -> FACES index
const FORGE_DIR_TO_FACE = [1, 0, 5, 4, 3, 2]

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

export interface ForestryMachineInstance {
  x: number
  y: number
  z: number
  kind: string
  facing: number
}

export interface TrophyInstance {
  x: number
  y: number
  z: number
  kind: "amazing" | "twilight"
  meta: number
  trophyType: number
  trophyRot: number
  trophyId?: string
}

export interface SignTextInstance {
  x: number
  y: number
  z: number
  isWall: boolean
  meta: number
  lines: string[]
}

export interface CustomModelInstance {
  x: number
  y: number
  z: number
  model: string
  meta: number
  facing: number
  rotX?: number
  rotY?: number
  signLines?: string[]
  signStates?: number[]
}

export interface DrawerDisplayInstance {
  x: number
  y: number
  z: number
  facing: number
  drawerCount: number
  isCustomFrame: boolean
  slots: worldModel.WorldDrawerSlot[]
}

export interface AuraNodeInstance {
  x: number
  y: number
  z: number
  kind: "normal" | "nitor" | "energized" | "jar"
}

export interface DecodedSubChunk {
  subChunk: worldModel.WorldSubChunk
  voxels: Uint16Array
  appearances: (ResolvedBlockAppearance | null)[]
  teMap: Map<number, worldModel.WorldTileVisual>
  forestryMachines: ForestryMachineInstance[]
  trophies: TrophyInstance[]
  signs: SignTextInstance[]
  customModels: CustomModelInstance[]
  drawerDisplays: DrawerDisplayInstance[]
  auraNodes: AuraNodeInstance[]
  atlas: TextureAtlasManager
  highestNonAirY: number
}

const FORESTRY_META_KINDS = [
  "bottler",
  "carpenter",
  "centrifuge",
  "fermenter",
  "moistener",
  "squeezer",
  "still",
]

export function decodeSubChunk(
  subChunk: worldModel.WorldSubChunk,
  atlas: TextureAtlasManager
): DecodedSubChunk {
  const voxels = decodeSubChunkRle(subChunk.rle)
  const appearances = subChunk.palette.map((id, idx) =>
    idx === 0 || id.startsWith("minecraft:air") ? null : atlas.resolveBlock(id)
  )
  const teMap = new Map<number, worldModel.WorldTileVisual>()
  if (subChunk.teVisuals) {
    for (const tv of subChunk.teVisuals) {
      teMap.set(tv.idx, tv)
    }
  }
  const forestryMachines: ForestryMachineInstance[] = []
  const trophies: TrophyInstance[] = []
  const signs: SignTextInstance[] = []
  const customModels: CustomModelInstance[] = []
  const drawerDisplays: DrawerDisplayInstance[] = []
  const auraNodes: AuraNodeInstance[] = []
  const baseX = subChunk.cx * 16
  const baseY = subChunk.cy * 16
  const baseZ = subChunk.cz * 16

  const inferCustomModelFromId = (rawId: string, meta: number): string | null => {
    const low = rawId.toLowerCase()
    if (low.startsWith("bibliocraft:biblioclipboard")) return "clipboard"
    if (low.startsWith("thaumictinkerer:repairer")) return "tt_repairer"
    if (low.startsWith("thaumcraft:blockmetaldevice")) {
      if (meta === 1) return "tc_alembic"
      if (meta === 10) return "tc_thaumatorium"
    }
    if (low.startsWith("thaumcraft:blockstonedevice")) {
      if (meta === 3) return "tc_pillar"
      if (meta === 9) return "tc_node_stabilizer"
      if (meta === 11) return "tc_node_converter"
    }
    if (low.startsWith("thaumcraft:blocktable")) {
      if (meta === 0) return "tc_table"
      if (meta === 15) return "tc_arcane_workbench"
      if (meta >= 2 && meta <= 5) return "tc_research_table"
    }
    if (low.startsWith("botania:pool")) return "bot_pool"
    if (low.startsWith("botania:spreader")) return "bot_spreader"
    if (low.startsWith("botania:altar")) return "bot_altar"
    return null
  }

  for (let i = 0; i < 4096; i++) {
    const pid = voxels[i]
    if (pid === 0) continue
    const app = appearances[pid]
    const tv = teMap.get(i)
    const rawId = subChunk.palette[pid] || ""
    const lx = i & 15
    const lz = (i >> 4) & 15
    const ly = (i >> 8) & 15
    if (tv?.model === "forestry_machine" || app?.shape === "forestry_machine") {
      const meta = app?.meta ?? 1
      const kind = tv?.forestryKind || FORESTRY_META_KINDS[meta] || "carpenter"
      forestryMachines.push({
        x: baseX + lx,
        y: baseY + ly,
        z: baseZ + lz,
        kind,
        facing: tv?.facing ?? 3,
      })
    } else if (tv?.model === "amazing_trophy" || tv?.model === "tf_trophy" || app?.shape === "trophy") {
      const isTf = tv?.model === "tf_trophy" || rawId.toLowerCase().includes("tftrophy")
      const meta = app?.meta ?? 0
      trophies.push({
        x: baseX + lx,
        y: baseY + ly,
        z: baseZ + lz,
        kind: isTf ? "twilight" : "amazing",
        meta,
        trophyType: tv?.trophyType ?? 0,
        trophyRot: tv?.trophyRot ?? (meta & 15),
        trophyId: tv?.trophyId,
      })
    } else if (tv?.model === "sign" || app?.shape === "sign_wall" || app?.shape === "sign_standing") {
      const isWall = tv?.signWall !== undefined ? tv.signWall : app?.shape === "sign_wall"
      const meta = tv?.facing !== undefined ? tv.facing : (app?.meta ?? 0)
      if (tv?.signLines && tv.signLines.some((s) => s.trim().length > 0)) {
        signs.push({
          x: baseX + lx,
          y: baseY + ly,
          z: baseZ + lz,
          isWall,
          meta,
          lines: tv.signLines,
        })
      }
    } else if (app?.shape === "custom_model" || (tv?.model && tv.model !== "launch_pad" && tv.model !== "nasa_workbench")) {
      const meta = app?.meta ?? 0
      const cm = (tv?.model && tv.model !== "launch_pad" && tv.model !== "nasa_workbench" ? tv.model : null) || inferCustomModelFromId(rawId, meta)
      if (cm) {
        customModels.push({
          x: baseX + lx,
          y: baseY + ly,
          z: baseZ + lz,
          model: cm,
          meta,
          facing: tv?.facing ?? meta,
          rotX: tv?.rotX,
          rotY: tv?.rotY,
          signLines: tv?.signLines,
          signStates: tv?.signStates,
        })
      }
    }
    const lowRaw = rawId.toLowerCase()
    const isCustomDrawer = lowRaw.startsWith("storagedrawers:fullcustom") || lowRaw.startsWith("storagedrawers:halfcustom")
    if ((tv?.drawerSlots && tv.drawerSlots.length > 0) || isCustomDrawer) {
      const inferredCount =
        tv?.drawerCount ??
        (lowRaw.includes("4") ? 4 : lowRaw.includes("2") ? 2 : 1)
      drawerDisplays.push({
        x: baseX + lx,
        y: baseY + ly,
        z: baseZ + lz,
        facing: tv?.facing ?? 3,
        drawerCount: inferredCount,
        isCustomFrame: isCustomDrawer,
        slots: tv?.drawerSlots || [],
      })
    }
    if (app?.shape === "aura_node") {
      const kind = app.meta === 5 ? "energized" : app.meta === 1 ? "nitor" : "normal"
      auraNodes.push({ x: baseX + lx, y: baseY + ly, z: baseZ + lz, kind })
    } else if (lowRaw.startsWith("thaumcraft:blockjar:") && (app?.meta ?? 0) === 2) {
      // Thaumcraft Node in a Jar (blockJar:2): render miniature luminous Aura Node inside the jar!
      auraNodes.push({ x: baseX + lx, y: baseY + ly, z: baseZ + lz, kind: "jar" })
    }
  }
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
  return { subChunk, voxels, appearances, teMap, forestryMachines, trophies, signs, customModels, drawerDisplays, auraNodes, atlas, highestNonAirY }
}

export interface BuiltSubChunkGeometry {
  opaque: THREE.BufferGeometry | null
  cutout: THREE.BufferGeometry | null
  cutoutDouble: THREE.BufferGeometry | null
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

function emitSubBoxFaces(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  emissive: boolean,
  wx: number,
  wy: number,
  wz: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  fullUv = false,
  skipFaceMask = 0
) {
  const dx = x1 - x0
  const dy = y1 - y0
  const dz = z1 - z0

  for (let f = 0; f < 6; f++) {
    if ((skipFaceMask & (1 << f)) !== 0) continue
    const face = FACES[f]
    const uv = faces[f]
    const vStart = buf.pos.length / 3
    const shade = emissive ? Math.min(1.18, face.shade + 0.25) : face.shade

    const du = uv.u1 - uv.u0
    const dv = uv.v1 - uv.v0
    let su0 = uv.u0, su1 = uv.u1, sv0 = uv.v0, sv1 = uv.v1
    if (!fullUv) {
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
    }

    const cornerUvs: [number, number][] = [
      [su0, sv0],
      [su1, sv0],
      [su1, sv1],
      [su0, sv1],
    ]
    const rot = (uv.rot ?? 0) & 3

    const r = Math.min(1.25, uv.tint[0] * shade)
    const g = Math.min(1.25, uv.tint[1] * shade)
    const b = Math.min(1.25, uv.tint[2] * shade)

    for (let c = 0; c < 4; c++) {
      const k = face.corners[c]
      const cuv = cornerUvs[(c + rot) & 3]
      buf.pos.push(wx + x0 + k[0] * dx, wy + y0 + k[1] * dy, wz + z0 + k[2] * dz)
      buf.norm.push(face.dir[0], face.dir[1], face.dir[2])
      buf.uv.push(cuv[0], cuv[1])
      buf.col.push(r, g, b)
    }
    buf.idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3)
  }
}

function emitUniformBox(
  buf: MeshBuffers,
  uv: FaceUV,
  emissive: boolean,
  wx: number,
  wy: number,
  wz: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  fullUv = false,
  skipFaceMask = 0
) {
  emitSubBoxFaces(buf, [uv, uv, uv, uv, uv, uv], emissive, wx, wy, wz, x0, y0, z0, x1, y1, z1, fullUv, skipFaceMask)
}

function topRotStepsForFacing(facing?: number): number {
  if (facing === 5) return 1 // East (+X) -> 90° CW
  if (facing === 3) return 2 // South (+Z) -> 180°
  if (facing === 4) return 3 // West (-X) -> 270° CW
  return 0 // North (-Z) or vertical -> 0°
}

function buildCornerUvs(
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  flipU = false,
  flipV = false
): [number, number][] {
  const a = flipU ? u1 : u0
  const b = flipU ? u0 : u1
  const c = flipV ? v1 : v0
  const d = flipV ? v0 : v1
  return [
    [a, c],
    [b, c],
    [b, d],
    [a, d],
  ]
}

function emitFaceDecal(
  buf: MeshBuffers,
  faceIdx: number,
  uv: FaceUV,
  emissive: boolean,
  wx: number,
  wy: number,
  wz: number,
  offset = 0.004,
  uvRotSteps = 0,
  flipU = false,
  flipV = false
) {
  const face = FACES[faceIdx]
  const eps = offset
  const vStart = buf.pos.length / 3
  const shade = emissive ? 1.18 : face.shade
  const r = Math.min(1.25, uv.tint[0] * shade)
  const g = Math.min(1.25, uv.tint[1] * shade)
  const b = Math.min(1.25, uv.tint[2] * shade)
  const cornerUvs = buildCornerUvs(uv.u0, uv.v0, uv.u1, uv.v1, flipU || Boolean(uv.flipU), flipV || Boolean(uv.flipV))
  const rot = (uvRotSteps + (uv.rot ?? 0)) & 3
  for (let c = 0; c < 4; c++) {
    const k = face.corners[c]
    const cuv = cornerUvs[(c + rot) & 3]
    buf.pos.push(
      wx + k[0] + face.dir[0] * eps,
      wy + k[1] + face.dir[1] * eps,
      wz + k[2] + face.dir[2] * eps
    )
    buf.norm.push(face.dir[0], face.dir[1], face.dir[2])
    buf.uv.push(cuv[0], cuv[1])
    buf.col.push(r, g, b)
  }
  buf.idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3)
}

/**
 * Emits a GT5u pipe / cable / LogisticsPipe using the EXACT 6-bit ForgeDirection connection bitmask!
 * bit 0=-Y, 1=+Y, 2=-Z(N), 3=+Z(S), 4=-X(W), 5=+X(E)
 * Side walls ALWAYS use clean solid metallic pipe texture (never black holes on perpendicular faces!).
 * Only dead-end open tips along the pipe axis show a hollow pipe opening!
 */
function emitPipeByMask(
  buf: MeshBuffers,
  uv: FaceUV,
  wx: number,
  wy: number,
  wz: number,
  connMask: number,
  thickness: number,
  openUv?: FaceUV,
  withCollars = false,
  fullUv = true
) {
  const half = Math.max(0.08, Math.min(0.42, thickness * 0.5))
  const lo = 0.5 - half
  const hi = 0.5 + half

  // Cull core faces that connect directly into an arm so tubes merge cleanly with zero z-fighting
  // FACES idx: 0=+Y, 1=-Y, 2=+X, 3=-X, 4=+Z, 5=-Z
  // connMask:  bit0=-Y, bit1=+Y, bit2=-Z, bit3=+Z, bit4=-X, bit5=+X
  let coreSkip = 0
  if ((connMask & 1) !== 0) coreSkip |= 1 << 1
  if ((connMask & 2) !== 0) coreSkip |= 1 << 0
  if ((connMask & 4) !== 0) coreSkip |= 1 << 5
  if ((connMask & 8) !== 0) coreSkip |= 1 << 4
  if ((connMask & 16) !== 0) coreSkip |= 1 << 3
  if ((connMask & 32) !== 0) coreSkip |= 1 << 2

  // Only show an axial hollow pipe opening on a 1-connection dead-end tip (or N/S ends of a 0-conn standalone pipe),
  // NEVER putting black dot holes on top/side walls!
  if (openUv && (connMask === 0 || (connMask & (connMask - 1)) === 0)) {
    const coreFaces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV] = [
      connMask === 1 ? openUv : uv,                   // +Y open only if connected solely to -Y
      connMask === 2 ? openUv : uv,                   // -Y open only if connected solely to +Y
      connMask === 16 ? openUv : uv,                  // +X open only if connected solely to -X
      connMask === 32 ? openUv : uv,                  // -X open only if connected solely to +X
      connMask === 0 || connMask === 4 ? openUv : uv, // +Z open if standalone or connected solely to -Z
      connMask === 0 || connMask === 8 ? openUv : uv, // -Z open if standalone or connected solely to +Z
    ]
    emitSubBoxFaces(buf, coreFaces, false, wx, wy, wz, lo, lo, lo, hi, hi, hi, fullUv, coreSkip)
  } else {
    emitUniformBox(buf, uv, false, wx, wy, wz, lo, lo, lo, hi, hi, hi, fullUv, coreSkip)
  }

  const cLo = Math.max(0.02, lo - 0.022)
  const cHi = Math.min(0.98, hi + 0.022)
  const cT = 0.042

  if ((connMask & 1) !== 0) {
    emitUniformBox(buf, uv, false, wx, wy, wz, lo, 0, lo, hi, lo, hi, fullUv, (1 << 0) | (1 << 1))
    if (withCollars) emitUniformBox(buf, uv, false, wx, wy, wz, cLo, 0, cLo, cHi, cT, cHi, true)
  }
  if ((connMask & 2) !== 0) {
    emitUniformBox(buf, uv, false, wx, wy, wz, lo, hi, lo, hi, 1, hi, fullUv, (1 << 0) | (1 << 1))
    if (withCollars) emitUniformBox(buf, uv, false, wx, wy, wz, cLo, 1 - cT, cLo, cHi, 1, cHi, true)
  }
  if ((connMask & 4) !== 0) {
    emitUniformBox(buf, uv, false, wx, wy, wz, lo, lo, 0, hi, hi, lo, fullUv, (1 << 4) | (1 << 5))
    if (withCollars) emitUniformBox(buf, uv, false, wx, wy, wz, cLo, cLo, 0, cHi, cHi, cT, true)
  }
  if ((connMask & 8) !== 0) {
    emitUniformBox(buf, uv, false, wx, wy, wz, lo, lo, hi, hi, hi, 1, fullUv, (1 << 4) | (1 << 5))
    if (withCollars) emitUniformBox(buf, uv, false, wx, wy, wz, cLo, cLo, 1 - cT, cHi, cHi, 1, true)
  }
  if ((connMask & 16) !== 0) {
    emitUniformBox(buf, uv, false, wx, wy, wz, 0, lo, lo, lo, hi, hi, fullUv, (1 << 2) | (1 << 3))
    if (withCollars) emitUniformBox(buf, uv, false, wx, wy, wz, 0, cLo, cLo, cT, cHi, cHi, true)
  }
  if ((connMask & 32) !== 0) {
    emitUniformBox(buf, uv, false, wx, wy, wz, hi, lo, lo, 1, hi, hi, fullUv, (1 << 2) | (1 << 3))
    if (withCollars) emitUniformBox(buf, uv, false, wx, wy, wz, 1 - cT, cLo, cLo, 1, cHi, cHi, true)
  }
}

/**
 * Emits Galacticraft's real BlockRendererLandingPad geometry:
 * - Formed `landingPadFull`: full 3x3 stepped launch pad (-1..2 XZ) using real `galacticraftcore:launch_pad`!
 *   (In Galacticraft, the 8 outer `tile.dummyblock:2` blocks are invisible collision blocks,
 *    and the center `tile.landingPadFull` renders the entire 3x3 multi-stepped platform!)
 * - Single unformed `landingPad`: 1x1 low metallic slab (0..1, y=0..0.2).
 */
function emitLaunchPad3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  _atlas: TextureAtlasManager,
  wx: number,
  wy: number,
  wz: number,
  isFormedFull: boolean
) {
  if (!isFormedFull) {
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0, 0, 1, 0.2, 1, true)
    return
  }
  // 1. Full 3x3 base plate (-1..2 XZ, y=0..0.2) tiled 1:1 per block so the real launch_pad texture stays crisp
  for (let ox = -1; ox <= 1; ox++) {
    for (let oz = -1; oz <= 1; oz++) {
      emitSubBoxFaces(buf, faces, false, wx + ox, wy, wz + oz, 0, 0, 0, 1, 0.2, 1, true)
    }
  }
  // 2. Stepped mid deck (-0.5..1.5 XZ, y=0.2..0.3)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, -0.5, 0.2, -0.5, 1.5, 0.3, 1.5, true)
  // 3. Raised center target pad (0..1 XZ, y=0.3..0.4)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0.3, 0, 1, 0.4, 1, true)
}

/**
 * Emits a non-full 3D Galacticraft NASA Workbench (wide steel pedestal + central column + glowing blue console).
 */
function emitNasaWorkbench3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  atlas: TextureAtlasManager,
  wx: number,
  wy: number,
  wz: number
) {
  const metalUv = atlas.getTintedMetalUv("#64748b")
  const screenUv = atlas.getTintedMetalUv("#38bdf8")
  // Wide heavy pedestal
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.02, 0, 0.02, 0.98, 0.32, 0.98, true)
  // Mid technical console
  emitUniformBox(buf, metalUv, false, wx, wy, wz, 0.16, 0.32, 0.16, 0.84, 0.88, 0.84, true)
  // Upper table rim & glowing blueprint screen top
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.04, 0.88, 0.04, 0.96, 1.0, 0.96, true)
  emitUniformBox(buf, screenUv, true, wx, wy, wz, 0.18, 1.0, 0.18, 0.82, 1.03, 0.82, true)
}

/**
 * Emits a real 3D directional chest (full-UV inset 14x14x14 box + subtle protruding front latch).
 * facing: ForgeDirection 2=North(-Z), 3=South(+Z), 4=West(-X), 5=East(+X)
 */
function emitChest3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  atlas: TextureAtlasManager,
  wx: number,
  wy: number,
  wz: number,
  facing: number,
  _drawSeam = false
) {
  // fullUv = true prevents cropping off the chest's real 1px border, lid rim, and keyhole!
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.0625, 0, 0.0625, 0.9375, 0.875, 0.9375, true)
  const dir = facing >= 2 && facing <= 5 ? facing : 3
  const latchUv = atlas.getTintedMetalUv("#d6d3d1")
  if (dir === 2) emitUniformBox(buf, latchUv, false, wx, wy, wz, 0.4375, 0.4375, 0.015, 0.5625, 0.6875, 0.0625, true)
  else if (dir === 3) emitUniformBox(buf, latchUv, false, wx, wy, wz, 0.4375, 0.4375, 0.9375, 0.5625, 0.6875, 0.985, true)
  else if (dir === 4) emitUniformBox(buf, latchUv, false, wx, wy, wz, 0.015, 0.4375, 0.4375, 0.0625, 0.6875, 0.5625, true)
  else emitUniformBox(buf, latchUv, false, wx, wy, wz, 0.9375, 0.4375, 0.4375, 0.985, 0.6875, 0.5625, true)
}

/**
 * Emits a real 3D Minecraft Hopper with recessed dark iron interior (`minecraft:hopper_inside`)
 * so looking down into the hopper from above shows its authentic recessed basin instead of a hole!
 */
function emitHopper3D(
  opBuf: MeshBuffers,
  cutBuf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  atlas: TextureAtlasManager,
  wx: number,
  wy: number,
  wz: number,
  meta: number
) {
  const outside = faces[2] // hopper_outside
  const inside = atlas.getHopperInsideUv()
  const outsideFaces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV] = [
    outside, outside, outside, outside, outside, outside,
  ]
  // 1. Top basin outer walls & cutout top rim (with real hopper_top)
  emitSubBoxFaces(cutBuf, faces, false, wx, wy, wz, 0, 0.625, 0, 1, 1, 1)
  // 2. Recessed inner basin floor (y = 0.6875) + 4 thin inner rim walls so looking down shows solid hopper_inside!
  emitSubBoxFaces(opBuf, [inside, outside, outside, outside, outside, outside], false, wx, wy, wz, 0.125, 0.625, 0.125, 0.875, 0.6875, 0.875, true)
  emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0, 0.6875, 0, 1, 1, 0.125)
  emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0, 0.6875, 0.875, 1, 1, 1)
  emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0, 0.6875, 0.125, 0.125, 1, 0.875)
  emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0.875, 0.6875, 0.125, 1, 1, 0.875)
  // 3. Middle tapered funnel
  emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0.25, 0.25, 0.25, 0.75, 0.625, 0.75)
  // 4. Directional spout (0=DOWN, 2=NORTH -Z, 3=SOUTH +Z, 4=WEST -X, 5=EAST +X)
  const dir = meta & 7
  if (dir === 2) emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0.375, 0.25, 0, 0.625, 0.5, 0.25)
  else if (dir === 3) emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0.375, 0.25, 0.75, 0.625, 0.5, 1)
  else if (dir === 4) emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0, 0.25, 0.375, 0.25, 0.5, 0.625)
  else if (dir === 5) emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0.75, 0.25, 0.375, 1, 0.5, 0.625)
  else emitSubBoxFaces(opBuf, outsideFaces, false, wx, wy, wz, 0.375, 0, 0.375, 0.625, 0.25, 0.625)
}

/**
 * Emits ExtraUtilities Trash Can using EXACT cropped UVs (`fullUv = false`) matching
 * the real `trashcan.png` / `trashcan_top.png` pixel bounds (bin 2..13, lid 1..14, handle 5..10)!
 */
function emitTrashCan3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number
) {
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.125, 0, 0.125, 0.875, 0.625, 0.875, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.0625, 0.625, 0.0625, 0.9375, 0.875, 0.9375, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.3125, 0.875, 0.4375, 0.6875, 0.9375, 0.5625, false)
}

/**
 * Emits a real tilted 3D box (used for wall-mounted Torches & powered/unpowered Levers!).
 * Rotates local `(x - px, y - py, z - pz)` around X (`rx`) and Z (`rz`) before adding `(wx + px, wy + py, wz + pz)`.
 */
function emitTiltedBox(
  buf: MeshBuffers,
  uv: FaceUV,
  emissive: boolean,
  wx: number,
  wy: number,
  wz: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  px: number,
  py: number,
  pz: number,
  rx: number,
  rz: number,
  uvX0 = 0.4375,
  uvY0 = 0.0,
  uvX1 = 0.5625,
  uvY1 = 0.625
) {
  const cx = Math.cos(rx), sx = Math.sin(rx)
  const cz = Math.cos(rz), sz = Math.sin(rz)
  const xform = (x: number, y: number, z: number): [number, number, number] => {
    let lx = x - px, ly = y - py, lz = z - pz
    if (rx) {
      const ny = ly * cx - lz * sx
      const nz = ly * sx + lz * cx
      ly = ny; lz = nz
    }
    if (rz) {
      const nx = lx * cz - ly * sz
      const ny = lx * sz + ly * cz
      lx = nx; ly = ny
    }
    return [wx + px + lx, wy + py + ly, wz + pz + lz]
  }
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0
  const du = uv.u1 - uv.u0, dv = uv.v1 - uv.v0
  for (let f = 0; f < 6; f++) {
    const face = FACES[f]
    const vStart = buf.pos.length / 3
    const shade = emissive ? Math.min(1.18, face.shade + 0.25) : face.shade
    const r = Math.min(1.25, uv.tint[0] * shade)
    const g = Math.min(1.25, uv.tint[1] * shade)
    const b = Math.min(1.25, uv.tint[2] * shade)
    const su0 = uv.u0 + du * uvX0
    const su1 = uv.u0 + du * uvX1
    const sv0 = f === 0 ? uv.v0 + dv * (uvY1 - 0.125) : uv.v0 + dv * uvY0
    const sv1 = f === 1 ? uv.v0 + dv * (uvY0 + 0.125) : uv.v0 + dv * uvY1
    const cuvs: [number, number][] = [[su0, sv0], [su1, sv0], [su1, sv1], [su0, sv1]]
    for (let c = 0; c < 4; c++) {
      const k = face.corners[c]
      const [tx, ty, tz] = xform(x0 + k[0] * dx, y0 + k[1] * dy, z0 + k[2] * dz)
      buf.pos.push(tx, ty, tz)
      buf.norm.push(face.dir[0], face.dir[1], face.dir[2])
      buf.uv.push(cuvs[c][0], cuvs[c][1])
      buf.col.push(r, g, b)
    }
    buf.idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3)
  }
}

/**
 * Emits a real Minecraft 1.7.10 Torch (floor meta 5/0 OR wall-attached tilted meta 1=W, 2=E, 3=N, 4=S)
 * using exact 2px-centered torch UVs (cols 7..8, rows 6..15)!
 */
function emitTorch3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  emissive: boolean,
  wx: number,
  wy: number,
  wz: number,
  meta: number
) {
  const uv = faces[4]
  const m = meta & 7
  const tilt = 0.4 // ~23 deg wall tilt matching vanilla RenderBlocks.renderTorchAtAngle
  if (m === 1) {
    // Attached to West (-X) wall, tilted toward +X
    emitTiltedBox(buf, uv, emissive, wx, wy, wz, 0.04, 0.2, 0.4375, 0.165, 0.825, 0.5625, 0.1, 0.2, 0.5, 0, -tilt)
  } else if (m === 2) {
    // Attached to East (+X) wall, tilted toward -X
    emitTiltedBox(buf, uv, emissive, wx, wy, wz, 0.835, 0.2, 0.4375, 0.96, 0.825, 0.5625, 0.9, 0.2, 0.5, 0, tilt)
  } else if (m === 3) {
    // Attached to North (-Z) wall, tilted toward +Z
    emitTiltedBox(buf, uv, emissive, wx, wy, wz, 0.4375, 0.2, 0.04, 0.5625, 0.825, 0.165, 0.5, 0.2, 0.1, tilt, 0)
  } else if (m === 4) {
    // Attached to South (+Z) wall, tilted toward -Z
    emitTiltedBox(buf, uv, emissive, wx, wy, wz, 0.4375, 0.2, 0.835, 0.5625, 0.825, 0.96, 0.5, 0.2, 0.9, -tilt, 0)
  } else {
    // Floor upright torch (meta 5 or 0)
    emitTiltedBox(buf, uv, emissive, wx, wy, wz, 0.4375, 0, 0.4375, 0.5625, 0.625, 0.5625, 0.5, 0, 0.5, 0, 0)
  }
}

/**
 * Emits a real Minecraft 1.7.10 Lever (cobblestone baseplate attached to wall/floor/ceiling + tilted lever stick).
 */
function emitLever3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  atlas: TextureAtlasManager,
  wx: number,
  wy: number,
  wz: number,
  meta: number
) {
  const baseUv = atlas.resolveBlock("minecraft:cobblestone")?.faces[0] || atlas.getTintedMetalUv("#7c8087")
  const stickUv = faces[4]
  const m = meta & 7
  const powered = (meta & 8) !== 0
  const s = powered ? -0.62 : 0.62
  if (m === 1) {
    // West (-X) wall
    emitUniformBox(buf, baseUv, false, wx, wy, wz, 0, 0.25, 0.3125, 0.1875, 0.75, 0.6875)
    emitTiltedBox(buf, stickUv, false, wx, wy, wz, 0.12, 0.4375, 0.4375, 0.245, 0.96, 0.5625, 0.15, 0.5, 0.5, 0, -Math.PI / 2 + s)
  } else if (m === 2) {
    // East (+X) wall
    emitUniformBox(buf, baseUv, false, wx, wy, wz, 0.8125, 0.25, 0.3125, 1, 0.75, 0.6875)
    emitTiltedBox(buf, stickUv, false, wx, wy, wz, 0.755, 0.4375, 0.4375, 0.88, 0.96, 0.5625, 0.85, 0.5, 0.5, 0, Math.PI / 2 - s)
  } else if (m === 3) {
    // North (-Z) wall
    emitUniformBox(buf, baseUv, false, wx, wy, wz, 0.3125, 0.25, 0, 0.6875, 0.75, 0.1875)
    emitTiltedBox(buf, stickUv, false, wx, wy, wz, 0.4375, 0.4375, 0.12, 0.5625, 0.96, 0.245, 0.5, 0.5, 0.15, Math.PI / 2 - s, 0)
  } else if (m === 4) {
    // South (+Z) wall
    emitUniformBox(buf, baseUv, false, wx, wy, wz, 0.3125, 0.25, 0.8125, 0.6875, 0.75, 1)
    emitTiltedBox(buf, stickUv, false, wx, wy, wz, 0.4375, 0.4375, 0.755, 0.5625, 0.96, 0.88, 0.5, 0.5, 0.85, -Math.PI / 2 + s, 0)
  } else if (m === 0 || m === 7) {
    // Ceiling
    emitUniformBox(buf, baseUv, false, wx, wy, wz, 0.3125, 0.8125, 0.25, 0.6875, 1, 0.75)
    emitTiltedBox(buf, stickUv, false, wx, wy, wz, 0.4375, 0.35, 0.4375, 0.5625, 0.88, 0.5625, 0.5, 0.85, 0.5, s, 0)
  } else {
    // Floor (meta 5 or 6)
    const alongX = m === 6
    emitUniformBox(buf, baseUv, false, wx, wy, wz, alongX ? 0.25 : 0.3125, 0, alongX ? 0.3125 : 0.25, alongX ? 0.75 : 0.6875, 0.1875, alongX ? 0.6875 : 0.75)
    emitTiltedBox(buf, stickUv, false, wx, wy, wz, 0.4375, 0.12, 0.4375, 0.5625, 0.66, 0.5625, 0.5, 0.15, 0.5, alongX ? 0 : s, alongX ? s : 0)
  }
}

/**
 * Emits a real Wall Sign or Standing Sign (thin wooden board + optional post).
 * Standing signs rotate smoothly around Y by exact `-(meta & 15) * 22.5°` matching vanilla TileEntitySignRenderer!
 */
function emitSign3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number,
  isWall: boolean,
  meta: number
) {
  if (isWall) {
    const m = meta & 7
    const t = 0.08
    if (m === 2) emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.04, 0.28, 1 - t, 0.96, 0.78, 1)
    else if (m === 3) emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.04, 0.28, 0, 0.96, 0.78, t)
    else if (m === 4) emitSubBoxFaces(buf, faces, false, wx, wy, wz, 1 - t, 0.28, 0.04, 1, 0.78, 0.96)
    else emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0.28, 0.04, t, 0.78, 0.96)
  } else {
    // Standing sign post + Y-rotated board matching exact MC meta 0..15 (0=South +Z, 4=West -X, 8=North -Z, 12=East +X)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.45, 0, 0.45, 0.55, 0.56, 0.55)
    const yaw = -((meta & 15) * Math.PI) / 8
    const cy = Math.cos(yaw), sy = Math.sin(yaw)
    const x0 = -0.46, x1 = 0.46, y0 = 0.56, y1 = 1.04, z0 = -0.04, z1 = 0.04
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0
    for (let f = 0; f < 6; f++) {
      const face = FACES[f]
      const uv = faces[f]
      const vStart = buf.pos.length / 3
      const shade = face.shade
      const r = Math.min(1.25, uv.tint[0] * shade)
      const g = Math.min(1.25, uv.tint[1] * shade)
      const b = Math.min(1.25, uv.tint[2] * shade)
      const cuvs: [number, number][] = [[uv.u0, uv.v0], [uv.u1, uv.v0], [uv.u1, uv.v1], [uv.u0, uv.v1]]
      const nx = face.dir[0] * cy + face.dir[2] * sy
      const nz = -face.dir[0] * sy + face.dir[2] * cy
      for (let c = 0; c < 4; c++) {
        const k = face.corners[c]
        const lx = x0 + k[0] * dx
        const ly = y0 + k[1] * dy
        const lz = z0 + k[2] * dz
        buf.pos.push(wx + 0.5 + lx * cy + lz * sy, wy + ly, wz + 0.5 - lx * sy + lz * cy)
        buf.norm.push(nx, face.dir[1], nz)
        buf.uv.push(cuvs[c][0], cuvs[c][1])
        buf.col.push(r, g, b)
      }
      buf.idx.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3)
    }
  }
}

/**
 * Emits a 4-leg Work Table (Tinkers' Crafting Station, Tool Station, Part Builder, Stencil Table,
 * Casting Table, Tool Forge, Thaumcraft Table).
 */
function emitTable3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number
) {
  // Tabletop slab (y = 0.75..1.0)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0.75, 0, 1, 1, 1, false)
  // 4 sturdy corner legs (4x12x4)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0, 0, 0.25, 0.75, 0.25, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.75, 0, 0, 1, 0.75, 0.25, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0, 0.75, 0.25, 0.75, 1, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.75, 0, 0.75, 1, 0.75, 1, false)
}

/**
 * Emits a hollow open-top square basin with 4 walls, inner floor, and 4 corner feet
 * (used for Tinkers' Casting Basin, Minecraft Cauldron, Thaumcraft Crucible, Botania Mana Pool).
 */
function emitBasin3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number,
  height = 1.0,
  wallT = 0.125,
  hasFeet = true
) {
  const floorBot = hasFeet ? 0.125 : 0
  const floorTop = floorBot + 0.125
  if (hasFeet) {
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0, 0, 0.25, floorBot, 0.25, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.75, 0, 0, 1, floorBot, 0.25, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0, 0.75, 0.25, floorBot, 1, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.75, 0, 0.75, 1, floorBot, 1, false)
  }
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, floorBot, 0, 1, floorTop, 1, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, floorTop, 0, 1, height, wallT, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, floorTop, 1 - wallT, 1, height, 1, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, floorTop, wallT, wallT, height, 1 - wallT, false)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 1 - wallT, floorTop, wallT, 1, height, 1 - wallT, false)
}

/**
 * Emits a real 4-part Minecraft Anvil (base + lower neck + waist + heavy top anvil head).
 */
function emitAnvil3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number,
  meta: number
) {
  const zAxis = (meta & 1) === 0
  if (zAxis) {
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.125, 0, 0.125, 0.875, 0.25, 0.875)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.25, 0.25, 0.1875, 0.75, 0.3125, 0.8125)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.375, 0.3125, 0.25, 0.625, 0.625, 0.75)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.1875, 0.625, 0, 0.8125, 1.0, 1.0)
  } else {
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.125, 0, 0.125, 0.875, 0.25, 0.875)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.1875, 0.25, 0.25, 0.8125, 0.3125, 0.75)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.25, 0.3125, 0.375, 0.75, 0.625, 0.625)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0.625, 0.1875, 1.0, 1.0, 0.8125)
  }
}

/**
 * Emits a thin wall-aligned Minecraft / IC2 / Malisis Door slab (3/16 thick).
 * Both lower and upper halves share the lower half's facing + open bits AND the upper half's hinge bit!
 */
function emitDoor3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number,
  lowerMeta: number,
  hingeRight: boolean
) {
  const t = 0.1875
  const dir = lowerMeta & 3
  const open = (lowerMeta & 4) !== 0
  const eff = open ? (hingeRight ? (dir + 3) & 3 : (dir + 1) & 3) : dir
  // eff: 0=west edge, 1=north edge, 2=east edge, 3=south edge
  if (eff === 0) emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0, 0, t, 1, 1, true)
  else if (eff === 1) emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0, 0, 1, 1, t, true)
  else if (eff === 2) emitSubBoxFaces(buf, faces, false, wx, wy, wz, 1 - t, 0, 0, 1, 1, 1, true)
  else emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0, 1 - t, 1, 1, 1, true)
}

/**
 * Emits a 3D Skull / Mob Head (8x8x8 inset cube).
 */
function emitSkull3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number
) {
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.25, 0, 0.25, 0.75, 0.5, 0.75, true)
}

/**
 * Emits a real Tinkers' Construct Seared Faucet attached flush to its adjacent Drain/Smeltery wall!
 * attachDir: 2=attached to -Z wall (pours +Z), 3=attached to +Z wall, 4=attached to -X wall, 5=attached to +X wall
 */
function emitFaucet3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number,
  attachDir: number
) {
  // Real TConstruct FaucetRender U-channel spout (6px wide, 6px tall, 6px protruding from wall)
  if (attachDir === 3) {
    // Attached to +Z wall (z=0.625..1.0)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.25, 0.25, 0.625, 0.75, 0.375, 1.0, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.25, 0.375, 0.625, 0.375, 0.625, 1.0, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.625, 0.375, 0.625, 0.75, 0.625, 1.0, false)
  } else if (attachDir === 4) {
    // Attached to -X wall (x=0..0.375)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0.25, 0.25, 0.375, 0.375, 0.75, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0.375, 0.25, 0.375, 0.625, 0.375, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0, 0.375, 0.625, 0.375, 0.625, 0.75, false)
  } else if (attachDir === 5) {
    // Attached to +X wall (x=0.625..1.0)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.625, 0.25, 0.25, 1.0, 0.375, 0.75, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.625, 0.375, 0.25, 1.0, 0.625, 0.375, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.625, 0.375, 0.625, 1.0, 0.625, 0.75, false)
  } else {
    // Default attached to -Z wall (z=0..0.375)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.25, 0.25, 0, 0.75, 0.375, 0.375, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.25, 0.375, 0, 0.375, 0.625, 0.375, false)
    emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.625, 0.375, 0, 0.75, 0.625, 0.375, false)
  }
}

/**
 * Emits a Thaumcraft Warded Essentia Jar using EXACT cropped UVs (`fullUv = false`) matching
 * real `jar_side.png` (glass body cols 3..12 rows 4..15, cork neck cols 5..10 rows 2..3) & `jar_top.png`!
 */
function emitJar3D(
  opBuf: MeshBuffers,
  trBuf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number
) {
  emitSubBoxFaces(trBuf, faces, false, wx, wy, wz, 0.1875, 0, 0.1875, 0.8125, 0.75, 0.8125, false)
  emitSubBoxFaces(opBuf, faces, false, wx, wy, wz, 0.3125, 0.75, 0.3125, 0.6875, 0.875, 0.6875, false)
}

/**
 * Emits a Thaumcraft Arcane Pedestal / Botania Apothecary (stepped base + pillar + top dish).
 */
function emitPedestal3D(
  buf: MeshBuffers,
  faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
  wx: number,
  wy: number,
  wz: number
) {
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.0625, 0, 0.0625, 0.9375, 0.25, 0.9375, true)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.25, 0.25, 0.25, 0.75, 0.75, 0.75, true)
  emitSubBoxFaces(buf, faces, false, wx, wy, wz, 0.125, 0.75, 0.125, 0.875, 1.0, 0.875, true)
}

/**
 * Emits a real EnderIO Conduit Bundle using authentic EnderIO conduit & steel connector textures!
 */
function emitEnderIoBundle(
  buf: MeshBuffers,
  atlas: TextureAtlasManager,
  wx: number,
  wy: number,
  wz: number,
  conduits: worldModel.WorldConduitStrand[]
) {
  const plateUv = atlas.getEioConduitUv("connector")
  const list = conduits.length > 0 ? conduits : [{ kind: "item", conduitMask: 0, extMask: 0 }]

  // Offsets so multiple conduits inside one bundle sit cleanly side-by-side
  const offsets: [number, number][] =
    list.length === 1
      ? [[0, 0]]
      : list.length === 2
      ? [[-0.085, 0], [0.085, 0]]
      : [[-0.085, -0.085], [0.085, -0.085], [-0.085, 0.085], [0.085, 0.085], [0, 0]]

  let allExtMask = 0
  const half = list.length > 1 ? 0.072 : 0.105

  for (let i = 0; i < list.length; i++) {
    const st = list[i]
    const uv = atlas.getEioConduitUv(st.kind)
    const accentUv = atlas.getEioAccentUv(st.kind)
    const [ox, oz] = offsets[i % offsets.length]
    const cx = 0.5 + ox
    const cy = 0.5 + (list.length > 2 ? (i % 2 === 0 ? -0.045 : 0.045) : 0)
    const cz = 0.5 + oz
    const mask = (st.conduitMask | st.extMask) & 0x3f
    allExtMask |= st.extMask & 0x3f

    // Authentic EnderIO conduit: dark metallic core + subtle colored center collar band + clean connected arms
    emitUniformBox(buf, uv, false, wx, wy, wz, cx - half, cy - half, cz - half, cx + half, cy + half, cz + half, true)
    const band = half + 0.012
    const bandT = half * 0.42
    emitUniformBox(buf, accentUv, false, wx, wy, wz, cx - band, cy - bandT, cz - band, cx + band, cy + bandT, cz + band, true)
    if ((mask & 1) !== 0) emitUniformBox(buf, uv, false, wx, wy, wz, cx - half, 0, cz - half, cx + half, cy - half, cz + half, true, (1 << 0) | (1 << 1))
    if ((mask & 2) !== 0) emitUniformBox(buf, uv, false, wx, wy, wz, cx - half, cy + half, cz - half, cx + half, 1, cz + half, true, (1 << 0) | (1 << 1))
    if ((mask & 4) !== 0) emitUniformBox(buf, uv, false, wx, wy, wz, cx - half, cy - half, 0, cx + half, cy + half, cz - half, true, (1 << 4) | (1 << 5))
    if ((mask & 8) !== 0) emitUniformBox(buf, uv, false, wx, wy, wz, cx - half, cy - half, cz + half, cx + half, cy + half, 1, true, (1 << 4) | (1 << 5))
    if ((mask & 16) !== 0) emitUniformBox(buf, uv, false, wx, wy, wz, 0, cy - half, cz - half, cx - half, cy + half, cz + half, true, (1 << 2) | (1 << 3))
    if ((mask & 32) !== 0) emitUniformBox(buf, uv, false, wx, wy, wz, cx + half, cy - half, cz - half, 1, cy + half, cz + half, true, (1 << 2) | (1 << 3))
  }

  // Render EnderIO signature dark-iron square connector plates on external connection faces
  const pLo = 0.22
  const pHi = 0.78
  const pT = 0.075
  if ((allExtMask & 1) !== 0) emitUniformBox(buf, plateUv, false, wx, wy, wz, pLo, 0, pLo, pHi, pT, pHi, true)
  if ((allExtMask & 2) !== 0) emitUniformBox(buf, plateUv, false, wx, wy, wz, pLo, 1 - pT, pLo, pHi, 1, pHi, true)
  if ((allExtMask & 4) !== 0) emitUniformBox(buf, plateUv, false, wx, wy, wz, pLo, pLo, 0, pHi, pHi, pT, true)
  if ((allExtMask & 8) !== 0) emitUniformBox(buf, plateUv, false, wx, wy, wz, pLo, pLo, 1 - pT, pHi, pHi, 1, true)
  if ((allExtMask & 16) !== 0) emitUniformBox(buf, plateUv, false, wx, wy, wz, 0, pLo, pLo, pT, pHi, pHi, true)
  if ((allExtMask & 32) !== 0) emitUniformBox(buf, plateUv, false, wx, wy, wz, 1 - pT, pLo, pLo, 1, pHi, pHi, true)
}

function emitCrossUv(
  buf: MeshBuffers,
  uv: FaceUV,
  emissive: boolean,
  wx: number,
  wy: number,
  wz: number,
  inset = 0.15
) {
  const shade = emissive ? 1.1 : 0.92
  const r = Math.min(1.2, uv.tint[0] * shade)
  const g = Math.min(1.2, uv.tint[1] * shade)
  const b = Math.min(1.2, uv.tint[2] * shade)

  const lo = inset
  const hi = 1 - inset
  const quads: Array<[number, number, number][]> = [
    [[lo, 0, lo], [hi, 0, hi], [hi, 0.95, hi], [lo, 0.95, lo]],
    [[lo, 0, hi], [hi, 0, lo], [hi, 0.95, lo], [lo, 0.95, hi]],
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
 * Emits Minecraft's authentic '#' 4-plane crop grid (used for IC2/CropsNH crop sticks & crops
 * so wooden crop sticks sit neatly around the 4 outer edges instead of smearing across the plant!).
 */
function emitCropHashGrid(
  buf: MeshBuffers,
  uv: FaceUV,
  emissive: boolean,
  wx: number,
  wy: number,
  wz: number,
  inset = 0.25,
  height = 0.95
) {
  const shade = emissive ? 1.1 : 0.94
  const r = Math.min(1.2, uv.tint[0] * shade)
  const g = Math.min(1.2, uv.tint[1] * shade)
  const b = Math.min(1.2, uv.tint[2] * shade)
  const lo = inset
  const hi = 1 - inset
  const quads: Array<[number, number, number][]> = [
    [[0.05, 0, lo], [0.95, 0, lo], [0.95, height, lo], [0.05, height, lo]],
    [[0.05, 0, hi], [0.95, 0, hi], [0.95, height, hi], [0.05, height, hi]],
    [[lo, 0, 0.05], [lo, 0, 0.95], [lo, height, 0.95], [lo, height, 0.05]],
    [[hi, 0, 0.05], [hi, 0, 0.95], [hi, height, 0.95], [hi, height, 0.05]],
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

function emitCrossBillboard(
  buf: MeshBuffers,
  app: ResolvedBlockAppearance,
  wx: number,
  wy: number,
  wz: number
) {
  emitCrossUv(buf, app.faces[4], app.emissive, wx, wy, wz, 0.15)
}

/**
 * Builds hidden-face-culled, UV-mapped, smooth-AO voxel geometry for one 16x16x16 subchunk,
 * supporting full cubes, 12 non-full Minecraft shapes, AND real server TileEntity visuals
 * (GT5u tiered machines with directional front overlays, GT5u pipes/cables/frames with exact
 * connections & material RGB, and EnderIO multi-strand conduit bundles + facades).
 */
export function buildSubChunkGeometry(
  decoded: DecodedSubChunk,
  getNeighborSubChunk: (cx: number, cy: number, cz: number) => DecodedSubChunk | undefined,
  enableAO = true
): BuiltSubChunkGeometry {
  const { subChunk, voxels, appearances, teMap, atlas } = decoded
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
  ): { app: ResolvedBlockAppearance | null; id: string; tv?: worldModel.WorldTileVisual } => {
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
    const vIdx = y * 256 + z * 16 + x
    const pid = sc.voxels[vIdx]
    if (pid === 0) return { app: null, id: "" }
    const tv = sc.teMap.get(vIdx)
    return { app: sc.appearances[pid] ?? null, id: sc.subChunk.palette[pid] || "", tv }
  }

  const isOccluderAt = (lx: number, ly: number, lz: number): number => {
    const n = getBlockAtLocal(lx, ly, lz)
    if (n.tv) {
      if (n.tv.type === "gt_machine") return 1
      if (n.tv.type === "te_faces") return n.tv.cutout || n.tv.cross || n.tv.chest || n.tv.model ? 0 : 1
      if (n.tv.type === "eio_conduit" && n.tv.facade) return 1
      return 0
    }
    return n.app && n.app.occludes ? 1 : 0
  }

  const connectsTo = (lx: number, ly: number, lz: number, matchShape: string): boolean => {
    const n = getBlockAtLocal(lx, ly, lz)
    if (!n.app) return false
    return n.app.occludes || n.app.shape === matchShape
  }

  const opBuf = newBuffers()
  const cutBuf = newBuffers()
  const cutDoubleBuf = newBuffers()
  const trBuf = newBuffers()

  const baseX = cx * 16
  const baseY = cy * 16
  const baseZ = cz * 16
  let solidCount = 0

  const isSameCtmBlock = (idA: string, idB: string): boolean => {
    if (idA === idB) return true
    if (idA.startsWith("EnderIO:blockReservoir") && idB.startsWith("EnderIO:blockReservoir")) return true
    if (
      (idA.startsWith("Forestry:alveary") || idA.startsWith("ExtraBees:alveary")) &&
      (idB.startsWith("Forestry:alveary") || idB.startsWith("ExtraBees:alveary"))
    ) {
      return true
    }
    return false
  }

  const emitCulledCube = (
    buf: MeshBuffers,
    faces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV],
    layer: "opaque" | "cutout" | "transparent",
    emissive: boolean,
    selfId: string,
    x: number,
    y: number,
    z: number,
    wx: number,
    wy: number,
    wz: number,
    topUvRotSteps = 0
  ) => {
    const lowerSelf = selfId.toLowerCase()
    const isGlassLike =
      layer === "transparent" ||
      (layer === "cutout" &&
        !lowerSelf.includes("leaves") &&
        !lowerSelf.includes("frame") &&
        !lowerSelf.includes("grate"))
    const useCtm = atlas.hasCtm(selfId)

    for (let f = 0; f < 6; f++) {
      const face = FACES[f]
      const nx = x + face.dir[0]
      const ny = y + face.dir[1]
      const nz = z + face.dir[2]

      const neighbor = getBlockAtLocal(nx, ny, nz)
      const neighborOccludes = neighbor.tv
        ? neighbor.tv.type === "gt_machine" ||
          (neighbor.tv.type === "te_faces" && !neighbor.tv.cutout && !neighbor.tv.cross && !neighbor.tv.chest && !neighbor.tv.model) ||
          (neighbor.tv.type === "eio_conduit" && Boolean(neighbor.tv.facade))
        : Boolean(neighbor.app && neighbor.app.occludes)

      if (neighborOccludes && (layer !== "cutout" || isGlassLike)) continue
      if (isGlassLike && isSameCtmBlock(selfId, neighbor.id)) {
        continue
      }

      let uv = faces[f]
      if (useCtm) {
        const upSame = isSameCtmBlock(selfId, getBlockAtLocal(x + face.vAxis[0], y + face.vAxis[1], z + face.vAxis[2]).id)
        const dnSame = isSameCtmBlock(selfId, getBlockAtLocal(x - face.vAxis[0], y - face.vAxis[1], z - face.vAxis[2]).id)
        const rtSame = isSameCtmBlock(selfId, getBlockAtLocal(x + face.uAxis[0], y + face.uAxis[1], z + face.uAxis[2]).id)
        const lfSame = isSameCtmBlock(selfId, getBlockAtLocal(x - face.uAxis[0], y - face.uAxis[1], z - face.uAxis[2]).id)
        const ctmUv = atlas.getConnectedFaceUv(selfId, upSame, rtSame, dnSame, lfSame, f)
        if (ctmUv) uv = ctmUv
      }
      const vStart = buf.pos.length / 3
      const baseShade = emissive ? Math.min(1.18, face.shade + 0.25) : face.shade

      const cornerUvs = buildCornerUvs(uv.u0, uv.v0, uv.u1, uv.v1, Boolean(uv.flipU), Boolean(uv.flipV))
      const rot = (f === 0 || f === 1 ? (topUvRotSteps + (uv.rot ?? 0)) : (uv.rot ?? 0)) & 3

      const aoVals = [3, 3, 3, 3]
      for (let c = 0; c < 4; c++) {
        const corner = face.corners[c]
        const cuv = cornerUvs[(c + rot) & 3]
        buf.pos.push(wx + corner[0], wy + corner[1], wz + corner[2])
        buf.norm.push(face.dir[0], face.dir[1], face.dir[2])
        buf.uv.push(cuv[0], cuv[1])

        let aoMul = 1.0
        if (enableAO && !emissive && layer === "opaque") {
          const [su, sv] = face.cornerSigns[c]
          const s1 = isOccluderAt(nx + face.uAxis[0] * su, ny + face.uAxis[1] * su, nz + face.uAxis[2] * su)
          const s2 = isOccluderAt(nx + face.vAxis[0] * sv, ny + face.vAxis[1] * sv, nz + face.vAxis[2] * sv)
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

  for (let y = 0; y < 16; y++) {
    const yOff = y * 256
    for (let z = 0; z < 16; z++) {
      const yzOff = yOff + z * 16
      for (let x = 0; x < 16; x++) {
        const vIdx = yzOff + x
        const pid = voxels[vIdx]
        if (pid === 0) continue
        const app = appearances[pid]
        if (!app || app.shape === "invisible") continue
        const selfId = subChunk.palette[pid]
        solidCount++

        const wx = baseX + x
        const wy = baseY + y
        const wz = baseZ + z

        // --- 1. EXACT SERVER TILE-ENTITY VISUALS (GT5u Machines / Pipes / Frames, EnderIO Conduits) ---
        const tv = teMap.get(vIdx)
        if (tv) {
          if (tv.type === "gt_machine") {
            const fallbackHull = atlas.getGtTierHull(tv.tier ?? 1, tv.color)
            const topRot = topRotStepsForFacing(tv.facing)
            const extRot = (tv.rot ?? 0) & 3
            const extFlip = (tv.flip ?? 0) & 3
            const extFlipU = extFlip === 1 || extFlip === 3
            const extFlipV = extFlip === 2 || extFlip === 3
            const frontFaceIdx = FORGE_DIR_TO_FACE[Math.max(0, Math.min(5, tv.facing ?? 3))]

            if (tv.sides && tv.sides.length === 6) {
              // Real 6-face stacked textures directly from GT5u BaseMetaTileEntity.getTexture(block, side)!
              // Supports full GT5u StructureLib ExtendedFacing (Rotation 0..3 + Flip 0..3, e.g. upside-down EBF)!
              const baseFaces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV] = [
                fallbackHull[0], fallbackHull[1], fallbackHull[2],
                fallbackHull[3], fallbackHull[4], fallbackHull[5],
              ]
              const overlaysPerFace: Array<Array<{ uv: FaceUV; glow: boolean; extFacing: boolean }>> = [
                [], [], [], [], [], [],
              ]

              for (let f = 0; f < 6; f++) {
                const forgeDir = FORGE_DIR_TO_FACE[f]
                const rawLayers = tv.sides[forgeDir] || []
                let hasBase = false
                for (let li = 0; li < rawLayers.length; li++) {
                  const resolved = atlas.resolveGtLayer(rawLayers[li], f)
                  if (!resolved) continue
                  if (!hasBase) {
                    const useExt = resolved.extFacing && (extRot !== 0 || extFlip !== 0)
                    baseFaces[f] = useExt
                      ? { ...resolved.uv, rot: (((resolved.uv.rot ?? 0) + extRot) & 3) as 0 | 1 | 2 | 3, flipU: extFlipU, flipV: extFlipV }
                      : resolved.uv
                    hasBase = true
                  } else {
                    overlaysPerFace[f].push(resolved)
                  }
                }
              }

              emitCulledCube(opBuf, baseFaces, "opaque", false, selfId, x, y, z, wx, wy, wz, topRot)

              for (let f = 0; f < 6; f++) {
                const ovs = overlaysPerFace[f]
                if (ovs.length === 0) continue
                const face = FACES[f]
                const neighbor = getBlockAtLocal(x + face.dir[0], y + face.dir[1], z + face.dir[2])
                const neighborOccludes = neighbor.tv
                  ? neighbor.tv.type === "gt_machine" || (neighbor.tv.type === "eio_conduit" && Boolean(neighbor.tv.facade))
                  : Boolean(neighbor.app && neighbor.app.occludes)
                if (neighborOccludes) continue
                for (let oi = 0; oi < ovs.length; oi++) {
                  const ov = ovs[oi]
                  const applyExt = (ov.extFacing || f === frontFaceIdx) && (extRot !== 0 || extFlip !== 0)
                  const baseRot = f === 0 || f === 1 ? topRot : 0
                  const decalRot = (baseRot + (applyExt ? extRot : 0)) & 3
                  emitFaceDecal(
                    cutBuf,
                    f,
                    ov.uv,
                    ov.glow,
                    wx,
                    wy,
                    wz,
                    0.004 + oi * 0.003,
                    decalRot,
                    applyExt && extFlipU,
                    applyExt && extFlipV
                  )
                }
              }
            } else {
              emitCulledCube(opBuf, fallbackHull, "opaque", false, selfId, x, y, z, wx, wy, wz, topRot)
              const ovUv = atlas.getGtOverlayUv(tv.overlay, Boolean(tv.active))
              if (ovUv) {
                const applyExt = extRot !== 0 || extFlip !== 0
                const decalRot = ((frontFaceIdx <= 1 ? topRot : 0) + (applyExt ? extRot : 0)) & 3
                emitFaceDecal(cutBuf, frontFaceIdx, ovUv, Boolean(tv.active), wx, wy, wz, 0.005, decalRot, applyExt && extFlipU, applyExt && extFlipV)
              }
            }
            continue
          }

          if (tv.type === "gt_pipe") {
            const hex = tv.color || "#b4bcc8"
            const isLogistics = tv.pipeKind === "logistics"
            const isOcCable = tv.pipeKind === "oc_cable"
            const isInsulatedCable = Boolean(tv.insulated)
            const uv = atlas.getGtPipeSideUv(hex, tv.pipeKind, isInsulatedCable, tv.sprayColor, tv.pipeTex)
            const isHollowPipe = !isInsulatedCable && tv.pipeKind !== "cable" && !isLogistics && !isOcCable
            const thickness = tv.thickness ?? 0.5
            const openUv = isHollowPipe
              ? atlas.getGtPipeOpenUv(tv.sprayColor || hex, thickness)
              : isInsulatedCable
              ? atlas.getGtCableEndUv(hex)
              : undefined
            emitPipeByMask(
              isLogistics ? cutBuf : opBuf,
              uv,
              wx,
              wy,
              wz,
              tv.connMask ?? 0,
              isLogistics ? 0.5 : thickness,
              openUv,
              isHollowPipe,
              !isLogistics
            )
            continue
          }

          if (tv.type === "gt_frame") {
            const uv = atlas.getGtFrameUv(tv.color || "#94a3b8")
            emitCulledCube(cutBuf, [uv, uv, uv, uv, uv, uv], "cutout", false, selfId, x, y, z, wx, wy, wz)
            continue
          }

          if (tv.type === "te_faces" && tv.sides && tv.sides.length > 0 && !selfId.startsWith("Forestry:alveary")) {
            // CropsNH: render wooden crop sticks as 4 crisp corner wooden stakes (authentic '#' perimeter),
            // and render the growing plant cleanly in the center with ZERO brown overlay smearing across it!
            if (tv.cross) {
              const rawLayers = tv.sides[0] || []
              const plantLayer = rawLayers.length > 1 ? atlas.resolveGtLayer(rawLayers[1], 4) : null
              if (plantLayer) {
                // Subtle corner wooden stakes around the perimeter + lush growing crop in '#' crop grid
                const stakeUv = atlas.getTintedMetalUv("#7c5332")
                const st = 0.045
                emitUniformBox(opBuf, stakeUv, false, wx, wy, wz, 0.16, 0, 0.16, 0.16 + st, 0.62, 0.16 + st)
                emitUniformBox(opBuf, stakeUv, false, wx, wy, wz, 0.84 - st, 0, 0.16, 0.84, 0.62, 0.16 + st)
                emitUniformBox(opBuf, stakeUv, false, wx, wy, wz, 0.16, 0, 0.84 - st, 0.16 + st, 0.62, 0.84)
                emitUniformBox(opBuf, stakeUv, false, wx, wy, wz, 0.84 - st, 0, 0.84 - st, 0.84, 0.62, 0.84)
                emitCropHashGrid(cutDoubleBuf, plantLayer.uv, plantLayer.glow, wx, wy, wz, 0.26, 0.96)
              } else if (rawLayers.length > 0) {
                // Empty crop sticks: render real cropSticks texture cleanly on '#' perimeter
                const sticks = atlas.resolveGtLayer(rawLayers[0], 4)
                if (sticks) emitCropHashGrid(cutDoubleBuf, sticks.uv, false, wx, wy, wz, 0.22, 0.65)
              }
              continue
            }

            if (tv.sides.length === 6) {
              const baseFaces: [FaceUV, FaceUV, FaceUV, FaceUV, FaceUV, FaceUV] = [
                app.faces[0], app.faces[1], app.faces[2],
                app.faces[3], app.faces[4], app.faces[5],
              ]
              for (let f = 0; f < 6; f++) {
                const forgeDir = FORGE_DIR_TO_FACE[f]
                const rawLayers = tv.sides[forgeDir] || []
                if (rawLayers.length > 0) {
                  const resolved = atlas.resolveGtLayer(rawLayers[0], f)
                  if (resolved) baseFaces[f] = resolved.uv
                }
              }
              if (tv.chest) {
                emitChest3D(tv.cutout ? trBuf : opBuf, baseFaces, atlas, wx, wy, wz, tv.facing ?? 3, false)
              } else if (tv.model === "forestry_machine") {
                // Rendered by World3DEngine using Forestry's REAL RenderMachine .obj + 64x32 textures!
              } else {
                const layer = tv.cutout ? "cutout" : "opaque"
                emitCulledCube(tv.cutout ? cutBuf : opBuf, baseFaces, layer, false, selfId, x, y, z, wx, wy, wz)
              }
              continue
            }
          }

          if (tv.type === "eio_conduit") {
            if (tv.facade) {
              const facApp = atlas.resolveBlock(tv.facade)
              if (facApp && facApp.shape !== "invisible") {
                const fBuf = facApp.layer === "opaque" ? opBuf : facApp.layer === "cutout" ? cutBuf : trBuf
                emitCulledCube(fBuf, facApp.faces, facApp.layer, facApp.emissive, tv.facade, x, y, z, wx, wy, wz)
                continue
              }
            }
            emitEnderIoBundle(opBuf, atlas, wx, wy, wz, tv.conduits || [])
            continue
          }
        }

        const buf = app.layer === "opaque" ? opBuf : app.layer === "cutout" ? cutBuf : trBuf

        // --- 2. NON-FULL BLOCK 3D GEOMETRY ---
        if (app.shape !== "cube") {
          switch (app.shape) {
            case "cross":
              emitCrossBillboard(cutDoubleBuf, app, wx, wy, wz)
              break

            case "berry_bush": {
              const pad = app.meta < 4 ? 0.25 : app.meta < 8 ? 0.125 : 0.0
              emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, pad, 0, pad, 1 - pad, 1 - pad, 1 - pad)
              break
            }

            case "slab_bottom":
              emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, 0, 0, 1, 0.5, 1)
              break

            case "slab_top":
              emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, 0.5, 0, 1, 1, 1)
              break

            case "stair": {
              const upsideDown = (app.meta & 4) !== 0
              const dir = app.meta & 3
              emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, upsideDown ? 0.5 : 0, 0, 1, upsideDown ? 1 : 0.5, 1)
              const sy0 = upsideDown ? 0 : 0.5
              const sy1 = upsideDown ? 0.5 : 1
              if (dir === 0) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0.5, sy0, 0, 1, sy1, 1)
              else if (dir === 1) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, sy0, 0, 0.5, sy1, 1)
              else if (dir === 2) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, sy0, 0.5, 1, sy1, 1)
              else emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, sy0, 0, 1, sy1, 0.5)
              break
            }

            case "torch":
              emitTorch3D(opBuf, app.faces, app.emissive, wx, wy, wz, app.meta)
              break

            case "lever":
              emitLever3D(opBuf, app.faces, atlas, wx, wy, wz, app.meta)
              break

            case "sign_wall":
              emitSign3D(opBuf, app.faces, wx, wy, wz, true, app.meta)
              break

            case "sign_standing":
              emitSign3D(opBuf, app.faces, wx, wy, wz, false, app.meta)
              break

            case "table":
              emitTable3D(opBuf, app.faces, wx, wy, wz)
              break

            case "casting_basin":
              emitBasin3D(opBuf, app.faces, wx, wy, wz, 1.0, 0.125, true)
              break

            case "cauldron":
              emitBasin3D(opBuf, app.faces, wx, wy, wz, 1.0, 0.125, true)
              break

            case "mana_pool":
              emitBasin3D(opBuf, app.faces, wx, wy, wz, 0.5, 0.125, false)
              break

            case "lantern":
              emitSubBoxFaces(opBuf, app.faces, app.emissive, wx, wy, wz, 0.25, 0.125, 0.25, 0.75, 0.875, 0.75, true)
              break

            case "flower_pot":
              emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0.3125, 0, 0.3125, 0.6875, 0.375, 0.6875, true)
              break

            case "bed":
              emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0, 0.1875, 0, 1, 0.5625, 1, false)
              emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0, 0, 0, 0.1875, 0.1875, 0.1875, false)
              emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0.8125, 0, 0, 1, 0.1875, 0.1875, false)
              emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0, 0, 0.8125, 0.1875, 0.1875, 1, false)
              emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0.8125, 0, 0.8125, 1, 0.1875, 1, false)
              break

            case "drying_rack": {
              const d = app.meta & 7
              if (d === 2) emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0, 0.75, 0.875, 1, 1, 1)
              else if (d === 3) emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0, 0.75, 0, 1, 1, 0.125)
              else if (d === 4) emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0.875, 0.75, 0, 1, 1, 1)
              else emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0, 0.75, 0, 0.125, 1, 1)
              break
            }

            case "layer": {
              const isSnow = selfId.startsWith("minecraft:snow_layer")
              const h = isSnow ? Math.min(1, ((app.meta & 7) + 1) / 8) : 0.0625
              emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, 0, 0, 1, h, 1)
              break
            }

            case "ladder": {
              // Vanilla 1.7.10 ladder meta is an ENUM (NOT a bitmask!):
              // 2 = facing north (-Z), attached to +Z wall; 3 = facing south (+Z), attached to -Z wall;
              // 4 = facing west (-X), attached to +X wall; 5 = facing east (+X), attached to -X wall.
              const t = 0.05
              const m = app.meta & 7
              if (m === 2) emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 0, 0, 1 - t, 1, 1, 1)
              else if (m === 3) emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 0, 0, 0, 1, 1, t)
              else if (m === 4) emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 1 - t, 0, 0, 1, 1, 1)
              else emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 0, 0, 0, t, 1, 1)
              break
            }

            case "vine": {
              const t = 0.05
              const m = app.meta
              let placed = false
              if ((m & 1) !== 0) { emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 0, 0, 1 - t, 1, 1, 1); placed = true }
              if ((m & 2) !== 0) { emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 0, 0, 0, t, 1, 1); placed = true }
              if ((m & 4) !== 0) { emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 0, 0, 0, 1, 1, t); placed = true }
              if ((m & 8) !== 0) { emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 1 - t, 0, 0, 1, 1, 1); placed = true }
              if (!placed) emitSubBoxFaces(cutDoubleBuf, app.faces, false, wx, wy, wz, 0, 0, 0, 1, 1, t)
              break
            }

            case "frame":
              emitCulledCube(cutBuf, app.faces, "cutout", false, selfId, x, y, z, wx, wy, wz)
              break

            case "pipe": {
              // Fallback for non-TE pipes: only connect to OTHER pipes (never falsely stick into floors/walls!)
              const isPipe = (lx: number, ly: number, lz: number) => getBlockAtLocal(lx, ly, lz).app?.shape === "pipe"
              let mask = 0
              if (isPipe(x, y - 1, z)) mask |= 1
              if (isPipe(x, y + 1, z)) mask |= 2
              if (isPipe(x, y, z - 1)) mask |= 4
              if (isPipe(x, y, z + 1)) mask |= 8
              if (isPipe(x - 1, y, z)) mask |= 16
              if (isPipe(x + 1, y, z)) mask |= 32
              emitPipeByMask(buf, app.faces[4], wx, wy, wz, mask, 0.36)
              break
            }

            case "fence": {
              emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0.375, 0, 0.375, 0.625, 1, 0.625)
              if (connectsTo(x + 1, y, z, "fence")) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0.625, 0.35, 0.4375, 1, 0.85, 0.5625)
              if (connectsTo(x - 1, y, z, "fence")) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, 0.35, 0.4375, 0.375, 0.85, 0.5625)
              if (connectsTo(x, y, z + 1, "fence")) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0.4375, 0.35, 0.625, 0.5625, 0.85, 1)
              if (connectsTo(x, y, z - 1, "fence")) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0.4375, 0.35, 0, 0.5625, 0.85, 0.375)
              break
            }

            case "pane": {
              const pLo = 0.4375
              const pHi = 0.5625
              const cxPos = connectsTo(x + 1, y, z, "pane")
              const cxNeg = connectsTo(x - 1, y, z, "pane")
              const czPos = connectsTo(x, y, z + 1, "pane")
              const czNeg = connectsTo(x, y, z - 1, "pane")
              emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, pLo, 0, pLo, pHi, 1, pHi)
              if (cxPos) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, pHi, 0, pLo, 1, 1, pHi)
              if (cxNeg) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, 0, pLo, pLo, 1, pHi)
              if (czPos) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, pLo, 0, pHi, pHi, 1, 1)
              if (czNeg) emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, pLo, 0, 0, pHi, 1, pLo)
              break
            }

            case "chest": {
              const facing = (app.meta & 7) >= 2 && (app.meta & 7) <= 5 ? (app.meta & 7) : 3
              const isVanillaChest = selfId.startsWith("minecraft:chest:") || selfId === "minecraft:chest"
              const isTrappedChest = selfId.startsWith("minecraft:trapped_chest:") || selfId === "minecraft:trapped_chest"
              if (isVanillaChest || isTrappedChest) {
                const kind = isTrappedChest ? "trapped" : "normal"
                const matchBase = isTrappedChest ? "minecraft:trapped_chest" : "minecraft:chest"
                const sameChest = (lx: number, ly: number, lz: number) => {
                  const nbId = getBlockAtLocal(lx, ly, lz).id
                  return nbId === matchBase || nbId.startsWith(matchBase + ":")
                }
                const hasPosX = sameChest(x + 1, y, z)
                const hasNegX = !hasPosX && sameChest(x - 1, y, z)
                const hasPosZ = !hasPosX && !hasNegX && sameChest(x, y, z + 1)
                const hasNegZ = !hasPosX && !hasNegX && !hasPosZ && sameChest(x, y, z - 1)
                if (hasPosX || hasNegX || hasPosZ || hasNegZ) {
                  const dir = hasPosX || hasNegX ? (facing === 2 ? 2 : 3) : (facing === 4 ? 4 : 5)
                  const x0 = hasNegX ? 0 : 0.0625
                  const x1 = hasPosX ? 1 : 0.9375
                  const z0 = hasNegZ ? 0 : 0.0625
                  const z1 = hasPosZ ? 1 : 0.9375
                  // Cull internal shared face (FACES: 2=+X, 3=-X, 4=+Z, 5=-Z)
                  const skipMask = hasPosX ? (1 << 2) : hasNegX ? (1 << 3) : hasPosZ ? (1 << 4) : (1 << 5)
                  const isRightHalf =
                    dir === 3 ? hasNegX : dir === 2 ? hasPosX : dir === 5 ? hasPosZ : hasNegZ
                  const dblFaces = atlas.getDoubleChestHalfFaces(kind, isRightHalf, dir) || app.faces
                  emitSubBoxFaces(buf, dblFaces, false, wx, wy, wz, x0, 0, z0, x1, 0.875, z1, true, skipMask)
                  // Single centered clasp across the seam (emitted once from the low-coord half)
                  const latchUv = atlas.getTintedMetalUv("#d6d3d1")
                  if (hasPosX) {
                    if (dir === 2) emitUniformBox(buf, latchUv, false, wx, wy, wz, 0.9375, 0.4375, 0.015, 1.0625, 0.6875, 0.0625, true)
                    else emitUniformBox(buf, latchUv, false, wx, wy, wz, 0.9375, 0.4375, 0.9375, 1.0625, 0.6875, 0.985, true)
                  } else if (hasPosZ) {
                    if (dir === 4) emitUniformBox(buf, latchUv, false, wx, wy, wz, 0.015, 0.4375, 0.9375, 0.0625, 0.6875, 1.0625, true)
                    else emitUniformBox(buf, latchUv, false, wx, wy, wz, 0.9375, 0.4375, 0.9375, 0.985, 0.6875, 1.0625, true)
                  }
                  break
                }
              }
              emitChest3D(buf, app.faces, atlas, wx, wy, wz, facing, false)
              break
            }

            case "hopper":
              emitHopper3D(opBuf, cutBuf, app.faces, atlas, wx, wy, wz, app.meta)
              break

            case "trashcan":
              emitTrashCan3D(opBuf, app.faces, wx, wy, wz)
              break

            case "trophy":
              // Rendered by World3DEngine using REAL trophy_pedestal.obj & TwilightForest Boss Head .obj models!
              break

            case "anvil":
              emitAnvil3D(opBuf, app.faces, wx, wy, wz, app.meta)
              break

            case "door": {
              const isUpper = (app.meta & 8) !== 0
              let lowerMeta = app.meta & 7
              let hingeRight = false
              if (isUpper) {
                const lower = getBlockAtLocal(x, y - 1, z)
                lowerMeta = lower.app?.shape === "door" ? lower.app.meta & 7 : 0
                hingeRight = (app.meta & 1) !== 0
              } else {
                const upper = getBlockAtLocal(x, y + 1, z)
                hingeRight = Boolean(upper.app?.shape === "door" && (upper.app.meta & 8) !== 0 && (upper.app.meta & 1) !== 0)
              }
              emitDoor3D(buf, app.faces, wx, wy, wz, lowerMeta, hingeRight)
              break
            }

            case "skull":
              emitSkull3D(opBuf, app.faces, wx, wy, wz)
              break

            case "faucet": {
              // Auto-snap Seared Faucet flush against adjacent Smeltery / Drain / Tank / Solid block!
              let attachDir = 2
              const hasSolid = (lx: number, ly: number, lz: number) => {
                const nb = getBlockAtLocal(lx, ly, lz)
                return Boolean(nb.app && (nb.app.occludes || /smeltery|tank|drain/i.test(nb.id)))
              }
              if (hasSolid(x, y, z - 1)) attachDir = 2
              else if (hasSolid(x, y, z + 1)) attachDir = 3
              else if (hasSolid(x - 1, y, z)) attachDir = 4
              else if (hasSolid(x + 1, y, z)) attachDir = 5
              emitFaucet3D(opBuf, app.faces, wx, wy, wz, attachDir)
              break
            }

            case "jar":
              emitJar3D(opBuf, trBuf, app.faces, wx, wy, wz)
              break

            case "pedestal":
              emitPedestal3D(opBuf, app.faces, wx, wy, wz)
              break

            case "aura_node":
              // Rendered by World3DEngine.syncAuraNodes() using real Thaumcraft nodes.png + node_bubble.png luminous sprites!
              break

            case "cactus":
              // Vanilla 14x16x14 inset cactus with fullUv=false so 1px transparent spike margins on
              // cactus_top.png & cactus_side.png are cleanly cropped and top meets sides with ZERO gap!
              emitSubBoxFaces(cutBuf, app.faces, false, wx, wy, wz, 0.0625, 0, 0.0625, 0.9375, 1, 0.9375, false)
              break

            case "tank": {
              // Real BuildCraft BlockTank bounds (0.125..0.875 XZ, 0..1 Y) with exact cropped UVs (fullUv=false!)
              // matching the 2px transparent border in BuildCraft's tankBlock/side.png & topbottom.png!
              const hasAbove = getBlockAtLocal(x, y + 1, z).app?.shape === "tank"
              const hasBelow = getBlockAtLocal(x, y - 1, z).app?.shape === "tank"
              let skip = 0
              if (hasAbove) skip |= 1 << 0
              if (hasBelow) skip |= 1 << 1
              let tankFaces = app.faces
              if (hasBelow) {
                const stackedSide = atlas.getBuildCraftStackedTankSideUv()
                if (stackedSide) {
                  tankFaces = [app.faces[0], app.faces[1], stackedSide, stackedSide, stackedSide, stackedSide]
                }
              }
              emitSubBoxFaces(cutBuf, tankFaces, false, wx, wy, wz, 0.125, 0, 0.125, 0.875, 1, 0.875, false, skip)
              break
            }

            case "pattern_chest":
              // Real Tinkers' Pattern Chest: 14/16 tall (0..0.875 Y) with fullUv=false so top 2 transparent rows
              // of patternchest_side.png are cropped off cleanly and patternchest_top.png sits flush with ZERO gap!
              emitSubBoxFaces(opBuf, app.faces, false, wx, wy, wz, 0, 0, 0, 1, 0.875, 1, false)
              break

            case "low_block":
              emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, 0, 0, 0, 1, 0.9375, 1)
              break

            case "forestry_machine":
            case "custom_model":
              // Rendered by World3DEngine using REAL game .obj & ModelBase models + .png textures!
              break

            case "launch_pad":
              emitLaunchPad3D(opBuf, app.faces, atlas, wx, wy, wz, selfId.toLowerCase().includes("landingpadfull"))
              break

            case "nasa_workbench":
              emitNasaWorkbench3D(opBuf, app.faces, atlas, wx, wy, wz)
              break
          }
          continue
        }

        // --- 3. STANDARD FULL 1x1x1 CUBE (or client-dumped custom bounding box) ---
        if (app.customBounds) {
          const [bx0, by0, bz0, bx1, by1, bz1] = app.customBounds
          emitSubBoxFaces(buf, app.faces, app.emissive, wx, wy, wz, bx0, by0, bz0, bx1, by1, bz1)
        } else {
          emitCulledCube(buf, app.faces, app.layer, app.emissive, selfId, x, y, z, wx, wy, wz)
        }
      }
    }
  }

  return {
    opaque: finalizeGeometry(opBuf),
    cutout: finalizeGeometry(cutBuf),
    cutoutDouble: finalizeGeometry(cutDoubleBuf),
    transparent: finalizeGeometry(trBuf),
    solidCount,
  }
}
