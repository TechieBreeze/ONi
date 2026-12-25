import fs from "fs"
import Global from "./global/index.js"
import { resolveAeItem } from "./global/ae.js"
import { OcTransportSession, SessionWeb } from "./interface.js"
import { loggerHandler as logger, loggerOcOverWs } from "./logger.js"
import { wsOcSendByBotUuid, wsWebBroadcast } from "./websocket.js"
import { wsBaseGuard, wsOcToServer as fromOc, wsOcToServerGuard as fromOcGuard, wsWebToServer as fromWeb, wsWebToServerGuard as fromWebGuard, aeModel, botModel } from "@oni/interface"
import { newServerToWebMessage as toWeb, newServerToOcMessage as toOc, newGeneralMessage } from "@oni/interface"
import { performanceTimer, send } from "./utils.js"

function safeParseNumber(raw: string | number | undefined): number | undefined {
    if (typeof raw === "number" && Number.isFinite(raw)) return raw
    if (typeof raw !== "string") return undefined
    const cleaned = raw.replace(/,/g, "").trim()
    const num = Number(cleaned)
    return Number.isFinite(num) ? num : undefined
}

const handler = {
    webMessage(msg: string, session: SessionWeb) {

        // 解析 JSON
        let json
        try {
            json = JSON.parse(msg)
        } catch (e) {
            logger.error("WEB RECEIVED INVALID JSON", msg)
            logger.error(e)
            return
        }

        if (!wsBaseGuard.isMessage(json)) {
            logger.error("WEB RECEIVED INVALID MESSAGE", json)
            return
        }

        logger.trace("WEB RECEIVED", json)


        // 登录请求
        if (fromWebGuard.isAuthRequest(json)) {
            processor.auth.web(json, session)
        } else if (!session.authenticated) {
            // 如果未登录
            send(session, newGeneralMessage("Error", { "message": "Not authenticated" }))
        } else {
            // 如果已登录，处理数据
            if (fromWebGuard.isDataEventSet(json)) {
                // 事件数据
                processor.data.eventSet(json, session)
                return

            } else if (fromWebGuard.isOcTaskRunSingle(json)) {
                // 运行单次任务
                processor.web2oc.taskRunSingle(json, session)
                return

            } else if (fromWebGuard.isOcTaskAdd(json)) {
                // 添加任务
                processor.web2oc.taskAdd(json, session)
                return

            } else if (fromWebGuard.isOcTaskRemove(json)) {
                // 移除任务
                processor.web2oc.taskRemove(json, session)
                return

            } else if (fromWebGuard.isOcForward(json)) {
                // debug 转发
                processor.web2oc.forward(json, session)
                return

            } else if (fromWebGuard.isAeOrder(json)) {
                // AE 订单
                processor.ae.order(json, session)
                return

            } else if (fromWebGuard.isRedstoneTask(json)) {
                processor.redstone.task(json, session)
                return

            } else if (fromWebGuard.isBotComponentUpdate(json)) {
                processor.bot.componentUpdate(json, session)
                return

            } else if (fromWebGuard.isDataAeLevelMaintainsSet(json)) {
                processor.data.ae.levelMaintains(json, session)
                return

            } else {
                logger.error("WEB RECEIVED INVALID TYPE", json)
                return
            }
        }

    },
    ocMessage(msg: string, session: OcTransportSession) {

        // 解析 JSON
        let json
        try {
            json = JSON.parse(msg)
        } catch (e) {
            logger.error("OC RECEIVED INVALID JSON", msg)
            logger.error(e)
            return
        }

        if (!wsBaseGuard.isMessage(json)) {
            logger.error("OC RECEIVED INVALID MESSAGE", json)
            return
        }

        if (json.type != "Log") {
            logger.trace("OC RECEIVED", json)
        }

        if (fromOcGuard.isAuthRequest(json)) {
            // 登录请求
            processor.auth.oc(json, session)
        } else if (!session.authenticated) {
            // 如果未登录
            send(session, newGeneralMessage("Error", { "message": "Not authenticated" }))
        } else {
            // 如果已登录，处理数据
            if (fromOcGuard.isDataCommonSet(json)) {
                processor.data.commonSet(json, session)
                return

            } else if (fromOcGuard.isDataEventSet(json)) {
                processor.data.eventSet(json, session)
                return

            } else if (fromOcGuard.isDataEventAdd(json)) {
                processor.data.eventAdd(json, session)
                return

            } else if (fromOcGuard.isDataBotComponent(json)) {
                processor.data.bot.component(json, session)
                return

            } else if (fromOcGuard.isDataAeItemList(json)) {
                processor.data.ae.items(json, session)
                return

            } else if (fromOcGuard.isDataAeItemsChunk(json)) {
                processor.data.ae.itemsChunk(json, session)
                return

            } else if (fromOcGuard.isDataAeItemsDelta(json)) {
                processor.data.ae.itemsDelta(json, session)
                return

            } else if (fromOcGuard.isDataAeCpuList(json)) {
                processor.data.ae.cpus(json, session)
                return

            } else if (fromOcGuard.isAeOrderResult(json)) {
                processor.ae.orderResult(json, session)
                return

            } else if (fromOcGuard.isDataGtMachine(json)) {
                processor.data.gt.machine(json, session)
                return

            } else if (fromOcGuard.isDataEu(json)) {
                processor.data.gt.eu(json, session)
                return

            } else if (fromOcGuard.isDataFluid(json)) {
                processor.data.gt.fluid(json, session)
                return

            } else if (fromOcGuard.isDataRedstone(json)) {
                processor.data.redstone(json, session)
                return

            } else if (fromOcGuard.isLog(json)) {
                processor.oc.log(json, session)
                return

            } else {
                logger.error("OC RECEIVED INVALID TYPE", json)
            }
        }
    }
}

export default handler

const processor = {
    data: {
        commonSet(json: fromOc.DataCommonSet, session: OcTransportSession) {
            const target = Global.common.list.find(common => common.uuid === json.data.uuid)
            if (target) {
                const common = Object.assign({}, target, json.data)
                Global.common.set(common)
            } else {
                send(session, newGeneralMessage("Error", { "message": "Common not found" }))
                logger.error(`processor.data.commonSet: Common ${json.data.uuid} not found`)
            }
        },
        eventSet(json: fromWeb.DataEventSet | fromOc.DataEventSet, session: SessionWeb | OcTransportSession) {
            let target = Global.event.list.find(event => event.uuid === json.data.uuid)
            if (target) {
                const event = Object.assign({}, target, json.data)
                Global.event.set(event)
            } else {
                send(session, newGeneralMessage("Error", { "message": "Event not found" }))
                logger.error(`processor.data.eventSet: Event ${json.data.uuid} not found`)
            }
        },
        eventAdd(json: fromOc.DataEventAdd, session: OcTransportSession) {
            Global.event.add(json.data)
        },
        ae: {
            items(json: fromOc.DataAeItemList, session: OcTransportSession) {
                let resolved: aeModel.AeItem[] = []
                performanceTimer("ae.itemList.set", () => {
                    for (const item of json.data.items) {
                        const r = resolveAeItem(item)
                        if (r) resolved.push(r)
                    }
                })
                Global.ae.items.set(json.data.uuid, resolved)
            },
            itemsChunk(json: fromOc.DataAeItemsChunk, session: OcTransportSession) {
                Global.ae.items.applyChunk(
                    json.data.uuid,
                    json.data.batchId,
                    json.data.chunkIndex,
                    json.data.totalChunks,
                    json.data.done,
                    json.data.items
                )
            },
            itemsDelta(json: fromOc.DataAeItemsDelta, session: OcTransportSession) {
                Global.ae.items.applyDelta(json.data.uuid, json.data.changes)
            },
            cpus(json: fromOc.DataAeCpuList, session: OcTransportSession) {
                let cpus: aeModel.AeCpu[] = []
                json.data.cpus.forEach(cpu => {
                    let finalOutput
                    if (cpu.finalOutput) {
                        finalOutput = {
                            amount: cpu.finalOutput.amount,
                            total: -1,
                            name: cpu.finalOutput.name,
                            damage: cpu.finalOutput.damage,
                            id: -1,
                            display: cpu.finalOutput.label || "",
                        }
                    }
                    cpus.push({
                        name: cpu.name,
                        coprocessors: cpu.coprocessors,
                        storage: cpu.storage,
                        busy: cpu.busy,
                        active: cpu.active,
                        timeStarted: 0,
                        finalOutput: finalOutput
                    })
                })
                cpus.forEach((cpu: aeModel.AeCpu) => {
                    const ae = Global.ae.list.find(ae => ae.uuid === json.data.uuid)
                    if (ae) {
                        const cpuPrev = ae.cpus.find(c => c.name === cpu.name)
                        if (cpuPrev) {
                            if (cpuPrev.busy && cpu.busy && cpuPrev.timeStarted && cpuPrev.finalOutput?.total && cpu.finalOutput) {
                                cpu.timeStarted = cpuPrev.timeStarted
                                cpu.finalOutput.total = cpuPrev.finalOutput.total
                            } else if (!cpu.busy || cpu.finalOutput === undefined) {
                                cpu.timeStarted = 0
                            } else {
                                cpu.timeStarted = Date.now()
                                cpu.finalOutput.total = cpu.finalOutput.amount
                            }
                        } else if (cpu.busy && cpu.finalOutput) {
                            cpu.timeStarted = Date.now()
                            cpu.finalOutput.total = cpu.finalOutput.amount
                        }
                    } else {
                        send(session, newGeneralMessage("Error", { "message": "AE not found" }))
                    }
                })
                Global.ae.cpus.set(json.data.uuid, cpus)
            },
            levelMaintains(json: fromWeb.DataAeLevelMaintainsSet, session: SessionWeb) {
                Global.ae.levelMaintains.set(json.data.uuid, json.data.levelMaintains)
            }
        },
        gt: {
            machine(json: fromOc.DataGtMachine, session: OcTransportSession) {
                logger.info(`Received ${json.data.machine.length} GT machines from bot ${session.bot.name}`)
            },
            eu(json: fromOc.DataEu, session: OcTransportSession) {
                const targetUuid = json.data.targetCommonUuid || json.data.uuid
                const target = Global.common.list.find(c => c.uuid === targetUuid)
                if (target) {
                    const value = safeParseNumber(json.data.EUStorage)
                    const max = safeParseNumber(json.data.EUCapacity)
                    const updated = Object.assign({}, target, {
                        ...(value !== undefined ? { value } : {}),
                        ...(max !== undefined ? { max } : {}),
                        ...(json.data.avgIO !== undefined ? { avgIO: json.data.avgIO } : {})
                    })
                    Global.common.set(updated)
                } else {
                    logger.debug(`DataEu received for ${targetUuid}, no linked Common gauge found.`)
                }
            },
            fluid(json: fromOc.DataFluid, session: OcTransportSession) {
                const targetUuid = json.data.targetCommonUuid || json.data.uuid
                if (targetUuid && json.data.fluid.length > 0) {
                    const target = Global.common.list.find(c => c.uuid === targetUuid)
                    if (target) {
                        const first = json.data.fluid[0]
                        const value = safeParseNumber(first.storage)
                        const max = safeParseNumber(first.capacity)
                        const updated = Object.assign({}, target, {
                            ...(value !== undefined ? { value } : {}),
                            ...(max !== undefined ? { max } : {})
                        })
                        Global.common.set(updated)
                        return
                    }
                }
                // Also try matching individual fluid names to Common gauges with unit "L"
                for (const fl of json.data.fluid) {
                    const match = Global.common.list.find(c => c.unit === "L" && c.name === fl.name)
                    if (match) {
                        const value = safeParseNumber(fl.storage)
                        const max = safeParseNumber(fl.capacity)
                        Global.common.set(Object.assign({}, match, {
                            ...(value !== undefined ? { value } : {}),
                            ...(max !== undefined ? { max } : {})
                        }))
                    }
                }
            }
        },
        redstone(json: fromOc.DataRedstone, session: OcTransportSession) {
            const targetUuid = json.data.targetRedstoneUuid || json.data.uuid
            if (!targetUuid) return
            const target = Global.redstone.list.find(r => r.uuid === targetUuid)
            if (target && typeof json.data.data === "number") {
                Global.redstone.set(Object.assign({}, target, { value: json.data.data }))
            }
        },
        bot: {
            component(json: fromOc.DataBotComponent, session: OcTransportSession) {
                Global.bot.components.set(json.data.uuid, json.data.components)
            },
        }
    },
    ae: {
        order(json: fromWeb.AeOrder, session: SessionWeb) {
            let targetBot: botModel.Bot[] = []
            Global.bot.list.forEach(bot => {
                let flag = false
                bot.tasks.forEach(task => {
                    if (task.task === "ae" && task.config?.targetAeUuid === json.data.uuid) { flag = true }
                })
                if (flag) { targetBot.push(bot) }
            })
            if (targetBot.length === 0) {
                logger.error(`processor.ae.order: No bot found for AE ${json.data.uuid}`)
                send(session, newGeneralMessage("Error", { "message": "No bot found for AE." }))
                return
            }
            let runner = targetBot[0]
            if (targetBot.length > 1) {
                logger.warn(`processor.ae.order: More than one bot found for AE ${json.data.uuid}, using ${runner.name}`)
                send(session, newGeneralMessage("Warning", { "message": `More than one bot found for AE, using ${runner.name}.` }))
            }
            let ok = Global.bot.tasks.runSingle(runner.uuid, {
                task: "ae",
                interval: -1,
                taskUuid: json.data.taskUuid,
                config: {
                    mode: "request",
                    targetAeUuid: json.data.uuid,
                    type: json.data.type || "item",
                    name: json.data.name,
                    damage: json.data.damage ?? 0,
                    nbt: json.data.nbt,
                    amount: json.data.amount
                }
            })
            if (!ok) {
                send(session, newGeneralMessage("Error", { "message": `Trying to send task to oc but bot ${runner.name} offline.` }))
            }
        },
        orderResult(json: fromOc.AeOrderResult, session: OcTransportSession) {
            wsWebBroadcast(toWeb("AeOrderResult", json.data))
        }
    },
    redstone: {
        task(json: fromWeb.RedstoneTask, session: SessionWeb) {
            const targetRedstone = Global.redstone.list.find(redstone => redstone.uuid === json.data.uuid)
            if (!targetRedstone) {
                logger.error(`processor.redstone.task: Redstone ${json.data.uuid} not found.`)
                send(session, newGeneralMessage("Error", { "message": "Redstone not found." }))
                return
            }
            let targetBot: botModel.Bot[] = []
            Global.bot.list.forEach(bot => {
                let flag = false
                bot.tasks.forEach(task => {
                    if (task.task === "redstone" && task.config?.targetRedstoneUuid === json.data.uuid) { flag = true }
                })
                if (flag) { targetBot.push(bot) }
            })
            if (targetBot.length === 0) {
                logger.error(`processor.redstone.task: No bot found for redstone ${json.data.uuid}.`)
                send(session, newGeneralMessage("Error", { "message": "No bot found for redstone." }))
                return
            }
            let runner = targetBot[0]
            if (targetBot.length > 1) {
                logger.warn(`processor.redstone.task: More than one bot found for redstone ${json.data.uuid}, using ${runner.name}.`)
                send(session, newGeneralMessage("Warning", { "message": `More than one bot found for redstone, using ${runner.name}.` }))
            }
            let ok = Global.bot.tasks.runSingle(runner.uuid, {
                task: "redstone",
                interval: -1,
                taskUuid: json.data.taskUuid,
                config: {
                    mode: "setOutput",
                    strength: json.data.value,
                    uuid: json.data.uuid,
                    side: targetRedstone.side
                }
            })
            if (!ok) {
                send(session, newGeneralMessage("Error", { "message": `Trying to send task to oc but bot ${runner.name} offline.` }))
            }

        }
    },
    bot: {
        componentUpdate(json: fromWeb.BotComponentUpdate, session: SessionWeb) {
            const targetBot = Global.bot.list.find(bot => bot.uuid === json.data.uuid)
            if (!targetBot) {
                logger.error(`processor.bot.componentUpdate: Bot ${json.data.uuid} not found.`)
                send(session, newGeneralMessage("Error", { "message": "Bot not found." }))
                return
            }
            let ok = Global.bot.tasks.runSingle(json.data.uuid, {
                task: "component",
                interval: -1,
                taskUuid: json.data.taskUuid,
                config: {}
            })
            if (!ok) {
                send(session, newGeneralMessage("Error", { "message": `Trying to send task to oc but bot ${targetBot.name} offline.` }))
            }
        }
    },
    web2oc: {
        taskRunSingle(json: fromWeb.OcTaskRunSingle, session: SessionWeb) {
            Global.bot.tasks.runSingle(json.target, json.data)
        },
        taskAdd(json: fromWeb.OcTaskAdd, session: SessionWeb) {
            Global.bot.tasks.add(json.target, json.data)
        },
        taskRemove(json: fromWeb.OcTaskRemove, session: SessionWeb) {
            Global.bot.tasks.remove(json.target, json.data.taskUuid)
        },
        forward(json: fromWeb.OcForward, session: SessionWeb) {
            if (!wsOcSendByBotUuid(json.target, json.data as any)) {
                logger.error(`Trying to forward debug message to oc but bot ${json.target} not found or offline`)
            }
        }
    },
    oc: {
        log(json: fromOc.Log, session: OcTransportSession) {
            fs.mkdirSync("./logs", { recursive: true })
            fs.writeFileSync(`./logs/oc.log`, `[${new Date().toLocaleString()}] [${json.data.level}/${json.data.file}:${json.data.location}] (${json.data.taskUuid}) ${json.data.message}\n`, { flag: "a+" })
            const { level, file, location, taskUuid, message } = json.data
            loggerOcOverWs.log(level, `[${level}/${file}:${location}] (${taskUuid}) ${message}`)
        }
    },
    auth: {
        web(json: fromWeb.AuthRequest, session: SessionWeb) {
            const user = Global.user.list.find(user => user.token === json.data.token)
            if (user) {
                session.authenticated = true
                session.user = user
                // 返回用户信息
                send(session, toWeb("AuthResponse", session.user))

                // 发送 overview 布局文件
                send(session, toWeb("LayoutOverview", JSON.parse(fs.readFileSync('./data/layout/overview.json', 'utf8'))))

                // 初始化各种数据
                send(session, toWeb("DataCommonInit", Global.common.list))
                send(session, toWeb("DataEventInit", Global.event.list))
                send(session, toWeb("DataBotInit", Global.bot.list))
                send(session, toWeb("DataAeInit", Global.ae.list))
                send(session, toWeb("DataRedstoneInit", Global.redstone.list))
                send(session, toWeb("DataMcServerStatusSet", Global.mcServerStatus.status))
                send(session, toWeb("StaticBotTask", Global.staticResources.botTask))
                send(session, toWeb("DataWorldInit", Global.world.getMetadataSnapshot()))

            } else {
                logger.warn(`Invalid token ${json.data.token} for user ${session.sessionId.substring(0, 8)}`)
                send(session, toWeb("AuthResponse", null))
            }

        },
        oc(json: fromOc.AuthRequest, session: OcTransportSession) {
            // 登录请求
            const bot = Global.bot.list.find(bot => bot.token === json.data.token)
            if (bot) {
                session.authenticated = true
                session.bot = bot
                // 返回用户信息
                send(session, toOc("AuthResponse", bot))
                // 发送 tasks 数据
                send(session, toOc("Task", bot.tasks))
            } else {
                logger.warn(`Invalid token ${json.data.token} for bot ${session.sessionId.substring(0, 8)}`)
                send(session, toOc("AuthResponse", null))
            }
        },
    }

}
