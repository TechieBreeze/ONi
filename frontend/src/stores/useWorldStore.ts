import { create } from "zustand"
import type { worldModel } from "@oni/interface"

export type CameraMode = "orbit" | "fly"
export type ShaderMode = "off" | "standard" | "high"

export function makeSubChunkKey(dim: number, cx: number, cy: number, cz: number): string {
  return `${dim}:${cx}:${cy}:${cz}`
}

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    if (v && (allowed as readonly string[]).includes(v)) return v as T
  } catch {
    // ignore storage errors
  }
  return fallback
}

function writeStored(key: string, val: string) {
  try {
    localStorage.setItem(key, val)
  } catch {
    // ignore
  }
}

interface WorldState {
  dimensions: worldModel.WorldDimensionMeta[]
  subChunks: Record<string, worldModel.WorldSubChunk>
  machines: Record<string, worldModel.WorldMachine>
  players: Record<string, worldModel.WorldPlayer>
  entities: Record<string, worldModel.WorldEntity>
  warps: worldModel.WorldWarp[]
  dimChunkCounts: Record<string, number>
  dimForceCounts: Record<string, number>
  dimMachineCounts: Record<string, number>
  loadedDims: Record<number, boolean>
  loadingDim: number | null
  localDemoMode: boolean
  serverTick: number
  tps: number
  updatedAt: number
  revision: number

  selectedDim: number
  selectedMachineId: string | null
  followPlayerName: string | null
  cameraMode: CameraMode
  shaderMode: ShaderMode
  timeOfDay: number
  showMachineOverlays: boolean

  setSnapshot: (snapshot: worldModel.WorldSnapshot, force?: boolean) => void
  enterLocalDemo: (snapshot: worldModel.WorldSnapshot) => void
  exitLocalDemo: (liveMetaSnapshot?: worldModel.WorldSnapshot) => void
  mergeDimData: (
    dim: number,
    subChunks: worldModel.WorldSubChunk[],
    machines: worldModel.WorldMachine[],
    counts?: {
      dimChunkCounts?: Record<string, number>
      dimForceCounts?: Record<string, number>
      dimMachineCounts?: Record<string, number>
    }
  ) => void
  setLoadingDim: (dim: number | null) => void
  applyDelta: (delta: worldModel.WorldDelta) => void
  setSelectedDim: (dim: number) => void
  setSelectedMachineId: (id: string | null) => void
  setFollowPlayerName: (name: string | null) => void
  setCameraMode: (mode: CameraMode) => void
  setShaderMode: (mode: ShaderMode) => void
  setTimeOfDay: (hour: number) => void
  setShowMachineOverlays: (show: boolean) => void
}

function pickBestDim(
  dims: worldModel.WorldDimensionMeta[],
  chunkCounts: Record<string, number>,
  forceCounts: Record<string, number>,
  machineCounts: Record<string, number>,
  players: Record<string, worldModel.WorldPlayer>,
  currentDim: number
): number {
  const curKey = String(currentDim)
  const curHasData = (chunkCounts[curKey] ?? 0) > 0 || Object.values(players).some((p) => p.dim === currentDim)
  if (curHasData && dims.some((d) => d.dim === currentDim)) return currentDim
  if (dims.length === 0) return currentDim

  const playerCounts: Record<number, number> = {}
  for (const p of Object.values(players)) {
    playerCounts[p.dim] = (playerCounts[p.dim] ?? 0) + 1
  }

  let bestDim = dims[0].dim
  let bestScore = -1
  for (const d of dims) {
    const k = String(d.dim)
    const score =
      (forceCounts[k] ?? 0) * 30 +
      (machineCounts[k] ?? 0) * 20 +
      (playerCounts[d.dim] ?? 0) * 500 +
      (chunkCounts[k] ?? 0) * 5
    if (score > bestScore) {
      bestScore = score
      bestDim = d.dim
    }
  }
  return bestDim
}

export const useWorldStore = create<WorldState>((set) => ({
  dimensions: [],
  subChunks: {},
  machines: {},
  players: {},
  entities: {},
  warps: [],
  dimChunkCounts: {},
  dimForceCounts: {},
  dimMachineCounts: {},
  loadedDims: {},
  loadingDim: null,
  localDemoMode: false,
  serverTick: 0,
  tps: 20,
  updatedAt: 0,
  revision: 0,

  selectedDim: 0,
  selectedMachineId: null,
  followPlayerName: null,
  cameraMode: readStored<CameraMode>("oni_world3d_cam", ["orbit", "fly"] as const, "fly"),
  shaderMode: readStored<ShaderMode>("oni_world3d_shader", ["off", "standard", "high"] as const, "standard"),
  timeOfDay: 11.5,
  showMachineOverlays: true,

  setSnapshot: (snapshot, force = false) =>
    set((state) => {
      if (state.localDemoMode && !force) return state
      const isLazy = Boolean(snapshot.lazy)
      const subChunks: Record<string, worldModel.WorldSubChunk> = {}
      const loadedDims: Record<number, boolean> = {}
      const computedChunks: Record<string, number> = {}
      const computedForce: Record<string, number> = {}
      const computedMachines: Record<string, number> = {}

      if (!isLazy) {
        for (const sc of snapshot.subChunks || []) {
          subChunks[makeSubChunkKey(sc.dim, sc.cx, sc.cy, sc.cz)] = sc
          loadedDims[sc.dim] = true
          const k = String(sc.dim)
          computedChunks[k] = (computedChunks[k] ?? 0) + 1
          if (sc.forceLoaded) computedForce[k] = (computedForce[k] ?? 0) + 1
        }
      }
      const machines: Record<string, worldModel.WorldMachine> = {}
      if (!isLazy) {
        for (const m of snapshot.machines || []) {
          machines[m.id] = m
          loadedDims[m.dim] = true
          const k = String(m.dim)
          computedMachines[k] = (computedMachines[k] ?? 0) + 1
        }
      }
      const players: Record<string, worldModel.WorldPlayer> = {}
      for (const p of snapshot.players || []) {
        players[p.name] = p
      }
      const entities: Record<string, worldModel.WorldEntity> = {}
      for (const e of snapshot.entities || []) {
        entities[e.id] = e
      }
      const warps = Array.isArray(snapshot.warps) ? snapshot.warps : []
      const dims = snapshot.dimensions || []
      const dimChunkCounts = snapshot.dimChunkCounts ?? computedChunks
      const dimForceCounts = snapshot.dimForceCounts ?? computedForce
      const dimMachineCounts = snapshot.dimMachineCounts ?? computedMachines
      const nextDim = pickBestDim(dims, dimChunkCounts, dimForceCounts, dimMachineCounts, players, state.selectedDim)
      return {
        dimensions: dims,
        subChunks,
        machines,
        players,
        entities,
        warps,
        dimChunkCounts,
        dimForceCounts,
        dimMachineCounts,
        loadedDims,
        loadingDim: null,
        localDemoMode: force ? false : state.localDemoMode,
        serverTick: snapshot.serverTick ?? 0,
        tps: snapshot.tps ?? 20,
        updatedAt: snapshot.updatedAt ?? Date.now(),
        selectedDim: nextDim,
        revision: state.revision + 1,
      }
    }),

  enterLocalDemo: (snapshot) =>
    set((state) => {
      const subChunks: Record<string, worldModel.WorldSubChunk> = {}
      const loadedDims: Record<number, boolean> = {}
      for (const sc of snapshot.subChunks || []) {
        subChunks[makeSubChunkKey(sc.dim, sc.cx, sc.cy, sc.cz)] = sc
        loadedDims[sc.dim] = true
      }
      const machines: Record<string, worldModel.WorldMachine> = {}
      for (const m of snapshot.machines || []) {
        machines[m.id] = m
        loadedDims[m.dim] = true
      }
      const players: Record<string, worldModel.WorldPlayer> = {}
      for (const p of snapshot.players || []) {
        players[p.name] = p
      }
      const dims = snapshot.dimensions || []
      return {
        dimensions: dims,
        subChunks,
        machines,
        players,
        warps: snapshot.warps || [],
        dimChunkCounts: snapshot.dimChunkCounts ?? {},
        dimForceCounts: snapshot.dimForceCounts ?? {},
        dimMachineCounts: snapshot.dimMachineCounts ?? {},
        loadedDims,
        loadingDim: null,
        localDemoMode: true,
        selectedDim: dims[0]?.dim ?? 0,
        selectedMachineId: null,
        followPlayerName: null,
        serverTick: snapshot.serverTick ?? 0,
        tps: snapshot.tps ?? 20,
        updatedAt: snapshot.updatedAt ?? Date.now(),
        revision: state.revision + 1,
      }
    }),

  exitLocalDemo: (liveMetaSnapshot) =>
    set((state) => {
      if (!liveMetaSnapshot) {
        return {
          localDemoMode: false,
          subChunks: {},
          machines: {},
          loadedDims: {},
          loadingDim: null,
          selectedMachineId: null,
          followPlayerName: null,
          revision: state.revision + 1,
        }
      }
      const players: Record<string, worldModel.WorldPlayer> = {}
      for (const p of liveMetaSnapshot.players || []) players[p.name] = p
      const entities: Record<string, worldModel.WorldEntity> = {}
      for (const e of liveMetaSnapshot.entities || []) entities[e.id] = e
      const dims = liveMetaSnapshot.dimensions || []
      const dimChunkCounts = liveMetaSnapshot.dimChunkCounts ?? {}
      const dimForceCounts = liveMetaSnapshot.dimForceCounts ?? {}
      const dimMachineCounts = liveMetaSnapshot.dimMachineCounts ?? {}
      const nextDim = pickBestDim(dims, dimChunkCounts, dimForceCounts, dimMachineCounts, players, 0)
      return {
        dimensions: dims,
        subChunks: {},
        machines: {},
        players,
        entities,
        warps: liveMetaSnapshot.warps || [],
        dimChunkCounts,
        dimForceCounts,
        dimMachineCounts,
        loadedDims: {},
        loadingDim: null,
        localDemoMode: false,
        selectedDim: nextDim,
        selectedMachineId: null,
        followPlayerName: null,
        serverTick: liveMetaSnapshot.serverTick ?? 0,
        tps: liveMetaSnapshot.tps ?? 20,
        updatedAt: liveMetaSnapshot.updatedAt ?? Date.now(),
        revision: state.revision + 1,
      }
    }),

  mergeDimData: (dim, dimSubChunks, dimMachines, counts) =>
    set((state) => {
      const subChunks: Record<string, worldModel.WorldSubChunk> = {}
      for (const [k, sc] of Object.entries(state.subChunks)) {
        if (sc.dim !== dim) subChunks[k] = sc
      }
      for (const sc of dimSubChunks) {
        subChunks[makeSubChunkKey(sc.dim, sc.cx, sc.cy, sc.cz)] = sc
      }

      const machines: Record<string, worldModel.WorldMachine> = {}
      for (const [k, m] of Object.entries(state.machines)) {
        if (m.dim !== dim) machines[k] = m
      }
      for (const m of dimMachines) {
        machines[m.id] = m
      }

      return {
        subChunks,
        machines,
        dimChunkCounts: counts?.dimChunkCounts ?? state.dimChunkCounts,
        dimForceCounts: counts?.dimForceCounts ?? state.dimForceCounts,
        dimMachineCounts: counts?.dimMachineCounts ?? state.dimMachineCounts,
        loadedDims: { ...state.loadedDims, [dim]: true },
        loadingDim: state.loadingDim === dim ? null : state.loadingDim,
        revision: state.revision + 1,
      }
    }),

  setLoadingDim: (dim) => set({ loadingDim: dim }),

  applyDelta: (delta) =>
    set((state) => {
      if (state.localDemoMode) return state
      let subChunks = state.subChunks
      if (delta.subChunks?.length || delta.removedSubChunks?.length) {
        let changed = false
        const next = { ...state.subChunks }
        if (delta.subChunks) {
          for (const sc of delta.subChunks) {
            if (sc.dim === state.selectedDim || state.loadedDims[sc.dim]) {
              next[makeSubChunkKey(sc.dim, sc.cx, sc.cy, sc.cz)] = sc
              changed = true
            }
          }
        }
        if (delta.removedSubChunks) {
          for (const key of delta.removedSubChunks) {
            if (key in next) {
              delete next[key]
              changed = true
            }
          }
        }
        if (changed) subChunks = next
      }

      let machines = state.machines
      if (delta.machines?.length || delta.removedMachines?.length) {
        let changed = false
        const next = { ...state.machines }
        if (delta.machines) {
          for (const m of delta.machines) {
            if (m.dim === state.selectedDim || state.loadedDims[m.dim]) {
              next[m.id] = m
              changed = true
            }
          }
        }
        if (delta.removedMachines) {
          for (const id of delta.removedMachines) {
            if (id in next) {
              delete next[id]
              changed = true
            }
          }
        }
        if (changed) machines = next
      }

      let players = state.players
      if (delta.players !== undefined) {
        players = {}
        for (const p of delta.players) {
          players[p.name] = p
        }
      }

      let entities = state.entities
      if (delta.entities !== undefined) {
        entities = {}
        for (const e of delta.entities) {
          entities[e.id] = e
        }
      }

      const warps = delta.warps !== undefined ? delta.warps : state.warps
      const dimensions = delta.dimensions ?? state.dimensions
      const dimChunkCounts = delta.dimChunkCounts ?? state.dimChunkCounts
      const dimForceCounts = delta.dimForceCounts ?? state.dimForceCounts
      const dimMachineCounts = delta.dimMachineCounts ?? state.dimMachineCounts
      const hasCurrentDim = dimensions.some((d) => d.dim === state.selectedDim)

      return {
        dimensions,
        subChunks,
        machines,
        players,
        entities,
        warps,
        dimChunkCounts,
        dimForceCounts,
        dimMachineCounts,
        serverTick: delta.serverTick ?? state.serverTick,
        tps: delta.tps ?? state.tps,
        updatedAt: delta.updatedAt ?? Date.now(),
        selectedDim: hasCurrentDim ? state.selectedDim : dimensions[0]?.dim ?? state.selectedDim,
        revision: state.revision + 1,
      }
    }),

  setSelectedDim: (dim) => set({ selectedDim: dim, selectedMachineId: null, followPlayerName: null }),
  setSelectedMachineId: (id) => set({ selectedMachineId: id }),
  setFollowPlayerName: (name) => set({ followPlayerName: name }),
  setCameraMode: (mode) => {
    writeStored("oni_world3d_cam", mode)
    set({ cameraMode: mode })
  },
  setShaderMode: (mode) => {
    writeStored("oni_world3d_shader", mode)
    set({ shaderMode: mode })
  },
  setTimeOfDay: (hour) => set({ timeOfDay: Math.max(0, Math.min(24, hour)) }),
  setShowMachineOverlays: (show) => set({ showMachineOverlays: show }),
}))
