import { useEffect, useMemo, useRef, useState } from "react"
import { snackbar } from "mdui"
import "mdui/components/icon.js"
import "mdui/components/button.js"
import type { worldModel } from "@oni/interface"
import { useAuthStore } from "../stores/useAuthStore"
import { useWorldStore, type CameraMode, type ShaderMode } from "../stores/useWorldStore"
import { World3DEngine } from "../lib/world3d/World3DEngine"
import type { AtlasStatusInfo } from "../lib/world3d/textureAtlas"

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

function formatHour(h: number): string {
  const hh = Math.floor(h) % 24
  const mm = Math.floor((h - Math.floor(h)) * 60)
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`
}

type SidebarTab = "machines" | "warps" | "players"

export default function World3DPage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<World3DEngine | null>(null)

  const endpoint = useAuthStore((s) => s.endpoint)
  const token = useAuthStore((s) => s.token)

  const dimensions = useWorldStore((s) => s.dimensions)
  const subChunks = useWorldStore((s) => s.subChunks)
  const machines = useWorldStore((s) => s.machines)
  const players = useWorldStore((s) => s.players)
  const entities = useWorldStore((s) => s.entities)
  const warps = useWorldStore((s) => s.warps)
  const dimChunkCounts = useWorldStore((s) => s.dimChunkCounts)
  const dimForceCounts = useWorldStore((s) => s.dimForceCounts)
  const dimMachineCounts = useWorldStore((s) => s.dimMachineCounts)
  const loadedDims = useWorldStore((s) => s.loadedDims)
  const loadingDim = useWorldStore((s) => s.loadingDim)
  const localDemoMode = useWorldStore((s) => s.localDemoMode)
  const tps = useWorldStore((s) => s.tps)
  const updatedAt = useWorldStore((s) => s.updatedAt)
  const revision = useWorldStore((s) => s.revision)
  const selectedDim = useWorldStore((s) => s.selectedDim)
  const selectedMachineId = useWorldStore((s) => s.selectedMachineId)
  const followPlayerName = useWorldStore((s) => s.followPlayerName)
  const cameraMode = useWorldStore((s) => s.cameraMode)
  const shaderMode = useWorldStore((s) => s.shaderMode)
  const timeOfDay = useWorldStore((s) => s.timeOfDay)
  const showMachineOverlays = useWorldStore((s) => s.showMachineOverlays)

  const setSelectedDim = useWorldStore((s) => s.setSelectedDim)
  const setSelectedMachineId = useWorldStore((s) => s.setSelectedMachineId)
  const setFollowPlayerName = useWorldStore((s) => s.setFollowPlayerName)
  const setCameraMode = useWorldStore((s) => s.setCameraMode)
  const setShaderMode = useWorldStore((s) => s.setShaderMode)
  const setTimeOfDay = useWorldStore((s) => s.setTimeOfDay)
  const setShowMachineOverlays = useWorldStore((s) => s.setShowMachineOverlays)
  const enterLocalDemo = useWorldStore((s) => s.enterLocalDemo)
  const exitLocalDemo = useWorldStore((s) => s.exitLocalDemo)
  const mergeDimData = useWorldStore((s) => s.mergeDimData)
  const setLoadingDim = useWorldStore((s) => s.setLoadingDim)

  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("machines")
  const [machineFilter, setMachineFilter] = useState<"all" | "active" | "error">("all")
  const [machineQuery, setMachineQuery] = useState("")
  const [warpQuery, setWarpQuery] = useState("")
  const [demoLoading, setDemoLoading] = useState(false)
  const [pointerLocked, setPointerLocked] = useState(false)
  const [flySpeed, setFlySpeed] = useState(16)
  const [camCoords, setCamCoords] = useState<[number, number, number]>([0, 64, 0])
  const [atlasStatus, setAtlasStatus] = useState<AtlasStatusInfo>({
    loaded: true,
    isRealAtlas: false,
    tileCount: 0,
    blockCount: 0,
  })

  // Mount Three.js engine once + attempt to load real GTNH texture atlas
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const engine = new World3DEngine(el, {
      onSelectMachine: (id) => {
        useWorldStore.getState().setSelectedMachineId(id)
      },
      onPointerLockChange: setPointerLocked,
      onFlySpeedChange: setFlySpeed,
      onCameraCoords: (x, y, z) => setCamCoords([x, y, z]),
      onAtlasStatus: setAtlasStatus,
    })
    engineRef.current = engine
    const state = useWorldStore.getState()
    engine.setCameraMode(state.cameraMode)
    engine.setShaderMode(state.shaderMode)
    engine.setTimeOfDay(state.timeOfDay)
    engine.setShowMachineOverlays(state.showMachineOverlays)

    void engine.loadRealAtlas(resolveHttpBase(useAuthStore.getState().endpoint))

    return () => {
      engine.dispose()
      engineRef.current = null
    }
  }, [])

  // Active viewer presence heartbeat: wakes GTNH mod from low-bandwidth standby while /world3d is open & visible
  useEffect(() => {
    if (!token) return
    const base = resolveHttpBase(endpoint)
    const viewerId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `v-${Math.random().toString(36).slice(2)}-${Date.now()}`

    const sendPing = () => {
      if (document.visibilityState === "hidden") return
      void fetch(`${base}/api/world/viewer/ping`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ viewerId }),
      }).catch(() => {})
    }

    const sendLeave = () => {
      void fetch(`${base}/api/world/viewer/leave`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ viewerId }),
        keepalive: true,
      }).catch(() => {})
    }

    const onVisChange = () => {
      if (document.visibilityState === "visible") sendPing()
      else sendLeave()
    }

    sendPing()
    const timer = window.setInterval(sendPing, 15000)
    document.addEventListener("visibilitychange", onVisChange)
    window.addEventListener("beforeunload", sendLeave)

    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisChange)
      window.removeEventListener("beforeunload", sendLeave)
      sendLeave()
    }
  }, [endpoint, token])

  // True on-demand lazy dimension loader: fetches gzipped subchunks/machines ONLY for the currently viewed dimension!
  useEffect(() => {
    if (!token || localDemoMode || loadedDims[selectedDim]) return
    let cancelled = false
    const base = resolveHttpBase(endpoint)
    setLoadingDim(selectedDim)

    void (async () => {
      try {
        const res = await fetch(`${base}/api/world/dim/${selectedDim}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) return
        const json = await res.json()
        if (cancelled || !json?.ok) return
        mergeDimData(selectedDim, json.subChunks || [], json.machines || [], {
          dimChunkCounts: json.dimChunkCounts,
          dimForceCounts: json.dimForceCounts,
          dimMachineCounts: json.dimMachineCounts,
        })
      } catch {
        // ignore transient network errors
      } finally {
        if (!cancelled) setLoadingDim(null)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [selectedDim, loadedDims, localDemoMode, token, endpoint, mergeDimData, setLoadingDim])

  // Sync store data into Three.js scene
  useEffect(() => {
    engineRef.current?.syncState(selectedDim, subChunks, machines, players, entities)
  }, [selectedDim, revision, subChunks, machines, players, entities])

  useEffect(() => {
    engineRef.current?.setCameraMode(cameraMode)
  }, [cameraMode])

  useEffect(() => {
    engineRef.current?.setShaderMode(shaderMode)
  }, [shaderMode])

  useEffect(() => {
    engineRef.current?.setTimeOfDay(timeOfDay)
  }, [timeOfDay])

  useEffect(() => {
    engineRef.current?.setShowMachineOverlays(showMachineOverlays)
  }, [showMachineOverlays])

  useEffect(() => {
    engineRef.current?.setSelectedMachine(selectedMachineId)
  }, [selectedMachineId])

  useEffect(() => {
    engineRef.current?.setFollowPlayer(followPlayerName)
  }, [followPlayerName])

  const dimNameMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const d of dimensions) map.set(d.dim, d.name)
    return map
  }, [dimensions])

  const dimStats = useMemo(() => {
    let total = 0
    let forceLoaded = 0
    for (const c of Object.values(subChunks)) {
      if (c.dim === selectedDim) {
        total++
        if (c.forceLoaded) forceLoaded++
      }
    }
    return { total, forceLoaded }
  }, [subChunks, selectedDim])

  const allDimMachines = useMemo(
    () => Object.values(machines).filter((m) => m.dim === selectedDim),
    [machines, selectedDim]
  )

  const dimMachines = useMemo(() => {
    const q = machineQuery.trim().toLowerCase()
    let list = allDimMachines
    if (machineFilter === "active") list = list.filter((m) => m.active && !m.hasError)
    else if (machineFilter === "error") list = list.filter((m) => m.hasError)
    if (q) {
      list = list.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.kind.toLowerCase().includes(q) ||
          `${m.x},${m.y},${m.z}`.includes(q)
      )
    }
    return list
  }, [allDimMachines, machineFilter, machineQuery])

  const dimPlayers = useMemo(
    () => Object.values(players).filter((p) => p.dim === selectedDim),
    [players, selectedDim]
  )

  const filteredWarps = useMemo(() => {
    const q = warpQuery.trim().toLowerCase()
    if (!q) return warps
    return warps.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        String(w.dim).includes(q) ||
        (dimNameMap.get(w.dim) || "").toLowerCase().includes(q)
    )
  }, [warps, warpQuery, dimNameMap])

  // Prioritize dimensions with force-loaded chunks + machines + online players
  const sortedDimensions = useMemo(() => {
    const chunkCounts = new Map<number, number>()
    const forceCounts = new Map<number, number>()
    const machineCounts = new Map<number, number>()
    const playerCounts = new Map<number, number>()
    for (const [k, v] of Object.entries(dimChunkCounts)) chunkCounts.set(Number(k), v)
    for (const [k, v] of Object.entries(dimForceCounts)) forceCounts.set(Number(k), v)
    for (const [k, v] of Object.entries(dimMachineCounts)) machineCounts.set(Number(k), v)
    if (chunkCounts.size === 0) {
      for (const sc of Object.values(subChunks)) {
        chunkCounts.set(sc.dim, (chunkCounts.get(sc.dim) ?? 0) + 1)
        if (sc.forceLoaded) forceCounts.set(sc.dim, (forceCounts.get(sc.dim) ?? 0) + 1)
      }
    }
    if (machineCounts.size === 0) {
      for (const m of Object.values(machines)) {
        machineCounts.set(m.dim, (machineCounts.get(m.dim) ?? 0) + 1)
      }
    }
    for (const p of Object.values(players)) {
      playerCounts.set(p.dim, (playerCounts.get(p.dim) ?? 0) + 1)
    }
    return [...dimensions]
      .map((d) => ({
        ...d,
        chunks: chunkCounts.get(d.dim) ?? 0,
        forceChunks: forceCounts.get(d.dim) ?? 0,
        machines: machineCounts.get(d.dim) ?? 0,
        players: playerCounts.get(d.dim) ?? 0,
      }))
      .sort((a, b) => {
        const scoreA = a.forceChunks * 30 + a.machines * 20 + a.players * 500 + a.chunks * 5
        const scoreB = b.forceChunks * 30 + b.machines * 20 + b.players * 500 + b.chunks * 5
        if (scoreB !== scoreA) return scoreB - scoreA
        return a.dim - b.dim
      })
  }, [dimensions, dimChunkCounts, dimForceCounts, dimMachineCounts, subChunks, machines, players])

  // Auto-switch to the most active force-loaded dimension when current dim is empty
  useEffect(() => {
    if (loadingDim === selectedDim) return
    const curServerChunks = dimChunkCounts[String(selectedDim)] ?? 0
    if (dimStats.total === 0 && curServerChunks === 0 && dimPlayers.length === 0 && sortedDimensions.length > 0) {
      const top = sortedDimensions[0]
      if (top.dim !== selectedDim && (top.chunks > 0 || top.players > 0)) {
        setSelectedDim(top.dim)
      }
    }
  }, [dimStats.total, dimChunkCounts, loadingDim, dimPlayers.length, sortedDimensions, selectedDim, setSelectedDim])

  const selectedMachine = selectedMachineId ? machines[selectedMachineId] ?? null : null

  const handleCameraSwitch = (mode: CameraMode) => {
    setCameraMode(mode)
    if (mode === "fly") {
      setFollowPlayerName(null)
    }
  }

  const handleTeleportWarp = (warp: worldModel.WorldWarp) => {
    setFollowPlayerName(null)
    engineRef.current?.teleportToWarp(warp)
    if (warp.dim !== selectedDim) {
      setSelectedDim(warp.dim)
    }
    snackbar({
      message: `已传送至 /warp ${warp.name} (DIM ${warp.dim}: ${warp.x}, ${warp.y}, ${warp.z})`,
      autoCloseDelay: 2200,
    })
  }

  const handleReloadAtlas = async () => {
    const ok = await engineRef.current?.loadRealAtlas(resolveHttpBase(endpoint))
    if (ok) {
      snackbar({ message: "已加载 GTNH 真实方块贴图集", autoCloseDelay: 2200 })
    } else {
      snackbar({
        message: "服务端暂未安装真实贴图集，当前使用内置像素贴图",
        autoCloseDelay: 3000,
      })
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
        enterLocalDemo(json.snapshot)
      }
      setTimeout(() => engineRef.current?.recenterOnWorld(), 80)
      snackbar({ message: "已进入本地示范预览（不影响服务端和其他设备）", autoCloseDelay: 2800 })
    } catch (err: any) {
      snackbar({ message: `加载示范场景失败: ${err?.message || err}`, autoCloseDelay: 4000 })
    } finally {
      setDemoLoading(false)
    }
  }

  const handleExitDemo = async () => {
    setDemoLoading(true)
    try {
      const base = resolveHttpBase(endpoint)
      const res = await fetch(`${base}/api/world/meta`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = res.ok ? await res.json() : null
      exitLocalDemo(json?.snapshot)
      setTimeout(() => engineRef.current?.recenterOnWorld(), 200)
      snackbar({ message: "已退回真实 GTNH 服务器世界", autoCloseDelay: 2200 })
    } catch {
      exitLocalDemo()
    } finally {
      setDemoLoading(false)
    }
  }

  const isEmpty = dimStats.total === 0 && allDimMachines.length === 0 && dimPlayers.length === 0

  return (
    <div className="w-full h-full p-2 pt-0 select-none box-border">
      <div className="w3d-frame relative w-full h-full rounded-2xl overflow-hidden">
        {/* Three.js WebGL Viewport */}
        <div
          ref={containerRef}
          className={`w-full h-full ${
            cameraMode === "fly"
              ? pointerLocked
                ? "cursor-none"
                : "cursor-crosshair"
              : "cursor-grab active:cursor-grabbing"
          }`}
        />

        {/* Vanilla Minecraft Center Crosshair when PointerLock is active */}
        {pointerLocked && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20">
            <div className="relative w-5 h-5">
              <div className="absolute left-1/2 top-0 -translate-x-1/2 w-[2px] h-5 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]" />
              <div className="absolute top-1/2 left-0 -translate-y-1/2 h-[2px] w-5 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]" />
            </div>
          </div>
        )}

        {/* Responsive 3-Row Flexbox HUD Overlay (zero overlap at any viewport size!) */}
        <div className="pointer-events-none absolute inset-3 flex flex-col gap-2.5 z-10">
          {/* Row 1: Top Floating MD3 Toolbar */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
            {/* Left Navigation & World Telemetry Bar */}
            <div className="w3d-surface pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-2xl px-2 py-1.5 text-xs">
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                className={`w3d-btn h-8 px-2.5 rounded-xl ${sidebarOpen ? "w3d-btn-tonal" : ""}`}
                title={sidebarOpen ? "收起侧边栏" : "展开侧边栏"}
              >
                <mdui-icon name={sidebarOpen ? "menu_open" : "menu"} style={{ fontSize: "18px" }}></mdui-icon>
                <span className="hidden sm:inline font-medium">列表</span>
              </button>

              {sortedDimensions.length > 0 && (
                <div className="relative flex items-center">
                  <mdui-icon
                    name="public"
                    style={{ fontSize: "16px", position: "absolute", left: "9px", pointerEvents: "none", opacity: 0.75 }}
                  ></mdui-icon>
                  <select
                    value={selectedDim}
                    onChange={(e) => setSelectedDim(Number(e.target.value))}
                    className="w3d-select h-8 rounded-xl pl-7 pr-2.5 text-xs font-medium max-w-48 cursor-pointer"
                    title="切换维度（按常加载基地优先排序）"
                  >
                    {sortedDimensions.map((d) => {
                      const mark = d.forceChunks > 0 ? "★ " : d.chunks > 0 || d.players > 0 ? "● " : ""
                      const dimTag = d.name.includes(String(d.dim)) ? d.name : `${d.name} (${d.dim})`
                      const stats = d.chunks > 0 ? ` · ${d.chunks}块` : ""
                      return (
                        <option key={d.dim} value={d.dim}>
                          {mark}{dimTag}{stats}
                        </option>
                      )
                    })}
                  </select>
                </div>
              )}

              {warps.length > 0 && (
                <div className="relative flex items-center">
                  <mdui-icon
                    name="location_on"
                    style={{ fontSize: "16px", position: "absolute", left: "8px", pointerEvents: "none", opacity: 0.78 }}
                  ></mdui-icon>
                  <select
                    value=""
                    onChange={(e) => {
                      const w = warps.find((item) => item.name === e.target.value)
                      if (w) handleTeleportWarp(w)
                    }}
                    className="w3d-select h-8 rounded-xl pl-6 pr-2 text-xs font-medium max-w-36 cursor-pointer"
                    title="传送到游戏内 ServerUtilities /warp 点"
                  >
                    <option value="">传送点 ({warps.length})</option>
                    {warps.map((w) => (
                      <option key={w.name} value={w.name}>
                        {w.name} · DIM {w.dim} ({w.x}, {w.y}, {w.z})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="h-5 w-px mx-0.5 border-l w3d-divider hidden md:block" />

              {/* Compact Live Telemetry Pill */}
              <div className="hidden md:flex items-center gap-2 px-2 py-1 rounded-xl w3d-subtle text-[11px]">
                <span className="inline-flex items-center gap-1 font-mono font-semibold">
                  <span className={`w-2 h-2 rounded-full ${tps >= 18 ? "bg-emerald-500" : tps >= 14 ? "bg-amber-500" : "bg-red-500"}`} />
                  TPS {tps.toFixed(1)}
                </span>
                <span className="opacity-35">·</span>
                <span className="font-mono">
                  {loadingDim === selectedDim ? (
                    <span className="animate-pulse">加载中...</span>
                  ) : (
                    <>{dimStats.total} 块</>
                  )}
                </span>
                <span className="opacity-35 hidden xl:inline">·</span>
                <span className="font-mono hidden xl:inline">{allDimMachines.length} 机器</span>
              </div>

              <button
                type="button"
                onClick={handleReloadAtlas}
                className={`w3d-btn h-8 px-2.5 rounded-xl text-[11px] font-medium ${
                  atlasStatus.isRealAtlas ? "w3d-btn-tonal" : ""
                }`}
                title={
                  atlasStatus.isRealAtlas
                    ? `已加载真实 GTNH 贴图集 (${atlasStatus.tileCount} 贴图 / ${atlasStatus.blockCount} 方块映射)，点击刷新`
                    : "当前使用内置像素贴图，点击重新检测真实贴图集"
                }
              >
                <mdui-icon name="layers" style={{ fontSize: "16px" }}></mdui-icon>
                <span className="hidden lg:inline">
                  {atlasStatus.isRealAtlas ? `真实贴图 (${atlasStatus.tileCount})` : "像素贴图"}
                </span>
              </button>

              {updatedAt > 0 && (
                <span className="w3d-muted text-[11px] font-mono px-1 hidden 2xl:inline">
                  {new Date(updatedAt).toLocaleTimeString()}
                </span>
              )}
            </div>

            {/* Right Shaders, Camera & Viewport Controls */}
            <div className="w3d-surface pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-2xl px-2 py-1.5 text-xs">
              {/* Shader Segmented Group */}
              <div className="flex items-center rounded-xl p-0.5 w3d-subtle">
                {(
                  [
                    ["off", "无光影"],
                    ["standard", "标准"],
                    ["high", "高级"],
                  ] as [ShaderMode, string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setShaderMode(mode)}
                    className={`w3d-btn h-7 px-2.5 rounded-lg text-xs ${
                      shaderMode === mode ? "w3d-btn-primary" : ""
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Time-of-Day Slider */}
              {shaderMode !== "off" && (
                <label
                  className="flex items-center gap-1.5 h-8 px-2.5 rounded-xl w3d-subtle"
                  title="调整太阳光照时间"
                >
                  <mdui-icon
                    name={timeOfDay >= 6 && timeOfDay <= 18 ? "light_mode" : "dark_mode"}
                    style={{ fontSize: "15px", opacity: 0.78 }}
                  ></mdui-icon>
                  <span className="font-mono text-[11px] w-9">{formatHour(timeOfDay)}</span>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={0.25}
                    value={timeOfDay}
                    onChange={(e) => setTimeOfDay(Number(e.target.value))}
                    className="w-14 cursor-pointer"
                    style={{ accentColor: "rgb(var(--mdui-color-primary))" }}
                  />
                </label>
              )}

              {/* Camera Mode Segmented Group */}
              <div className="flex items-center rounded-xl p-0.5 w3d-subtle">
                <button
                  type="button"
                  onClick={() => handleCameraSwitch("fly")}
                  className={`w3d-btn h-7 px-2.5 rounded-lg text-xs ${
                    cameraMode === "fly" ? "w3d-btn-primary" : ""
                  }`}
                  title="原版 MC 第一人称漫游 (WASD + Space/Shift)"
                >
                  <mdui-icon name="sports_esports" style={{ fontSize: "15px" }}></mdui-icon>
                  <span>漫游</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCameraSwitch("orbit")}
                  className={`w3d-btn h-7 px-2.5 rounded-lg text-xs ${
                    cameraMode === "orbit" ? "w3d-btn-primary" : ""
                  }`}
                  title="鼠标拖拽轨道视角"
                >
                  <mdui-icon name="360" style={{ fontSize: "15px" }}></mdui-icon>
                  <span>轨道</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowMachineOverlays(!showMachineOverlays)}
                className={`w3d-btn h-8 px-2.5 rounded-xl ${
                  showMachineOverlays ? "w3d-btn-primary" : ""
                }`}
                title="显示或隐藏机器状态光框"
              >
                <mdui-icon name="select_all" style={{ fontSize: "17px" }}></mdui-icon>
                <span className="hidden xl:inline text-xs">机器框</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setFollowPlayerName(null)
                  engineRef.current?.recenterOnWorld()
                }}
                className="w3d-btn w3d-btn-tonal h-8 px-2.5 rounded-xl font-medium"
                title="优先定位至当前维度的常加载基地核心"
              >
                <mdui-icon name="my_location" style={{ fontSize: "16px" }}></mdui-icon>
                <span className="hidden sm:inline">回基地</span>
              </button>

              {localDemoMode && (
                <button
                  type="button"
                  disabled={demoLoading}
                  onClick={handleExitDemo}
                  className="w3d-btn w3d-btn-filled h-8 px-3 rounded-xl disabled:opacity-50"
                  title="退出本地示范预览，返回真实服务器世界"
                >
                  <mdui-icon name="exit_to_app" style={{ fontSize: "16px" }}></mdui-icon>
                  <span>{demoLoading ? "恢复中..." : "退出示范"}</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Middle Floating Sidebars (Left Navigation + Right Inspector — never overlaps Row 1 or Row 3!) */}
          <div className="flex-1 min-h-0 flex items-start justify-between gap-3">
            {/* Left Collapsible MD3 Sidebar Drawer */}
            {sidebarOpen ? (
              <div className="w3d-surface-high pointer-events-auto h-full max-h-full w-72 rounded-2xl flex flex-col overflow-hidden">
                {/* MD3 Segmented Tab Bar */}
                <div className="p-2.5 pb-2 border-b w3d-divider">
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl w3d-subtle">
                    {(
                      [
                        ["machines", "机器", allDimMachines.length],
                        ["warps", "传送点", warps.length],
                        ["players", "玩家", dimPlayers.length],
                      ] as [SidebarTab, string, number][]
                    ).map(([tab, label, count]) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setSidebarTab(tab)}
                        className={`w3d-btn h-8 rounded-lg text-xs font-medium ${
                          sidebarTab === tab ? "w3d-btn-primary" : ""
                        }`}
                      >
                        <span>{label}</span>
                        <span className="text-[10px] font-mono opacity-75">{count}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tab 1: Machines */}
                {sidebarTab === "machines" && (
                  <div className="p-2.5 flex-1 flex flex-col min-h-0 gap-2">
                    <div className="relative flex items-center">
                      <mdui-icon
                        name="search"
                        style={{ fontSize: "16px", position: "absolute", left: "10px", pointerEvents: "none", opacity: 0.6 }}
                      ></mdui-icon>
                      <input
                        type="text"
                        value={machineQuery}
                        onChange={(e) => setMachineQuery(e.target.value)}
                        placeholder="搜索机器名称或坐标..."
                        className="w3d-input w-full h-8 rounded-xl pl-8 pr-3 text-xs"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <span className="w3d-muted text-[11px]">
                        显示 {dimMachines.length} / {allDimMachines.length}
                      </span>
                      <div className="flex gap-1 text-[11px]">
                        {(
                          [
                            ["all", "全部"],
                            ["active", "运行"],
                            ["error", "故障"],
                          ] as const
                        ).map(([f, label]) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setMachineFilter(f)}
                            className={`w3d-btn px-2 py-0.5 rounded-lg text-[11px] ${
                              machineFilter === f ? "w3d-btn-primary" : ""
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
                      {dimMachines.length === 0 ? (
                        <div className="w3d-muted text-xs text-center py-8">暂无匹配机器</div>
                      ) : (
                        dimMachines.map((m) => {
                          const selected = m.id === selectedMachineId
                          const dotClass = m.hasError
                            ? "bg-red-500"
                            : m.active
                            ? "bg-emerald-500"
                            : "bg-amber-500"
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                setSelectedMachineId(m.id)
                                setFollowPlayerName(null)
                                engineRef.current?.focusPoint(m.x, m.y, m.z, 11)
                              }}
                              className={`text-left rounded-xl px-2.5 py-2 text-xs cursor-pointer ${
                                selected ? "w3d-item w3d-item-selected" : "w3d-item"
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                                <span className="font-medium truncate">{m.name}</span>
                              </div>
                              <div className="mt-1 flex items-center justify-between text-[10px] w3d-muted font-mono">
                                <span>{m.x}, {m.y}, {m.z}</span>
                                {m.maxProgress && m.maxProgress > 0 ? (
                                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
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
                )}

                {/* Tab 2: In-Game /warp Points */}
                {sidebarTab === "warps" && (
                  <div className="p-2.5 flex-1 flex flex-col min-h-0 gap-2">
                    <div className="relative flex items-center">
                      <mdui-icon
                        name="search"
                        style={{ fontSize: "16px", position: "absolute", left: "10px", pointerEvents: "none", opacity: 0.6 }}
                      ></mdui-icon>
                      <input
                        type="text"
                        value={warpQuery}
                        onChange={(e) => setWarpQuery(e.target.value)}
                        placeholder="搜索 /warp 名称或维度..."
                        className="w3d-input w-full h-8 rounded-xl pl-8 pr-3 text-xs"
                      />
                    </div>

                    <div className="flex-1 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
                      {filteredWarps.length === 0 ? (
                        <div className="w3d-muted text-xs text-center py-8">
                          {warps.length === 0 ? "尚未检测到 ServerUtilities 传送点" : "无匹配传送点"}
                        </div>
                      ) : (
                        filteredWarps.map((w) => (
                          <button
                            key={w.name}
                            type="button"
                            onClick={() => handleTeleportWarp(w)}
                            className="w3d-item flex items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="font-medium truncate">{w.name}</div>
                              <div className="text-[10px] w3d-muted font-mono truncate mt-0.5">
                                DIM {w.dim} · {w.x}, {w.y}, {w.z}
                              </div>
                            </div>
                            <span className="w3d-btn-primary text-[10px] px-2 py-0.5 rounded-full shrink-0 ml-2">
                              传送
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Tab 3: Online Players */}
                {sidebarTab === "players" && (
                  <div className="p-2.5 flex-1 flex flex-col min-h-0">
                    {dimPlayers.length === 0 ? (
                      <div className="w3d-muted text-xs text-center py-8">当前维度暂无在线玩家</div>
                    ) : (
                      <div className="flex-1 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
                        {dimPlayers.map((p) => {
                          const following = followPlayerName === p.name
                          return (
                            <div
                              key={p.name}
                              className="w3d-item flex items-center justify-between rounded-xl px-2.5 py-2 text-xs"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  engineRef.current?.focusPoint(p.x, p.y + 1, p.z, 10)
                                }}
                                className="w3d-btn text-left truncate flex-1 min-w-0 justify-start px-0"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium truncate">{p.name}</div>
                                  <div className="text-[10px] w3d-muted font-mono mt-0.5">
                                    {p.x.toFixed(0)}, {p.y.toFixed(0)}, {p.z.toFixed(0)}
                                  </div>
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCameraMode("orbit")
                                  setFollowPlayerName(following ? null : p.name)
                                }}
                                className={`w3d-btn px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 ml-2 ${
                                  following ? "w3d-btn-filled" : "w3d-btn-tonal"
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
                )}
              </div>
            ) : (
              <div />
            )}

            {/* Right Machine Live Inspector MD3 Card */}
            {selectedMachine && (
              <div className="w3d-surface-high pointer-events-auto w-80 max-h-full overflow-y-auto rounded-2xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold leading-snug break-words">
                      {selectedMachine.name}
                    </div>
                    <div className="text-[11px] w3d-muted font-mono mt-0.5">
                      DIM {selectedMachine.dim} · ({selectedMachine.x}, {selectedMachine.y}, {selectedMachine.z})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedMachineId(null)}
                    className="w3d-btn w-7 h-7 rounded-full shrink-0"
                    title="关闭详情"
                  >
                    <mdui-icon name="close" style={{ fontSize: "18px" }}></mdui-icon>
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                  <span
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-medium"
                    style={
                      selectedMachine.hasError
                        ? {
                            backgroundColor: "rgb(var(--mdui-color-error-container))",
                            color: "rgb(var(--mdui-color-on-error-container))",
                          }
                        : selectedMachine.active
                        ? {
                            backgroundColor: "rgb(var(--mdui-color-primary-container))",
                            color: "rgb(var(--mdui-color-on-primary-container))",
                          }
                        : {
                            backgroundColor: "rgb(var(--mdui-color-secondary-container))",
                            color: "rgb(var(--mdui-color-on-secondary-container))",
                          }
                    }
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        selectedMachine.hasError
                          ? "bg-red-500"
                          : selectedMachine.active
                          ? "bg-emerald-500"
                          : "bg-amber-500"
                      }`}
                    />
                    {selectedMachine.hasError
                      ? typeof selectedMachine.maintenanceProblems === "number" && selectedMachine.maintenanceProblems > 0
                        ? "需维护"
                        : "告警"
                      : selectedMachine.active
                      ? "运行中"
                      : "待机"}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full w3d-subtle font-mono">
                    {selectedMachine.kind}
                  </span>
                  {typeof selectedMachine.maintenanceProblems === "number" && selectedMachine.maintenanceProblems > 0 && (
                    <span
                      className="px-2.5 py-0.5 rounded-full font-medium"
                      style={{
                        backgroundColor: "rgb(var(--mdui-color-error-container))",
                        color: "rgb(var(--mdui-color-on-error-container))",
                      }}
                    >
                      维护故障 ×{selectedMachine.maintenanceProblems}
                    </span>
                  )}
                </div>

                {selectedMachine.maxProgress !== undefined && selectedMachine.maxProgress > 0 && (
                  <div className="mt-4">
                    <div className="flex justify-between text-xs mb-1.5">
                      <span className="w3d-muted">加工进度</span>
                      <span className="font-mono font-medium">
                        {selectedMachine.progress ?? 0} / {selectedMachine.maxProgress} ticks (
                        {Math.round(((selectedMachine.progress ?? 0) / selectedMachine.maxProgress) * 100)}%)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full w3d-progress-track overflow-hidden">
                      <div
                        className="h-full w3d-progress-fill rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.round(((selectedMachine.progress ?? 0) / selectedMachine.maxProgress) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {selectedMachine.storedEU && selectedMachine.maxEU && (
                  <div className="mt-4">
                    <div className="flex justify-between text-xs mb-1.5">
                      <span className="w3d-muted">能量存储</span>
                      <span className="font-mono font-medium">
                        {formatBigEu(selectedMachine.storedEU)} / {formatBigEu(selectedMachine.maxEU)} EU
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full w3d-progress-track overflow-hidden">
                      <div
                        className="h-full w3d-progress-fill rounded-full transition-all duration-300"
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

                {selectedMachine.ocScreen && (
                  <div className="mt-4">
                    <div className="flex justify-between text-xs mb-1.5">
                      <span className="w3d-muted">OC 屏幕实时画面</span>
                      <span className="font-mono text-[11px] w3d-muted">
                        {selectedMachine.ocScreen.cols}×{selectedMachine.ocScreen.rows} · T{selectedMachine.ocScreen.tier + 1}
                      </span>
                    </div>
                    <pre
                      className="rounded-xl p-2.5 text-[10px] leading-tight font-mono overflow-x-auto max-h-56 overflow-y-auto"
                      style={{
                        background: "#070a0f",
                        color: selectedMachine.ocScreen.tier === 0 ? "#33ff66" : "#e2e8f0",
                        border: "1px solid rgba(148, 163, 184, 0.2)",
                      }}
                    >
                      {selectedMachine.ocScreen.powered
                        ? (selectedMachine.ocScreen.lines || []).join("\n")
                        : "（屏幕已关机）"}
                    </pre>
                  </div>
                )}

                {selectedMachine.info && selectedMachine.info.length > 0 && (
                  <div className="mt-4">
                    <div className="text-xs font-semibold w3d-muted mb-1.5">实时诊断信息</div>
                    <div className="w3d-diag rounded-xl p-2.5 text-xs font-mono flex flex-col gap-1 leading-relaxed">
                      {selectedMachine.info.map((line, i) => (
                        <div key={i} className="break-words">{line}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Row 3: Bottom MD3 Floating Telemetry & Controls Capsule */}
          <div className="shrink-0 flex justify-center">
            <div className="w3d-surface flex items-center gap-3 rounded-full px-4 py-1.5 text-[11px] max-w-full">
              <span className="font-mono font-semibold shrink-0" style={{ color: "rgb(var(--mdui-color-primary))" }}>
                XYZ {camCoords[0]}, {camCoords[1]}, {camCoords[2]}
              </span>
              {cameraMode === "fly" && (
                <span className="font-mono w3d-muted shrink-0">{flySpeed.toFixed(0)} 格/s</span>
              )}
              <span className="w3d-muted truncate">
                {cameraMode === "orbit"
                  ? "左键旋转 · 右键平移 · 滚轮缩放 · 点击机器查看详情"
                  : pointerLocked
                  ? "已锁定鼠标 · WASD 移动 · Space/Shift 升降 · Ctrl 疾跑 · 滚轮调速 · ESC 解锁"
                  : "点击画面锁定鼠标 · WASD 移动 · Space/Shift 升降 · Ctrl 疾跑 · 滚轮调速"}
              </span>
            </div>
          </div>
        </div>

        {/* Empty State Onboarding MD3 Card */}
        {isEmpty && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20">
            <div className="w3d-surface-high pointer-events-auto max-w-md mx-4 rounded-3xl p-6 text-center">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl w3d-btn-primary mb-3">
                <mdui-icon name="view_in_ar" style={{ fontSize: "26px" }}></mdui-icon>
              </div>
              <div className="text-base font-bold mb-2">等待 GTNH 2.9.3 服务端同步 3D 世界</div>
              <p className="text-xs w3d-muted leading-relaxed mb-4">
                将纯服务端模组 <code className="px-1.5 py-0.5 rounded w3d-subtle font-mono">oni-world-sync</code> 放入 GTNH 面板服 <code className="px-1.5 py-0.5 rounded w3d-subtle font-mono">mods/</code> 并配置好本服务器地址，即可定时同步方块、GT 机器状态、传送点与在线玩家。
              </p>
              <mdui-button
                variant="filled"
                disabled={demoLoading}
                onClick={handleLoadDemo}
              >
                {demoLoading ? "正在生成示范基地..." : "加载本地示范工厂预览"}
              </mdui-button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
