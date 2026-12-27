export interface WorldDimensionMeta {
    dim: number
    name: string
}

export interface WorldConduitStrand {
    /** "power" | "item" | "fluid" | "redstone" | "me" | "gas" */
    kind: string
    /** 6-bit ForgeDirection mask: bit 0=-Y, 1=+Y, 2=-Z, 3=+Z, 4=-X, 5=+X */
    conduitMask: number
    /** 6-bit ForgeDirection mask for external connections (shows connector plate) */
    extMask: number
}

export interface WorldOcScreen {
    /** Multi-block screen size in blocks */
    widthBlocks: number
    heightBlocks: number
    /** OC screen tier: 0=T1, 1=T2, 2=T3 */
    tier: number
    /** ForgeDirection yaw: 2=N(-Z), 3=S(+Z), 4=W(-X), 5=E(+X) */
    yaw: number
    /** ForgeDirection pitch: 0=DOWN(-Y), 1=UP(+Y), 2=NORTH (vertical wall) */
    pitch: number
    /** Whether the screen is currently powered on */
    powered: boolean
    /** Text buffer columns & rows */
    cols: number
    rows: number
    /** One string per row (length = rows) */
    lines: string[]
    /** Optional per-row RLE color spans: [count, fgRgbInt, bgRgbInt, ...] */
    colors?: number[][]
}

export interface WorldDrawerSlot {
    /** Slot index (0 for 1x1, 0..1 for 1x2, 0..3 for 2x2) */
    slot: number
    /** Registry ID + meta (e.g. "minecraft:cobblestone:0" or "gregtech:gt.metaitem.01:11035") */
    id: string
    /** Display name fallback */
    name: string
    /** Stored item count */
    count: number
    /** True when item is an ItemBlock (render directly from block atlas.png) */
    isBlock?: boolean
    /** Optional item-atlas icon key (e.g. "gregtech:materialicons/metallic/ingot" or "minecraft:diamond") */
    icon?: string
    /** Optional RGB hex tint (e.g. GregTech material mRGBa "#d4af37") */
    tint?: string
}

export interface WorldTileVisual {
    /** Local subchunk voxel index: y*256 + z*16 + x (0..4095) */
    idx: number
    type: "gt_machine" | "gt_pipe" | "gt_frame" | "eio_conduit" | "te_faces"
    /** True when te_faces should render on alpha-cutout layer (e.g. Forestry TileLeaves / CropsNH) */
    cutout?: boolean
    /** True when te_faces should render as crossed-X plant/crop billboards (e.g. CropsNH) */
    cross?: boolean
    /** True when te_faces should render as an inset 3D chest box with front latch (e.g. IronChest) */
    chest?: boolean
    /** Optional non-full custom 3D model hint */
    model?:
        | "forestry_machine"
        | "launch_pad"
        | "nasa_workbench"
        | "amazing_trophy"
        | "tf_trophy"
        | "sign"
        | "clipboard"
        | "tt_repairer"
        | "tc_alembic"
        | "tc_thaumatorium"
        | "tc_pillar"
        | "tc_node_stabilizer"
        | "tc_node_converter"
        | "tc_table"
        | "tc_arcane_workbench"
        | "tc_research_table"
        | "bot_pool"
        | "bot_spreader"
        | "bot_altar"
    /** Forestry RenderMachine subtype ("carpenter" | "centrifuge" | "squeezer" | "fermenter" | "still" | "bottler" | "moistener") */
    forestryKind?: string
    /** Sign / Clipboard text lines (4 lines for vanilla & Et Futurum signs) */
    signLines?: string[]
    /** Clipboard checkbox states (0=empty, 1=checked green, 2=crossed red) */
    signStates?: number[]
    /** True if this sign is wall-mounted rather than standing on a post */
    signWall?: boolean
    /** StorageDrawers stored item slots (1..4) for front-face item icon + count display */
    drawerSlots?: WorldDrawerSlot[]
    /** Total drawer slot count (1, 2, or 4) */
    drawerCount?: number
    /** Continuous yaw/pitch in degrees (e.g. Botania Mana Spreader) */
    rotX?: number
    rotY?: number
    /** Trophy subtype/ID (TF skullType 0..8 or AmazingTrophies ID) */
    trophyId?: string
    /** Trophy skullType (0..8 for TwilightForest boss heads) */
    trophyType?: number
    /** Trophy yaw rotation step (0..15, each 22.5 deg) */
    trophyRot?: number
    /** Optional GT/Logistics/OC pipe sub-kind for authentic collars, glass frames, and open ends */
    pipeKind?: "item" | "fluid" | "cable" | "logistics" | "oc_cable"
    /** Exact pipe texture icon key (e.g. "i:logisticspipes:pipes/new_texture/crafting") */
    pipeTex?: string
    /** GT tier: -2=Steel, -1=Bronze, 0=ULV, 1=LV, 2=MV, 3=HV, 4=EV, 5=IV, 6=LuV, 7=ZPM, 8=UV */
    tier?: number
    /** ForgeDirection ordinal: 0=-Y, 1=+Y, 2=-Z(N), 3=+Z(S), 4=-X(W), 5=+X(E) */
    facing?: number
    /** GT5u ExtendedFacing Rotation index: 0=NORMAL, 1=CLOCKWISE, 2=UPSIDE_DOWN, 3=COUNTER_CLOCKWISE */
    rot?: number
    /** GT5u ExtendedFacing Flip index: 0=NONE, 1=HORIZONTAL, 2=VERTICAL, 3=BOTH */
    flip?: number
    active?: boolean
    /** GT front overlay identifier (fallback when sides is absent) */
    overlay?: string
    /**
     * Exact 6-face stacked texture layers from GT5u BaseMetaTileEntity.getTexture(block, side).
     * Indexed by ForgeDirection ordinal: [0=-Y, 1=+Y, 2=-Z(N), 3=+Z(S), 4=-X(W), 5=+X(E)].
     * Each entry is "i:<domain>:<path>[#<rrggbb>][!][^]" (icon + optional tint + glow + useExtFacing)
     * or "b:<modid:block:meta>[@side][#<rrggbb>]" (copied multiblock casing block).
     */
    sides?: string[][]
    /** 6-bit ForgeDirection real pipe connection bitmask */
    connMask?: number
    /** Pipe/wire diameter 0.15..0.88 */
    thickness?: number
    /** Real RGB hex color (conductor metal hex for cables, spray or material hex for pipes) */
    color?: string
    /** Explicit spray-paint dye hex for GT cables/pipes (distinct from conductor metal color) */
    sprayColor?: string
    insulated?: boolean
    /** EnderIO facade block ID ("modid:block:meta") */
    facade?: string
    /** EnderIO conduits inside this bundle */
    conduits?: WorldConduitStrand[]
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
    /** Exact in-game TileEntity visual states (GT machines/pipes/frames, EnderIO conduit bundles) */
    teVisuals?: WorldTileVisual[]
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
    /** Live OpenComputers multi-block screen buffer (only on origin Screen TE) */
    ocScreen?: WorldOcScreen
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

export interface WorldEntity {
    id: string
    /** "rocket" | "cargo_rocket" | "lander" | "buggy" */
    kind: string
    name: string
    dim: number
    x: number
    y: number
    z: number
    yaw: number
    pitch: number
    /** Rocket tier 1..8 (0 for non-tiered entities) */
    tier?: number
    /** Galacticraft launchPhase: 0=unignited on pad, 1=ignited countdown, 2=launched */
    launchPhase?: number
    fuel?: number
    maxFuel?: number
    updatedAt: number
}

export interface WorldSnapshot {
    dimensions: WorldDimensionMeta[]
    subChunks: WorldSubChunk[]
    machines: WorldMachine[]
    players: WorldPlayer[]
    entities?: WorldEntity[]
    warps?: WorldWarp[]
    /** Per-dimension counts sent in lightweight metadata init before lazy-loading subchunks */
    dimChunkCounts?: Record<string, number>
    dimForceCounts?: Record<string, number>
    dimMachineCounts?: Record<string, number>
    /** True when subChunks/machines were omitted for lazy per-dimension HTTP fetching */
    lazy?: boolean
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
    entities?: WorldEntity[]
    warps?: WorldWarp[]
    dimChunkCounts?: Record<string, number>
    dimForceCounts?: Record<string, number>
    dimMachineCounts?: Record<string, number>
    serverTick?: number
    tps?: number
    updatedAt: number
}
