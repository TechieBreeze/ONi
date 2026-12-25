import { Config } from "../interface.js"
import fs from "fs"
import { loggerGlobal as logger } from "../logger.js"
import { wsWebBroadcast } from "../websocket.js"
import Global from "./index.js"
import { aeModel, aeModelGuard, botModel, newServerToWebMessage } from "@oni/interface"
import { randomUUID } from "crypto"

export interface RawOcAeItem {
    type: "item" | "fluid" | "vis"
    craftable?: boolean
    name: string
    damage?: number
    nbt?: string
    label?: string
    amount: number
    isRelative?: boolean
}

interface ChunkBuffer {
    batchId: string
    chunks: Map<number, aeModel.AeItem[]>
    totalChunks: number
    updatedAt: number
}

const chunkBuffers = new Map<string, ChunkBuffer>()

function itemKey(item: { type: string; name: string; damage?: number; nbt?: string }): string {
    return `${item.type}|${item.name}|${item.damage ?? 0}|${item.nbt ?? ""}`
}

export function resolveAeItem(raw: RawOcAeItem): aeModel.AeItem | null {
    if (raw.name === "ae2fc:fluid_drop") return null
    if (raw.type !== "item" && raw.type !== "fluid") return null

    let id = -1
    let display = ""
    const resourceMap = raw.type === "item"
        ? Global.staticResources.itemPanelItemMap
        : Global.staticResources.itemPanelFluidMap
    const lookupKey = raw.type === "item"
        ? `${raw.name}/${raw.damage ?? 0}`
        : raw.name
    const resource = resourceMap.get(lookupKey)
    if (resource) {
        id = resource.id
        display = resource.display
    } else if (raw.label) {
        // Fallback to in-game localized label from GTNH 2.9.3 OC AEStack converter
        display = raw.label
    } else {
        display = raw.name
    }

    const resolved: aeModel.AeItem = {
        id,
        name: raw.name,
        damage: raw.damage,
        amount: raw.amount,
        display,
        type: raw.type,
        craftable: Boolean(raw.craftable)
    }
    if (raw.nbt) {
        resolved.nbt = raw.nbt
    }
    return resolved
}

let ae = {
    // AE 列表
    list: [] as aeModel.Ae[],

    get(uuid: string) {
        return this.list.find(ae => ae.uuid === uuid)
    },

    add(ae: aeModel.Ae) {
        this.list.push(ae)
        wsWebBroadcast(newServerToWebMessage("DataAeAdd", ae))
    },

    remove(uuid: string) {
        let index = this.list.findIndex(ae => ae.uuid === uuid)
        if (index >= 0) {
            this.list.splice(index, 1)
            wsWebBroadcast(newServerToWebMessage("DataAeRemove", uuid))
        } else {
            logger.warn("ae.remove", "Ae not found.")
        }
    },

    cpus: {
        set(uuid: string, cpus: aeModel.AeCpu[]) {
            let targetAe = ae.list.find(ae => ae.uuid === uuid)
            if (targetAe) {
                cpus.forEach(cpu => {
                    if (cpu.busy && cpu.finalOutput) {
                        const finalOutput = cpu.finalOutput
                        const itemPanelItem = Global.staticResources.itemPanelItemMap.get(
                            `${finalOutput.name}/${finalOutput.damage ?? 0}`
                        )
                        const itemPanelFluid = Global.staticResources.itemPanelFluidMap.get(finalOutput.name)
                        if (itemPanelItem) {
                            cpu.finalOutput.id = itemPanelItem.id
                            cpu.finalOutput.display = itemPanelItem.display
                        } else if (itemPanelFluid) {
                            cpu.finalOutput.id = itemPanelFluid.id
                            cpu.finalOutput.display = itemPanelFluid.display
                        } else if (!cpu.finalOutput.display) {
                            cpu.finalOutput.display = cpu.finalOutput.name
                        }
                    }
                })
                targetAe.cpus = cpus
                ae.cpus.update(targetAe)
            }
        },
        update(ae: aeModel.Ae) {
            ae.timeUpdated = new Date().getTime()
            wsWebBroadcast(newServerToWebMessage("DataAeCpusSet", ae))
        }
    },

    items: {
        set(uuid: string, itemList: aeModel.AeItem[]) {
            let targetAe = ae.list.find(ae => ae.uuid === uuid)
            if (targetAe) {
                targetAe.items = itemList
                ae.items.update(targetAe)
            } else {
                logger.warn("ae.items.set", "Ae not found.")
            }
        },
        applyChunk(
            uuid: string,
            batchId: string,
            chunkIndex: number,
            totalChunks: number,
            done: boolean,
            rawItems: RawOcAeItem[]
        ) {
            const targetAe = ae.list.find(a => a.uuid === uuid)
            if (!targetAe) {
                logger.warn("ae.items.applyChunk", `Ae ${uuid} not found.`)
                return
            }

            let buf = chunkBuffers.get(uuid)
            if (!buf || buf.batchId !== batchId) {
                buf = {
                    batchId,
                    chunks: new Map(),
                    totalChunks,
                    updatedAt: Date.now()
                }
                chunkBuffers.set(uuid, buf)
            }
            buf.totalChunks = totalChunks
            buf.updatedAt = Date.now()

            const resolved: aeModel.AeItem[] = []
            for (const raw of rawItems) {
                const item = resolveAeItem(raw)
                if (item) resolved.push(item)
            }
            buf.chunks.set(chunkIndex, resolved)

            if (done || (totalChunks > 0 && buf.chunks.size >= totalChunks)) {
                const merged: aeModel.AeItem[] = []
                const indices = Array.from(buf.chunks.keys()).sort((a, b) => a - b)
                for (const idx of indices) {
                    merged.push(...(buf.chunks.get(idx) || []))
                }
                chunkBuffers.delete(uuid)
                targetAe.items = merged
                ae.items.update(targetAe)
            }
        },
        applyDelta(uuid: string, changes: RawOcAeItem[]) {
            const targetAe = ae.list.find(a => a.uuid === uuid)
            if (!targetAe) {
                logger.warn("ae.items.applyDelta", `Ae ${uuid} not found.`)
                return
            }

            const map = new Map<string, aeModel.AeItem>()
            for (const existing of targetAe.items) {
                map.set(itemKey(existing), existing)
            }

            let changed = false
            for (const raw of changes) {
                if (raw.name === "ae2fc:fluid_drop") continue
                if (raw.type !== "item" && raw.type !== "fluid") continue

                const key = itemKey(raw)
                const existing = map.get(key)

                if (raw.isRelative) {
                    const nextAmount = Math.max(0, (existing?.amount ?? 0) + raw.amount)
                    const nextCraftable = raw.craftable ?? existing?.craftable ?? false
                    if (nextAmount <= 0 && !nextCraftable) {
                        if (existing) {
                            map.delete(key)
                            changed = true
                        }
                    } else if (existing) {
                        existing.amount = nextAmount
                        existing.craftable = nextCraftable
                        changed = true
                    } else {
                        const resolved = resolveAeItem({ ...raw, amount: nextAmount, craftable: nextCraftable })
                        if (resolved) {
                            map.set(key, resolved)
                            changed = true
                        }
                    }
                } else {
                    const nextAmount = Math.max(0, raw.amount)
                    const nextCraftable = raw.craftable ?? existing?.craftable ?? false
                    if (nextAmount <= 0 && !nextCraftable) {
                        if (existing) {
                            map.delete(key)
                            changed = true
                        }
                    } else if (existing) {
                        existing.amount = nextAmount
                        existing.craftable = nextCraftable
                        if (!existing.display && raw.label) {
                            existing.display = raw.label
                        }
                        changed = true
                    } else {
                        const resolved = resolveAeItem({ ...raw, amount: nextAmount, craftable: nextCraftable })
                        if (resolved) {
                            map.set(key, resolved)
                            changed = true
                        }
                    }
                }
            }

            if (changed) {
                targetAe.items = Array.from(map.values())
                ae.items.update(targetAe)
            }
        },
        update(ae: aeModel.Ae) {
            ae.timeUpdated = new Date().getTime()
            wsWebBroadcast(newServerToWebMessage("DataAeItemsSet", ae))
        }
    },

    levelMaintains: {
        set(uuid: string, levelMaintains: aeModel.AeLevelMaintain[]) {
            let targetAe = ae.list.find(ae => ae.uuid === uuid)
            if (targetAe) {
                targetAe.levelMaintains = levelMaintains
                ae.levelMaintains.update(targetAe)
            } else {
                logger.warn("ae.levelMaintains.set", "Ae not found.")
            }
        },
        update(ae: aeModel.Ae) {
            ae.timeUpdated = new Date().getTime()
            wsWebBroadcast(newServerToWebMessage("DataAeLevelMaintainsSet", ae))
            Global.bot.list.forEach(bot => {
                let hadMaintainTask = false
                let handlesTargetAe = false
                let oldInterval = 15
                const toRemove = (task: botModel.BotTask) =>
                    task.task === "ae" &&
                    task.config?.mode === "levelMaintain" &&
                    task.config?.targetAeUuid === ae.uuid

                for (const task of bot.tasks) {
                    if (task.task === "ae" && task.config?.targetAeUuid === ae.uuid) {
                        handlesTargetAe = true
                    }
                }

                bot.tasks = bot.tasks.filter(task => {
                    const shouldRemove = toRemove(task)
                    if (shouldRemove) {
                        hadMaintainTask = true
                        if (typeof task.interval === "number" && task.interval > 0) {
                            oldInterval = task.interval
                        }
                    }
                    return !shouldRemove
                })

                if (hadMaintainTask || handlesTargetAe) {
                    ae.levelMaintains.forEach(levelMaintain => {
                        bot.tasks.push({
                            task: "ae",
                            interval: oldInterval,
                            taskUuid: randomUUID(),
                            config: {
                                mode: "levelMaintain",
                                targetAeUuid: ae.uuid,
                                enabled: levelMaintain.enabled,
                                enabledCpuList: levelMaintain.enabledCpuList,
                                list: levelMaintain.list
                            }
                        })
                    })
                    Global.bot.tasks.update(bot)
                }
            })
        }
    },

    save() {
        const MODULE_NAME = "ae.save"
        const FILE_PATH = "./data/ae/ae.json"
        try {
            fs.writeFileSync(FILE_PATH, JSON.stringify(this.list), 'utf8')
            logger.debug(MODULE_NAME, "Json saved successfully.")
        } catch (e) {
            logger.error(MODULE_NAME, "Json save failed.")
            logger.error(MODULE_NAME, e)
        }
    },

    init(config: Config) {
        const MODULE_NAME = "ae.init"
        const FILE_PATH = "./data/ae/ae.json"
        try {
            let json = JSON.parse(fs.readFileSync(FILE_PATH, 'utf8'))
            if (aeModelGuard.isAeArray(json)) {
                this.list = json
                logger.debug(MODULE_NAME, "Json initialized successfully.")
                logger.trace(MODULE_NAME, this.list)
            } else {
                logger.error(MODULE_NAME, "Json initialization failed. Invalid data format.")
            }
        } catch (e) {
            logger.error(MODULE_NAME, "Json initialization failed.")
            logger.error(MODULE_NAME, e)
        }
        setInterval(() => {
            this.save()
        }, config.data_auto_save_interval * 1000)
    }
}

export default ae
