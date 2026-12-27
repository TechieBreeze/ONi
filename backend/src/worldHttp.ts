import express from "express"
import crypto from "crypto"
import fs from "fs"
import path from "path"
import zlib from "zlib"
import Global from "./global/index.js"
import { Config } from "./interface.js"
import { loggerServer as logger } from "./logger.js"
import { worldModel } from "@oni/interface"

const SERVER_INSTANCE_ID = crypto.randomUUID()

function sendJsonCompressed(req: express.Request, res: express.Response, payload: unknown): void {
    const json = JSON.stringify(payload)
    const ae = String(req.headers["accept-encoding"] || "")
    if (ae.includes("gzip") && json.length >= 1024) {
        const gz = zlib.gzipSync(Buffer.from(json, "utf8"), { level: 6 })
        res.setHeader("Content-Encoding", "gzip")
        res.setHeader("Vary", "Accept-Encoding")
        res.setHeader("Content-Type", "application/json; charset=utf-8")
        res.send(gz)
        return
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8")
    res.send(json)
}

function resolveWorldDataDir(): string {
    return path.resolve(process.cwd(), "data/world")
}

function extractToken(req: express.Request): string | null {
    const auth = req.headers.authorization
    if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
        return auth.slice(7).trim()
    }
    const headerToken = req.headers["x-oni-token"]
    if (typeof headerToken === "string" && headerToken.trim()) {
        return headerToken.trim()
    }
    if (req.body && typeof req.body.token === "string" && req.body.token.trim()) {
        return req.body.token.trim()
    }
    if (typeof req.query.token === "string" && req.query.token.trim()) {
        return req.query.token.trim()
    }
    return null
}

function isAuthorizedSync(req: express.Request, config: Config): boolean {
    const token = extractToken(req)
    if (!token) return false
    if (config.world_sync_token && token === config.world_sync_token) return true
    if (Global.bot.list.some(b => b.token === token)) return true
    if (Global.user.list.some(u => u.token === token)) return true
    return false
}

function isAuthorizedUser(req: express.Request): boolean {
    const token = extractToken(req)
    if (!token) return false
    return Global.user.list.some(u => u.token === token)
}

export function registerWorldHttpRoutes(app: express.Express, config: Config): void {
    // 1. Companion Mod (or OC) pushes 3D subchunks, GT machines, and player frames
    app.post("/api/world/sync", (req, res) => {
        if (!isAuthorizedSync(req, config)) {
            res.status(401).json({ ok: false, error: "Invalid sync token" })
            return
        }

        const body = req.body as Partial<worldModel.WorldDelta> | undefined
        if (!body || typeof body !== "object") {
            res.status(400).json({ ok: false, error: "Invalid JSON body" })
            return
        }

        const stats = Global.world.applySync({
            dimensions: Array.isArray(body.dimensions) ? body.dimensions : undefined,
            subChunks: Array.isArray(body.subChunks) ? body.subChunks : undefined,
            removedSubChunks: Array.isArray(body.removedSubChunks) ? body.removedSubChunks : undefined,
            machines: Array.isArray(body.machines) ? body.machines : undefined,
            removedMachines: Array.isArray(body.removedMachines) ? body.removedMachines : undefined,
            players: Array.isArray(body.players) ? body.players : undefined,
            entities: Array.isArray(body.entities) ? body.entities : undefined,
            warps: Array.isArray(body.warps) ? body.warps : undefined,
            serverTick: typeof body.serverTick === "number" ? body.serverTick : undefined,
            tps: typeof body.tps === "number" ? body.tps : undefined,
            updatedAt: typeof body.updatedAt === "number" ? body.updatedAt : Date.now(),
        }, true)

        res.json({
            ok: true,
            ...stats,
            instanceId: SERVER_INSTANCE_ID,
            needResync: Global.world.consumeResyncNeeded(),
            activeViewers: Global.world.getActiveViewerCount(),
            serverTime: Date.now()
        })
    })

    // 1a. Allow authenticated user to trigger a clean full resync from GTNH server mod
    app.post("/api/world/resync", (req, res) => {
        if (!isAuthorizedUser(req)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        Global.world.requestResync()
        res.json({ ok: true })
    })

    // 1b. Active /world3d viewer presence heartbeat (allows GTNH mod to enter standby when 0 viewers)
    app.post("/api/world/viewer/ping", (req, res) => {
        if (!isAuthorizedUser(req)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        const viewerId = typeof req.body?.viewerId === "string" && req.body.viewerId.trim()
            ? req.body.viewerId.trim().slice(0, 64)
            : "anon"
        const activeViewers = Global.world.pingViewer(viewerId)
        res.json({ ok: true, activeViewers })
    })

    app.post("/api/world/viewer/leave", (req, res) => {
        if (!isAuthorizedUser(req)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        const viewerId = typeof req.body?.viewerId === "string" ? req.body.viewerId.trim().slice(0, 64) : ""
        const activeViewers = Global.world.removeViewer(viewerId)
        res.json({ ok: true, activeViewers })
    })

    // 2. Lazy per-dimension gzipped fetch (only loads the active dimension on demand!)
    app.get("/api/world/dim/:dim", (req, res) => {
        if (!isAuthorizedSync(req, config)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        const dim = Number(req.params.dim)
        if (!Number.isFinite(dim)) {
            res.status(400).json({ ok: false, error: "Invalid dim" })
            return
        }
        const snap = Global.world.getSnapshot(dim)
        sendJsonCompressed(req, res, {
            ok: true,
            dim,
            subChunks: snap.subChunks,
            machines: snap.machines,
            dimChunkCounts: snap.dimChunkCounts,
            dimForceCounts: snap.dimForceCounts,
            dimMachineCounts: snap.dimMachineCounts,
            updatedAt: snap.updatedAt,
        })
    })

    // 2b. Fetch lightweight metadata snapshot (used to restore live world after exiting local demo)
    app.get("/api/world/meta", (req, res) => {
        if (!isAuthorizedSync(req, config)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        res.json({ ok: true, snapshot: Global.world.getMetadataSnapshot() })
    })

    // 2c. Fetch current 3D snapshot (optional ?dim=0, gzipped)
    app.get("/api/world/snapshot", (req, res) => {
        if (!isAuthorizedSync(req, config)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        const dim = req.query.dim !== undefined ? Number(req.query.dim) : undefined
        const snapshot = Global.world.getSnapshot(Number.isFinite(dim) ? dim : undefined)
        sendJsonCompressed(req, res, { ok: true, demoActive: false, snapshot })
    })

    // 3. Return isolated client-local GTNH 3D demo factory snapshot (NEVER overwrites live server state or affects other devices!)
    app.post("/api/world/demo", (req, res) => {
        if (!isAuthorizedUser(req)) {
            res.status(401).json({ ok: false, error: "Unauthorized user token" })
            return
        }
        const action = req.body?.action || "start"
        if (action === "stop" || action === "clear") {
            res.json({ ok: true, demoActive: false, localOnly: true, snapshot: Global.world.getMetadataSnapshot() })
            return
        }
        logger.info("Served isolated local-only 3D demo factory preview.")
        res.json({ ok: true, demoActive: true, localOnly: true, snapshot: Global.world.getDemoSnapshot() })
    })

    // 4. Serve extracted real Minecraft + GTNH 2.9.3 texture atlas if installed in backend/data/world/
    app.get("/api/world/atlas/status", (_req, res) => {
        const dir = resolveWorldDataDir()
        const pngPath = path.join(dir, "atlas.png")
        const mapPath = path.join(dir, "atlas-map.json")
        const available = fs.existsSync(pngPath) && fs.existsSync(mapPath)
        if (!available) {
            res.json({ ok: true, available: false })
            return
        }
        try {
            const st = fs.statSync(pngPath)
            const raw = JSON.parse(fs.readFileSync(mapPath, "utf8"))
            res.json({
                ok: true,
                available: true,
                atlasSize: raw.atlasSize ?? 0,
                tileCount: raw.tileCount ?? Object.keys(raw.tiles || {}).length,
                blockCount: Object.keys(raw.blocks || {}).length,
                updatedAt: st.mtimeMs,
            })
        } catch {
            res.json({ ok: true, available: false })
        }
    })

    app.get("/api/world/atlas.png", (_req, res) => {
        const pngPath = path.join(resolveWorldDataDir(), "atlas.png")
        if (!fs.existsSync(pngPath)) {
            res.status(404).end()
            return
        }
        res.setHeader("Cache-Control", "public, max-age=300")
        res.type("image/png")
        res.sendFile(pngPath)
    })

    app.get("/api/world/atlas-map.json", (req, res) => {
        const mapPath = path.join(resolveWorldDataDir(), "atlas-map.json")
        if (!fs.existsSync(mapPath)) {
            res.status(404).json({ ok: false, available: false })
            return
        }
        res.setHeader("Cache-Control", "public, max-age=300")
        const ae = String(req.headers["accept-encoding"] || "")
        if (ae.includes("gzip")) {
            const gz = zlib.gzipSync(fs.readFileSync(mapPath), { level: 6 })
            res.setHeader("Content-Encoding", "gzip")
            res.setHeader("Vary", "Accept-Encoding")
            res.setHeader("Content-Type", "application/json; charset=utf-8")
            res.send(gz)
            return
        }
        res.type("application/json")
        res.sendFile(mapPath)
    })

    app.get("/api/world/item-atlas.png", (_req, res) => {
        const pngPath = path.join(resolveWorldDataDir(), "item-atlas.png")
        if (!fs.existsSync(pngPath)) {
            res.status(404).end()
            return
        }
        res.setHeader("Cache-Control", "public, max-age=300")
        res.type("image/png")
        res.sendFile(pngPath)
    })

    app.get("/api/world/item-atlas-map.json", (req, res) => {
        const mapPath = path.join(resolveWorldDataDir(), "item-atlas-map.json")
        if (!fs.existsSync(mapPath)) {
            res.status(404).json({ ok: false, available: false })
            return
        }
        res.setHeader("Cache-Control", "public, max-age=300")
        const ae = String(req.headers["accept-encoding"] || "")
        if (ae.includes("gzip")) {
            const gz = zlib.gzipSync(fs.readFileSync(mapPath), { level: 6 })
            res.setHeader("Content-Encoding", "gzip")
            res.setHeader("Vary", "Accept-Encoding")
            res.setHeader("Content-Type", "application/json; charset=utf-8")
            res.send(gz)
            return
        }
        res.type("application/json")
        res.sendFile(mapPath)
    })

    // 5. Serve real extracted 3D models (.obj) and model textures (.png) from backend/data/world/models/
    app.get("/api/world/models/:file", (req, res) => {
        const raw = String(req.params.file || "")
        if (!/^[a-zA-Z0-9._-]+$/.test(raw) || raw.includes("..")) {
            res.status(400).end()
            return
        }
        const ext = path.extname(raw).toLowerCase()
        if (ext !== ".obj" && ext !== ".png") {
            res.status(400).end()
            return
        }
        const filePath = path.join(resolveWorldDataDir(), "models", raw)
        if (!fs.existsSync(filePath)) {
            res.status(404).end()
            return
        }
        res.setHeader("Cache-Control", "public, max-age=600")
        res.type(ext === ".png" ? "image/png" : "text/plain; charset=utf-8")
        res.sendFile(filePath)
    })
}
