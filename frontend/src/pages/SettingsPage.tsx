import { useCallback, useEffect, useRef, useState } from "react"
import { snackbar } from "mdui"
import { useAuthStore } from "../stores/useAuthStore"

interface CommitInfo {
  sha: string
  shortSha: string
  date: string
  message: string
}

interface UpdateCheckResult {
  branch: string
  current: CommitInfo
  remote: CommitInfo
  hasUpdate: boolean
  behindCount: number
  changelog: Array<{ sha: string; date: string; message: string }>
  updating: boolean
}

interface UpdateStatusResult {
  state: "idle" | "running" | "restarting" | "done" | "error"
  step: string
  logs: string[]
  error?: string
  targetSha?: string
}

function resolveHttpBase(endpoint: string): string {
  const raw = endpoint.trim().replace(/\/+$/, "")
  if (!raw) return window.location.origin
  if (raw.startsWith("http://") || raw.startsWith("https://")) return raw
  if (raw.startsWith("wss://")) return "https://" + raw.slice(6)
  if (raw.startsWith("ws://")) return "http://" + raw.slice(5)
  const proto = window.location.protocol === "https:" ? "https://" : "http://"
  return proto + raw
}

export default function SettingsPage() {
  const endpoint = useAuthStore((s) => s.endpoint)
  const token = useAuthStore((s) => s.token)
  const setToken = useAuthStore((s) => s.setToken)

  const [checking, setChecking] = useState(false)
  const [checkInfo, setCheckInfo] = useState<UpdateCheckResult | null>(null)
  const [checkError, setCheckError] = useState<string>("")
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusResult | null>(null)
  const [reconnecting, setReconnecting] = useState(false)
  const [forceRebuild, setForceRebuild] = useState(false)

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  useEffect(() => stopPolling, [stopPolling])

  const handleCheckUpdate = useCallback(async () => {
    if (!token) return
    setChecking(true)
    setCheckError("")
    try {
      const base = resolveHttpBase(endpoint)
      const res = await fetch(`${base}/api/system/update/check`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`)
      }
      setCheckInfo(json)
      if (json.hasUpdate) {
        snackbar({ message: `发现新版本：落后 ${json.behindCount} 个提交`, autoCloseDelay: 3000 })
      } else {
        snackbar({ message: "当前已是最新版本", autoCloseDelay: 2000 })
      }
    } catch (err: any) {
      setCheckError(err?.message || String(err))
    } finally {
      setChecking(false)
    }
  }, [endpoint, token])

  useEffect(() => {
    if (token) {
      void handleCheckUpdate()
    }
  }, [token, handleCheckUpdate])

  const waitForRestartAndReload = useCallback(() => {
    setReconnecting(true)
    const base = resolveHttpBase(endpoint)
    let attempts = 0
    stopPolling()
    pollTimerRef.current = setInterval(async () => {
      attempts++
      try {
        const res = await fetch(`${base}/api/health`, { cache: "no-store" })
        if (res.ok) {
          const h = await res.json()
          // Wait until fresh process uptime is small or enough attempts passed
          if (h.ok && (h.uptime < 30 || attempts >= 6)) {
            stopPolling()
            snackbar({ message: "新版本已启动，即将刷新页面...", autoCloseDelay: 2000 })
            setTimeout(() => window.location.reload(), 800)
          }
        }
      } catch {
        // Expected briefly while systemd restarts node process
      }
      if (attempts > 45) {
        stopPolling()
        setReconnecting(false)
        snackbar({ message: "重连超时，请手动刷新页面检查服务状态", autoCloseDelay: 5000 })
      }
    }, 1500)
  }, [endpoint, stopPolling])

  const startStatusPolling = useCallback(() => {
    stopPolling()
    const base = resolveHttpBase(endpoint)
    pollTimerRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${base}/api/system/update/status`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) return
        const json = await res.json()
        if (json.ok && json.status) {
          setUpdateStatus(json.status)
          if (json.status.state === "restarting") {
            waitForRestartAndReload()
          } else if (json.status.state === "error" || json.status.state === "done") {
            stopPolling()
          }
        }
      } catch {
        // Server likely already restarting
        waitForRestartAndReload()
      }
    }, 1000)
  }, [endpoint, token, stopPolling, waitForRestartAndReload])

  const handleApplyUpdate = async () => {
    if (!token) return
    try {
      const base = resolveHttpBase(endpoint)
      const res = await fetch(`${base}/api/system/update/apply`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          forceRebuild,
          keepRuntimeData: true,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`)
      }
      setUpdateStatus(json.status)
      snackbar({ message: "已触发一键安全更新，正在后台同步与构建...", autoCloseDelay: 3000 })
      startStatusPolling()
    } catch (err: any) {
      snackbar({ message: `启动更新失败: ${err?.message || err}`, autoCloseDelay: 4000 })
    }
  }

  const handleLogout = () => {
    setToken("")
    location.reload()
  }

  const isUpdating = updateStatus?.state === "running" || updateStatus?.state === "restarting" || reconnecting

  return (
    <div id="setting__content" className="panel-content h-full">
      <div className="flex h-full gap-4">
        <div id="setting__navi" className="w-40 h-full hidden sm:block">
          <mdui-menu className="mt-0 rounded-xl">
            <mdui-menu-item icon="system_update" rounded active>
              系统更新
            </mdui-menu-item>
            <mdui-menu-item icon="account_circle" rounded>
              账户
            </mdui-menu-item>
          </mdui-menu>
        </div>

        <div className="flex-1 flex flex-col gap-4 overflow-y-auto pb-6">
          {/* System Self-Update Card */}
          <mdui-card variant="filled" className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="m-0 text-base font-bold">服务器版本与一键更新</h3>
                <p className="text-xs opacity-70 mt-1 mb-0">
                  自动保留服务器的 config.yml、登录/Bot 令牌及运行期数据，拉取最新代码并构建后由 systemd 平滑重启。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <mdui-button
                  variant="tonal"
                  disabled={checking || isUpdating}
                  onClick={handleCheckUpdate}
                >
                  {checking ? "检查中..." : "检查更新"}
                </mdui-button>
                <mdui-button
                  variant="filled"
                  disabled={isUpdating || (!checkInfo?.hasUpdate && !forceRebuild)}
                  onClick={handleApplyUpdate}
                >
                  {reconnecting
                    ? "等待新版本重启..."
                    : isUpdating
                    ? "更新中..."
                    : "一键更新"}
                </mdui-button>
              </div>
            </div>

            {checkError && (
              <div className="rounded-xl bg-red-500/15 border border-red-500/40 text-red-400 px-3 py-2 text-xs mb-3">
                检查更新失败：{checkError}
              </div>
            )}

            {checkInfo && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs mb-3">
                <div className="rounded-xl bg-black/10 dark:bg-white/5 p-3">
                  <div className="opacity-60 mb-1">当前部署版本 ({checkInfo.branch})</div>
                  <div className="font-mono font-bold text-sm">{checkInfo.current.shortSha}</div>
                  <div className="mt-1 truncate" title={checkInfo.current.message}>
                    {checkInfo.current.message}
                  </div>
                  <div className="opacity-50 mt-0.5">
                    {checkInfo.current.date ? new Date(checkInfo.current.date).toLocaleString() : ""}
                  </div>
                </div>

                <div className="rounded-xl bg-black/10 dark:bg-white/5 p-3">
                  <div className="flex items-center justify-between mb-1">
                    <span className="opacity-60">远程最新版本 (origin/{checkInfo.branch})</span>
                    {checkInfo.hasUpdate ? (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 font-semibold">
                        有新版本 (+{checkInfo.behindCount})
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-semibold">
                        已是最新
                      </span>
                    )}
                  </div>
                  <div className="font-mono font-bold text-sm">{checkInfo.remote.shortSha}</div>
                  <div className="mt-1 truncate" title={checkInfo.remote.message}>
                    {checkInfo.remote.message}
                  </div>
                  <div className="opacity-50 mt-0.5">
                    {checkInfo.remote.date ? new Date(checkInfo.remote.date).toLocaleString() : ""}
                  </div>
                </div>
              </div>
            )}

            <label className="inline-flex items-center gap-2 text-xs opacity-80 cursor-pointer mb-2">
              <input
                type="checkbox"
                checked={forceRebuild}
                disabled={isUpdating}
                onChange={(e) => setForceRebuild(e.target.checked)}
              />
              即使当前已是最新版本也允许强制重新构建并重启
            </label>

            {checkInfo && checkInfo.changelog.length > 0 && (
              <div className="mt-3">
                <div className="text-xs font-semibold opacity-75 mb-1.5">待更新提交日志</div>
                <div className="rounded-xl bg-black/10 dark:bg-white/5 p-2.5 text-xs font-mono flex flex-col gap-1 max-h-40 overflow-y-auto">
                  {checkInfo.changelog.map((c) => (
                    <div key={c.sha} className="flex gap-2">
                      <span className="text-sky-400 shrink-0">{c.sha}</span>
                      <span className="truncate">{c.message}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {updateStatus && updateStatus.state !== "idle" && (
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-semibold">
                    更新状态：{updateStatus.step || updateStatus.state}
                  </span>
                  <span className="font-mono opacity-70">{updateStatus.state}</span>
                </div>
                {updateStatus.error && (
                  <div className="rounded-xl bg-red-500/15 border border-red-500/40 text-red-400 px-3 py-2 text-xs mb-2">
                    {updateStatus.error}
                  </div>
                )}
                <div className="rounded-xl bg-slate-950 text-slate-200 p-3 text-xs font-mono max-h-56 overflow-y-auto flex flex-col gap-0.5">
                  {updateStatus.logs.map((line, i) => (
                    <div key={i} className="whitespace-pre-wrap break-all">
                      {line}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </mdui-card>

          {/* Account Card */}
          <mdui-card variant="filled" className="card p-5">
            <h3 className="mt-0 mb-3 text-base font-bold">账户操作</h3>
            <mdui-button variant="filled" onClick={handleLogout}>
              退出登录
            </mdui-button>
          </mdui-card>
        </div>
      </div>
    </div>
  )
}
