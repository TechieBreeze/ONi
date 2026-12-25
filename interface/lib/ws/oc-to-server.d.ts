import type { Message } from "./base.js";
import { aeModel, botModel, eventModel } from "../index.js";
export type AuthRequest = Message<"AuthRequest", {
    token: string;
}>;
export type DataCommonSet = Message<"DataCommonSet", {
    uuid: string;
    name?: string;
    description?: string;
    unit?: string;
    min?: number;
    max?: number;
    value?: number;
    avgIO?: number;
}>;
export type DataAeItemList = Message<"DataAeItemList", {
    uuid: string;
    items: {
        type: "item" | "fluid" | "vis";
        craftable: boolean;
        name: string;
        damage?: number;
        nbt?: string;
        label?: string;
        amount: number;
    }[];
}>;
export type DataAeItemsChunk = Message<"DataAeItemsChunk", {
    uuid: string;
    batchId: string;
    chunkIndex: number;
    totalChunks: number;
    done: boolean;
    items: {
        type: "item" | "fluid" | "vis";
        craftable: boolean;
        name: string;
        damage?: number;
        nbt?: string;
        label?: string;
        amount: number;
    }[];
}>;
export type DataAeItemsDelta = Message<"DataAeItemsDelta", {
    uuid: string;
    changes: {
        type: "item" | "fluid" | "vis";
        craftable?: boolean;
        name: string;
        damage?: number;
        nbt?: string;
        label?: string;
        amount: number;
        isRelative?: boolean;
    }[];
}>;
export type DataAeCpuList = Message<"DataAeCpuList", {
    uuid: string;
    cpus: {
        name: string;
        coprocessors: number;
        storage: number;
        busy: boolean;
        active: boolean;
        finalOutput?: {
            name: string;
            type?: "item" | "fluid";
            damage?: number;
            label?: string;
            amount: number;
        };
    }[];
}>;
export type AeOrderResult = Message<"AeOrderResult", aeModel.AeOrderResult>;
export type DataGtMachine = Message<"DataGtMachine", {
    taskUuid: string;
    machine: {
        uuid: string;
        name: string;
        type?: string;
    }[];
}>;
export type DataEu = Message<"DataEu", {
    taskUuid: string;
    uuid: string;
    targetCommonUuid?: string;
    EUCapacity: string;
    EUStorage: string;
    avgIO?: number;
}>;
export type DataFluid = Message<"DataFluid", {
    taskUuid: string;
    uuid?: string;
    targetCommonUuid?: string;
    fluid: {
        name: string;
        capacity: string;
        storage: string;
    }[];
}>;
export type DataRedstone = Message<"DataRedstone", {
    taskUuid: string;
    uuid?: string;
    targetRedstoneUuid?: string;
    allColor: boolean;
    allSides: boolean;
    data: unknown;
}>;
export type DataEventAdd = Message<"DataEventAdd", eventModel.Event>;
export type DataEventSet = Message<"DataEventSet", {
    uuid: string;
    name?: string;
    description?: string;
    priority?: number;
    status?: number;
    timestamp?: number;
}>;
export type DataBotComponent = Message<"DataBotComponent", {
    uuid: string;
    components: botModel.BotComponent[];
}>;
export type Log = Message<"Log", {
    level: string;
    message: string;
    file: string;
    location: string;
    taskUuid: string;
}>;
