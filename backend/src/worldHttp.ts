import express from "express"
import crypto from "crypto"
import Global from "./global/index.js"
import { Config } from "./interface.js"
import { loggerServer as logger } from "./logger.js"
import { worldModel } from "@oni/interface"

const SERVER_INSTANCE_ID = crypto.randomUUID()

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
            serverTick: typeof body.serverTick === "number" ? body.serverTick : undefined,
            tps: typeof body.tps === "number" ? body.tps : undefined,
            updatedAt: typeof body.updatedAt === "number" ? body.updatedAt : Date.now(),
        }, true)

        res.json({
            ok: true,
            ...stats,
            instanceId: SERVER_INSTANCE_ID,
            needResync: Global.world.subChunks.size === 0,
            serverTime: Date.now()
        })
    })

    // 2. Fetch current 3D snapshot (optional ?dim=0)
    app.get("/api/world/snapshot", (req, res) => {
        if (!isAuthorizedSync(req, config)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        const dim = req.query.dim !== undefined ? Number(req.query.dim) : undefined
        const snapshot = Global.world.getSnapshot(Number.isFinite(dim) ? dim : undefined)
        res.json({ ok: true, demoActive: Global.world.demoActive, snapshot })
    })

    // 3. Load / stop built-in GTNH 3D demo factory for immediate web testing
    app.post("/api/world/demo", (req, res) => {
        if (!isAuthorizedUser(req)) {
            res.status(401).json({ ok: false, error: "Unauthorized user token" })
            return
        }
        const action = req.body?.action || "start"
        if (action === "stop" || action === "clear") {
            Global.world.clearAll(true)
            logger.info("Cleared 3D world/demo scene.")
        } else {
            Global.world.startDemo()
            logger.info("Started 3D demo factory.")
        }
        res.json({ ok: true, demoActive: Global.world.demoActive, snapshot: Global.world.getSnapshot() })
    })
}
