import { Config } from "../interface.js"
import { loggerGlobal as logger } from "../logger.js"
import { wsWebBroadcast } from "../websocket.js"
import { newServerToWebMessage, worldModel } from "@oni/interface"

const MAX_SUBCHUNKS = 12288
const MAX_SUBCHUNKS_PER_DIM = 3072

function subChunkKey(dim: number, cx: number, cy: number, cz: number): string {
    return `${dim}:${cx}:${cy}:${cz}`
}

function encodeRle(voxels: Uint16Array): number[] {
    const out: number[] = []
    if (voxels.length === 0) return out
    let cur = voxels[0]
    let run = 1
    for (let i = 1; i < voxels.length; i++) {
        if (voxels[i] === cur) {
            run++
        } else {
            out.push(cur, run)
            cur = voxels[i]
            run = 1
        }
    }
    out.push(cur, run)
    return out
}

function buildDemoScene(): {
    dimensions: worldModel.WorldDimensionMeta[]
    subChunks: worldModel.WorldSubChunk[]
    machines: worldModel.WorldMachine[]
    players: worldModel.WorldPlayer[]
    warps: worldModel.WorldWarp[]
} {
    // 2x1x2 subchunk industrial hall (32 x 16 x 32 blocks, cy = 4 => Y in [64..79])
    const palette = [
        "minecraft:air:0",                          // 0
        "chisel:factoryblock:0",                    // 1 dark factory floor
        "chisel:laboratoryblock:0",                 // 2 clean lab tiles
        "gregtech:gt.blockcasings:1",               // 3 UL/LV casing
        "gregtech:gt.blockcasings4:1",              // 4 clean stainless steel (LSC/EBF)
        "gregtech:gt.blockcasings5:2",              // 5 kanthal heating coil (EBF)
        "kekztech:kekztech_lsc_casing:0",           // 6 LSC capacitor casing
        "kekztech:kekztech_lsc_glass:0",            // 7 LSC glass
        "gregtech:gt.blockcasings8:0",              // 8 chemically inert PTFE casing (LCR)
        "appliedenergistics2:tile.BlockController:0", // 9 ME Controller
        "appliedenergistics2:tile.BlockDrive:0",    // 10 ME Drive
        "appliedenergistics2:tile.BlockCraftingUnit:0", // 11 Crafting CPU
        "minecraft:stained_glass:3",                // 12 cyan skylight glass
        "gregtech:gt.blockmachines:1",              // 13 GT controller front block
        "gregtech:gt.blockcasings2:14",             // 14 assembly line casing
        "minecraft:glowstone:0",                    // 15 floor light strip
    ]

    const grids = new Map<string, Uint16Array>()
    const setBlock = (wx: number, wy: number, wz: number, pid: number) => {
        const cx = Math.floor(wx / 16)
        const cy = Math.floor(wy / 16)
        const cz = Math.floor(wz / 16)
        const lx = ((wx % 16) + 16) % 16
        const ly = ((wy % 16) + 16) % 16
        const lz = ((wz % 16) + 16) % 16
        const k = `${cx}:${cy}:${cz}`
        let arr = grids.get(k)
        if (!arr) {
            arr = new Uint16Array(4096)
            grids.set(k, arr)
        }
        arr[ly * 256 + lz * 16 + lx] = pid
    }

    // Floor (y=64) with lab grid lines & glowstone walkways
    for (let x = 0; x < 32; x++) {
        for (let z = 0; z < 32; z++) {
            const isBorder = x === 0 || x === 31 || z === 0 || z === 31
            const isWalkway = (x === 15 || x === 16 || z === 15 || z === 16)
            const isLight = (x === 15 && z % 6 === 3) || (z === 15 && x % 6 === 3)
            if (isLight) setBlock(x, 64, z, 15)
            else if (isBorder) setBlock(x, 64, z, 3)
            else if (isWalkway) setBlock(x, 64, z, 2)
            else setBlock(x, 64, z, (x + z) % 4 === 0 ? 2 : 1)
        }
    }

    // Low perimeter walls + glass windows along north/west edges
    for (let x = 0; x < 32; x++) {
        for (let y = 65; y <= 69; y++) {
            const isWindow = y >= 66 && y <= 68 && x % 4 !== 0
            setBlock(x, y, 0, isWindow ? 12 : 1)
        }
    }
    for (let z = 0; z < 32; z++) {
        for (let y = 65; y <= 69; y++) {
            const isWindow = y >= 66 && y <= 68 && z % 4 !== 0
            setBlock(0, y, z, isWindow ? 12 : 1)
        }
    }

    // 1. Lapotronic Supercapacitor (LSC) 5x7x5 at x=4..8, z=4..8, y=65..71
    for (let x = 4; x <= 8; x++) {
        for (let z = 4; z <= 8; z++) {
            for (let y = 65; y <= 71; y++) {
                const isShell = x === 4 || x === 8 || z === 4 || z === 8 || y === 65 || y === 71
                const isGlass = isShell && y >= 66 && y <= 70 && ((x > 4 && x < 8) || (z > 4 && z < 8))
                if (x === 6 && y === 66 && z === 8) {
                    setBlock(x, y, z, 13) // LSC controller
                } else if (isGlass) {
                    setBlock(x, y, z, 7)
                } else if (isShell) {
                    setBlock(x, y, z, 6)
                } else {
                    setBlock(x, y, z, 6)
                }
            }
        }
    }

    // 2. Electric Blast Furnace (EBF) 3x4x3 at x=21..23, z=4..6, y=65..68
    for (let x = 21; x <= 23; x++) {
        for (let z = 4; z <= 6; z++) {
            for (let y = 65; y <= 68; y++) {
                if (x === 22 && z === 5 && (y === 66 || y === 67)) continue // hollow core
                if (x === 22 && y === 65 && z === 6) {
                    setBlock(x, y, z, 13) // EBF controller
                } else if (y === 66 || y === 67) {
                    setBlock(x, y, z, 5) // Kanthal coils
                } else {
                    setBlock(x, y, z, 4) // Heat proof casings
                }
            }
        }
    }

    // 3. Large Chemical Reactor (LCR) 3x3x3 at x=21..23, z=20..22, y=65..67
    for (let x = 21; x <= 23; x++) {
        for (let z = 20; z <= 22; z++) {
            for (let y = 65; y <= 67; y++) {
                if (x === 22 && y === 66 && z === 20) {
                    setBlock(x, y, z, 13) // LCR controller
                } else {
                    setBlock(x, y, z, 8) // PTFE casing
                }
            }
        }
    }

    // 4. AE2 Core (3x3x3 ME Controller frame + ME Drives + Crafting CPUs) at x=5..10, z=20..24
    for (let x = 5; x <= 7; x++) {
        for (let z = 20; z <= 22; z++) {
            for (let y = 65; y <= 67; y++) {
                const edgeCount = (x === 5 || x === 7 ? 1 : 0) + (y === 65 || y === 67 ? 1 : 0) + (z === 20 || z === 22 ? 1 : 0)
                if (edgeCount >= 2) {
                    setBlock(x, y, z, 9) // ME Controller hollow cube
                }
            }
        }
    }
    for (let y = 65; y <= 68; y++) {
        setBlock(9, y, 20, 10)
        setBlock(10, y, 20, 10)
        setBlock(9, y, 22, 11)
        setBlock(10, y, 22, 11)
    }

    // 5. Assembly Line strip at x=12..24, z=27, y=65..67
    for (let x = 12; x <= 24; x++) {
        setBlock(x, 65, 27, 14)
        setBlock(x, 66, 27, x === 12 ? 13 : 12)
        setBlock(x, 67, 27, 14)
    }

    const now = Date.now()
    const subChunks: worldModel.WorldSubChunk[] = []
    for (const [k, arr] of grids.entries()) {
        const [cx, cy, cz] = k.split(":").map(Number)
        subChunks.push({
            dim: 0,
            cx,
            cy,
            cz,
            hash: `demo-${k}-v1`,
            forceLoaded: true,
            palette,
            rle: encodeRle(arr),
        })
    }

    const machines: worldModel.WorldMachine[] = [
        {
            id: "0:6:66:8",
            dim: 0,
            x: 6,
            y: 66,
            z: 8,
            name: "兰波顿超级电容库 (LSC)",
            kind: "energy",
            facing: 3,
            active: true,
            hasError: false,
            storedEU: "3200000000",
            maxEU: "5000000000",
            maintenanceProblems: 0,
            info: [
                "Operational Data: 100%",
                "Stored EU: 3,200,000,000 / 5,000,000,000 EU",
                "Avg Input: +180,000 EU/t | Avg Output: -55,000 EU/t",
                "Passive Loss: 120 EU/t | Maintenance: OK"
            ],
            updatedAt: now,
        },
        {
            id: "0:22:65:6",
            dim: 0,
            x: 22,
            y: 65,
            z: 6,
            name: "电力高炉 (Electric Blast Furnace)",
            kind: "gt_multiblock",
            facing: 3,
            active: true,
            hasError: false,
            progress: 140,
            maxProgress: 200,
            maintenanceProblems: 0,
            info: [
                "Running: 热硅锭 -> 硅锭 (Kanthal 2700K)",
                "Progress: 70% (140 / 200 ticks)",
                "Power Usage: 480 EU/t (HV)"
            ],
            updatedAt: now,
        },
        {
            id: "0:22:66:20",
            dim: 0,
            x: 22,
            y: 66,
            z: 20,
            name: "大型化学反应釜 (LCR - 苯产线)",
            kind: "gt_multiblock",
            facing: 2,
            active: false,
            hasError: true,
            progress: 0,
            maxProgress: 100,
            maintenanceProblems: 1,
            info: [
                "Status: HALTED - Maintenance Required!",
                "Problem: 1 项维护故障（需要扳手/胶带修复）",
                "Input Hatch: 氢气不足"
            ],
            updatedAt: now,
        },
        {
            id: "0:6:66:21",
            dim: 0,
            x: 6,
            y: 66,
            z: 21,
            name: "AE2 ME 主网络核心",
            kind: "ae2",
            facing: 3,
            active: true,
            hasError: false,
            info: [
                "Channels Used: 148 / 384",
                "Idle Power: 1,420 AE/t",
                "Active Crafting CPUs: 2 / 8"
            ],
            updatedAt: now,
        },
        {
            id: "0:12:66:27",
            dim: 0,
            x: 12,
            y: 66,
            z: 27,
            name: "装配线 (Assembly Line)",
            kind: "gt_multiblock",
            facing: 4,
            active: true,
            hasError: false,
            progress: 420,
            maxProgress: 600,
            maintenanceProblems: 0,
            info: [
                "Crafting: LuV 电动马达 x4",
                "Progress: 70% (420 / 600 ticks)",
                "Power Usage: 24,576 EU/t (LuV)"
            ],
            updatedAt: now,
        },
    ]

    const players: worldModel.WorldPlayer[] = [
        {
            name: "TechieBreeze",
            dim: 0,
            x: 15.5,
            y: 65.0,
            z: 14.2,
            yaw: -35,
            pitch: 10,
            health: 20,
            maxHealth: 20,
            flying: false,
            sneaking: false,
            heldItem: "gregtech:gt.metatool.01 (Wrench)",
            updatedAt: now,
        },
        {
            name: "EngineerBot",
            dim: 0,
            x: 19.2,
            y: 65.0,
            z: 18.4,
            yaw: 140,
            pitch: 5,
            health: 20,
            maxHealth: 20,
            flying: true,
            sneaking: false,
            heldItem: "appliedenergistics2:item.ToolWirelessTerminal",
            updatedAt: now,
        },
    ]

    const warps: worldModel.WorldWarp[] = [
        { name: "main_base", dim: 0, x: 16, y: 66, z: 16, yaw: -45, pitch: 15 },
        { name: "lsc_power", dim: 0, x: 6, y: 68, z: 12, yaw: 180, pitch: 10 },
        { name: "ebf_zone", dim: 0, x: 22, y: 66, z: 10, yaw: 180, pitch: 10 },
        { name: "ae2_core", dim: 0, x: 8, y: 66, z: 17, yaw: 0, pitch: 10 },
        { name: "assline", dim: 0, x: 18, y: 67, z: 23, yaw: 0, pitch: 12 },
    ]

    return {
        dimensions: [
            { dim: 0, name: "Overworld (GTNH 示范主基地)" },
        ],
        subChunks,
        machines,
        players,
        warps,
    }
}

let demoTimer: NodeJS.Timeout | null = null
let demoTick = 0
const VIEWER_TTL_MS = 35_000

let world = {
    dimensions: new Map<number, worldModel.WorldDimensionMeta>(),
    subChunks: new Map<string, worldModel.WorldSubChunk>(),
    machines: new Map<string, worldModel.WorldMachine>(),
    players: new Map<string, worldModel.WorldPlayer>(),
    entities: new Map<string, worldModel.WorldEntity>(),
    warps: new Map<string, worldModel.WorldWarp>(),
    activeViewers: new Map<string, number>(),
    pendingResync: false,
    lastWarpsDigest: "",
    serverTick: 0,
    tps: 20.0,
    updatedAt: 0,
    demoActive: false,

    pruneViewers(now = Date.now()) {
        for (const [id, ts] of this.activeViewers.entries()) {
            if (now - ts > VIEWER_TTL_MS) this.activeViewers.delete(id)
        }
    },

    pingViewer(viewerId: string): number {
        const now = Date.now()
        this.pruneViewers(now)
        if (viewerId) this.activeViewers.set(viewerId, now)
        return this.activeViewers.size
    },

    removeViewer(viewerId: string): number {
        if (viewerId) this.activeViewers.delete(viewerId)
        this.pruneViewers()
        return this.activeViewers.size
    },

    getActiveViewerCount(): number {
        this.pruneViewers()
        return this.activeViewers.size
    },

    requestResync() {
        this.pendingResync = true
    },

    consumeResyncNeeded(): boolean {
        if (this.subChunks.size === 0) return true
        if (this.pendingResync) {
            this.pendingResync = false
            return true
        }
        return false
    },

    evictSubChunksIfNeeded(touchedDims: Set<number>): string[] {
        const evicted: string[] = []
        // 1. Per-dimension cap: never allow one exploration dimension (e.g. Moon/Overworld) to crowd out bases.
        for (const dim of touchedDims) {
            let dimCount = 0
            for (const sc of this.subChunks.values()) {
                if (sc.dim === dim) dimCount++
            }
            if (dimCount <= MAX_SUBCHUNKS_PER_DIM) continue
            let excess = dimCount - MAX_SUBCHUNKS_PER_DIM
            // First pass: evict oldest non-forceLoaded subchunks in this dimension
            for (const [k, sc] of this.subChunks.entries()) {
                if (excess <= 0) break
                if (sc.dim === dim && !sc.forceLoaded) {
                    this.subChunks.delete(k)
                    evicted.push(k)
                    excess--
                }
            }
            // Fallback pass: only if forceLoaded alone exceeds per-dim cap
            for (const [k, sc] of this.subChunks.entries()) {
                if (excess <= 0) break
                if (sc.dim === dim) {
                    this.subChunks.delete(k)
                    evicted.push(k)
                    excess--
                }
            }
        }

        // 2. Global cap: always evict oldest non-forceLoaded subchunks from the largest non-forceLoaded dimension first
        while (this.subChunks.size > MAX_SUBCHUNKS) {
            const nonForceByDim = new Map<number, number>()
            for (const sc of this.subChunks.values()) {
                if (!sc.forceLoaded) {
                    nonForceByDim.set(sc.dim, (nonForceByDim.get(sc.dim) ?? 0) + 1)
                }
            }
            let targetDim: number | null = null
            let maxCount = 0
            for (const [d, c] of nonForceByDim.entries()) {
                if (c > maxCount) {
                    maxCount = c
                    targetDim = d
                }
            }
            let victimKey: string | undefined
            if (targetDim !== null) {
                for (const [k, sc] of this.subChunks.entries()) {
                    if (sc.dim === targetDim && !sc.forceLoaded) {
                        victimKey = k
                        break
                    }
                }
            } else {
                victimKey = this.subChunks.keys().next().value
            }
            if (victimKey !== undefined) {
                this.subChunks.delete(victimKey)
                evicted.push(victimKey)
            } else {
                break
            }
        }
        return evicted
    },

    getDimCounts(): {
        dimChunkCounts: Record<string, number>
        dimForceCounts: Record<string, number>
        dimMachineCounts: Record<string, number>
    } {
        const dimChunkCounts: Record<string, number> = {}
        const dimForceCounts: Record<string, number> = {}
        const dimMachineCounts: Record<string, number> = {}
        for (const sc of this.subChunks.values()) {
            const k = String(sc.dim)
            dimChunkCounts[k] = (dimChunkCounts[k] ?? 0) + 1
            if (sc.forceLoaded) dimForceCounts[k] = (dimForceCounts[k] ?? 0) + 1
        }
        for (const m of this.machines.values()) {
            const k = String(m.dim)
            dimMachineCounts[k] = (dimMachineCounts[k] ?? 0) + 1
        }
        return { dimChunkCounts, dimForceCounts, dimMachineCounts }
    },

    getMetadataSnapshot(): worldModel.WorldSnapshot {
        const counts = this.getDimCounts()
        return {
            dimensions: Array.from(this.dimensions.values()),
            subChunks: [],
            machines: [],
            players: Array.from(this.players.values()),
            entities: Array.from(this.entities.values()),
            warps: Array.from(this.warps.values()).sort((a, b) => a.name.localeCompare(b.name)),
            ...counts,
            lazy: true,
            serverTick: this.serverTick,
            tps: this.tps,
            updatedAt: this.updatedAt,
        }
    },

    getSnapshot(dimFilter?: number): worldModel.WorldSnapshot {
        const subChunks = Array.from(this.subChunks.values()).filter(
            sc => dimFilter === undefined || sc.dim === dimFilter
        )
        const machines = Array.from(this.machines.values()).filter(
            m => dimFilter === undefined || m.dim === dimFilter
        )
        const players = Array.from(this.players.values()).filter(
            p => dimFilter === undefined || p.dim === dimFilter
        )
        const entities = Array.from(this.entities.values()).filter(
            e => dimFilter === undefined || e.dim === dimFilter
        )
        const warps = Array.from(this.warps.values())
            .filter(w => dimFilter === undefined || w.dim === dimFilter)
            .sort((a, b) => a.name.localeCompare(b.name))
        return {
            dimensions: Array.from(this.dimensions.values()),
            subChunks,
            machines,
            players,
            entities,
            warps,
            ...this.getDimCounts(),
            lazy: false,
            serverTick: this.serverTick,
            tps: this.tps,
            updatedAt: this.updatedAt,
        }
    },

    getDemoSnapshot(): worldModel.WorldSnapshot {
        const demo = buildDemoScene()
        const now = Date.now()
        return {
            dimensions: demo.dimensions,
            subChunks: demo.subChunks,
            machines: demo.machines,
            players: demo.players,
            warps: demo.warps,
            dimChunkCounts: { "0": demo.subChunks.length },
            dimForceCounts: { "0": demo.subChunks.length },
            dimMachineCounts: { "0": demo.machines.length },
            lazy: false,
            serverTick: 10000,
            tps: 20.0,
            updatedAt: now,
        }
    },

    applySync(payload: worldModel.WorldDelta, _fromRealServer = true): {
        changedSubChunks: number
        machines: number
        players: number
    } {
        const now = payload.updatedAt || Date.now()
        this.updatedAt = now
        if (typeof payload.serverTick === "number") this.serverTick = payload.serverTick
        if (typeof payload.tps === "number") this.tps = payload.tps

        const outDelta: worldModel.WorldDelta = {
            serverTick: this.serverTick,
            tps: this.tps,
            updatedAt: now,
        }

        if (payload.dimensions && payload.dimensions.length > 0) {
            for (const d of payload.dimensions) {
                this.dimensions.set(d.dim, d)
            }
            outDelta.dimensions = Array.from(this.dimensions.values())
        }

        if (payload.subChunks && payload.subChunks.length > 0) {
            const changed: worldModel.WorldSubChunk[] = []
            const touchedDims = new Set<number>()
            for (const sc of payload.subChunks) {
                const key = subChunkKey(sc.dim, sc.cx, sc.cy, sc.cz)
                const prev = this.subChunks.get(key)
                if (!prev || prev.hash !== sc.hash || Boolean(prev.forceLoaded) !== Boolean(sc.forceLoaded)) {
                    // Maintain LRU order and bounded memory
                    if (prev) this.subChunks.delete(key)
                    this.subChunks.set(key, sc)
                    changed.push(sc)
                    touchedDims.add(sc.dim)
                    if (!this.dimensions.has(sc.dim)) {
                        this.dimensions.set(sc.dim, { dim: sc.dim, name: `DIM ${sc.dim}` })
                        outDelta.dimensions = Array.from(this.dimensions.values())
                    }
                }
            }
            const evicted = this.evictSubChunksIfNeeded(touchedDims)
            if (evicted.length > 0) {
                outDelta.removedSubChunks = [...(outDelta.removedSubChunks ?? []), ...evicted]
            }
            if (changed.length > 0) {
                outDelta.subChunks = changed
            }
        }

        if (payload.removedSubChunks && payload.removedSubChunks.length > 0) {
            const removed: string[] = []
            for (const key of payload.removedSubChunks) {
                if (this.subChunks.delete(key)) {
                    removed.push(key)
                }
            }
            if (removed.length > 0) outDelta.removedSubChunks = removed
        }

        if (payload.machines && payload.machines.length > 0) {
            for (const m of payload.machines) {
                this.machines.set(m.id, { ...m, updatedAt: m.updatedAt || now })
            }
            outDelta.machines = payload.machines
        }

        if (payload.removedMachines && payload.removedMachines.length > 0) {
            const removedM: string[] = []
            for (const id of payload.removedMachines) {
                if (this.machines.delete(id)) removedM.push(id)
            }
            if (removedM.length > 0) outDelta.removedMachines = removedM
        }

        if (payload.players !== undefined) {
            this.players.clear()
            for (const p of payload.players) {
                this.players.set(p.name, { ...p, updatedAt: p.updatedAt || now })
            }
            outDelta.players = payload.players
        }

        if (payload.entities !== undefined) {
            this.entities.clear()
            for (const e of payload.entities) {
                this.entities.set(e.id, { ...e, updatedAt: e.updatedAt || now })
            }
            outDelta.entities = payload.entities
        }

        if (payload.warps !== undefined) {
            const sorted = [...payload.warps]
                .filter(w => w && typeof w.name === "string" && w.name.trim())
                .sort((a, b) => a.name.localeCompare(b.name))
            const digest = JSON.stringify(sorted)
            if (digest !== this.lastWarpsDigest) {
                this.lastWarpsDigest = digest
                this.warps.clear()
                for (const w of sorted) {
                    this.warps.set(w.name, w)
                }
                outDelta.warps = sorted
            }
        }

        const countsChanged = Boolean(
            outDelta.subChunks?.length ||
            outDelta.removedSubChunks?.length ||
            outDelta.machines?.length ||
            outDelta.removedMachines?.length
        )
        if (countsChanged) {
            const counts = this.getDimCounts()
            outDelta.dimChunkCounts = counts.dimChunkCounts
            outDelta.dimForceCounts = counts.dimForceCounts
            outDelta.dimMachineCounts = counts.dimMachineCounts
        }

        const hasActiveViewers = this.getActiveViewerCount() > 0
        if (hasActiveViewers) {
            wsWebBroadcast(newServerToWebMessage("DataWorldUpdate", outDelta))
        } else {
            // Nobody is currently on /world3d: only broadcast tiny metadata (skip heavy subchunks/machines)
            const lightDelta: worldModel.WorldDelta = {
                serverTick: outDelta.serverTick,
                tps: outDelta.tps,
                updatedAt: outDelta.updatedAt,
                ...(outDelta.dimensions ? { dimensions: outDelta.dimensions } : {}),
                ...(outDelta.players !== undefined ? { players: outDelta.players } : {}),
                ...(outDelta.entities !== undefined ? { entities: outDelta.entities } : {}),
                ...(outDelta.warps !== undefined ? { warps: outDelta.warps } : {}),
                ...(outDelta.dimChunkCounts ? {
                    dimChunkCounts: outDelta.dimChunkCounts,
                    dimForceCounts: outDelta.dimForceCounts,
                    dimMachineCounts: outDelta.dimMachineCounts,
                } : {}),
            }
            wsWebBroadcast(newServerToWebMessage("DataWorldUpdate", lightDelta))
        }

        return {
            changedSubChunks: outDelta.subChunks?.length ?? 0,
            machines: outDelta.machines?.length ?? 0,
            players: outDelta.players?.length ?? 0,
        }
    },

    clearAll(broadcast = true) {
        this.stopDemo()
        this.dimensions.clear()
        this.subChunks.clear()
        this.machines.clear()
        this.players.clear()
        this.entities.clear()
        this.warps.clear()
        this.lastWarpsDigest = ""
        this.updatedAt = Date.now()
        if (broadcast) {
            wsWebBroadcast(newServerToWebMessage("DataWorldInit", this.getSnapshot()))
        }
    },

    startDemo() {
        // Demo preview is strictly client-local (via getDemoSnapshot) so it NEVER wipes real server data
        // or broadcasts to other connected devices.
        logger.info("world.startDemo", "Served isolated client-local GTNH 3D demo snapshot.")
    },

    stopDemo() {
        this.demoActive = false
        if (demoTimer) {
            clearInterval(demoTimer)
            demoTimer = null
        }
    },

    init(_config: Config) {
        logger.debug("world.init", "3D World state store initialized.")
    }
}

export default world
