import express from "express"
import http from "http"
import fs from "fs"
import path from "path"
import { wssWeb, wssOc } from "./websocket.js"
import { loggerServer as logger } from "./logger.js"
import { Config } from "./interface.js"
import { registerOcHttpRoutes } from "./ocHttp.js"
import { registerWorldHttpRoutes } from "./worldHttp.js"
import { registerUpdateHttpRoutes } from "./updateHttp.js"

function resolveFrontendDist(config: Config): string | null {
    const candidates = [
        config.frontend_dist_path ? path.resolve(process.cwd(), config.frontend_dist_path) : null,
        path.resolve(process.cwd(), "../frontend/dist"),
        path.resolve(process.cwd(), "public")
    ].filter((p): p is string => Boolean(p))

    for (const dir of candidates) {
        if (fs.existsSync(path.join(dir, "index.html"))) {
            return dir
        }
    }
    return null
}

let Server = {
    init(config: Config) {

        const app = express()
        const server = http.createServer(app)

        app.set("trust proxy", true)
        app.use(express.json({ limit: '50mb' }))

        server.on("upgrade", (request, socket, head) => {
            if (request.url === "/ws/web") {
                wssWeb.handleUpgrade(request, socket, head, (ws) => {
                    wssWeb.emit("connection", ws, request)
                })
            } else if (request.url === "/ws/oc") {
                wssOc.handleUpgrade(request, socket, head, (ws) => {
                    wssOc.emit("connection", ws, request)
                })
            } else {
                socket.destroy()
            }
        })

        // Health check endpoint for reverse proxies / container orchestrators
        app.get("/api/health", (_req, res) => {
            res.json({ ok: true, port: config.port, uptime: process.uptime() })
        })

        // Register single-port OC HTTP/HTTPS transport & installer routes
        registerOcHttpRoutes(app, config)

        // Register single-port 3D World Live Sync routes (Companion Mod -> ONi -> Web Three.js)
        registerWorldHttpRoutes(app, config)

        // Register self-update check & one-click safe upgrade routes
        registerUpdateHttpRoutes(app, config)

        // Single-port frontend SPA static hosting
        const frontendDist = resolveFrontendDist(config)
        if (frontendDist) {
            logger.info(`Serving frontend static assets from: ${frontendDist}`)
            app.use(express.static(frontendDist))
            app.get(/^(?!\/api\/|\/ws\/).*/, (_req, res) => {
                res.sendFile(path.join(frontendDist, "index.html"))
            })
        } else {
            logger.warn("Frontend dist directory not found. Run `npm run build` in frontend/ to enable single-port UI hosting.")
            app.get("/", (_req, res) => {
                res.status(503).send("ONi backend is running, but frontend/dist is not built yet.")
            })
        }

        server.listen(config.port, () => {
            logger.info(`ONi server started on port ${config.port}.`)
        })

    }
}

export default Server
