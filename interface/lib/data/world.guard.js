export function isWorldDimensionMeta(obj) {
    const typedObj = obj;
    return ((typedObj !== null &&
        typeof typedObj === "object" ||
        typeof typedObj === "function") &&
        typeof typedObj["dim"] === "number" &&
        typeof typedObj["name"] === "string");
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
        Array.isArray(typedObj["palette"]) &&
        typedObj["palette"].every((e) => typeof e === "string") &&
        Array.isArray(typedObj["rle"]) &&
        typedObj["rle"].every((e) => typeof e === "number"));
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
        (typeof typedObj["serverTick"] === "undefined" ||
            typeof typedObj["serverTick"] === "number") &&
        (typeof typedObj["tps"] === "undefined" ||
            typeof typedObj["tps"] === "number") &&
        typeof typedObj["updatedAt"] === "number");
}
