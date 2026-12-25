export function isWorldDimensionMeta(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
        typeof typedObj === "object" ||
        typeof typedObj === "function") &&
        typeof typedObj["dim"] === "number" &&
        typeof typedObj["name"] === "string");
}
export function isWorldConduitStrand(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
        typeof typedObj === "object" ||
        typeof typedObj === "function") &&
        typeof typedObj["kind"] === "string" &&
        typeof typedObj["conduitMask"] === "number" &&
        typeof typedObj["extMask"] === "number");
}
export function isWorldTileVisual(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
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
        (typeof typedObj["pipeKind"] === "undefined" ||
            typedObj["pipeKind"] === "item" ||
            typedObj["pipeKind"] === "fluid" ||
            typedObj["pipeKind"] === "cable" ||
            typedObj["pipeKind"] === "logistics") &&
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
                typedObj["sides"].every((e) => Array.isArray(e) &&
                    e.every((e) => typeof e === "string"))) &&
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
                typedObj["conduits"].every((e) => isWorldConduitStrand(e))));
}
export function isWorldSubChunk(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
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
        typedObj["palette"].every((e) => typeof e === "string") &&
        Array.isArray(typedObj["rle"]) &&
        typedObj["rle"].every((e) => typeof e === "number") &&
        (typeof typedObj["teVisuals"] === "undefined" ||
            Array.isArray(typedObj["teVisuals"]) &&
                typedObj["teVisuals"].every((e) => isWorldTileVisual(e))));
}
export function isWorldWarp(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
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
            typeof typedObj["pitch"] === "number"));
}
export function isWorldMachine(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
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
                typedObj["info"].every((e) => typeof e === "string")) &&
        typeof typedObj["updatedAt"] === "number");
}
export function isWorldPlayer(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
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
        typeof typedObj["updatedAt"] === "number");
}
export function isWorldSnapshot(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
        typeof typedObj === "object" ||
        typeof typedObj === "function") &&
        Array.isArray(typedObj["dimensions"]) &&
        typedObj["dimensions"].every((e) => isWorldDimensionMeta(e)) &&
        Array.isArray(typedObj["subChunks"]) &&
        typedObj["subChunks"].every((e) => isWorldSubChunk(e)) &&
        Array.isArray(typedObj["machines"]) &&
        typedObj["machines"].every((e) => isWorldMachine(e)) &&
        Array.isArray(typedObj["players"]) &&
        typedObj["players"].every((e) => isWorldPlayer(e)) &&
        (typeof typedObj["warps"] === "undefined" ||
            Array.isArray(typedObj["warps"]) &&
                typedObj["warps"].every((e) => isWorldWarp(e))) &&
        (typeof typedObj["dimChunkCounts"] === "undefined" ||
            (typedObj["dimChunkCounts"] !== null &&
                typeof typedObj["dimChunkCounts"] === "object" ||
                typeof typedObj["dimChunkCounts"] === "function") &&
                Object.entries(typedObj["dimChunkCounts"])
                    .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["dimForceCounts"] === "undefined" ||
            (typedObj["dimForceCounts"] !== null &&
                typeof typedObj["dimForceCounts"] === "object" ||
                typeof typedObj["dimForceCounts"] === "function") &&
                Object.entries(typedObj["dimForceCounts"])
                    .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["dimMachineCounts"] === "undefined" ||
            (typedObj["dimMachineCounts"] !== null &&
                typeof typedObj["dimMachineCounts"] === "object" ||
                typeof typedObj["dimMachineCounts"] === "function") &&
                Object.entries(typedObj["dimMachineCounts"])
                    .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["lazy"] === "undefined" ||
            typedObj["lazy"] === false ||
            typedObj["lazy"] === true) &&
        (typeof typedObj["serverTick"] === "undefined" ||
            typeof typedObj["serverTick"] === "number") &&
        (typeof typedObj["tps"] === "undefined" ||
            typeof typedObj["tps"] === "number") &&
        typeof typedObj["updatedAt"] === "number");
}
export function isWorldDelta(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
        typeof typedObj === "object" ||
        typeof typedObj === "function") &&
        (typeof typedObj["dimensions"] === "undefined" ||
            Array.isArray(typedObj["dimensions"]) &&
                typedObj["dimensions"].every((e) => isWorldDimensionMeta(e))) &&
        (typeof typedObj["subChunks"] === "undefined" ||
            Array.isArray(typedObj["subChunks"]) &&
                typedObj["subChunks"].every((e) => isWorldSubChunk(e))) &&
        (typeof typedObj["removedSubChunks"] === "undefined" ||
            Array.isArray(typedObj["removedSubChunks"]) &&
                typedObj["removedSubChunks"].every((e) => typeof e === "string")) &&
        (typeof typedObj["machines"] === "undefined" ||
            Array.isArray(typedObj["machines"]) &&
                typedObj["machines"].every((e) => isWorldMachine(e))) &&
        (typeof typedObj["removedMachines"] === "undefined" ||
            Array.isArray(typedObj["removedMachines"]) &&
                typedObj["removedMachines"].every((e) => typeof e === "string")) &&
        (typeof typedObj["players"] === "undefined" ||
            Array.isArray(typedObj["players"]) &&
                typedObj["players"].every((e) => isWorldPlayer(e))) &&
        (typeof typedObj["warps"] === "undefined" ||
            Array.isArray(typedObj["warps"]) &&
                typedObj["warps"].every((e) => isWorldWarp(e))) &&
        (typeof typedObj["dimChunkCounts"] === "undefined" ||
            (typedObj["dimChunkCounts"] !== null &&
                typeof typedObj["dimChunkCounts"] === "object" ||
                typeof typedObj["dimChunkCounts"] === "function") &&
                Object.entries(typedObj["dimChunkCounts"])
                    .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["dimForceCounts"] === "undefined" ||
            (typedObj["dimForceCounts"] !== null &&
                typeof typedObj["dimForceCounts"] === "object" ||
                typeof typedObj["dimForceCounts"] === "function") &&
                Object.entries(typedObj["dimForceCounts"])
                    .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["dimMachineCounts"] === "undefined" ||
            (typedObj["dimMachineCounts"] !== null &&
                typeof typedObj["dimMachineCounts"] === "object" ||
                typeof typedObj["dimMachineCounts"] === "function") &&
                Object.entries(typedObj["dimMachineCounts"])
                    .every(([key, value]) => (typeof value === "number" &&
                    typeof key === "string"))) &&
        (typeof typedObj["serverTick"] === "undefined" ||
            typeof typedObj["serverTick"] === "number") &&
        (typeof typedObj["tps"] === "undefined" ||
            typeof typedObj["tps"] === "number") &&
        typeof typedObj["updatedAt"] === "number");
}
