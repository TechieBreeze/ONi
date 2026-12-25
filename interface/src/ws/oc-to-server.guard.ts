/*
 * Generated type guards for "oc-to-server.ts".
 * WARNING: Do not manually change this file.
 */
import { AuthRequest, DataCommonSet, DataAeItemList, DataAeItemsChunk, DataAeItemsDelta, DataAeCpuList, AeOrderResult, DataGtMachine, DataEu, DataFluid, DataRedstone, DataEventAdd, DataEventSet, DataBotComponent, Log } from "./oc-to-server";

export function isAuthRequest(obj: unknown): obj is AuthRequest {
    const typedObj = obj as AuthRequest
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "AuthRequest" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["token"] === "string"
    )
}

export function isDataCommonSet(obj: unknown): obj is DataCommonSet {
    const typedObj = obj as DataCommonSet
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataCommonSet" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["uuid"] === "string" &&
        (typeof typedObj["data"]["name"] === "undefined" ||
            typeof typedObj["data"]["name"] === "string") &&
        (typeof typedObj["data"]["description"] === "undefined" ||
            typeof typedObj["data"]["description"] === "string") &&
        (typeof typedObj["data"]["unit"] === "undefined" ||
            typeof typedObj["data"]["unit"] === "string") &&
        (typeof typedObj["data"]["min"] === "undefined" ||
            typeof typedObj["data"]["min"] === "number") &&
        (typeof typedObj["data"]["max"] === "undefined" ||
            typeof typedObj["data"]["max"] === "number") &&
        (typeof typedObj["data"]["value"] === "undefined" ||
            typeof typedObj["data"]["value"] === "number") &&
        (typeof typedObj["data"]["avgIO"] === "undefined" ||
            typeof typedObj["data"]["avgIO"] === "number")
    )
}

export function isDataAeItemList(obj: unknown): obj is DataAeItemList {
    const typedObj = obj as DataAeItemList
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataAeItemList" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["uuid"] === "string" &&
        Array.isArray(typedObj["data"]["items"]) &&
        typedObj["data"]["items"].every((e: any) =>
            (e !== null &&
                typeof e === "object" ||
                typeof e === "function") &&
            (e["type"] === "item" ||
                e["type"] === "fluid" ||
                e["type"] === "vis") &&
            typeof e["craftable"] === "boolean" &&
            typeof e["name"] === "string" &&
            (typeof e["damage"] === "undefined" ||
                typeof e["damage"] === "number") &&
            (typeof e["nbt"] === "undefined" ||
                typeof e["nbt"] === "string") &&
            (typeof e["label"] === "undefined" ||
                typeof e["label"] === "string") &&
            typeof e["amount"] === "number"
        )
    )
}

export function isDataAeItemsChunk(obj: unknown): obj is DataAeItemsChunk {
    const typedObj = obj as DataAeItemsChunk
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataAeItemsChunk" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["uuid"] === "string" &&
        typeof typedObj["data"]["batchId"] === "string" &&
        typeof typedObj["data"]["chunkIndex"] === "number" &&
        typeof typedObj["data"]["totalChunks"] === "number" &&
        typeof typedObj["data"]["done"] === "boolean" &&
        Array.isArray(typedObj["data"]["items"]) &&
        typedObj["data"]["items"].every((e: any) =>
            (e !== null &&
                typeof e === "object" ||
                typeof e === "function") &&
            (e["type"] === "item" ||
                e["type"] === "fluid" ||
                e["type"] === "vis") &&
            typeof e["craftable"] === "boolean" &&
            typeof e["name"] === "string" &&
            (typeof e["damage"] === "undefined" ||
                typeof e["damage"] === "number") &&
            (typeof e["nbt"] === "undefined" ||
                typeof e["nbt"] === "string") &&
            (typeof e["label"] === "undefined" ||
                typeof e["label"] === "string") &&
            typeof e["amount"] === "number"
        )
    )
}

export function isDataAeItemsDelta(obj: unknown): obj is DataAeItemsDelta {
    const typedObj = obj as DataAeItemsDelta
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataAeItemsDelta" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["uuid"] === "string" &&
        Array.isArray(typedObj["data"]["changes"]) &&
        typedObj["data"]["changes"].every((e: any) =>
            (e !== null &&
                typeof e === "object" ||
                typeof e === "function") &&
            (e["type"] === "item" ||
                e["type"] === "fluid" ||
                e["type"] === "vis") &&
            (typeof e["craftable"] === "undefined" ||
                e["craftable"] === false ||
                e["craftable"] === true) &&
            typeof e["name"] === "string" &&
            (typeof e["damage"] === "undefined" ||
                typeof e["damage"] === "number") &&
            (typeof e["nbt"] === "undefined" ||
                typeof e["nbt"] === "string") &&
            (typeof e["label"] === "undefined" ||
                typeof e["label"] === "string") &&
            typeof e["amount"] === "number" &&
            (typeof e["isRelative"] === "undefined" ||
                e["isRelative"] === false ||
                e["isRelative"] === true)
        )
    )
}

export function isDataAeCpuList(obj: unknown): obj is DataAeCpuList {
    const typedObj = obj as DataAeCpuList
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataAeCpuList" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["uuid"] === "string" &&
        Array.isArray(typedObj["data"]["cpus"]) &&
        typedObj["data"]["cpus"].every((e: any) =>
            (e !== null &&
                typeof e === "object" ||
                typeof e === "function") &&
            typeof e["name"] === "string" &&
            typeof e["coprocessors"] === "number" &&
            typeof e["storage"] === "number" &&
            typeof e["busy"] === "boolean" &&
            typeof e["active"] === "boolean" &&
            (typeof e["finalOutput"] === "undefined" ||
                (e["finalOutput"] !== null &&
                    typeof e["finalOutput"] === "object" ||
                    typeof e["finalOutput"] === "function") &&
                typeof e["finalOutput"]["name"] === "string" &&
                (typeof e["finalOutput"]["type"] === "undefined" ||
                    e["finalOutput"]["type"] === "item" ||
                    e["finalOutput"]["type"] === "fluid") &&
                (typeof e["finalOutput"]["damage"] === "undefined" ||
                    typeof e["finalOutput"]["damage"] === "number") &&
                (typeof e["finalOutput"]["label"] === "undefined" ||
                    typeof e["finalOutput"]["label"] === "string") &&
                typeof e["finalOutput"]["amount"] === "number")
        )
    )
}

export function isAeOrderResult(obj: unknown): obj is AeOrderResult {
    const typedObj = obj as AeOrderResult
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "AeOrderResult" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["success"] === "boolean" &&
        typeof typedObj["data"]["taskUuid"] === "string" &&
        typeof typedObj["data"]["craftUuid"] === "string"
    )
}

export function isDataGtMachine(obj: unknown): obj is DataGtMachine {
    const typedObj = obj as DataGtMachine
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataGtMachine" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["taskUuid"] === "string" &&
        Array.isArray(typedObj["data"]["machine"]) &&
        typedObj["data"]["machine"].every((e: any) =>
            (e !== null &&
                typeof e === "object" ||
                typeof e === "function") &&
            typeof e["uuid"] === "string" &&
            typeof e["name"] === "string" &&
            (typeof e["type"] === "undefined" ||
                typeof e["type"] === "string")
        )
    )
}

export function isDataEu(obj: unknown): obj is DataEu {
    const typedObj = obj as DataEu
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataEu" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["taskUuid"] === "string" &&
        typeof typedObj["data"]["uuid"] === "string" &&
        (typeof typedObj["data"]["targetCommonUuid"] === "undefined" ||
            typeof typedObj["data"]["targetCommonUuid"] === "string") &&
        typeof typedObj["data"]["EUCapacity"] === "string" &&
        typeof typedObj["data"]["EUStorage"] === "string" &&
        (typeof typedObj["data"]["avgIO"] === "undefined" ||
            typeof typedObj["data"]["avgIO"] === "number")
    )
}

export function isDataFluid(obj: unknown): obj is DataFluid {
    const typedObj = obj as DataFluid
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataFluid" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["taskUuid"] === "string" &&
        (typeof typedObj["data"]["uuid"] === "undefined" ||
            typeof typedObj["data"]["uuid"] === "string") &&
        (typeof typedObj["data"]["targetCommonUuid"] === "undefined" ||
            typeof typedObj["data"]["targetCommonUuid"] === "string") &&
        Array.isArray(typedObj["data"]["fluid"]) &&
        typedObj["data"]["fluid"].every((e: any) =>
            (e !== null &&
                typeof e === "object" ||
                typeof e === "function") &&
            typeof e["name"] === "string" &&
            typeof e["capacity"] === "string" &&
            typeof e["storage"] === "string"
        )
    )
}

export function isDataRedstone(obj: unknown): obj is DataRedstone {
    const typedObj = obj as DataRedstone
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataRedstone" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["taskUuid"] === "string" &&
        (typeof typedObj["data"]["uuid"] === "undefined" ||
            typeof typedObj["data"]["uuid"] === "string") &&
        (typeof typedObj["data"]["targetRedstoneUuid"] === "undefined" ||
            typeof typedObj["data"]["targetRedstoneUuid"] === "string") &&
        typeof typedObj["data"]["allColor"] === "boolean" &&
        typeof typedObj["data"]["allSides"] === "boolean"
    )
}

export function isDataEventAdd(obj: unknown): obj is DataEventAdd {
    const typedObj = obj as DataEventAdd
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataEventAdd" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["uuid"] === "string" &&
        typeof typedObj["data"]["name"] === "string" &&
        (typeof typedObj["data"]["description"] === "undefined" ||
            typeof typedObj["data"]["description"] === "string") &&
        (typedObj["data"]["priority"] === 0 ||
            typedObj["data"]["priority"] === 1 ||
            typedObj["data"]["priority"] === 2) &&
        (typedObj["data"]["status"] === 0 ||
            typedObj["data"]["status"] === 1) &&
        typeof typedObj["data"]["timestamp"] === "number"
    )
}

export function isDataEventSet(obj: unknown): obj is DataEventSet {
    const typedObj = obj as DataEventSet
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataEventSet" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["uuid"] === "string" &&
        (typeof typedObj["data"]["name"] === "undefined" ||
            typeof typedObj["data"]["name"] === "string") &&
        (typeof typedObj["data"]["description"] === "undefined" ||
            typeof typedObj["data"]["description"] === "string") &&
        (typeof typedObj["data"]["priority"] === "undefined" ||
            typeof typedObj["data"]["priority"] === "number") &&
        (typeof typedObj["data"]["status"] === "undefined" ||
            typeof typedObj["data"]["status"] === "number") &&
        (typeof typedObj["data"]["timestamp"] === "undefined" ||
            typeof typedObj["data"]["timestamp"] === "number")
    )
}

export function isDataBotComponent(obj: unknown): obj is DataBotComponent {
    const typedObj = obj as DataBotComponent
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "DataBotComponent" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["uuid"] === "string" &&
        Array.isArray(typedObj["data"]["components"]) &&
        typedObj["data"]["components"].every((e: any) =>
            (e !== null &&
                typeof e === "object" ||
                typeof e === "function") &&
            typeof e["description"] === "string" &&
            typeof e["class"] === "string" &&
            typeof e["uuid"] === "string"
        )
    )
}

export function isLog(obj: unknown): obj is Log {
    const typedObj = obj as Log
    return (
        (typedObj !== null &&
            typeof typedObj === "object" ||
            typeof typedObj === "function") &&
        typedObj["type"] === "Log" &&
        (typedObj["data"] !== null &&
            typeof typedObj["data"] === "object" ||
            typeof typedObj["data"] === "function") &&
        typeof typedObj["data"]["level"] === "string" &&
        typeof typedObj["data"]["message"] === "string" &&
        typeof typedObj["data"]["file"] === "string" &&
        typeof typedObj["data"]["location"] === "string" &&
        typeof typedObj["data"]["taskUuid"] === "string"
    )
}
