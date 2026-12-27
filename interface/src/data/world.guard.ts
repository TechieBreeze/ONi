/*
 * Generated type guards for "world.ts".
 * WARNING: Do not manually change this file.
 */
import { WorldDimensionMeta, WorldConduitStrand, WorldOcScreen, WorldTileVisual, WorldSubChunk, WorldWarp, WorldMachine, WorldPlayer, WorldEntity, WorldSnapshot, WorldDelta } from "./world";

export function isWorldDimensionMeta(obj: unknown): obj is WorldDimensionMeta {
    const typedObj = obj as WorldDimensionMeta
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["dim"] === "number" &&
        typeof typedObj["name"] === "string"
    )
}

export function isWorldConduitStrand(obj: unknown): obj is WorldConduitStrand {
    const typedObj = obj as WorldConduitStrand
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["kind"] === "string" &&
        typeof typedObj["conduitMask"] === "number" &&
        typeof typedObj["extMask"] === "number"
    )
}

export function isWorldOcScreen(obj: unknown): obj is WorldOcScreen {
    const typedObj = obj as WorldOcScreen
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["widthBlocks"] === "number" &&
        typeof typedObj["heightBlocks"] === "number" &&
        typeof typedObj["tier"] === "number" &&
        typeof typedObj["yaw"] === "number" &&
        typeof typedObj["pitch"] === "number" &&
        typeof typedObj["powered"] === "boolean" &&
        typeof typedObj["cols"] === "number" &&
        typeof typedObj["rows"] === "number" &&
        Array.isArray(typedObj["lines"]) &&
        typedObj["lines"].every((e: any) =>
            typeof e === "string"
        ) &&
        (typeof typedObj["colors"] === "undefined" ||
            Array.isArray(typedObj["colors"]) &&
            typedObj["colors"].every((e: any) =>
                Array.isArray(e) &&
                e.every((e: any) =>
                    typeof e === "number"
                )
            ))
    )
}

export function isWorldTileVisual(obj: unknown): obj is WorldTileVisual {
    const typedObj = obj as WorldTileVisual
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["idx"] === "number" &&
        (typedObj["type"] === "gt_machine" ||
            typedObj["type"] === "gt_pipe" ||
            typedObj["type"] === "gt_frame" ||
            typedObj["type"] === "eio_conduit" ||
            typedObj["type"] === "te_faces") &&
        (typeof typedObj["cutout"] === "undefined" ||
            typedObj["cutout"] === false ||
            typedObj["cutout"] === true) &&
        (typeof typedObj["cross"] === "undefined" ||
            typedObj["cross"] === false ||
            typedObj["cross"] === true) &&
        (typeof typedObj["chest"] === "undefined" ||
            typedObj["chest"] === false ||
            typedObj["chest"] === true) &&
        (typeof typedObj["model"] === "undefined" ||
            typedObj["model"] === "forestry_machine" ||
            typedObj["model"] === "launch_pad" ||
            typedObj["model"] === "nasa_workbench") &&
        (typeof typedObj["pipeKind"] === "undefined" ||
            typedObj["pipeKind"] === "item" ||
            typedObj["pipeKind"] === "fluid" ||
            typedObj["pipeKind"] === "cable" ||
            typedObj["pipeKind"] === "logistics" ||
            typedObj["pipeKind"] === "oc_cable") &&
        (typeof typedObj["tier"] === "undefined" ||
            typeof typedObj["tier"] === "number") &&
        (typeof typedObj["facing"] === "undefined" ||
            typeof typedObj["facing"] === "number") &&
        (typeof typedObj["active"] === "undefined" ||
            typedObj["active"] === false ||
            typedObj["active"] === true) &&
        (typeof typedObj["overlay"] === "undefined" ||
            typeof typedObj["overlay"] === "string") &&
        (typeof typedObj["sides"] === "undefined" ||
            Array.isArray(typedObj["sides"]) &&
            typedObj["sides"].every((e: any) =>
                Array.isArray(e) &&
                e.every((e: any) =>
                    typeof e === "string"
                )
            )) &&
        (typeof typedObj["connMask"] === "undefined" ||
            typeof typedObj["connMask"] === "number") &&
        (typeof typedObj["thickness"] === "undefined" ||
            typeof typedObj["thickness"] === "number") &&
        (typeof typedObj["color"] === "undefined" ||
            typeof typedObj["color"] === "string") &&
        (typeof typedObj["insulated"] === "undefined" ||
            typedObj["insulated"] === false ||
            typedObj["insulated"] === true) &&
        (typeof typedObj["facade"] === "undefined" ||
            typeof typedObj["facade"] === "string") &&
        (typeof typedObj["conduits"] === "undefined" ||
            Array.isArray(typedObj["conduits"]) &&
            typedObj["conduits"].every((e: any) =>
                isWorldConduitStrand(e) as boolean
            ))
    )
}

export function isWorldSubChunk(obj: unknown): obj is WorldSubChunk {
    const typedObj = obj as WorldSubChunk
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["dim"] === "number" &&
        typeof typedObj["cx"] === "number" &&
        typeof typedObj["cy"] === "number" &&
        typeof typedObj["cz"] === "number" &&
        typeof typedObj["hash"] === "string" &&
        (typeof typedObj["forceLoaded"] === "undefined" ||
            typedObj["forceLoaded"] === false ||
            typedObj["forceLoaded"] === true) &&
        Array.isArray(typedObj["palette"]) &&
        typedObj["palette"].every((e: any) =>
            typeof e === "string"
        ) &&
        Array.isArray(typedObj["rle"]) &&
        typedObj["rle"].every((e: any) =>
            typeof e === "number"
        ) &&
        (typeof typedObj["teVisuals"] === "undefined" ||
            Array.isArray(typedObj["teVisuals"]) &&
            typedObj["teVisuals"].every((e: any) =>
                isWorldTileVisual(e) as boolean
            ))
    )
}

export function isWorldWarp(obj: unknown): obj is WorldWarp {
    const typedObj = obj as WorldWarp
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["name"] === "string" &&
        typeof typedObj["dim"] === "number" &&
        typeof typedObj["x"] === "number" &&
        typeof typedObj["y"] === "number" &&
        typeof typedObj["z"] === "number" &&
        (typeof typedObj["yaw"] === "undefined" ||
            typeof typedObj["yaw"] === "number") &&
        (typeof typedObj["pitch"] === "undefined" ||
            typeof typedObj["pitch"] === "number")
    )
}

export function isWorldMachine(obj: unknown): obj is WorldMachine {
    const typedObj = obj as WorldMachine
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["id"] === "string" &&
        typeof typedObj["dim"] === "number" &&
        typeof typedObj["x"] === "number" &&
        typeof typedObj["y"] === "number" &&
        typeof typedObj["z"] === "number" &&
        typeof typedObj["name"] === "string" &&
        typeof typedObj["kind"] === "string" &&
        typeof typedObj["facing"] === "number" &&
        typeof typedObj["active"] === "boolean" &&
        typeof typedObj["hasError"] === "boolean" &&
        (typeof typedObj["progress"] === "undefined" ||
            typeof typedObj["progress"] === "number") &&
        (typeof typedObj["maxProgress"] === "undefined" ||
            typeof typedObj["maxProgress"] === "number") &&
        (typeof typedObj["storedEU"] === "undefined" ||
            typeof typedObj["storedEU"] === "string") &&
        (typeof typedObj["maxEU"] === "undefined" ||
            typeof typedObj["maxEU"] === "string") &&
        (typeof typedObj["maintenanceProblems"] === "undefined" ||
            typeof typedObj["maintenanceProblems"] === "number") &&
        (typeof typedObj["info"] === "undefined" ||
            Array.isArray(typedObj["info"]) &&
            typedObj["info"].every((e: any) =>
                typeof e === "string"
            )) &&
        (typeof typedObj["ocScreen"] === "undefined" ||
            isWorldOcScreen(typedObj["ocScreen"]) as boolean) &&
        typeof typedObj["updatedAt"] === "number"
    )
}

export function isWorldPlayer(obj: unknown): obj is WorldPlayer {
    const typedObj = obj as WorldPlayer
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["name"] === "string" &&
        (typeof typedObj["uuid"] === "undefined" ||
            typeof typedObj["uuid"] === "string") &&
        typeof typedObj["dim"] === "number" &&
        typeof typedObj["x"] === "number" &&
        typeof typedObj["y"] === "number" &&
        typeof typedObj["z"] === "number" &&
        typeof typedObj["yaw"] === "number" &&
        typeof typedObj["pitch"] === "number" &&
        (typeof typedObj["health"] === "undefined" ||
            typeof typedObj["health"] === "number") &&
        (typeof typedObj["maxHealth"] === "undefined" ||
            typeof typedObj["maxHealth"] === "number") &&
        (typeof typedObj["sneaking"] === "undefined" ||
            typedObj["sneaking"] === false ||
            typedObj["sneaking"] === true) &&
        (typeof typedObj["flying"] === "undefined" ||
            typedObj["flying"] === false ||
            typedObj["flying"] === true) &&
        (typeof typedObj["heldItem"] === "undefined" ||
            typeof typedObj["heldItem"] === "string") &&
        typeof typedObj["updatedAt"] === "number"
    )
}

export function isWorldEntity(obj: unknown): obj is WorldEntity {
    const typedObj = obj as WorldEntity
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typeof typedObj["id"] === "string" &&
        typeof typedObj["kind"] === "string" &&
        typeof typedObj["name"] === "string" &&
        typeof typedObj["dim"] === "number" &&
        typeof typedObj["x"] === "number" &&
        typeof typedObj["y"] === "number" &&
        typeof typedObj["z"] === "number" &&
        typeof typedObj["yaw"] === "number" &&
        typeof typedObj["pitch"] === "number" &&
        (typeof typedObj["tier"] === "undefined" ||
            typeof typedObj["tier"] === "number") &&
        (typeof typedObj["launchPhase"] === "undefined" ||
            typeof typedObj["launchPhase"] === "number") &&
        (typeof typedObj["fuel"] === "undefined" ||
            typeof typedObj["fuel"] === "number") &&
        (typeof typedObj["maxFuel"] === "undefined" ||
            typeof typedObj["maxFuel"] === "number") &&
        typeof typedObj["updatedAt"] === "number"
    )
}

export function isWorldSnapshot(obj: unknown): obj is WorldSnapshot {
    const typedObj = obj as WorldSnapshot
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        Array.isArray(typedObj["dimensions"]) &&
        typedObj["dimensions"].every((e: any) =>
            isWorldDimensionMeta(e) as boolean
        ) &&
        Array.isArray(typedObj["subChunks"]) &&
        typedObj["subChunks"].every((e: any) =>
            isWorldSubChunk(e) as boolean
        ) &&
        Array.isArray(typedObj["machines"]) &&
        typedObj["machines"].every((e: any) =>
            isWorldMachine(e) as boolean
        ) &&
        Array.isArray(typedObj["players"]) &&
        typedObj["players"].every((e: any) =>
            isWorldPlayer(e) as boolean
        ) &&
        (typeof typedObj["entities"] === "undefined" ||
            Array.isArray(typedObj["entities"]) &&
            typedObj["entities"].every((e: any) =>
                isWorldEntity(e) as boolean
            )) &&
        (typeof typedObj["warps"] === "undefined" ||
            Array.isArray(typedObj["warps"]) &&
            typedObj["warps"].every((e: any) =>
                isWorldWarp(e) as boolean
            )) &&
        (typeof typedObj["dimChunkCounts"] === "undefined" ||
            (typedObj["dimChunkCounts"] !== null &&
                typeof typedObj["dimChunkCounts"] === "object" ||
                typeof typedObj["dimChunkCounts"] === "function") &&
            Object.entries<any>(typedObj["dimChunkCounts"])
                .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["dimForceCounts"] === "undefined" ||
            (typedObj["dimForceCounts"] !== null &&
                typeof typedObj["dimForceCounts"] === "object" ||
                typeof typedObj["dimForceCounts"] === "function") &&
            Object.entries<any>(typedObj["dimForceCounts"])
                .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["dimMachineCounts"] === "undefined" ||
            (typedObj["dimMachineCounts"] !== null &&
                typeof typedObj["dimMachineCounts"] === "object" ||
                typeof typedObj["dimMachineCounts"] === "function") &&
            Object.entries<any>(typedObj["dimMachineCounts"])
                .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["lazy"] === "undefined" ||
            typedObj["lazy"] === false ||
            typedObj["lazy"] === true) &&
        (typeof typedObj["serverTick"] === "undefined" ||
            typeof typedObj["serverTick"] === "number") &&
        (typeof typedObj["tps"] === "undefined" ||
            typeof typedObj["tps"] === "number") &&
        typeof typedObj["updatedAt"] === "number"
    )
}

export function isWorldDelta(obj: unknown): obj is WorldDelta {
    const typedObj = obj as WorldDelta
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        (typeof typedObj["dimensions"] === "undefined" ||
            Array.isArray(typedObj["dimensions"]) &&
            typedObj["dimensions"].every((e: any) =>
                isWorldDimensionMeta(e) as boolean
            )) &&
        (typeof typedObj["subChunks"] === "undefined" ||
            Array.isArray(typedObj["subChunks"]) &&
            typedObj["subChunks"].every((e: any) =>
                isWorldSubChunk(e) as boolean
            )) &&
        (typeof typedObj["removedSubChunks"] === "undefined" ||
            Array.isArray(typedObj["removedSubChunks"]) &&
            typedObj["removedSubChunks"].every((e: any) =>
                typeof e === "string"
            )) &&
        (typeof typedObj["machines"] === "undefined" ||
            Array.isArray(typedObj["machines"]) &&
            typedObj["machines"].every((e: any) =>
                isWorldMachine(e) as boolean
            )) &&
        (typeof typedObj["removedMachines"] === "undefined" ||
            Array.isArray(typedObj["removedMachines"]) &&
            typedObj["removedMachines"].every((e: any) =>
                typeof e === "string"
            )) &&
        (typeof typedObj["players"] === "undefined" ||
            Array.isArray(typedObj["players"]) &&
            typedObj["players"].every((e: any) =>
                isWorldPlayer(e) as boolean
            )) &&
        (typeof typedObj["entities"] === "undefined" ||
            Array.isArray(typedObj["entities"]) &&
            typedObj["entities"].every((e: any) =>
                isWorldEntity(e) as boolean
            )) &&
        (typeof typedObj["warps"] === "undefined" ||
            Array.isArray(typedObj["warps"]) &&
            typedObj["warps"].every((e: any) =>
                isWorldWarp(e) as boolean
            )) &&
        (typeof typedObj["dimChunkCounts"] === "undefined" ||
            (typedObj["dimChunkCounts"] !== null &&
                typeof typedObj["dimChunkCounts"] === "object" ||
                typeof typedObj["dimChunkCounts"] === "function") &&
            Object.entries<any>(typedObj["dimChunkCounts"])
                .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["dimForceCounts"] === "undefined" ||
            (typedObj["dimForceCounts"] !== null &&
                typeof typedObj["dimForceCounts"] === "object" ||
                typeof typedObj["dimForceCounts"] === "function") &&
            Object.entries<any>(typedObj["dimForceCounts"])
                .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["dimMachineCounts"] === "undefined" ||
            (typedObj["dimMachineCounts"] !== null &&
                typeof typedObj["dimMachineCounts"] === "object" ||
                typeof typedObj["dimMachineCounts"] === "function") &&
            Object.entries<any>(typedObj["dimMachineCounts"])
                .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["serverTick"] === "undefined" ||
            typeof typedObj["serverTick"] === "number") &&
        (typeof typedObj["tps"] === "undefined" ||
            typeof typedObj["tps"] === "number") &&
        typeof typedObj["updatedAt"] === "number"
    )
}
