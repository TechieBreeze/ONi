import { create } from "zustand"
import type { worldModel } from "@oni/interface"

export type CameraMode = "orbit" | "fly"

export function makeSubChunkKey(dim: number, cx: number, cy: number, cz: number): string {
  return `${dim}:${cx}:${cy}:${cz}`
}

interface WorldState {
  dimensions: worldModel.WorldDimensionMeta[]
  subChunks: Record<string, worldModel.WorldSubChunk>
  machines: Record<string, worldModel.WorldMachine>
  players: Record<string, worldModel.WorldPlayer>
  serverTick: number
  tps: number
  updatedAt: number
  revision: number

  selectedDim: number
  selectedMachineId: string | null
  followPlayerName: string | null
  cameraMode: CameraMode

  setSnapshot: (snapshot: worldModel.WorldSnapshot) => void
  applyDelta: (delta: worldModel.WorldDelta) => void
  setSelectedDim: (dim: number) => void
  setSelectedMachineId: (id: string | null) => void
  setFollowPlayerName: (name: string | null) => void
  setCameraMode: (mode: CameraMode) => void
}

export const useWorldStore = create<WorldState>((set) => ({
  dimensions: [],
  subChunks: {},
  machines: {},
  players: {},
  serverTick: 0,
  tps: 20,
  updatedAt: 0,
  revision: 0,

  selectedDim: 0,
  selectedMachineId: null,
  followPlayerName: null,
  cameraMode: "orbit",

  setSnapshot: (snapshot) =>
    set((state) => {
      const subChunks: Record<string, worldModel.WorldSubChunk> = {}
      for (const sc of snapshot.subChunks || []) {
        subChunks[makeSubChunkKey(sc.dim, sc.cx, sc.cy, sc.cz)] = sc
      }
      const machines: Record<string, worldModel.WorldMachine> = {}
      for (const m of snapshot.machines || []) {
        machines[m.id] = m
      }
      const players: Record<string, worldModel.WorldPlayer> = {}
      for (const p of snapshot.players || []) {
        players[p.name] = p
      }
      const dims = snapshot.dimensions || []
      const hasCurrentDim = dims.some((d) => d.dim === state.selectedDim)
      return {
        dimensions: dims,
        subChunks,
        machines,
        players,
        serverTick: snapshot.serverTick ?? 0,
        tps: snapshot.tps ?? 20,
        updatedAt: snapshot.updatedAt ?? Date.now(),
        selectedDim: hasCurrentDim ? state.selectedDim : dims[0]?.dim ?? 0,
        revision: state.revision + 1,
      }
    }),

  applyDelta: (delta) =>
    set((state) => {
      let subChunks = state.subChunks
      if (delta.subChunks?.length || delta.removedSubChunks?.length) {
        subChunks = { ...state.subChunks }
        if (delta.subChunks) {
          for (const sc of delta.subChunks) {
            subChunks[makeSubChunkKey(sc.dim, sc.cx, sc.cy, sc.cz)] = sc
          }
        }
        if (delta.removedSubChunks) {
          for (const key of delta.removedSubChunks) {
            delete subChunks[key]
          }
        }
      }

      let machines = state.machines
      if (delta.machines?.length || delta.removedMachines?.length) {
        machines = { ...state.machines }
        if (delta.machines) {
          for (const m of delta.machines) {
            machines[m.id] = m
          }
        }
        if (delta.removedMachines) {
          for (const id of delta.removedMachines) {
            delete machines[id]
          }
        }
      }

      let players = state.players
      if (delta.players !== undefined) {
        players = {}
        for (const p of delta.players) {
          players[p.name] = p
        }
      }

      const dimensions = delta.dimensions ?? state.dimensions
      const hasCurrentDim = dimensions.some((d) => d.dim === state.selectedDim)

      return {
        dimensions,
        subChunks,
        machines,
        players,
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
  setCameraMode: (mode) => set({ cameraMode: mode }),
}))
