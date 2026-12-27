#!/usr/bin/env node
/**
 * Extracts REAL 3D models (.obj) and REAL model textures (.png) directly from
 * the user's GTNH 2.9.3 client JARs into backend/data/world/models/:
 *
 * 1. Galacticraft & GalaxySpace native .obj + .png:
 *    - tier3rocket.obj + tier3rocket.png
 *    - tier4rocket.obj..tier8rocket.obj + tier4rocket.png..tier8rocket.png
 *    - cargoRocket.obj + cargoRocket.png
 *    - buggy.obj, buggyWheelLeft.obj, buggyWheelRight.obj + buggyMain.png, buggyWheels.png
 *
 * 2. Galacticraft Java ModelBase (.class bytecode -> exact UV-mapped .obj) + real .png:
 *    - tier1rocket.obj + rocketT1.png  (from ModelRocketTier1.class)
 *    - tier2rocket.obj + rocketT2.png  (from ModelTier2Rocket.class)
 *    - lander.obj      + lander.png    (from ModelLander.class)
 *
 * 3. Forestry RenderMachine exact Techne 4-box .obj + real 64x32 .png textures:
 *    - forestry_machine_base.obj, forestry_machine_rtank.obj, forestry_machine_ptank.obj
 *    - forestry_<kind>_base.png, forestry_<kind>_rtank.png, forestry_<kind>_ptank.png
 *      for carpenter, centrifuge, squeezer, fermenter, still, bottler, moistener
 *
 * Usage:
 *   node tools/extract-gtnh-models.mjs --client "E:\mc\PrismLauncher\instances\GTNH-2.9.3-client"
 */

import fs from "fs"
import path from "path"
import zlib from "zlib"
import { execFileSync } from "child_process"

function parseArgs(argv) {
  const args = {
    client: "",
    out: path.resolve(process.cwd(), "backend/data/world/models"),
  }
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--client" && argv[i + 1]) args.client = argv[++i]
    else if (argv[i] === "--out" && argv[i + 1]) args.out = path.resolve(argv[++i])
  }
  return args
}

function findModsDir(clientRoot) {
  for (const cand of [
    path.join(clientRoot, ".minecraft", "mods"),
    path.join(clientRoot, "minecraft", "mods"),
    path.join(clientRoot, "mods"),
  ]) {
    if (fs.existsSync(cand)) return cand
  }
  throw new Error(`Could not locate mods/ inside ${clientRoot}`)
}

function readZipEntryMap(zipPath) {
  const buf = fs.readFileSync(zipPath)
  const map = new Map()
  let eocd = -1
  for (let i = Math.max(0, buf.length - 65557); i <= buf.length - 22; i++) {
    if (buf.readUInt32LE(i) === 0x06054b50) eocd = i
  }
  if (eocd < 0) return map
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
    map.set(name, () => {
      if (buf.readUInt32LE(localOff) !== 0x04034b50) return null
      const lName = buf.readUInt16LE(localOff + 26)
      const lExtra = buf.readUInt16LE(localOff + 28)
      const start = localOff + 30 + lName + lExtra
      const slice = buf.subarray(start, start + compSize)
      if (method === 0) return Buffer.from(slice)
      if (method === 8) return zlib.inflateRawSync(slice)
      return null
    })
  }
  return map
}

function findJar(modsDir, regex) {
  for (const f of fs.readdirSync(modsDir)) {
    if (regex.test(f)) return path.join(modsDir, f)
  }
  return null
}

/**
 * Emits a standard Minecraft ModelBox (Techne cube) into an OBJ builder.
 * Coordinates are in Minecraft ModelRenderer pixel units (16 px = 1 block).
 * Transform: rotateZ(rz) * rotateY(ry) * rotateX(rx), then translate(px, py, pz),
 * then apply caller-supplied world transform fn(x, y, z) -> [wx, wy, wz].
 */
function createObjBuilder() {
  const verts = []
  const uvs = []
  const faces = []

  function rotPoint(x, y, z, rx, ry, rz) {
    // Minecraft ModelRenderer.render applies: glRotatef(rz,0,0,1), glRotatef(ry,0,1,0), glRotatef(rx,1,0,0)
    // Rightmost (rx) acts on point first, then ry, then rz:
    let x1 = x, y1 = y, z1 = z
    if (rx) {
      const c = Math.cos(rx), s = Math.sin(rx)
      const ny = y1 * c - z1 * s
      const nz = y1 * s + z1 * c
      y1 = ny; z1 = nz
    }
    if (ry) {
      const c = Math.cos(ry), s = Math.sin(ry)
      const nx = x1 * c + z1 * s
      const nz = -x1 * s + z1 * c
      x1 = nx; z1 = nz
    }
    if (rz) {
      const c = Math.cos(rz), s = Math.sin(rz)
      const nx = x1 * c - y1 * s
      const ny = x1 * s + y1 * c
      x1 = nx; y1 = ny
    }
    return [x1, y1, z1]
  }

  function addTechneBox(box, texW, texH, toWorld) {
    const { ox, oy, oz, dx, dy, dz, px, py, pz, rx, ry, rz, u, v, mirror } = box
    const x0 = ox, x1 = ox + dx
    const y0 = oy, y1 = oy + dy
    const z0 = oz, z1 = oz + dz

    const cornersRaw = [
      [x0, y0, z0], // 0
      [x1, y0, z0], // 1
      [x1, y1, z0], // 2
      [x0, y1, z0], // 3
      [x0, y0, z1], // 4
      [x1, y0, z1], // 5
      [x1, y1, z1], // 6
      [x0, y1, z1], // 7
    ]

    const vBase = verts.length + 1
    for (const [cx, cy, cz] of cornersRaw) {
      const [rX, rY, rZ] = rotPoint(cx, cy, cz, rx, ry, rz)
      const [wx, wy, wz] = toWorld(rX + px, rY + py, rZ + pz)
      verts.push([wx, wy, wz])
    }

    // Minecraft net.minecraft.client.model.ModelBox exact 6-quad UV layout:
    // Each quad is [i0, i1, i2, i3] matching (u1, v0), (u0, v0), (u0, v1), (u1, v1)
    const quadDefs = [
      // +X (East): [5, 1, 2, 6]
      { idx: [5, 1, 2, 6], u0: u + dz + dx, v0: v + dz, u1: u + dz + dx + dz, v1: v + dz + dy },
      // -X (West): [0, 4, 7, 3]
      { idx: [0, 4, 7, 3], u0: u, v0: v + dz, u1: u + dz, v1: v + dz + dy },
      // -Y (Top in Techne): [5, 4, 0, 1]
      { idx: [5, 4, 0, 1], u0: u + dz, v0: v, u1: u + dz + dx, v1: v + dz },
      // +Y (Bottom in Techne): [2, 3, 7, 6]
      { idx: [2, 3, 7, 6], u0: u + dz + dx, v0: v + dz, u1: u + dz + dx + dx, v1: v },
      // -Z (Front): [1, 0, 3, 2]
      { idx: [1, 0, 3, 2], u0: u + dz, v0: v + dz, u1: u + dz + dx, v1: v + dz + dy },
      // +Z (Back): [4, 5, 6, 7]
      { idx: [4, 5, 6, 7], u0: u + dz + dx + dz, v0: v + dz, u1: u + dz + dx + dz + dx, v1: v + dz + dy },
    ]

    for (const q of quadDefs) {
      let qIdx = q.idx
      if (mirror) {
        qIdx = [q.idx[3], q.idx[2], q.idx[1], q.idx[0]]
      }
      const ua = q.u1 / texW
      const ub = q.u0 / texW
      const va = 1 - q.v0 / texH
      const vb = 1 - q.v1 / texH
      const vtBase = uvs.length + 1
      uvs.push([ua, va], [ub, va], [ub, vb], [ua, vb])
      faces.push([
        [vBase + qIdx[0], vtBase + 0],
        [vBase + qIdx[1], vtBase + 1],
        [vBase + qIdx[2], vtBase + 2],
        [vBase + qIdx[3], vtBase + 3],
      ])
    }
  }

  function buildObj(comment) {
    const lines = [`# ${comment}`]
    for (const [x, y, z] of verts) {
      lines.push(`v ${x.toFixed(5)} ${y.toFixed(5)} ${z.toFixed(5)}`)
    }
    for (const [u, v] of uvs) {
      lines.push(`vt ${u.toFixed(6)} ${v.toFixed(6)}`)
    }
    for (const f of faces) {
      lines.push(`f ${f.map(([vi, ti]) => `${vi}/${ti}`).join(" ")}`)
    }
    return lines.join("\n") + "\n"
  }

  return { addTechneBox, buildObj, getBoxCount: () => faces.length / 6 }
}

/**
 * Parses a Minecraft Java ModelBase constructor via `javap -c` and extracts EVERY
 * ModelRenderer box (texOffset, addBox, setRotationPoint, setRotation, mirror, textureSize).
 */
function parseModelBaseBytecode(jarPath, className) {
  const out = execFileSync("javap", ["-cp", jarPath, "-c", "-p", className], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  })
  const lines = out.split(/\r?\n/)

  let inCtor = false
  let texW = 64
  let texH = 32
  const parts = new Map() // fieldName -> { u, v, boxNamePrefix, boxes: [], px, py, pz, rx, ry, rz, mirror, texW, texH }
  const namedTexOffsets = new Map() // "head.box" -> [u, v]
  const stack = []

  const getPart = (name) => {
    let p = parts.get(name)
    if (!p) {
      p = { name, u: 0, v: 0, boxNamePrefix: "", boxes: [], px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0, mirror: false, texW: null, texH: null }
      parts.set(name, p)
    }
    return p
  }

  const pushConst = (val) => stack.push(val)
  const pop = () => (stack.length > 0 ? stack.pop() : 0)

  for (const raw of lines) {
    const line = raw.trim()
    if (/^(public|private)\s+[\w.$]+\((?:float)?\);$/.test(line)) {
      if (parts.size > 0) break
      inCtor = true
      stack.length = 0
      continue
    }
    if (inCtor && (line === "}" || (/^(public|private|protected)\s/.test(line) && !line.includes("(" + ")")))) {
      if (parts.size > 0) break
      inCtor = false
    }
    if (!inCtor) continue

    const m = line.match(/^\d+:\s+([a-z0-9_]+)(?:\s+(.*))?$/)
    if (!m) continue
    const op = m[1]
    const rest = m[2] || ""

    if (op === "fconst_0") pushConst(0)
    else if (op === "fconst_1") pushConst(1)
    else if (op === "fconst_2") pushConst(2)
    else if (op === "iconst_m1") pushConst(-1)
    else if (op.startsWith("iconst_")) pushConst(Number(op.slice(7)))
    else if (op === "bipush" || op === "sipush") pushConst(Number(rest.split(/\s+/)[0]))
    else if (op === "ldc" || op === "ldc_w" || op === "ldc2_w") {
      const strMatch = rest.match(/\/\/\s*String\s+(.+)$/)
      if (strMatch) {
        pushConst(strMatch[1].trim())
      } else {
        const numMatch = rest.match(/\/\/\s*(?:float|double|int)\s+(-?[\d.eE+-]+)/)
        pushConst(numMatch ? parseFloat(numMatch[1]) : 0)
      }
    } else if (op === "fneg" || op === "ineg") {
      pushConst(-Number(pop()))
    } else if (op === "fload_1") {
      pushConst(0)
    } else if (op === "aaload") {
      const idx = pop()
      const arr = pop()
      stack.push({ field: `${arr && arr.field ? arr.field : "arr"}[${idx}]` })
    } else if (op === "aastore") {
      const val = pop()
      const idx = pop()
      const arr = pop()
      if (val && val.newRenderer && arr && arr.field) {
        const p = getPart(`${arr.field}[${idx}]`)
        p.u = val.u
        p.v = val.v
      }
    } else if (op === "getfield") {
      const fm = rest.match(/Field\s+(?:[\w/$]+\.)?([\w$]+):/)
      if (fm) stack.push({ field: fm[1] })
    } else if (op === "putfield") {
      const fm = rest.match(/Field\s+(?:[\w/$]+\.)?([\w$]+):/)
      const fname = fm ? fm[1] : ""
      const val = pop()
      if (fname === "field_78090_t" || fname === "textureWidth") texW = Number(val)
      else if (fname === "field_78089_u" || fname === "textureHeight") texH = Number(val)
      else if (fname === "field_78809_i" || fname === "mirror") {
        const target = pop()
        if (target && target.field) getPart(target.field).mirror = Boolean(val)
      } else if (fname === "field_78800_c" || fname === "rotationPointX") {
        const target = pop()
        if (target && target.field) getPart(target.field).px = Number(val)
      } else if (fname === "field_78797_d" || fname === "rotationPointY") {
        const target = pop()
        if (target && target.field) getPart(target.field).py = Number(val)
      } else if (fname === "field_78798_e" || fname === "rotationPointZ") {
        const target = pop()
        if (target && target.field) getPart(target.field).pz = Number(val)
      } else if (val && val.newRenderer) {
        const p = getPart(fname)
        p.u = val.u
        p.v = val.v
        if (val.prefix) p.boxNamePrefix = val.prefix
      }
    } else if (op === "invokespecial") {
      if (rest.includes("ModelRenderer.\"<init>\":(Lnet/minecraft/client/model/ModelBase;II)V")) {
        const v = Number(pop())
        const u = Number(pop())
        stack.push({ newRenderer: true, u, v })
      } else if (rest.includes("ModelRenderer.\"<init>\":(Lnet/minecraft/client/model/ModelBase;Ljava/lang/String;)V")) {
        const prefix = String(pop())
        stack.push({ newRenderer: true, u: 0, v: 0, prefix })
      } else if (rest.includes("setRotation:(Lnet/minecraft/client/model/ModelRenderer;FFF)V") || rest.includes("setStartingAngles:(Lnet/minecraft/client/model/ModelRenderer;FFF)V")) {
        const rz = Number(pop())
        const ry = Number(pop())
        const rx = Number(pop())
        const target = pop()
        if (target && target.field) {
          const p = getPart(target.field)
          p.rx = rx; p.ry = ry; p.rz = rz
        }
      }
    } else if (op === "invokevirtual") {
      if (rest.includes("func_78085_a:(Ljava/lang/String;II)V") || rest.includes("setTextureOffset:(Ljava/lang/String;II)")) {
        const v = Number(pop())
        const u = Number(pop())
        const key = String(pop())
        namedTexOffsets.set(key, [u, v])
      } else if (rest.includes("func_78786_a:(Ljava/lang/String;FFFIII)Lnet/minecraft/client/model/ModelRenderer;") || rest.includes("addBox:(Ljava/lang/String;FFFIII)")) {
        const dz = Number(pop())
        const dy = Number(pop())
        const dx = Number(pop())
        const oz = Number(pop())
        const oy = Number(pop())
        const ox = Number(pop())
        const bName = String(pop())
        const target = pop()
        if (target && target.field) {
          const p = getPart(target.field)
          const off = namedTexOffsets.get(`${p.boxNamePrefix}.${bName}`) || namedTexOffsets.get(bName) || [p.u, p.v]
          p.boxes.push({ ox, oy, oz, dx, dy, dz, u: off[0], v: off[1] })
          stack.push(target)
        }
      } else if (rest.includes("func_78790_a:(FFFIIIF)V") || rest.includes("addBox:(FFFIIIF)")) {
        pop() // scaleFactor float
        const dz = Number(pop())
        const dy = Number(pop())
        const dx = Number(pop())
        const oz = Number(pop())
        const oy = Number(pop())
        const ox = Number(pop())
        const target = pop()
        if (target && target.field) {
          getPart(target.field).boxes.push({ ox, oy, oz, dx, dy, dz })
        }
      } else if (rest.includes("func_78789_a:(FFFIII)Lnet/minecraft/client/model/ModelRenderer;") || rest.includes("addBox:(FFFIII)")) {
        const dz = Number(pop())
        const dy = Number(pop())
        const dx = Number(pop())
        const oz = Number(pop())
        const oy = Number(pop())
        const ox = Number(pop())
        const target = pop()
        if (target && target.field) {
          getPart(target.field).boxes.push({ ox, oy, oz, dx, dy, dz })
        }
      } else if (rest.includes("func_78793_a:(FFF)V") || rest.includes("setRotationPoint:(FFF)V")) {
        const pz = Number(pop())
        const py = Number(pop())
        const px = Number(pop())
        const target = pop()
        if (target && target.field) {
          const p = getPart(target.field)
          p.px = px; p.py = py; p.pz = pz
        }
      } else if (rest.includes("func_78787_b:(II)Lnet/minecraft/client/model/ModelRenderer;") || rest.includes("setTextureSize:(II)")) {
        const th = Number(pop())
        const tw = Number(pop())
        const target = pop()
        if (target && target.field) {
          const p = getPart(target.field)
          p.texW = tw; p.texH = th
        }
      }
    }
  }

  return { texW, texH, parts: [...parts.values()].filter((p) => p.boxes.length > 0) }
}

function buildEntityObjFromModelBase(jarPath, className, comment, yShiftBlocks = 0, partFilter = null, centerX = false) {
  const parsed = parseModelBaseBytecode(jarPath, className)
  const filteredParts = partFilter ? parsed.parts.filter((p) => partFilter(p.name)) : parsed.parts
  const useParts = filteredParts.length > 0 ? filteredParts : parsed.parts
  const builder = createObjBuilder()
  let minWorldY = Infinity
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  const rotPt = (x, y, z, rx, ry, rz) => {
    let x1 = x, y1 = y, z1 = z
    if (rx) { const c = Math.cos(rx), s = Math.sin(rx); const ny = y1 * c - z1 * s; const nz = y1 * s + z1 * c; y1 = ny; z1 = nz }
    if (ry) { const c = Math.cos(ry), s = Math.sin(ry); const nx = x1 * c + z1 * s; const nz = -x1 * s + z1 * c; x1 = nx; z1 = nz }
    if (rz) { const c = Math.cos(rz), s = Math.sin(rz); const nx = x1 * c - y1 * s; const ny = x1 * s + y1 * c; x1 = nx; y1 = ny }
    return [x1, y1, z1]
  }
  for (const p of useParts) {
    for (const b of p.boxes) {
      for (const dx of [0, b.dx]) {
        for (const dy of [0, b.dy]) {
          for (const dz of [0, b.dz]) {
            const [rx, ry, rz] = rotPt(b.ox + dx, b.oy + dy, b.oz + dz, p.rx, p.ry, p.rz)
            const wx = -(rx + p.px) / 16
            const wy = -(ry + p.py) / 16
            const wz = (rz + p.pz) / 16
            if (wx < minX) minX = wx
            if (wx > maxX) maxX = wx
            if (wy < minWorldY) minWorldY = wy
            if (wz < minZ) minZ = wz
            if (wz > maxZ) maxZ = wz
          }
        }
      }
    }
  }
  const groundOffset = Number.isFinite(minWorldY) ? -minWorldY + yShiftBlocks : 0
  const cxOff = centerX && Number.isFinite(minX) ? -(minX + maxX) * 0.5 : 0
  const czOff = centerX && Number.isFinite(minZ) ? -(minZ + maxZ) * 0.5 : 0

  for (const p of useParts) {
    const tw = p.texW || parsed.texW
    const th = p.texH || parsed.texH
    for (const b of p.boxes) {
      builder.addTechneBox(
        { ...b, px: p.px, py: p.py, pz: p.pz, rx: p.rx, ry: p.ry, rz: p.rz, u: b.u !== undefined ? b.u : p.u, v: b.v !== undefined ? b.v : p.v, mirror: p.mirror },
        tw,
        th,
        (x, y, z) => [-x / 16 + cxOff, -y / 16 + groundOffset, z / 16 + czOff]
      )
    }
  }
  return {
    obj: builder.buildObj(`${comment} (${useParts.length} parts, ${builder.getBoxCount()} boxes, ${parsed.texW}x${parsed.texH})`),
    boxCount: builder.getBoxCount(),
    partCount: useParts.length,
  }
}

function buildForestryRenderMachineObjs(outDir) {
  // Exact Forestry RenderMachine.java (4 ModelRenderer boxes, 64x32 Techne sheet, pivot (8,8,8)):
  // basefront:    addBox(-8, -8, -8, 16, 4, 16) at (8,8,8), tex(0,0) on *_base.png
  // baseback:     addBox(-8,  4, -8, 16, 4, 16) at (8,8,8), tex(0,0) on *_base.png
  // resourceTank: addBox(-6, -8, -6, 12, 16, 6) at (8,8,8), tex(0,0) on *_tank_resource_empty.png
  // productTank:  addBox(-6, -8,  0, 12, 16, 6) at (8,8,8), tex(0,0) on *_tank_product_empty.png
  // Centered around (0,0,0) in block units [-0.5..+0.5] so Three.js can rotate by ForgeDirection identically to RenderMachine.render()!
  const toCenteredBlock = (x, y, z) => [(x - 8) / 16, (y - 8) / 16, (z - 8) / 16]

  const baseB = createObjBuilder()
  baseB.addTechneBox({ ox: -8, oy: -8, oz: -8, dx: 16, dy: 4, dz: 16, px: 8, py: 8, pz: 8, rx: 0, ry: 0, rz: 0, u: 0, v: 0, mirror: false }, 64, 32, toCenteredBlock)
  baseB.addTechneBox({ ox: -8, oy: 4, oz: -8, dx: 16, dy: 4, dz: 16, px: 8, py: 8, pz: 8, rx: 0, ry: 0, rz: 0, u: 0, v: 0, mirror: false }, 64, 32, toCenteredBlock)
  fs.writeFileSync(path.join(outDir, "forestry_machine_base.obj"), baseB.buildObj("Forestry RenderMachine basefront + baseback"))

  const rTankB = createObjBuilder()
  rTankB.addTechneBox({ ox: -6, oy: -8, oz: -6, dx: 12, dy: 16, dz: 6, px: 8, py: 8, pz: 8, rx: 0, ry: 0, rz: 0, u: 0, v: 0, mirror: false }, 64, 32, toCenteredBlock)
  fs.writeFileSync(path.join(outDir, "forestry_machine_rtank.obj"), rTankB.buildObj("Forestry RenderMachine resourceTank"))

  const pTankB = createObjBuilder()
  pTankB.addTechneBox({ ox: -6, oy: -8, oz: 0, dx: 12, dy: 16, dz: 6, px: 8, py: 8, pz: 8, rx: 0, ry: 0, rz: 0, u: 0, v: 0, mirror: false }, 64, 32, toCenteredBlock)
  fs.writeFileSync(path.join(outDir, "forestry_machine_ptank.obj"), pTankB.buildObj("Forestry RenderMachine productTank"))
}

function main() {
  const args = parseArgs(process.argv)
  if (!args.client) {
    console.error("Usage: node tools/extract-gtnh-models.mjs --client <GTNH_CLIENT_DIR> [--out backend/data/world/models]")
    process.exit(1)
  }

  const modsDir = findModsDir(args.client)
  fs.mkdirSync(args.out, { recursive: true })

  const gcJar = findJar(modsDir, /^Galacticraft-.*\.jar$/i)
  const gsJar = findJar(modsDir, /^GalaxySpace-.*\.jar$/i)
  const forJar = findJar(modsDir, /^Forestry-.*\.jar$/i)
  const atJar = findJar(modsDir, /^amazingtrophies.*\.jar$/i)
  const tfJar = findJar(modsDir, /^twilightforest.*\.jar$/i)
  const bibJar = findJar(modsDir, /^BiblioCraft.*\.jar$/i)
  const ttJar = findJar(modsDir, /^ThaumicTinkerer.*\.jar$/i)
  const tcJar = findJar(modsDir, /^Thaumcraft-.*\.jar$/i)
  const botJar = findJar(modsDir, /^Botania-.*\.jar$/i)

  const rotateObjZUpToYUp = (text) => {
    return text
      .split(/\r?\n/)
      .map((line) => {
        if (line.startsWith("v ")) {
          const p = line.trim().split(/\s+/)
          if (p.length >= 4) return `v ${p[1]} ${p[3]} ${(-parseFloat(p[2])).toFixed(6)}`
        } else if (line.startsWith("vn ")) {
          const p = line.trim().split(/\s+/)
          if (p.length >= 4) return `vn ${p[1]} ${p[3]} ${(-parseFloat(p[2])).toFixed(6)}`
        }
        return line
      })
      .join("\n")
  }

  const filterObjPart = (text, keepName) => {
    const out = []
    let keep = true
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith("o ") || line.startsWith("g ")) {
        const nm = line.slice(2).trim().toLowerCase()
        keep = nm === keepName.toLowerCase()
        if (keep) out.push(line)
        continue
      }
      // Keep all v/vt/vn declarations (indices are global in OBJ), filter only face lines
      if (line.startsWith("f ") && !keep) continue
      out.push(line)
    }
    return out.join("\n")
  }

  let count = 0
  const extractEntry = (entries, src, dstName) => {
    const reader = entries.get(src)
    if (!reader) {
      console.warn(`[Models] Missing entry: ${src}`)
      return false
    }
    const data = reader()
    if (!data) return false
    fs.writeFileSync(path.join(args.out, dstName), data)
    count++
    return true
  }

  // 1. Galacticraft Core / Mars / Asteroids native .obj + .png + ModelBase conversions
  if (gcJar) {
    console.log(`[Models] Reading Galacticraft JAR: ${path.basename(gcJar)}`)
    const gcEntries = readZipEntryMap(gcJar)
    const gcDirect = [
      ["assets/galacticraftcore/textures/model/rocketT1.png", "rocketT1.png"],
      ["assets/galacticraftmars/textures/model/rocketT2.png", "rocketT2.png"],
      ["assets/galacticraftcore/textures/model/lander.png", "lander.png"],
      ["assets/galacticraftasteroids/models/tier3rocket.obj", "tier3rocket.obj"],
      ["assets/galacticraftasteroids/textures/model/tier3rocket.png", "tier3rocket.png"],
      ["assets/galacticraftmars/models/cargoRocket.obj", "cargoRocket.obj"],
      ["assets/galacticraftmars/textures/model/cargoRocket.png", "cargoRocket.png"],
      ["assets/galacticraftcore/models/buggy.obj", "buggy.obj"],
      ["assets/galacticraftcore/models/buggyWheelLeft.obj", "buggyWheelLeft.obj"],
      ["assets/galacticraftcore/models/buggyWheelRight.obj", "buggyWheelRight.obj"],
      ["assets/galacticraftcore/textures/model/buggyMain.png", "buggyMain.png"],
      ["assets/galacticraftcore/textures/model/buggyWheels.png", "buggyWheels.png"],
    ]
    for (const [src, dst] of gcDirect) extractEntry(gcEntries, src, dst)

    const t1 = buildEntityObjFromModelBase(gcJar, "micdoodle8.mods.galacticraft.core.client.model.ModelRocketTier1", "Galacticraft Tier 1 Rocket")
    fs.writeFileSync(path.join(args.out, "tier1rocket.obj"), t1.obj)
    count++
    console.log(`  -> tier1rocket.obj (${t1.partCount} parts, ${t1.boxCount} boxes)`)

    const t2 = buildEntityObjFromModelBase(gcJar, "micdoodle8.mods.galacticraft.planets.mars.client.model.ModelTier2Rocket", "Galacticraft Tier 2 Rocket")
    fs.writeFileSync(path.join(args.out, "tier2rocket.obj"), t2.obj)
    count++
    console.log(`  -> tier2rocket.obj (${t2.partCount} parts, ${t2.boxCount} boxes)`)

    const lander = buildEntityObjFromModelBase(gcJar, "micdoodle8.mods.galacticraft.core.client.model.ModelLander", "Galacticraft Lander")
    fs.writeFileSync(path.join(args.out, "lander.obj"), lander.obj)
    count++
    console.log(`  -> lander.obj (${lander.partCount} parts, ${lander.boxCount} boxes)`)
  }

  // 2. GalaxySpace Tier 4..8 Rockets native .obj + .png
  if (gsJar) {
    console.log(`[Models] Reading GalaxySpace JAR: ${path.basename(gsJar)}`)
    const gsEntries = readZipEntryMap(gsJar)
    for (let t = 4; t <= 8; t++) {
      extractEntry(gsEntries, `assets/galaxyspace/models/tier${t}rocket.obj`, `tier${t}rocket.obj`)
      extractEntry(gsEntries, `assets/galaxyspace/textures/model/tier${t}rocket.png`, `tier${t}rocket.png`)
    }
  }

  // 3. Forestry RenderMachine exact 4-box .obj + real 64x32 machine textures
  if (forJar) {
    console.log(`[Models] Reading Forestry JAR: ${path.basename(forJar)}`)
    const forEntries = readZipEntryMap(forJar)
    buildForestryRenderMachineObjs(args.out)
    count += 3
    for (const kind of ["bottler", "carpenter", "centrifuge", "fermenter", "moistener", "squeezer", "still"]) {
      extractEntry(forEntries, `assets/forestry/textures/blocks/${kind}_base.png`, `forestry_${kind}_base.png`)
      extractEntry(forEntries, `assets/forestry/textures/blocks/${kind}_tank_resource_empty.png`, `forestry_${kind}_rtank.png`)
      extractEntry(forEntries, `assets/forestry/textures/blocks/${kind}_tank_product_empty.png`, `forestry_${kind}_ptank.png`)
    }
  }

  // 4. AmazingTrophies real trophy_pedestal.obj + trophy_pedestal.png
  if (atJar) {
    console.log(`[Models] Reading AmazingTrophies JAR: ${path.basename(atJar)}`)
    const atEntries = readZipEntryMap(atJar)
    extractEntry(atEntries, "assets/amazingtrophies/models/trophy_pedestal.obj", "trophy_pedestal.obj")
    extractEntry(atEntries, "assets/amazingtrophies/textures/blocks/trophy_pedestal.png", "trophy_pedestal.png")
  }

  // 5. TwilightForest real Boss Trophy Head models + textures (skullType 0..8)
  if (tfJar) {
    console.log(`[Models] Reading TwilightForest JAR: ${path.basename(tfJar)}`)
    const tfEntries = readZipEntryMap(tfJar)
    const headOnly = (nm) => /head|jaw|frill|crown|horn|snout|ear|eye|mouth|brow|face|nose|tooth|teeth|tongue|beard/i.test(nm)
    const tfSpecs = [
      { id: 0, cls: "twilightforest.client.model.ModelTFHydraHead", tex: "assets/twilightforest/textures/model/hydra4.png", filter: null },
      { id: 1, cls: "twilightforest.client.model.ModelTFNaga", tex: "assets/twilightforest/textures/model/nagahead.png", filter: null },
      { id: 2, cls: "twilightforest.client.model.ModelTFLich", tex: "assets/twilightforest/textures/model/twilightlich64.png", filter: headOnly },
      { id: 3, cls: "twilightforest.client.model.ModelTFGhast", tex: "assets/twilightforest/textures/model/towerboss.png", filter: (nm) => nm === "body" },
      { id: 4, cls: "twilightforest.client.model.ModelTFSnowQueen", tex: "assets/twilightforest/textures/model/snowqueen.png", filter: headOnly },
      { id: 5, cls: "twilightforest.client.model.ModelTFMinoshroom", tex: "assets/twilightforest/textures/model/minoshroomtaur.png", filter: headOnly },
      { id: 6, cls: "twilightforest.client.model.ModelTFKnightPhantom2", tex: "assets/twilightforest/textures/model/phantomskeleton.png", filter: headOnly },
      { id: 7, cls: "twilightforest.client.model.ModelTFYetiAlpha", tex: "assets/twilightforest/textures/model/yetialpha.png", filter: headOnly },
      { id: 8, cls: "twilightforest.client.model.ModelTFQuestRam", tex: "assets/twilightforest/textures/model/questram.png", filter: headOnly },
    ]
    for (const sp of tfSpecs) {
      extractEntry(tfEntries, sp.tex, `tf_trophy_${sp.id}.png`)
      try {
        const built = buildEntityObjFromModelBase(tfJar, sp.cls, `TwilightForest Trophy ${sp.id}`, 0, sp.filter, true)
        if (built.boxCount > 0) {
          fs.writeFileSync(path.join(args.out, `tf_trophy_${sp.id}.obj`), built.obj)
          count++
          console.log(`  -> tf_trophy_${sp.id}.obj (${built.partCount} parts, ${built.boxCount} boxes)`)
        }
      } catch (e) {
        console.warn(`  ! Failed tf_trophy_${sp.id}: ${e.message}`)
      }
    }
  }

  // 6. BiblioCraft real clipboard.obj (clipboard part only) + clipboard.png
  if (bibJar) {
    console.log(`[Models] Reading BiblioCraft JAR: ${path.basename(bibJar)}`)
    const bibEntries = readZipEntryMap(bibJar)
    const rawClip = bibEntries.get("assets/bibliocraft/models/clipboard.obj")?.()
    if (rawClip) {
      fs.writeFileSync(path.join(args.out, "clipboard.obj"), filterObjPart(rawClip.toString("utf8"), "clipboard"))
      count++
    }
    extractEntry(bibEntries, "assets/bibliocraft/textures/models/clipboard.png", "clipboard.png")
  }

  // 7. ThaumicTinkerer real ModelRepairer + repairer.png
  if (ttJar) {
    console.log(`[Models] Reading ThaumicTinkerer JAR: ${path.basename(ttJar)}`)
    const ttEntries = readZipEntryMap(ttJar)
    extractEntry(ttEntries, "assets/ttinkerer/textures/model/repairer.png", "tt_repairer.png")
    try {
      const rep = buildEntityObjFromModelBase(ttJar, "thaumic.tinkerer.client.model.ModelRepairer", "ThaumicTinkerer Repairer", 0, null, true)
      if (rep.boxCount > 0) {
        fs.writeFileSync(path.join(args.out, "tt_repairer.obj"), rep.obj)
        count++
        console.log(`  -> tt_repairer.obj (${rep.partCount} parts, ${rep.boxCount} boxes)`)
      }
    } catch (e) {
      console.warn(`  ! Failed tt_repairer: ${e.message}`)
    }
  }

  // 8. Thaumcraft real native .obj (Alembic, Thaumatorium, Infusion Pillar, Node Stabilizer) + ModelBase tables
  if (tcJar) {
    console.log(`[Models] Reading Thaumcraft JAR: ${path.basename(tcJar)}`)
    const tcEntries = readZipEntryMap(tcJar)
    const tcNativeObjs = [
      ["assets/thaumcraft/textures/models/alembic.obj", "tc_alembic.obj"],
      ["assets/thaumcraft/textures/models/thaumatorium.obj", "tc_thaumatorium.obj"],
      ["assets/thaumcraft/textures/models/pillar.obj", "tc_pillar.obj"],
      ["assets/thaumcraft/textures/models/node_stabilizer.obj", "tc_node_stabilizer.obj"],
    ]
    for (const [src, dst] of tcNativeObjs) {
      const raw = tcEntries.get(src)?.()
      if (raw) {
        fs.writeFileSync(path.join(args.out, dst), rotateObjZUpToYUp(raw.toString("utf8")))
        count++
      }
    }
    const tcTexs = [
      ["assets/thaumcraft/textures/models/alembic.png", "tc_alembic.png"],
      ["assets/thaumcraft/textures/models/thaumatorium.png", "tc_thaumatorium.png"],
      ["assets/thaumcraft/textures/models/pillar.png", "tc_pillar.png"],
      ["assets/thaumcraft/textures/models/node_stabilizer.png", "tc_node_stabilizer.png"],
      ["assets/thaumcraft/textures/models/node_converter.png", "tc_node_converter.png"],
      ["assets/thaumcraft/textures/models/table.png", "tc_table.png"],
      ["assets/thaumcraft/textures/models/worktable.png", "tc_worktable.png"],
      ["assets/thaumcraft/textures/models/restable.png", "tc_restable.png"],
      ["assets/thaumcraft/textures/misc/node_bubble.png", "tc_node_bubble.png"],
    ]
    for (const [src, dst] of tcTexs) extractEntry(tcEntries, src, dst)

    // Crop crisp 64x64 real Aura Node sprite frames from Thaumcraft's 2048x2048 nodes.png (32x32 grid of 64x64)
    const rawNodesPng = tcEntries.get("assets/thaumcraft/textures/misc/nodes.png")?.()
    if (rawNodesPng) {
      try {
        const dec = (() => {
          const w = rawNodesPng.readUInt32BE(16), h = rawNodesPng.readUInt32BE(20), ct = rawNodesPng[25]
          const idats = []
          let p = 8
          while (p + 8 <= rawNodesPng.length) {
            const len = rawNodesPng.readUInt32BE(p), tp = rawNodesPng.toString("ascii", p + 4, p + 8)
            if (tp === "IDAT") idats.push(rawNodesPng.subarray(p + 8, p + 8 + len))
            p += 12 + len
          }
          const raw = zlib.inflateSync(Buffer.concat(idats))
          const ch = ct === 6 ? 4 : ct === 2 ? 3 : 4
          const stride = w * ch
          const out = new Uint8Array(w * h * ch)
          for (let y = 0; y < h; y++) {
            const f = raw[y * (stride + 1)]
            const ro = y * stride, rro = y * (stride + 1) + 1
            for (let x = 0; x < stride; x++) {
              let v = raw[rro + x]
              const a = x >= ch ? out[ro + x - ch] : 0
              const b = y > 0 ? out[ro - stride + x] : 0
              const c = x >= ch && y > 0 ? out[ro - stride + x - ch] : 0
              if (f === 1) v = (v + a) & 255
              else if (f === 2) v = (v + b) & 255
              else if (f === 3) v = (v + ((a + b) >> 1)) & 255
              else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255 }
              out[ro + x] = v
            }
          }
          return { w, h, ch, out }
        })()
        const crcTbl = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
        const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTbl[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
        const mkChunk = (tp, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(tp, 4, 4, "ascii"); d.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b }
        const saveCrop = (col, row, dstName) => {
          const fw = Math.floor(dec.w / 32), fh = Math.floor(dec.h / 32)
          const ox = col * fw, oy = row * fh
          const raw = Buffer.alloc(fh * (1 + fw * 4))
          for (let y = 0; y < fh; y++) {
            raw[y * (1 + fw * 4)] = 0
            for (let x = 0; x < fw; x++) {
              const s = ((oy + y) * dec.w + (ox + x)) * dec.ch
              const d = y * (1 + fw * 4) + 1 + x * 4
              raw[d] = dec.out[s]; raw[d + 1] = dec.out[s + 1]; raw[d + 2] = dec.out[s + 2]
              raw[d + 3] = dec.ch === 4 ? dec.out[s + 3] : 255
            }
          }
          const ihdr = Buffer.alloc(13)
          ihdr.writeUInt32BE(fw, 0); ihdr.writeUInt32BE(fh, 4); ihdr[8] = 8; ihdr[9] = 6
          const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), mkChunk("IHDR", ihdr), mkChunk("IDAT", zlib.deflateSync(raw, { level: 6 })), mkChunk("IEND", Buffer.alloc(0))])
          fs.writeFileSync(path.join(args.out, dstName), png)
          count++
        }
        saveCrop(0, 0, "tc_node.png")
        saveCrop(0, 4, "tc_node_energized.png")
      } catch (e) {
        console.warn(`  ! Failed cropping nodes.png: ${e.message}`)
      }
    }

    const tcModelSpecs = [
      { cls: "thaumcraft.client.renderers.models.ModelTable", out: "tc_table.obj", center: true },
      { cls: "thaumcraft.client.renderers.models.ModelArcaneWorkbench", out: "tc_arcane_workbench.obj", center: true },
      { cls: "thaumcraft.client.renderers.models.ModelResearchTable", out: "tc_research_table.obj", center: false },
    ]
    for (const sp of tcModelSpecs) {
      try {
        const built = buildEntityObjFromModelBase(tcJar, sp.cls, `Thaumcraft ${sp.out}`, 0, null, sp.center)
        if (built.boxCount > 0) {
          fs.writeFileSync(path.join(args.out, sp.out), built.obj)
          count++
          console.log(`  -> ${sp.out} (${built.partCount} parts, ${built.boxCount} boxes)`)
        }
      } catch (e) {
        console.warn(`  ! Failed ${sp.out}: ${e.message}`)
      }
    }
  }

  // 9. Botania real ModelBase (Mana Pool, Mana Spreader, Petal Apothecary) + real .png textures
  if (botJar) {
    console.log(`[Models] Reading Botania JAR: ${path.basename(botJar)}`)
    const botEntries = readZipEntryMap(botJar)
    extractEntry(botEntries, "assets/botania/textures/model/pool.png", "bot_pool.png")
    extractEntry(botEntries, "assets/botania/textures/model/spreader.png", "bot_spreader.png")
    extractEntry(botEntries, "assets/botania/textures/model/altar.png", "bot_altar.png")
    const botSpecs = [
      { cls: "vazkii.botania.client.model.ModelPool", out: "bot_pool.obj" },
      { cls: "vazkii.botania.client.model.ModelSpreader", out: "bot_spreader.obj" },
      { cls: "vazkii.botania.client.model.ModelAltar", out: "bot_altar.obj" },
    ]
    for (const sp of botSpecs) {
      try {
        const built = buildEntityObjFromModelBase(botJar, sp.cls, `Botania ${sp.out}`, 0, null, true)
        if (built.boxCount > 0) {
          fs.writeFileSync(path.join(args.out, sp.out), built.obj)
          count++
          console.log(`  -> ${sp.out} (${built.partCount} parts, ${built.boxCount} boxes)`)
        }
      } catch (e) {
        console.warn(`  ! Failed ${sp.out}: ${e.message}`)
      }
    }
  }

  console.log(`[Models] SUCCESS! Extracted ${count} real model & texture assets into ${args.out}`)
}

main()
