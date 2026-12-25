export interface WorldDimensionMeta {
    dim: number
    name: string
}

export interface WorldSubChunk {
    dim: number
    cx: number
    cy: number
    cz: number
    hash: string
    /** True when this chunk is force-loaded (chunkloader / watched region) */
    forceLoaded?: boolean
    /** Index 0 is always "minecraft:air"; entries are "modid:blockname:meta" */
    palette: string[]
    /** Run-length encoded [paletteIdx, count, ...] covering 4096 voxels in y*256 + z*16 + x order */
    rle: number[]
}

export interface WorldWarp {
    name: string
    dim: number
    x: number
    y: number
    z: number
    yaw?: number
    pitch?: number
}

export interface WorldMachine {
    id: string
    dim: number
    x: number
    y: number
    z: number
    name: string
    kind: string
    facing: number
    active: boolean
    hasError: boolean
    progress?: number
    maxProgress?: number
    storedEU?: string
    maxEU?: string
    maintenanceProblems?: number
    info?: string[]
    updatedAt: number
}

export interface WorldPlayer {
    name: string
    uuid?: string
    dim: number
    x: number
    y: number
    z: number
    yaw: number
    pitch: number
    health?: number
    maxHealth?: number
    sneaking?: boolean
    flying?: boolean
    heldItem?: string
    updatedAt: number
}

export interface WorldSnapshot {
    dimensions: WorldDimensionMeta[]
    subChunks: WorldSubChunk[]
    machines: WorldMachine[]
    players: WorldPlayer[]
    warps?: WorldWarp[]
    serverTick?: number
    tps?: number
    updatedAt: number
}

export interface WorldDelta {
    dimensions?: WorldDimensionMeta[]
    subChunks?: WorldSubChunk[]
    removedSubChunks?: string[]
    machines?: WorldMachine[]
    removedMachines?: string[]
    players?: WorldPlayer[]
    warps?: WorldWarp[]
    serverTick?: number
    tps?: number
    updatedAt: number
}
