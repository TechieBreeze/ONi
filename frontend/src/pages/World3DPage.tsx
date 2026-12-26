import { useEffect, useMemo, useRef, useState } from "react"
import { snackbar } from "mdui"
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

export default function World3DPage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<World3DEngine | null>(null)

  const endpoint = useAuthStore((s) => s.endpoint)
  const token = useAuthStore((s) => s.token)

  const dimensions = useWorldStore((s) => s.dimensions)
  const subChunks = useWorldStore((s) => s.subChunks)
  const machines = useWorldStore((s) => s.machines)
  const players = useWorldStore((s) => s.players)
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
  const setSnapshot = useWorldStore((s) => s.setSnapshot)
  const applyDelta = useWorldStore((s) => s.applyDelta)
  const enterLocalDemo = useWorldStore((s) => s.enterLocalDemo)
  const exitLocalDemo = useWorldStore((s) => s.exitLocalDemo)
  const mergeDimData = useWorldStore((s) => s.mergeDimData)
  const setLoadingDim = useWorldStore((s) => s.setLoadingDim)

  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [machineFilter, setMachineFilter] = useState<"all" | "active" | "error">("all")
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

  // Active viewer presence heartbeat: wakes GTNH mod from low-bandwidth standby while /world3d is open & visible (works without login token!)
  useEffect(() => {
    const base = resolveHttpBase(endpoint)
    const authHeaders: Record<string, string> = { "Content-Type": "application/json" }
    if (token) authHeaders.Authorization = `Bearer ${token}`
    const viewerId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `v-${Math.random().toString(36).slice(2)}-${Date.now()}`

    const sendPing = () => {
      if (document.visibilityState === "hidden") return
      void fetch(`${base}/api/world/viewer/ping`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ viewerId }),
      }).catch(() => {})
    }

    const sendLeave = () => {
      void fetch(`${base}/api/world/viewer/leave`, {
        method: "POST",
        headers: authHeaders,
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

  // Public bootstrap & lightweight live polling when visiting /world3d without a login token (no WebSocket auth needed!)
  useEffect(() => {
    if (localDemoMode) return
    let cancelled = false
    const base = resolveHttpBase(endpoint)
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

    const fetchMeta = async (isInitial: boolean) => {
      if (document.visibilityState === "hidden" && !isInitial) return
      try {
        const res = await fetch(`${base}/api/world/meta`, { headers })
        if (!res.ok) return
        const json = await res.json()
        if (cancelled || !json?.ok || !json.snapshot) return
        if (isInitial) {
          setSnapshot(json.snapshot)
        } else {
          applyDelta({
            dimensions: json.snapshot.dimensions,
            players: json.snapshot.players,
            warps: json.snapshot.warps,
            dimChunkCounts: json.snapshot.dimChunkCounts,
            dimForceCounts: json.snapshot.dimForceCounts,
            dimMachineCounts: json.snapshot.dimMachineCounts,
            serverTick: json.snapshot.serverTick,
            tps: json.snapshot.tps,
            updatedAt: json.snapshot.updatedAt,
          })
        }
      } catch {
        // ignore transient network errors
      }
    }

    // Always bootstrap metadata over HTTP if WebSocket hasn't populated dimensions yet (e.g. anonymous visitor)
    if (!token || useWorldStore.getState().dimensions.length === 0) {
      void fetchMeta(true)
    }

    // For anonymous visitors without WebSocket, poll lightweight metadata (5s) + active dim (12s) while tab is visible
    if (token) return () => { cancelled = true }

    const metaTimer = window.setInterval(() => {
      void fetchMeta(false)
    }, 5000)

    const dimTimer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return
      const curDim = useWorldStore.getState().selectedDim
      void fetch(`${base}/api/world/dim/${curDim}`, { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (cancelled || !json?.ok) return
          mergeDimData(curDim, json.subChunks || [], json.machines || [], {
            dimChunkCounts: json.dimChunkCounts,
            dimForceCounts: json.dimForceCounts,
            dimMachineCounts: json.dimMachineCounts,
          })
        })
        .catch(() => {})
    }, 12000)

    return () => {
      cancelled = true
      window.clearInterval(metaTimer)
      window.clearInterval(dimTimer)
    }
  }, [endpoint, token, localDemoMode, setSnapshot, applyDelta, mergeDimData])

  // True on-demand lazy dimension loader: fetches gzipped subchunks/machines ONLY for the currently viewed dimension!
  useEffect(() => {
    if (localDemoMode || loadedDims[selectedDim]) return
    let cancelled = false
    const base = resolveHttpBase(endpoint)
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
    setLoadingDim(selectedDim)

    void (async () => {
      try {
        const res = await fetch(`${base}/api/world/dim/${selectedDim}`, { headers })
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
    engineRef.current?.syncState(selectedDim, subChunks, machines, players)
  }, [selectedDim, revision, subChunks, machines, players])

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
  // Uses lightweight server-side dimChunkCounts so unloaded dims still show exact stats!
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
    setDemoLoading(true)
    try {
      const base = resolveHttpBase(endpoint)
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (token) headers.Authorization = `Bearer ${token}`
      const res = await fetch(`${base}/api/world/demo`, {
        method: "POST",
        headers,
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
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
      const res = await fetch(`${base}/api/world/meta`, { headers })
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

  const isEmpty = dimStats.total === 0 && dimMachines.length === 0 && dimPlayers.length === 0

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-950 select-none">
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

      {/* Top HUD Bar */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-10">
        {/* Left Telemetry & Navigation */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl bg-slate-900/82 backdrop-blur-md border border-slate-700/70 px-3 py-1.5 text-xs text-slate-100 shadow-lg">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition cursor-pointer"
            title="切换侧边面板"
          >
            {sidebarOpen ? "◀ 隐藏" : "▶ 列表"}
          </button>

          {sortedDimensions.length > 0 && (
            <select
              value={selectedDim}
              onChange={(e) => setSelectedDim(Number(e.target.value))}
              className="rounded-lg bg-slate-800 border border-slate-700 px-2 py-1 text-slate-100 outline-none max-w-52"
              title="切换维度（优先展示常加载基地）"
            >
              {sortedDimensions.map((d) => {
                const mark = d.forceChunks > 0 ? "★ " : d.chunks > 0 || d.players > 0 ? "● " : ""
                const stats =
                  d.chunks > 0 || d.players > 0
                    ? ` [${d.chunks}块${d.forceChunks > 0 ? `/常载${d.forceChunks}` : ""}${d.players > 0 ? `/${d.players}人` : ""}]`
                    : ""
                return (
                  <option key={d.dim} value={d.dim}>
                    {mark}{d.name} (DIM {d.dim}){stats}
                  </option>
                )
              })}
            </select>
          )}

          {/* Quick In-Game /warp Teleport Dropdown */}
          {warps.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                const w = warps.find((item) => item.name === e.target.value)
                if (w) handleTeleportWarp(w)
              }}
              className="rounded-lg bg-sky-950/90 border border-sky-600/60 px-2 py-1 text-sky-200 outline-none max-w-44 cursor-pointer"
              title="直接传送到游戏内 ServerUtilities /warp 坐标"
            >
              <option value="">⚡ 传送点 /warp ({warps.length})</option>
              {warps.map((w) => (
                <option key={w.name} value={w.name}>
                  {w.name} · DIM {w.dim} ({w.x}, {w.y}, {w.z})
                </option>
              ))}
            </select>
          )}

          <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 font-mono">
            TPS {tps.toFixed(1)}
          </span>
          <span className="text-slate-300">
            子区块: <b className="text-white">{dimStats.total}</b>
            {loadingDim === selectedDim && (
              <span className="text-amber-300 ml-1 animate-pulse">按需加载中...</span>
            )}
            {loadingDim !== selectedDim && dimStats.forceLoaded > 0 && (
              <span className="text-sky-300 ml-1">(常载 {dimStats.forceLoaded})</span>
            )}
          </span>
          <span className="text-slate-300 hidden xl:inline">
            机器: <b className="text-white">{Object.values(machines).filter((m) => m.dim === selectedDim).length}</b>
          </span>
          <button
            type="button"
            onClick={handleReloadAtlas}
            className={`px-2 py-0.5 rounded-md text-[11px] transition cursor-pointer ${
              atlasStatus.isRealAtlas
                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
            title={
              atlasStatus.isRealAtlas
                ? `已加载真实 GTNH 贴图集 (${atlasStatus.tileCount} 贴图 / ${atlasStatus.blockCount} 方块映射)，点击刷新`
                : "当前使用内置像素贴图；用 tools/extract-gtnh-atlas.mjs 提取真实贴图后点击刷新"
            }
          >
            {atlasStatus.isRealAtlas ? `真实贴图 (${atlasStatus.tileCount})` : "像素贴图"}
          </button>
          {updatedAt > 0 && (
            <span className="text-slate-400 hidden 2xl:inline">
              {new Date(updatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        {/* Right Shaders, Camera & Actions */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-2xl bg-slate-900/82 backdrop-blur-md border border-slate-700/70 px-2.5 py-1.5 text-xs shadow-lg">
          {/* Shader Selector */}
          <div className="flex items-center rounded-lg bg-slate-800/90 p-0.5 border border-slate-700/70">
            {(
              [
                ["off", "无光影"],
                ["standard", "标准光影"],
                ["high", "高级光影"],
              ] as [ShaderMode, string][]
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setShaderMode(mode)}
                className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                  shaderMode === mode
                    ? "bg-amber-400 text-slate-950 font-semibold"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Time-of-Day Slider (only when shaders enabled) */}
          {shaderMode !== "off" && (
            <label className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-800/80 text-slate-300">
              <span className="font-mono text-[11px]">{formatHour(timeOfDay)}</span>
              <input
                type="range"
                min={0}
                max={24}
                step={0.25}
                value={timeOfDay}
                onChange={(e) => setTimeOfDay(Number(e.target.value))}
                className="w-16 accent-amber-400 cursor-pointer"
                title="调整太阳光照时间"
              />
            </label>
          )}

          {/* Camera Mode */}
          <button
            type="button"
            onClick={() => handleCameraSwitch("fly")}
            className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
              cameraMode === "fly"
                ? "bg-sky-500 text-slate-950 font-semibold"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            MC漫游 (WASD)
          </button>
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
            onClick={() => setShowMachineOverlays(!showMachineOverlays)}
            className={`px-2 py-1 rounded-lg transition cursor-pointer ${
              showMachineOverlays
                ? "bg-emerald-500/25 text-emerald-200 border border-emerald-500/40"
                : "bg-slate-800 text-slate-400 hover:bg-slate-700"
            }`}
            title="显示或隐藏机器状态光框"
          >
            机器框
          </button>

          <button
            type="button"
            onClick={() => {
              setFollowPlayerName(null)
              engineRef.current?.recenterOnWorld()
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition cursor-pointer"
            title="优先定位至当前维度的常加载基地核心"
          >
            回基地
          </button>
          {localDemoMode && (
            <button
              type="button"
              disabled={demoLoading}
              onClick={handleExitDemo}
              className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold transition cursor-pointer disabled:opacity-50"
              title="退出本地示范预览，返回真实服务器世界"
            >
              {demoLoading ? "恢复中..." : "退出示范"}
            </button>
          )}
        </div>
      </div>

      {/* Left Collapsible Sidebar: Warps + Players + Machines */}
      {sidebarOpen && (
        <div className="absolute top-16 left-3 bottom-12 w-68 rounded-2xl bg-slate-900/84 backdrop-blur-md border border-slate-700/70 text-slate-100 flex flex-col overflow-hidden z-10 shadow-xl">
          {/* In-Game Warps Section */}
          <div className="p-3 border-b border-slate-800">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                游戏传送点 /warp ({warps.length})
              </span>
              {warps.length > 4 && (
                <input
                  type="text"
                  value={warpQuery}
                  onChange={(e) => setWarpQuery(e.target.value)}
                  placeholder="搜索..."
                  className="w-24 rounded-md bg-slate-800 border border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-100 outline-none focus:border-sky-400"
                />
              )}
            </div>
            {filteredWarps.length === 0 ? (
              <div className="text-[11px] text-slate-500">
                {warps.length === 0 ? "尚未检测到 ServerUtilities 传送点" : "无匹配传送点"}
              </div>
            ) : (
              <div className="flex flex-col gap-1 max-h-36 overflow-y-auto pr-0.5">
                {filteredWarps.map((w) => (
                  <button
                    key={w.name}
                    type="button"
                    onClick={() => handleTeleportWarp(w)}
                    className="flex items-center justify-between rounded-xl bg-slate-800/80 hover:bg-sky-500/20 border border-transparent hover:border-sky-500/40 px-2.5 py-1.5 text-left text-xs transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-100 truncate">{w.name}</div>
                      <div className="text-[10px] text-slate-400 font-mono truncate">
                        DIM {w.dim} · {w.x}, {w.y}, {w.z}
                      </div>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 shrink-0 ml-1">
                      传送
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Players Section */}
          <div className="p-3 border-b border-slate-800">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              在线玩家 ({dimPlayers.length})
            </div>
            {dimPlayers.length === 0 ? (
              <div className="text-[11px] text-slate-500">当前维度无在线玩家</div>
            ) : (
              <div className="flex flex-col gap-1.5 max-h-28 overflow-y-auto">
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
                        {following ? "取消" : "跟随"}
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
                机器与多方块 ({dimMachines.length})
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
              将纯服务端模组 <code className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">oni-world-sync</code> 放入 GTNH 面板服 <code className="px-1.5 py-0.5 rounded bg-slate-800">mods/</code> 并配置好本服务器地址，即可定时同步方块、GT 机器状态、传送点与在线玩家。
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

      {/* Bottom Minecraft-style Telemetry & Controls Bar */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-3 rounded-full bg-slate-900/80 backdrop-blur-md border border-slate-700/60 px-4 py-1 text-[11px] text-slate-200 z-10 shadow-lg">
        <span className="font-mono text-sky-300">
          XYZ: {camCoords[0]}, {camCoords[1]}, {camCoords[2]}
        </span>
        {cameraMode === "fly" && (
          <span className="font-mono text-amber-300">速度: {flySpeed.toFixed(0)} 格/s</span>
        )}
        <span className="text-slate-300">
          {cameraMode === "orbit"
            ? "左键旋转 · 右键平移 · 滚轮缩放 · 点击机器查看状态"
            : pointerLocked
            ? "MC锁定中 · WASD 水平移动 · Space/Shift 升降 · Ctrl 疾跑 · 滚轮调速 · ESC 解锁鼠标"
            : "点击画面锁定鼠标 (MC模式) · WASD 移动 · Space/Shift 升降 · Ctrl 疾跑 · 滚轮调速"}
        </span>
      </div>
    </div>
  )
}
