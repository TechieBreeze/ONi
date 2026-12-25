import express from "express"
import fs from "fs"
import path from "path"
import { execFile, spawn } from "child_process"
import { promisify } from "util"
import Global from "./global/index.js"
import { Config } from "./interface.js"
import { loggerServer as logger } from "./logger.js"

const execFileAsync = promisify(execFile)

type UpdateState = "idle" | "running" | "restarting" | "done" | "error"

interface CommitInfo {
    sha: string
    shortSha: string
    date: string
    message: string
}

interface UpdateStatus {
    state: UpdateState
    step: string
    logs: string[]
    error?: string
    startedAt?: number
    finishedAt?: number
    targetSha?: string
}

const MAX_LOGS = 200

const status: UpdateStatus = {
    state: "idle",
    step: "",
    logs: [],
}

// Runtime files that must NEVER be overwritten or lost during self-update
const ALWAYS_PROTECTED_FILES = [
    "backend/config.yml",
    "backend/data/user/user.json",
    "backend/data/bot/bot.json",
]

const RUNTIME_DATA_FILES = [
    "backend/data/ae/ae.json",
    "backend/data/common/common.json",
    "backend/data/event/event.json",
    "backend/data/redstone/redstone.json",
    "backend/data/layout/overview.json",
    "backend/data/world/atlas.png",
    "backend/data/world/atlas-map.json",
]

function resolveRepoRoot(): string {
    const parent = path.resolve(process.cwd(), "..")
    if (fs.existsSync(path.join(parent, ".git"))) return parent
    return process.cwd()
}

function extractUserToken(req: express.Request): string | null {
    const auth = req.headers.authorization
    if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
        return auth.slice(7).trim()
    }
    const headerToken = req.headers["x-oni-token"]
    if (typeof headerToken === "string" && headerToken.trim()) {
        return headerToken.trim()
    }
    return null
}

function isAuthorizedUser(req: express.Request): boolean {
    const token = extractUserToken(req)
    if (!token) return false
    return Global.user.list.some(u => u.token === token)
}

function appendLog(line: string) {
    const clean = line.replace(/\r/g, "").trimEnd()
    if (!clean) return
    const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false })
    status.logs.push(`[${ts}] ${clean}`)
    if (status.logs.length > MAX_LOGS) {
        status.logs.splice(0, status.logs.length - MAX_LOGS)
    }
}

async function git(repoRoot: string, args: string[], timeoutMs = 60_000): Promise<string> {
    const { stdout } = await execFileAsync("git", ["-c", `safe.directory=${repoRoot}`, ...args], {
        cwd: repoRoot,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
    })
    return stdout.trim()
}

function runCommandStreaming(cmd: string, args: string[], cwd: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const useCmd = process.platform === "win32" && (cmd === "npm" || cmd === "npx") ? `${cmd}.cmd` : cmd
        const child = spawn(useCmd, args, {
            cwd,
            stdio: ["ignore", "pipe", "pipe"],
            shell: process.platform === "win32",
        })

        const handleChunk = (buf: Buffer) => {
            const lines = buf.toString("utf8").split(/\r?\n/)
            for (const l of lines) {
                if (l.trim()) appendLog(l)
            }
        }
        child.stdout?.on("data", handleChunk)
        child.stderr?.on("data", handleChunk)

        child.on("error", (err) => reject(err))
        child.on("close", (code) => {
            if (code === 0) resolve()
            else reject(new Error(`Command \`${cmd} ${args.join(" ")}\` exited with code ${code}`))
        })
    })
}

async function readCommitInfo(repoRoot: string, ref: string): Promise<CommitInfo> {
    const sha = await git(repoRoot, ["rev-parse", ref])
    const line = await git(repoRoot, ["log", "-1", "--format=%h|%cI|%s", ref])
    const [shortSha, date, ...msgParts] = line.split("|")
    return {
        sha,
        shortSha: shortSha || sha.slice(0, 7),
        date: date || "",
        message: msgParts.join("|") || "",
    }
}

const DEFAULT_GITHUB_MIRRORS = [
    "https://gh-proxy.com/",
    "https://hk.gh-proxy.org/",
]

async function buildFetchCandidates(repoRoot: string, config: Config): Promise<Array<{ label: string; url: string }>> {
    const rawOrigin = await git(repoRoot, ["remote", "get-url", "origin"])
    const candidates: Array<{ label: string; url: string }> = []
    const isGitHubHttps = rawOrigin.startsWith("https://github.com/")

    if (config.git_mirror_prefix && isGitHubHttps) {
        const p = config.git_mirror_prefix.trim().replace(/\/+$/, "") + "/"
        candidates.push({ label: `mirror(${p})`, url: p + rawOrigin })
    }

    candidates.push({ label: "origin", url: rawOrigin })

    if (isGitHubHttps) {
        for (const m of DEFAULT_GITHUB_MIRRORS) {
            const url = m + rawOrigin
            if (!candidates.some(c => c.url === url)) {
                candidates.push({ label: `fallback(${m})`, url })
            }
        }
    }

    return candidates
}

let inFlightFetch: Promise<string> | null = null

async function fetchOriginWithFallback(
    repoRoot: string,
    branch: string,
    config: Config,
    timeoutPerTryMs = 15_000,
    logFn?: (line: string) => void
): Promise<string> {
    if (inFlightFetch) {
        if (logFn) logFn("等待并发 git fetch 完成...")
        return inFlightFetch
    }

    const run = (async () => {
        const candidates = await buildFetchCandidates(repoRoot, config)
        const refspec = `+refs/heads/${branch}:refs/remotes/origin/${branch}`
        let lastErr: unknown = null

        for (const c of candidates) {
            try {
                if (logFn) logFn(`尝试从 ${c.label} 拉取 ${branch}...`)
                await git(repoRoot, ["-c", "http.version=HTTP/1.1", "fetch", c.url, refspec, "--quiet"], timeoutPerTryMs)
                if (logFn) logFn(`拉取成功 (${c.label})`)
                return c.label
            } catch (err: any) {
                lastErr = err
                if (logFn) logFn(`${c.label} 拉取失败，尝试下一个源: ${err?.message || err}`)
            }
        }

        throw lastErr || new Error("All git fetch sources failed")
    })()

    inFlightFetch = run
    try {
        return await run
    } finally {
        if (inFlightFetch === run) {
            inFlightFetch = null
        }
    }
}

async function checkUpdates(config: Config) {
    const repoRoot = resolveRepoRoot()
    const branch = (await git(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"])) || "main"
    const current = await readCommitInfo(repoRoot, "HEAD")

    await fetchOriginWithFallback(repoRoot, branch, config, 12_000)

    const remoteRef = `origin/${branch}`
    const remote = await readCommitInfo(repoRoot, remoteRef)
    const behindStr = await git(repoRoot, ["rev-list", "--count", `HEAD..${remoteRef}`])
    const behindCount = Number(behindStr) || 0

    const changelog: Array<{ sha: string; date: string; message: string }> = []
    if (behindCount > 0) {
        const rawLog = await git(repoRoot, ["log", "--format=%h|%cI|%s", "-n", "15", `HEAD..${remoteRef}`])
        for (const line of rawLog.split(/\r?\n/)) {
            if (!line.trim()) continue
            const [shortSha, date, ...msgParts] = line.split("|")
            changelog.push({
                sha: shortSha,
                date,
                message: msgParts.join("|"),
            })
        }
    }

    return {
        branch,
        current,
        remote,
        hasUpdate: behindCount > 0,
        behindCount,
        changelog,
    }
}

async function executeSelfUpdate(config: Config, options: { forceRebuild?: boolean; keepRuntimeData?: boolean }) {
    const repoRoot = resolveRepoRoot()
    status.state = "running"
    status.step = "准备更新与备份运行配置"
    status.logs = []
    status.error = undefined
    status.startedAt = Date.now()
    status.finishedAt = undefined

    const filesToProtect = options.keepRuntimeData === false
        ? ALWAYS_PROTECTED_FILES
        : [...ALWAYS_PROTECTED_FILES, ...RUNTIME_DATA_FILES]

    const backups: Array<{ absPath: string; content: Buffer; mode: number }> = []

    try {
        appendLog(`开始执行安全更新 (repo=${repoRoot})`)
        for (const rel of filesToProtect) {
            const absPath = path.join(repoRoot, rel)
            if (fs.existsSync(absPath)) {
                const st = fs.statSync(absPath)
                backups.push({
                    absPath,
                    content: fs.readFileSync(absPath),
                    mode: st.mode,
                })
                appendLog(`已备份保护文件: ${rel}`)
            }
        }

        const branch = (await git(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"])) || "main"
        const remoteRef = `origin/${branch}`

        status.step = "拉取远程仓库最新提交"
        await fetchOriginWithFallback(repoRoot, branch, config, 30_000, appendLog)

        const oldSha = await git(repoRoot, ["rev-parse", "HEAD"])
        const newSha = await git(repoRoot, ["rev-parse", remoteRef])
        status.targetSha = newSha.slice(0, 7)

        let changedFiles: string[] = []
        if (oldSha !== newSha) {
            const diffOut = await git(repoRoot, ["diff", "--name-only", `${oldSha}..${newSha}`])
            changedFiles = diffOut.split(/\r?\n/).filter(Boolean)
            appendLog(`检测到 ${changedFiles.length} 个文件变更 (${oldSha.slice(0, 7)} -> ${newSha.slice(0, 7)})`)
        } else {
            appendLog(`当前已是最新提交 (${newSha.slice(0, 7)})`)
        }

        status.step = "同步工作区代码"
        await git(repoRoot, ["reset", "--hard", remoteRef])
        appendLog(`代码已同步至 ${remoteRef}`)

        // Immediately restore protected runtime files & permissions
        for (const b of backups) {
            fs.mkdirSync(path.dirname(b.absPath), { recursive: true })
            fs.writeFileSync(b.absPath, b.content)
            try {
                fs.chmodSync(b.absPath, b.mode)
            } catch {
                // chmod may be ignored on Windows
            }
        }
        appendLog(`已安全恢复 ${backups.length} 个服务器配置与数据文件`)

        const hasChange = (prefix: string) =>
            Boolean(options.forceRebuild) || changedFiles.some(f => f.startsWith(prefix))

        // 1. Rebuild @oni/interface if needed
        if (hasChange("interface/")) {
            const ifDir = path.join(repoRoot, "interface")
            if (hasChange("interface/package.json") || hasChange("interface/package-lock.json")) {
                status.step = "安装 @oni/interface 依赖"
                appendLog("执行 interface: npm install --include=dev")
                await runCommandStreaming("npm", ["install", "--include=dev"], ifDir)
            }
            status.step = "构建 @oni/interface"
            appendLog("执行 interface: npm run build")
            await runCommandStreaming("npm", ["run", "build"], ifDir)
        }

        // 2. Rebuild frontend if needed
        if (hasChange("frontend/") || hasChange("interface/")) {
            const feDir = path.join(repoRoot, "frontend")
            if (hasChange("frontend/package.json") || hasChange("frontend/package-lock.json")) {
                status.step = "安装前端依赖"
                appendLog("执行 frontend: npm install --include=dev")
                await runCommandStreaming("npm", ["install", "--include=dev"], feDir)
            }
            status.step = "构建前端 SPA"
            appendLog("执行 frontend: npm run build")
            await runCommandStreaming("npm", ["run", "build"], feDir)
        }

        // 3. Rebuild backend if needed
        if (hasChange("backend/src/") || hasChange("backend/package.json") || hasChange("interface/") || options.forceRebuild) {
            const beDir = path.join(repoRoot, "backend")
            if (hasChange("backend/package.json") || hasChange("backend/package-lock.json")) {
                status.step = "安装后端依赖"
                appendLog("执行 backend: npm install --include=dev")
                await runCommandStreaming("npm", ["install", "--include=dev"], beDir)
            }
            status.step = "构建后端服务"
            appendLog("执行 backend: npm run build")
            await runCommandStreaming("npm", ["run", "build"], beDir)
        }

        status.state = "restarting"
        status.step = "更新完成，正在重启 ONi 服务..."
        status.finishedAt = Date.now()
        appendLog("构建成功，1.5 秒后平滑退出以由 systemd/pm2 自动拉起新版本。")
        logger.info(`Self-update succeeded (${oldSha.slice(0, 7)} -> ${newSha.slice(0, 7)}). Restarting process...`)

        setTimeout(() => {
            process.exit(0)
        }, 1500)
    } catch (err: any) {
        // Ensure backups are restored even on failure
        for (const b of backups) {
            try {
                fs.mkdirSync(path.dirname(b.absPath), { recursive: true })
                fs.writeFileSync(b.absPath, b.content)
                fs.chmodSync(b.absPath, b.mode)
            } catch {
                // ignore
            }
        }
        status.state = "error"
        status.step = "更新失败"
        status.error = err?.message || String(err)
        status.finishedAt = Date.now()
        appendLog(`ERROR: ${status.error}`)
        logger.error("Self-update failed:", err)
    }
}

export function registerUpdateHttpRoutes(app: express.Express, config: Config): void {
    app.get("/api/system/update/check", async (req, res) => {
        if (!isAuthorizedUser(req)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        try {
            const info = await checkUpdates(config)
            res.json({
                ok: true,
                ...info,
                updating: status.state === "running" || status.state === "restarting",
            })
        } catch (err: any) {
            logger.error("Update check failed:", err)
            res.status(500).json({ ok: false, error: err?.message || String(err) })
        }
    })

    app.get("/api/system/update/status", (req, res) => {
        if (!isAuthorizedUser(req)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        res.json({ ok: true, status })
    })

    app.post("/api/system/update/apply", (req, res) => {
        if (!isAuthorizedUser(req)) {
            res.status(401).json({ ok: false, error: "Unauthorized" })
            return
        }
        if (status.state === "running" || status.state === "restarting") {
            res.status(409).json({ ok: false, error: "更新任务正在进行中", status })
            return
        }

        const forceRebuild = Boolean(req.body?.forceRebuild)
        const keepRuntimeData = req.body?.keepRuntimeData !== false
        void executeSelfUpdate(config, { forceRebuild, keepRuntimeData })
        res.json({ ok: true, message: "已开始后台安全更新", status })
    })
}
