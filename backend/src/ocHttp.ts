import express from "express"
import fs from "fs"
import path from "path"
import crypto from "crypto"
import { allMessageType, botModel } from "@oni/interface"
import Global from "./global/index.js"
import handler from "./handler.js"
import { Config, OcTransportSession } from "./interface.js"
import { loggerServer as logger } from "./logger.js"

interface PollWaiter {
    res: express.Response
    timer: NodeJS.Timeout
}

interface HttpBotState {
    botUuid: string
    lastSeen: number
    queue: allMessageType.ServerToOc[]
    waiters: PollWaiter[]
}

// Consider an HTTP-polling OC bot online if seen within the last 90 seconds
const BOT_ACTIVE_TTL_MS = 90_000
const MAX_QUEUE_SIZE = 256

const botStates = new Map<string, HttpBotState>()

function getOrCreateState(botUuid: string): HttpBotState {
    let state = botStates.get(botUuid)
    if (!state) {
        state = {
            botUuid,
            lastSeen: 0,
            queue: [],
            waiters: []
        }
        botStates.set(botUuid, state)
    }
    return state
}

function flushWaiters(state: HttpBotState) {
    if (state.queue.length === 0 || state.waiters.length === 0) return
    const waiter = state.waiters.shift()!
    clearTimeout(waiter.timer)
    const commands = state.queue.splice(0, state.queue.length)
    if (!waiter.res.headersSent) {
        waiter.res.json({ ok: true, commands, serverTime: Date.now() })
    }
}

export function ocHttpSendByBotUuid(botUuid: string, message: allMessageType.ServerToOc): boolean {
    const state = botStates.get(botUuid)
    if (!state) return false
    const isAlive = state.waiters.length > 0 || (Date.now() - state.lastSeen) < BOT_ACTIVE_TTL_MS
    if (!isAlive) return false

    if (state.queue.length >= MAX_QUEUE_SIZE) {
        state.queue.shift()
    }
    state.queue.push(message)
    flushWaiters(state)
    return true
}

export function ocHttpBroadcast(message: allMessageType.ServerToOc): void {
    const now = Date.now()
    for (const state of botStates.values()) {
        if (state.waiters.length > 0 || (now - state.lastSeen) < BOT_ACTIVE_TTL_MS) {
            if (state.queue.length >= MAX_QUEUE_SIZE) {
                state.queue.shift()
            }
            state.queue.push(message)
            flushWaiters(state)
        }
    }
}

export function ocHttpGetOnlineBotUuids(): string[] {
    const now = Date.now()
    const result: string[] = []
    for (const [uuid, state] of botStates.entries()) {
        if (state.waiters.length > 0 || (now - state.lastSeen) < BOT_ACTIVE_TTL_MS) {
            result.push(uuid)
        }
    }
    return result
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

function authenticateBot(req: express.Request): botModel.Bot | null {
    const token = extractToken(req)
    if (!token) return null
    return Global.bot.list.find(bot => bot.token === token) || null
}

function createVirtualSession(bot: botModel.Bot, responses: unknown[]): OcTransportSession {
    return {
        sessionId: crypto.randomUUID(),
        authenticated: true,
        bot,
        send(payload: string) {
            try {
                responses.push(JSON.parse(payload))
            } catch {
                responses.push(payload)
            }
        }
    }
}

function resolveOcDir(): string {
    const candidates = [
        path.resolve(process.cwd(), "../oc"),
        path.resolve(process.cwd(), "oc")
    ]
    for (const dir of candidates) {
        if (fs.existsSync(dir)) return dir
    }
    return candidates[0]
}

function listLuaFilesRecursive(baseDir: string, relDir = ""): string[] {
    const fullDir = path.join(baseDir, relDir)
    if (!fs.existsSync(fullDir)) return []
    const entries = fs.readdirSync(fullDir, { withFileTypes: true })
    const out: string[] = []
    for (const entry of entries) {
        const nextRel = relDir ? `${relDir}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
            out.push(...listLuaFilesRecursive(baseDir, nextRel))
        } else if (entry.isFile() && entry.name.endsWith(".lua")) {
            out.push(nextRel)
        }
    }
    return out
}

export function registerOcHttpRoutes(app: express.Express, config: Config): void {
    const defaultPollTimeout = Math.max(1000, Math.min(config.oc_poll_timeout_ms ?? 25000, 55000))

    // 1. Handshake / Hello
    app.post("/api/oc/hello", (req, res) => {
        const bot = authenticateBot(req)
        if (!bot) {
            res.status(401).json({ ok: false, error: "Invalid bot token" })
            return
        }
        const state = getOrCreateState(bot.uuid)
        state.lastSeen = Date.now()
        // Clear stale queued commands on fresh reconnect; tasks are returned directly in hello response
        state.queue = []
        logger.info(`OC HTTP bot connected: ${bot.name} (${bot.uuid})`)
        res.json({
            ok: true,
            bot,
            tasks: bot.tasks,
            pollTimeoutMs: defaultPollTimeout,
            serverTime: Date.now()
        })
    })

    // 2. Push single or batched OC messages
    app.post("/api/oc/push", (req, res) => {
        const bot = authenticateBot(req)
        if (!bot) {
            res.status(401).json({ ok: false, error: "Invalid bot token" })
            return
        }
        const state = getOrCreateState(bot.uuid)
        state.lastSeen = Date.now()

        let messages: unknown[] = []
        if (Array.isArray(req.body)) {
            messages = req.body
        } else if (req.body && Array.isArray(req.body.messages)) {
            messages = req.body.messages
        } else if (req.body && req.body.data && req.body.data.type) {
            messages = [req.body.data]
        } else if (req.body && req.body.type) {
            messages = [req.body]
        } else {
            res.status(400).json({ ok: false, error: "Expected message object or messages array" })
            return
        }

        const responses: unknown[] = []
        const session = createVirtualSession(bot, responses)
        for (const msg of messages) {
            handler.ocMessage(JSON.stringify(msg), session)
        }

        res.json({
            ok: true,
            processed: messages.length,
            responses,
            serverTime: Date.now()
        })
    })

    // 3. Long-poll for server-to-OC commands (tasks, single-shot orders, redstone controls)
    app.get("/api/oc/poll", (req, res) => {
        const bot = authenticateBot(req)
        if (!bot) {
            res.status(401).json({ ok: false, error: "Invalid bot token" })
            return
        }
        const state = getOrCreateState(bot.uuid)
        state.lastSeen = Date.now()

        // If commands are already queued, reply immediately
        if (state.queue.length > 0) {
            const commands = state.queue.splice(0, state.queue.length)
            res.json({ ok: true, commands, serverTime: Date.now() })
            return
        }

        const requestedSec = Number(req.query.timeout)
        const timeoutMs = Number.isFinite(requestedSec)
            ? Math.max(0, Math.min(requestedSec * 1000, 55000))
            : defaultPollTimeout

        if (timeoutMs === 0) {
            res.json({ ok: true, commands: [], serverTime: Date.now() })
            return
        }

        // Release any previous stuck waiter for the same bot
        while (state.waiters.length > 0) {
            const old = state.waiters.shift()!
            clearTimeout(old.timer)
            if (!old.res.headersSent) {
                old.res.json({ ok: true, commands: [], superseded: true, serverTime: Date.now() })
            }
        }

        const waiter: PollWaiter = {
            res,
            timer: setTimeout(() => {
                const idx = state.waiters.indexOf(waiter)
                if (idx >= 0) state.waiters.splice(idx, 1)
                state.lastSeen = Date.now()
                if (!res.headersSent) {
                    res.json({ ok: true, commands: [], serverTime: Date.now() })
                }
            }, timeoutMs)
        }

        state.waiters.push(waiter)

        req.on("close", () => {
            const idx = state.waiters.indexOf(waiter)
            if (idx >= 0) {
                state.waiters.splice(idx, 1)
                clearTimeout(waiter.timer)
            }
        })
    })

    // 4. Legacy /api/oc/wsSend compatibility (direct handler dispatch, no loopback WS hack)
    app.post("/api/oc/wsSend", (req, res) => {
        const bot = authenticateBot(req)
        if (!bot) {
            res.status(401).json({ ok: false, error: "Invalid bot token" })
            return
        }
        if (!req.body || !req.body.data) {
            logger.error("/api/oc/wsSend received empty body")
            res.sendStatus(400)
            return
        }
        const state = getOrCreateState(bot.uuid)
        state.lastSeen = Date.now()
        const responses: unknown[] = []
        const session = createVirtualSession(bot, responses)
        handler.ocMessage(JSON.stringify(req.body.data), session)
        res.status(200).json({ ok: true, responses })
    })

    // 5. OC client self-hosted file distribution & one-line installer
    app.get("/api/oc/manifest", (_req, res) => {
        const ocDir = resolveOcDir()
        const files = listLuaFilesRecursive(ocDir).filter(f => f !== "config.lua")
        res.json({ ok: true, files })
    })

    app.get(/^\/api\/oc\/files\/(.+)$/, (req, res) => {
        const ocDir = resolveOcDir()
        const relPath = (req.params as Record<string, string>)[0] || ""
        const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "")
        const target = path.resolve(ocDir, normalized)
        if (!target.startsWith(path.resolve(ocDir)) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
            res.status(404).send("File not found")
            return
        }
        res.type("text/plain; charset=utf-8").send(fs.readFileSync(target, "utf8"))
    })

    app.get("/api/oc/installer", (req, res) => {
        const proto = req.protocol || "http"
        const host = req.get("host") || `localhost:${config.port}`
        const baseUrl = `${proto}://${host}`
        const ocDir = resolveOcDir()
        const files = listLuaFilesRecursive(ocDir).filter(f => f !== "config.lua" && f !== "installer.lua")
        const fileListLua = files.map(f => `  "${f}"`).join(",\n")

        const script = `-- ONi GTNH 2.9.3 OpenComputers Installer
-- Usage: wget -f ${baseUrl}/api/oc/installer /tmp/oni_install.lua && /tmp/oni_install.lua [baseUrl] [token] [botUuid]
local internet = require("internet")
local filesystem = require("filesystem")
local shell = require("shell")

local args = { ... }
local baseUrl = (args[1] or "${baseUrl}"):gsub("/+$", "")
local token = args[2]
local botUuid = args[3]
local installDir = "/home/oni"

local files = {
${fileListLua}
}

local function download(url, dest)
  local dir = filesystem.path(dest)
  if dir and not filesystem.exists(dir) then
    filesystem.makeDirectory(dir)
  end
  local handle, err = internet.request(url)
  if not handle then
    error("Download failed (" .. url .. "): " .. tostring(err))
  end
  local chunks = {}
  for chunk in handle do
    chunks[#chunks + 1] = chunk
  end
  local f, ferr = io.open(dest, "wb")
  if not f then
    error("Cannot write " .. dest .. ": " .. tostring(ferr))
  end
  f:write(table.concat(chunks))
  f:close()
end

print("Installing ONi OC client into " .. installDir .. " from " .. baseUrl)
for _, rel in ipairs(files) do
  local url = baseUrl .. "/api/oc/files/" .. rel
  local dest = installDir .. "/" .. rel
  print("  -> " .. rel)
  download(url, dest)
end

local cfgPath = installDir .. "/config.lua"
if not filesystem.exists(cfgPath) or token then
  local cfg = string.format([[local config = {
  baseUrl = %q,
  token = %q,
  uuid = %q,
  pollTimeout = 25,
  aeChunkSize = 250,
  aeDeltaFlushInterval = 1.0,
  useAeEvents = true,
  debugLevel = 2,
}
return config
]], baseUrl, token or "REPLACE_WITH_BOT_TOKEN", botUuid or "REPLACE_WITH_BOT_UUID")
  local f = assert(io.open(cfgPath, "wb"))
  f:write(cfg)
  f:close()
  print("Wrote config: " .. cfgPath)
else
  print("Kept existing config: " .. cfgPath)
end

print("Install complete! Run: cd " .. installDir .. " && task_handler.lua")
`
        res.type("text/plain; charset=utf-8").send(script)
    })
}
