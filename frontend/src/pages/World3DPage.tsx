import { useEffect, useMemo, useRef, useState } from "react"
import { snackbar } from "mdui"
import { useAuthStore } from "../stores/useAuthStore"
import { useWorldStore, type CameraMode } from "../stores/useWorldStore"
import { World3DEngine } from "../lib/world3d/World3DEngine"

function resolveHttpBase(endpoint: string): string {
  const raw = endpoint.trim().replace(/\/+$/, "")
  if (!raw) return window.location.origin
  if (raw.startsWith("http://") || raw.startsWith("https://")) return raw
  if (raw.startsWith("wss://")) return "https://" + raw.slice(6)
  if (raw.startsWith("ws://")) return "http://" + raw.slice(5)
  const proto = window.location.protocol === "https:" ? "https://" : "http://"
  return proto + raw
}

function formatBigEu(val?: string): string {
  if (!val) return "0"
  const n = Number(val)
  if (!Number.isFinite(n)) return val
  if (n >= 1e12) return (n / 1e12).toFixed(2) + " T"
  if (n >= 1e9) return (n / 1e9).toFixed(2) + " G"
  if (n >= 1e6) return (n / 1e6).toFixed(2) + " M"
  if (n >= 1e3) return (n / 1e3).toFixed(1) + " K"
  return String(Math.floor(n))
}

export default function World3DPage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<World3DEngine | null>(null)

  const endpoint = useAuthStore((s) => s.endpoint)
  const token = useAuthStore((s) => s.token)

  const dimensions = useWorldStore((s) => s.dimensions)
  const subChunks = useWorldStore((s) => s.subChunks)
  const machines = useWorldStore((s) => s.machines)
  const players = useWorldStore((s) => s.players)
  const tps = useWorldStore((s) => s.tps)
  const updatedAt = useWorldStore((s) => s.updatedAt)
  const revision = useWorldStore((s) => s.revision)
  const selectedDim = useWorldStore((s) => s.selectedDim)
  const selectedMachineId = useWorldStore((s) => s.selectedMachineId)
  const followPlayerName = useWorldStore((s) => s.followPlayerName)
  const cameraMode = useWorldStore((s) => s.cameraMode)

  const setSelectedDim = useWorldStore((s) => s.setSelectedDim)
  const setSelectedMachineId = useWorldStore((s) => s.setSelectedMachineId)
  const setFollowPlayerName = useWorldStore((s) => s.setFollowPlayerName)
  const setCameraMode = useWorldStore((s) => s.setCameraMode)
  const setSnapshot = useWorldStore((s) => s.setSnapshot)

  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [machineFilter, setMachineFilter] = useState<"all" | "active" | "error">("all")
  const [demoLoading, setDemoLoading] = useState(false)

  // Mount Three.js engine once
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const engine = new World3DEngine(el, {
      onSelectMachine: (id) => {
        useWorldStore.getState().setSelectedMachineId(id)
      },
    })
    engineRef.current = engine
    return () => {
      engine.dispose()
      engineRef.current = null
    }
  }, [])

  // Sync store data into Three.js scene
  useEffect(() => {
    engineRef.current?.syncState(selectedDim, subChunks, machines, players)
  }, [selectedDim, revision, subChunks, machines, players])

  useEffect(() => {
    engineRef.current?.setCameraMode(cameraMode)
  }, [cameraMode])

  useEffect(() => {
    engineRef.current?.setSelectedMachine(selectedMachineId)
  }, [selectedMachineId])

  useEffect(() => {
    engineRef.current?.setFollowPlayer(followPlayerName)
  }, [followPlayerName])

  const dimChunkCount = useMemo(
    () => Object.values(subChunks).filter((c) => c.dim === selectedDim).length,
    [subChunks, selectedDim]
  )

  const dimMachines = useMemo(() => {
    const list = Object.values(machines).filter((m) => m.dim === selectedDim)
    if (machineFilter === "active") return list.filter((m) => m.active && !m.hasError)
    if (machineFilter === "error") return list.filter((m) => m.hasError)
    return list
  }, [machines, selectedDim, machineFilter])

  const dimPlayers = useMemo(
    () => Object.values(players).filter((p) => p.dim === selectedDim),
    [players, selectedDim]
  )

  const sortedDimensions = useMemo(() => {
    const chunkCounts = new Map<number, number>()
    const machineCounts = new Map<number, number>()
    const playerCounts = new Map<number, number>()
    for (const sc of Object.values(subChunks)) {
      chunkCounts.set(sc.dim, (chunkCounts.get(sc.dim) ?? 0) + 1)
    }
    for (const m of Object.values(machines)) {
      machineCounts.set(m.dim, (machineCounts.get(m.dim) ?? 0) + 1)
    }
    for (const p of Object.values(players)) {
      playerCounts.set(p.dim, (playerCounts.get(p.dim) ?? 0) + 1)
    }
    return [...dimensions]
      .map((d) => ({
        ...d,
        chunks: chunkCounts.get(d.dim) ?? 0,
        machines: machineCounts.get(d.dim) ?? 0,
        players: playerCounts.get(d.dim) ?? 0,
      }))
      .sort((a, b) => {
        const scoreA = a.players * 1000 + a.chunks * 10 + a.machines
        const scoreB = b.players * 1000 + b.chunks * 10 + b.machines
        if (scoreB !== scoreA) return scoreB - scoreA
        return a.dim - b.dim
      })
  }, [dimensions, subChunks, machines, players])

  // Auto-switch to an active dimension if current dimension has zero data while another has synced chunks/players
  useEffect(() => {
    if (dimChunkCount === 0 && dimPlayers.length === 0 && sortedDimensions.length > 0) {
      const top = sortedDimensions[0]
      if (top.dim !== selectedDim && (top.chunks > 0 || top.players > 0)) {
        setSelectedDim(top.dim)
      }
    }
  }, [dimChunkCount, dimPlayers.length, sortedDimensions, selectedDim, setSelectedDim])

  const selectedMachine = selectedMachineId ? machines[selectedMachineId] ?? null : null

  const handleCameraSwitch = (mode: CameraMode) => {
    setCameraMode(mode)
    if (mode === "fly") {
      setFollowPlayerName(null)
    }
  }

  const handleLoadDemo = async () => {
    if (!token) {
      snackbar({ message: "请先登录 ONi 后再加载示范场景", autoCloseDelay: 3000 })
      return
    }
    setDemoLoading(true)
    try {
      const base = resolveHttpBase(endpoint)
      const res = await fetch(`${base}/api/world/demo`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "start" }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`)
      }
      if (json.snapshot) {
        setSnapshot(json.snapshot)
      }
      setTimeout(() => engineRef.current?.recenterOnWorld(), 60)
      snackbar({ message: "已加载 GTNH 示范工厂（动态模拟运行中）", autoCloseDelay: 2500 })
    } catch (err: any) {
      snackbar({ message: `加载示范场景失败: ${err?.message || err}`, autoCloseDelay: 4000 })
    } finally {
      setDemoLoading(false)
    }
  }

  const isEmpty = dimChunkCount === 0 && dimMachines.length === 0 && dimPlayers.length === 0

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-950 select-none">
      {/* Three.js WebGL Viewport */}
      <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Top HUD Bar */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-10">
        {/* Left Telemetry Badges */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl bg-slate-900/80 backdrop-blur-md border border-slate-700/70 px-3 py-1.5 text-xs text-slate-100 shadow-lg">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition cursor-pointer"
            title="切换侧边面板"
          >
            {sidebarOpen ? "◀ 隐藏列表" : "▶ 展开列表"}
          </button>

          {sortedDimensions.length > 0 && (
            <select
              value={selectedDim}
              onChange={(e) => setSelectedDim(Number(e.target.value))}
              className="rounded-lg bg-slate-800 border border-slate-700 px-2 py-1 text-slate-100 outline-none max-w-56"
            >
              {sortedDimensions.map((d) => {
                const activeMark = d.chunks > 0 || d.players > 0 ? "★ " : ""
                const stats = d.chunks > 0 || d.players > 0 ? ` [${d.chunks}块/${d.players}人]` : ""
                return (
                  <option key={d.dim} value={d.dim}>
                    {activeMark}{d.name} (DIM {d.dim}){stats}
                  </option>
                )
              })}
            </select>
          )}

          <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 font-mono">
            TPS {tps.toFixed(1)}
          </span>
          <span className="text-slate-300">子区块: <b className="text-white">{dimChunkCount}</b></span>
          <span className="text-slate-300">机器: <b className="text-white">{Object.values(machines).filter((m) => m.dim === selectedDim).length}</b></span>
          <span className="text-slate-300">玩家: <b className="text-sky-300">{dimPlayers.length}</b></span>
          {updatedAt > 0 && (
            <span className="text-slate-400 hidden sm:inline">
              同步于 {new Date(updatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        {/* Right Camera & Action Controls */}
        <div className="pointer-events-auto flex items-center gap-1.5 rounded-2xl bg-slate-900/80 backdrop-blur-md border border-slate-700/70 px-2.5 py-1.5 text-xs shadow-lg">
          <button
            type="button"
            onClick={() => handleCameraSwitch("orbit")}
            className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
              cameraMode === "orbit"
                ? "bg-sky-500 text-slate-950 font-semibold"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            轨道视角
          </button>
          <button
            type="button"
            onClick={() => handleCameraSwitch("fly")}
            className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
              cameraMode === "fly"
                ? "bg-sky-500 text-slate-950 font-semibold"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            自由漫游 (WASD)
          </button>
          <button
            type="button"
            onClick={() => {
              setFollowPlayerName(null)
              engineRef.current?.recenterOnWorld()
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition cursor-pointer"
          >
            回中心
          </button>
          <button
            type="button"
            disabled={demoLoading}
            onClick={handleLoadDemo}
            className="px-2.5 py-1 rounded-lg bg-indigo-500/85 hover:bg-indigo-400 text-white font-medium transition cursor-pointer disabled:opacity-50"
          >
            {demoLoading ? "加载中..." : "示范工厂"}
          </button>
        </div>
      </div>

      {/* Left Collapsible Entity & Machine Sidebar */}
      {sidebarOpen && (
        <div className="absolute top-16 left-3 bottom-12 w-64 rounded-2xl bg-slate-900/82 backdrop-blur-md border border-slate-700/70 text-slate-100 flex flex-col overflow-hidden z-10 shadow-xl">
          {/* Players Section */}
          <div className="p-3 border-b border-slate-800">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              在线玩家 ({dimPlayers.length})
            </div>
            {dimPlayers.length === 0 ? (
              <div className="text-xs text-slate-500">当前维度无在线玩家</div>
            ) : (
              <div className="flex flex-col gap-1.5 max-h-32 overflow-y-auto">
                {dimPlayers.map((p) => {
                  const following = followPlayerName === p.name
                  return (
                    <div
                      key={p.name}
                      className="flex items-center justify-between rounded-xl bg-slate-800/80 px-2.5 py-1.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCameraMode("orbit")
                          engineRef.current?.focusPoint(p.x, p.y + 1, p.z, 10)
                        }}
                        className="text-left truncate hover:text-sky-300 transition cursor-pointer"
                      >
                        <div className="font-medium text-slate-100">{p.name}</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {p.x.toFixed(0)}, {p.y.toFixed(0)}, {p.z.toFixed(0)}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCameraMode("orbit")
                          setFollowPlayerName(following ? null : p.name)
                        }}
                        className={`px-2 py-0.5 rounded-md text-[11px] cursor-pointer transition ${
                          following
                            ? "bg-sky-500 text-slate-950 font-semibold"
                            : "bg-slate-700 text-slate-200 hover:bg-slate-600"
                        }`}
                      >
                        {following ? "取消跟随" : "跟随"}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Machines Section */}
          <div className="p-3 flex-1 flex flex-col min-h-0">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                机器与多方块
              </span>
              <div className="flex gap-1 text-[11px]">
                {(["all", "active", "error"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setMachineFilter(f)}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      machineFilter === f
                        ? "bg-slate-700 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {f === "all" ? "全部" : f === "active" ? "运行" : "故障"}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
              {dimMachines.length === 0 ? (
                <div className="text-xs text-slate-500">暂无匹配机器</div>
              ) : (
                dimMachines.map((m) => {
                  const selected = m.id === selectedMachineId
                  const dotClass = m.hasError
                    ? "bg-red-500"
                    : m.active
                    ? "bg-emerald-400"
                    : "bg-amber-400"
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setSelectedMachineId(m.id)
                        setFollowPlayerName(null)
                        engineRef.current?.focusPoint(m.x, m.y, m.z, 11)
                      }}
                      className={`text-left rounded-xl px-2.5 py-2 text-xs transition cursor-pointer border ${
                        selected
                          ? "bg-sky-500/20 border-sky-400/60"
                          : "bg-slate-800/75 border-transparent hover:bg-slate-800"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                        <span className="font-medium text-slate-100 truncate">{m.name}</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400 font-mono">
                        <span>{m.x}, {m.y}, {m.z}</span>
                        {m.maxProgress && m.maxProgress > 0 ? (
                          <span className="text-emerald-300">
                            {Math.round(((m.progress ?? 0) / m.maxProgress) * 100)}%
                          </span>
                        ) : null}
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Right Machine Live Inspector Drawer */}
      {selectedMachine && (
        <div className="absolute top-16 right-3 w-80 max-h-[calc(100%-6rem)] overflow-y-auto rounded-2xl bg-slate-900/88 backdrop-blur-md border border-slate-700/80 p-4 text-slate-100 shadow-2xl z-10">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-white leading-snug">
                {selectedMachine.name}
              </div>
              <div className="text-xs text-slate-400 font-mono mt-0.5">
                DIM {selectedMachine.dim} · ({selectedMachine.x}, {selectedMachine.y}, {selectedMachine.z})
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedMachineId(null)}
              className="text-slate-400 hover:text-white px-1.5 py-0.5 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              ✕
            </button>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
            <span
              className={`px-2 py-0.5 rounded-full font-medium ${
                selectedMachine.hasError
                  ? "bg-red-500/20 text-red-300 border border-red-500/40"
                  : selectedMachine.active
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  : "bg-amber-500/20 text-amber-300 border border-amber-500/40"
              }`}
            >
              {selectedMachine.hasError ? "异常 / 需维护" : selectedMachine.active ? "运行中" : "待机"}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
              {selectedMachine.kind}
            </span>
            {typeof selectedMachine.maintenanceProblems === "number" && selectedMachine.maintenanceProblems > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-red-500/25 text-red-200">
                维护故障 ×{selectedMachine.maintenanceProblems}
              </span>
            )}
          </div>

          {/* Work Progress */}
          {selectedMachine.maxProgress !== undefined && selectedMachine.maxProgress > 0 && (
            <div className="mt-4">
              <div className="flex justify-between text-xs text-slate-300 mb-1">
                <span>加工进度</span>
                <span className="font-mono">
                  {selectedMachine.progress ?? 0} / {selectedMachine.maxProgress} ticks (
                  {Math.round(((selectedMachine.progress ?? 0) / selectedMachine.maxProgress) * 100)}%)
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-400 transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.round(((selectedMachine.progress ?? 0) / selectedMachine.maxProgress) * 100))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Stored EU */}
          {selectedMachine.storedEU && selectedMachine.maxEU && (
            <div className="mt-4">
              <div className="flex justify-between text-xs text-slate-300 mb-1">
                <span>能量存储</span>
                <span className="font-mono text-sky-300">
                  {formatBigEu(selectedMachine.storedEU)} / {formatBigEu(selectedMachine.maxEU)} EU
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((Number(selectedMachine.storedEU) / Math.max(1, Number(selectedMachine.maxEU))) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Scanner Info Lines */}
          {selectedMachine.info && selectedMachine.info.length > 0 && (
            <div className="mt-4">
              <div className="text-xs font-semibold text-slate-400 mb-1.5">实时诊断信息</div>
              <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-2.5 text-xs font-mono text-slate-200 flex flex-col gap-1 leading-relaxed">
                {selectedMachine.info.map((line, i) => (
                  <div key={i} className="break-words">{line}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Empty State Helper Overlay */}
      {isEmpty && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10">
          <div className="pointer-events-auto max-w-md mx-4 rounded-3xl bg-slate-900/90 backdrop-blur-md border border-slate-700/80 p-6 text-center text-slate-100 shadow-2xl">
            <div className="text-lg font-bold mb-2">等待 GTNH 2.9.3 服务端同步 3D 世界</div>
            <p className="text-xs text-slate-300 leading-relaxed mb-4">
              将纯服务端模组 <code className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">oni-world-sync</code> 放入 GTNH 面板服 <code className="px-1.5 py-0.5 rounded bg-slate-800">mods/</code> 并配置好本服务器地址，即可定时同步方块、GT 机器状态与在线玩家。
            </p>
            <button
              type="button"
              disabled={demoLoading}
              onClick={handleLoadDemo}
              className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-sm font-medium transition cursor-pointer disabled:opacity-50"
            >
              {demoLoading ? "正在生成示范基地..." : "加载 GTNH 示范工厂预览 3D 效果"}
            </button>
          </div>
        </div>
      )}

      {/* Bottom Controls Hint */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/75 backdrop-blur-md border border-slate-700/60 px-4 py-1 text-[11px] text-slate-300 z-10">
        {cameraMode === "orbit"
          ? "左键旋转 · 右键平移 · 滚轮缩放 · 点击发光机器查看实时状态"
          : "按住鼠标拖拽环顾 · WASD 移动 · Space/Shift 升降 · 滚轮调移速 · 点击机器查看状态"}
      </div>
    </div>
  )
}
