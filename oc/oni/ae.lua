-- GTNH 2.9.3 (OpenComputers 1.12.72-GTNH + AE2NH rv3-beta-1104) AE2 integration
-- Key improvements over upstream ONi:
--   1. Low-RAM chunked snapshot sync (allItems iterator with yield + safe fallback)
--   2. Real-time event-driven delta sync (setItemEventSubscription / setFluidEventSubscription + O(1) lookup)
--   3. Non-blocking crafting orders via O(1) getCraftable(detail, type) with item/fluid/SNBT support
--   4. Bug-free levelMaintain (O(1) stock check, proper cpu.isBusy(), preserves in-flight jobs)
local ocComponent = require("component")
local computer = require("computer")
local ocUuid = require("uuid")
local ws_log = require("oni/ws_log")
local json = require("lib/json")
local appConfig = require("config")

local file = "oni/ae.lua"

local ae = {}

local aeComponents = {}
local subscribedTargets = {} -- compUuid -> { targetAeUuid = string, subscribed = bool }
local dirtyItems = {}        -- compUuid -> { [key] = { type, name, damage, nbt, label } }
local lastDeltaFlush = 0

-- Non-blocking crafting order tracker
local pendingOrders = {}     -- list of { transport, taskUuid, craftUuid, status, startedAt, timeout }
local maxHistoryTask = 100
local craftTasks = {}
local craftTaskQueue = {}
local queuePointer = 1

-- In-flight levelMaintain tracker: taskUuid -> { [key] = { status, cpuName } }
local levelMaintainList = {}

local function makeItemKey(itemType, name, damage, nbt)
    return tostring(itemType or "item") .. "|" .. tostring(name or "") .. "|" .. tostring(damage or 0) .. "|" .. tostring(nbt or "")
end

function ae.updateAeComponents()
    aeComponents = {}
    for k in pairs(ocComponent.list("me_")) do
        aeComponents[k] = ocComponent.proxy(k)
    end
end

local function resolveCompUuid(transport, taskUuid, uuid)
    ae.updateAeComponents()
    if uuid == nil or uuid == "" then
        -- Prefer me_controller if available, otherwise any me_* component
        for k in pairs(ocComponent.list("me_controller", true)) do
            uuid = k
            break
        end
        if uuid == nil then
            for k in pairs(aeComponents) do
                uuid = k
                break
            end
        end
    end

    if not uuid then
        ws_log.error(transport, "no AE component attached", file, "resolveCompUuid", taskUuid)
        return nil
    end

    if not aeComponents[uuid] then
        ws_log.error(transport, "AE component with uuid = " .. tostring(uuid) .. " doesn't exist", file, "resolveCompUuid", taskUuid)
        return nil
    end

    return uuid
end

function ae.getAeComponents(transport, taskUuid)
    ae.updateAeComponents()
    local comps = json.array({})
    for k in pairs(aeComponents) do
        comps[#comps + 1] = k
    end
    transport:send({
        type = "Unused",
        data = {
            taskUuid = taskUuid,
            components = comps
        }
    })
end

-- Get CPU list safely for GTNH 2.9.3 unified AEStack
function ae.getCpus(transport, taskUuid, uuid, targetAeUuid)
    local comp = aeComponents[uuid]
    if not comp then return end

    local cpusOut = json.array({})
    local okCpus, cpus = pcall(comp.getCpus)
    if not okCpus or type(cpus) ~= "table" then
        ws_log.error(transport, "getCpus failed: " .. tostring(cpus), file, "getCpus", taskUuid)
        return
    end

    for _, v in ipairs(cpus) do
        local cpuObj = v.cpu
        local active = false
        local output = nil

        if cpuObj then
            local okAct, actVal = pcall(cpuObj.isActive)
            if okAct then active = (actVal == true) end

            local okOut, outVal = pcall(cpuObj.finalOutput)
            if okOut and type(outVal) == "table" then
                output = outVal
            end
        end

        local info = {
            name = tostring(v.name or ""),
            coprocessors = tonumber(v.coprocessors) or 0,
            storage = tonumber(v.storage) or 0,
            busy = v.busy == true,
            active = active
        }

        if output ~= nil then
            local isFluid = (output.amount ~= nil and output.damage == nil)
            info.finalOutput = {
                name = tostring(output.name or ""),
                type = isFluid and "fluid" or "item",
                damage = output.damage,
                label = output.label,
                amount = tonumber(output.size or output.amount) or 0
            }
        end

        cpusOut[#cpusOut + 1] = info
    end

    transport:send({
        type = "DataAeCpuList",
        data = {
            uuid = targetAeUuid,
            cpus = cpusOut
        }
    })
end

-- Non-blocking crafting request (GTNH 2.9.3 O(1) getCraftable + item/fluid/SNBT)
function ae.request(transport, taskUuid, uuid, name, damage, amount, itemType, nbt, cpuName, ignoreMissing, lite)
    local comp = aeComponents[uuid]
    if not comp then return end

    if not name or not amount then
        ws_log.error(transport, "missing necessary argument (name/amount)", file, "request", taskUuid)
        return
    end

    local stackType = itemType or "item"
    local craftable = nil

    -- 1. Try GTNH 2.9.3 O(1) getCraftable(detail, type) first
    if type(comp.getCraftable) == "function" then
        local detail = { name = name }
        if stackType == "item" then
            detail.damage = damage or 0
            if nbt and #nbt > 0 then
                detail.tag = nbt
            end
        end
        local ok, res = pcall(comp.getCraftable, detail, stackType)
        if ok and res ~= nil then
            craftable = res
        end
    end

    -- 2. Fallback to getCraftables(filter)
    if not craftable then
        local filter = { name = name }
        if stackType == "item" and damage ~= nil then
            filter.damage = damage
        end
        local ok, list = pcall(comp.getCraftables, filter)
        if not ok or type(list) ~= "table" or #list == 0 then
            ws_log.error(transport, "no craftable found for " .. tostring(name) .. ":" .. tostring(damage), file, "request", taskUuid)
            transport:send({
                type = "AeOrderResult",
                data = { success = false, taskUuid = taskUuid, craftUuid = "" }
            })
            return
        end
        craftable = list[1]
    end

    if craftTaskQueue[queuePointer] ~= nil then
        craftTasks[craftTaskQueue[queuePointer]] = nil
    end
    local craftUuid = ocUuid.next()
    craftTaskQueue[queuePointer] = craftUuid
    queuePointer = (queuePointer % maxHistoryTask) + 1

    local okReq, status, err = pcall(
        craftable.request,
        amount,
        true,
        cpuName or "",
        ignoreMissing == true,
        lite
    )

    if not okReq or not status then
        ws_log.error(transport, "craft request failed: " .. tostring(status or err), file, "request", taskUuid)
        transport:send({
            type = "AeOrderResult",
            data = { success = false, taskUuid = taskUuid, craftUuid = craftUuid }
        })
        return
    end

    craftTasks[craftUuid] = status

    -- Register for non-blocking async status polling in ae.tick()
    pendingOrders[#pendingOrders + 1] = {
        transport = transport,
        taskUuid = taskUuid,
        craftUuid = craftUuid,
        status = status,
        startedAt = computer.uptime(),
        timeout = 60,
    }
end

-- Enable GTNH 2.9.3 real-time AE2 network event subscriptions
function ae.ensureEventSubscription(uuid, targetAeUuid)
    if not appConfig.useAeEvents then
        return false
    end
    local comp = aeComponents[uuid]
    if not comp then return false end

    local sub = subscribedTargets[uuid]
    if sub and sub.subscribed and sub.targetAeUuid == targetAeUuid then
        return true
    end

    local ok = false
    if type(comp.setItemEventSubscription) == "function" then
        local sOk = pcall(comp.setItemEventSubscription, true)
        if sOk then ok = true end
    end
    if type(comp.setFluidEventSubscription) == "function" then
        pcall(comp.setFluidEventSubscription, true)
    end

    if ok then
        subscribedTargets[uuid] = {
            targetAeUuid = targetAeUuid,
            subscribed = true
        }
        dirtyItems[uuid] = dirtyItems[uuid] or {}
    end
    return ok
end

function ae.unsubscribeAll()
    for uuid, sub in pairs(subscribedTargets) do
        local comp = aeComponents[uuid]
        if comp and sub.subscribed then
            if type(comp.setItemEventSubscription) == "function" then
                pcall(comp.setItemEventSubscription, false)
            end
            if type(comp.setFluidEventSubscription) == "function" then
                pcall(comp.setFluidEventSubscription, false)
            end
        end
    end
    subscribedTargets = {}
    dirtyItems = {}
end

-- Called by task_handler when `network_item_changed` or `network_fluid_changed` fires
function ae.onNetworkChanged(eventName, ...)
    local isFluid = (eventName == "network_fluid_changed")
    local count = select("#", ...)
    if count == 0 then return end

    for uuid, sub in pairs(subscribedTargets) do
        if sub.subscribed then
            local bucket = dirtyItems[uuid]
            if not bucket then
                bucket = {}
                dirtyItems[uuid] = bucket
            end
            for i = 1, count do
                local stack = select(i, ...)
                if type(stack) == "table" and stack.name and stack.name ~= "ae2fc:fluid_drop" then
                    local itemType = isFluid and "fluid" or "item"
                    local damage = isFluid and nil or (stack.damage or 0)
                    local key = makeItemKey(itemType, stack.name, damage, nil)
                    bucket[key] = {
                        type = itemType,
                        name = stack.name,
                        damage = damage,
                        label = stack.label,
                        craftable = stack.isCraftable
                    }
                end
            end
        end
    end
end

-- Flush accumulated dirty AE keys via O(1) exact network lookups -> DataAeItemsDelta
local function flushDeltas(transport)
    local now = computer.uptime()
    local interval = appConfig.aeDeltaFlushInterval or 1.0
    if (now - lastDeltaFlush) < interval then
        return
    end
    lastDeltaFlush = now

    for uuid, bucket in pairs(dirtyItems) do
        local sub = subscribedTargets[uuid]
        local comp = aeComponents[uuid]
        if sub and sub.subscribed and comp and next(bucket) ~= nil then
            dirtyItems[uuid] = {}
            local changes = json.array({})

            for _, entry in pairs(bucket) do
                local current = nil
                if entry.type == "fluid" and type(comp.getFluidInNetwork) == "function" then
                    local ok, res = pcall(comp.getFluidInNetwork, entry.name)
                    if ok then current = res end
                elseif entry.type == "item" and type(comp.getItemInNetwork) == "function" then
                    local ok, res = pcall(comp.getItemInNetwork, entry.name, entry.damage or 0)
                    if ok then current = res end
                end

                if type(current) == "table" then
                    changes[#changes + 1] = {
                        type = entry.type,
                        name = current.name or entry.name,
                        damage = entry.type == "item" and (current.damage or entry.damage or 0) or nil,
                        label = current.label or entry.label,
                        craftable = current.isCraftable == true,
                        amount = tonumber(entry.type == "fluid" and (current.amount or current.size) or current.size) or 0,
                        isRelative = false
                    }
                else
                    -- Item/fluid completely removed from network
                    changes[#changes + 1] = {
                        type = entry.type,
                        name = entry.name,
                        damage = entry.damage,
                        label = entry.label,
                        craftable = false,
                        amount = 0,
                        isRelative = false
                    }
                end
            end

            if #changes > 0 then
                transport:send({
                    type = "DataAeItemsDelta",
                    data = {
                        uuid = sub.targetAeUuid,
                        changes = changes
                    }
                })
            end
        end
    end
end

-- Low-RAM chunked initial snapshot sync (avoids OOM and TPS spikes on GTNH 2.9.3 panel servers)
function ae.getItems(transport, taskUuid, uuid, targetAeUuid, forceFull)
    local comp = aeComponents[uuid]
    if not comp then return end

    -- If event subscription is already active and this is a periodic tick (not forced),
    -- skip expensive full network scans! Deltas keep backend in real-time sync.
    if not forceFull and appConfig.useAeEvents and subscribedTargets[uuid] and subscribedTargets[uuid].subscribed then
        return
    end

    local chunkSize = appConfig.aeChunkSize or 250
    local batchId = ocUuid.next()
    local chunksToSend = {}
    local currentChunk = json.array({})

    local function pushItem(itemObj)
        currentChunk[#currentChunk + 1] = itemObj
        if #currentChunk >= chunkSize then
            chunksToSend[#chunksToSend + 1] = currentChunk
            currentChunk = json.array({})
        end
    end

    -- 1. Collect items via iterator (allItems) to minimize peak RAM; fallback to getItemsInNetwork
    local usedIterator = false
    if type(comp.allItems) == "function" then
        local okIter, iter = pcall(comp.allItems)
        if okIter and iter then
            local count = 0
            local okLoop = pcall(function()
                while true do
                    local v = iter()
                    if not v then break end
                    if v.name and v.name ~= "ae2fc:fluid_drop" then
                        pushItem({
                            name = v.name,
                            damage = v.damage or 0,
                            label = v.label,
                            craftable = v.isCraftable == true,
                            amount = tonumber(v.size) or 0,
                            type = "item"
                        })
                    end
                    count = count + 1
                    if count % 100 == 0 then
                        os.sleep(0) -- yield to keep panel server TPS smooth
                    end
                end
            end)
            usedIterator = okLoop
        end
    end

    if not usedIterator then
        chunksToSend = {}
        currentChunk = json.array({})
        local okItems, rawItems = pcall(comp.getItemsInNetwork)
        if okItems and type(rawItems) == "table" then
            for idx, v in ipairs(rawItems) do
                if v.name and v.name ~= "ae2fc:fluid_drop" then
                    pushItem({
                        name = v.name,
                        damage = v.damage or 0,
                        label = v.label,
                        craftable = v.isCraftable == true,
                        amount = tonumber(v.size) or 0,
                        type = "item"
                    })
                end
                if idx % 150 == 0 then
                    os.sleep(0)
                end
            end
        end
    end

    -- 2. Collect fluids
    local okFluids, rawFluids = pcall(comp.getFluidsInNetwork)
    if okFluids and type(rawFluids) == "table" then
        for _, v in ipairs(rawFluids) do
            if v.name then
                pushItem({
                    name = v.name,
                    label = v.label,
                    craftable = v.isCraftable == true,
                    amount = tonumber(v.amount or v.size) or 0,
                    type = "fluid"
                })
            end
        end
    end

    if #currentChunk > 0 or #chunksToSend == 0 then
        chunksToSend[#chunksToSend + 1] = currentChunk
    end

    local totalChunks = #chunksToSend
    for i = 1, totalChunks do
        transport:send({
            type = "DataAeItemsChunk",
            data = {
                uuid = targetAeUuid,
                batchId = batchId,
                chunkIndex = i - 1,
                totalChunks = totalChunks,
                done = (i == totalChunks),
                items = chunksToSend[i]
            }
        })
    end

    -- Turn on real-time delta subscription after initial snapshot completes
    ae.ensureEventSubscription(uuid, targetAeUuid)
end

-- O(1) stock check + bug-free CPU scheduling for GTNH 2.9.3
function ae.levelMaintain(transport, taskUuid, uuid, enabled, list, enabledCpuList)
    local comp = aeComponents[uuid]
    if not comp then return end

    local okCpus, aeCpuList = pcall(comp.getCpus)
    if not okCpus or type(aeCpuList) ~= "table" then
        ws_log.error(transport, "getCpus failed in levelMaintain: " .. tostring(aeCpuList), file, "levelMaintain", taskUuid)
        return
    end

    local cpuEntryByName = {}
    local allowedCpuEntries = {}
    local allowedFilter = nil

    if type(enabledCpuList) == "table" and #enabledCpuList > 0 then
        allowedFilter = {}
        for _, name in ipairs(enabledCpuList) do
            allowedFilter[name] = true
        end
    end

    for _, cpuEntry in ipairs(aeCpuList) do
        local cname = tostring(cpuEntry.name or "")
        if #cname > 0 then
            cpuEntryByName[cname] = cpuEntry
        end
        if not allowedFilter or allowedFilter[cname] then
            allowedCpuEntries[#allowedCpuEntries + 1] = cpuEntry
        end
    end

    local activeJobs = levelMaintainList[taskUuid]
    if not activeJobs then
        activeJobs = {}
        levelMaintainList[taskUuid] = activeJobs
    end

    -- When disabled: cancel all active jobs spawned by this levelMaintain task
    if not enabled then
        for key, info in pairs(activeJobs) do
            local st = info.status
            local stillRunning = st and (not st.isCanceled()) and (not st.hasFailed()) and (not st.isDone())
            if stillRunning and info.cpuName and cpuEntryByName[info.cpuName] and cpuEntryByName[info.cpuName].cpu then
                pcall(cpuEntryByName[info.cpuName].cpu.cancel)
            end
            activeJobs[key] = nil
        end
        return
    end

    if type(list) ~= "table" then
        return
    end

    -- Prune finished/failed/canceled jobs while KEEPING active in-flight ones
    for key, info in pairs(activeJobs) do
        local st = info.status
        if not st then
            activeJobs[key] = nil
        else
            local okDone, isDone = pcall(st.isDone)
            local okCan, isCan = pcall(st.isCanceled)
            local okFail, isFail = pcall(st.hasFailed)
            if (not okDone) or isDone or isCan or isFail then
                activeJobs[key] = nil
            end
        end
    end

    -- Track CPUs already assigned in this pass
    local usedInPass = {}

    local function pickIdleCpu()
        for idx, entry in ipairs(allowedCpuEntries) do
            if not usedInPass[idx] then
                local busy = entry.busy == true
                if not busy and entry.cpu and type(entry.cpu.isBusy) == "function" then
                    local okB, b = pcall(entry.cpu.isBusy)
                    if okB then busy = b == true end
                end
                if not busy then
                    usedInPass[idx] = true
                    return tostring(entry.name or "")
                end
            end
        end
        return nil
    end

    for _, item in ipairs(list) do
        local stackType = item.type or "item"
        local name = item.name
        local damage = stackType == "item" and (item.damage or 0) or nil
        local nbt = item.nbt
        local key = makeItemKey(stackType, name, damage, nbt)

        -- Skip if already being crafted by this task
        if activeJobs[key] == nil and name and item.amount and item.request then
            -- O(1) stock check in GTNH 2.9.3
            local currentAmount = 0
            if stackType == "fluid" and type(comp.getFluidInNetwork) == "function" then
                local ok, res = pcall(comp.getFluidInNetwork, name)
                if ok and type(res) == "table" then
                    currentAmount = tonumber(res.amount or res.size) or 0
                end
            elseif stackType == "item" and type(comp.getItemInNetwork) == "function" then
                local ok, res = pcall(comp.getItemInNetwork, name, damage or 0, nbt or "{}")
                if ok and type(res) == "table" then
                    currentAmount = tonumber(res.size) or 0
                end
            else
                local ok, storage = pcall(comp.getItemsInNetwork, { name = name, damage = damage })
                if ok and type(storage) == "table" and storage[1] then
                    currentAmount = tonumber(storage[1].size) or 0
                end
            end

            if currentAmount < item.amount then
                local cpuName = pickIdleCpu()
                if cpuName == nil then
                    -- No idle CPU available right now
                    return
                end

                local craftable = nil
                if type(comp.getCraftable) == "function" then
                    local detail = { name = name }
                    if stackType == "item" then
                        detail.damage = damage or 0
                        if nbt and #nbt > 0 then detail.tag = nbt end
                    end
                    local ok, res = pcall(comp.getCraftable, detail, stackType)
                    if ok and res ~= nil then craftable = res end
                end
                if not craftable then
                    local ok, resList = pcall(comp.getCraftables, { name = name, damage = damage })
                    if ok and type(resList) == "table" and resList[1] then
                        craftable = resList[1]
                    end
                end

                if craftable then
                    local okReq, status = pcall(craftable.request, item.request, true, cpuName)
                    if okReq and status then
                        activeJobs[key] = {
                            status = status,
                            cpuName = cpuName
                        }
                    else
                        ws_log.warn(transport, "levelMaintain request failed for " .. name, file, "levelMaintain", taskUuid)
                    end
                else
                    ws_log.warn(transport, "no craftable pattern for " .. name, file, "levelMaintain", taskUuid)
                end
            end
        end
    end
end

-- Periodic tick called by task_handler main loop:
--   1. Advance non-blocking crafting orders
--   2. Flush real-time AE2 delta events
function ae.tick(transport)
    local now = computer.uptime()

    -- 1. Check pending crafting orders
    local i = 1
    while i <= #pendingOrders do
        local order = pendingOrders[i]
        local st = order.status
        local done = false

        local okFail, failed, failReason = pcall(st.hasFailed)
        local okCan, canceled = pcall(st.isCanceled)
        local okComp, computing = pcall(st.isComputing)

        if not okFail or failed or canceled then
            local reason = failed and tostring(failReason or "crafting failed") or "crafting canceled"
            order.transport:send({
                type = "AeOrderResult",
                data = {
                    success = false,
                    taskUuid = order.taskUuid,
                    craftUuid = order.craftUuid
                }
            })
            ws_log.warn(order.transport, "craft failed: " .. reason, file, "tick", order.taskUuid)
            done = true
        elseif okComp and not computing then
            order.transport:send({
                type = "AeOrderResult",
                data = {
                    success = true,
                    taskUuid = order.taskUuid,
                    craftUuid = order.craftUuid
                }
            })
            done = true
        elseif (now - order.startedAt) > order.timeout then
            order.transport:send({
                type = "AeOrderResult",
                data = {
                    success = false,
                    taskUuid = order.taskUuid,
                    craftUuid = order.craftUuid
                }
            })
            ws_log.error(order.transport, "craft request timed out", file, "tick", order.taskUuid)
            done = true
        end

        if done then
            table.remove(pendingOrders, i)
        else
            i = i + 1
        end
    end

    -- 2. Flush real-time AE2 inventory deltas
    flushDeltas(transport)
end

function ae.newTask(transport, taskUuid, taskConfig)
    local mode = taskConfig and taskConfig.mode
    if mode == "getCpus" then
        return function()
            local uuid = resolveCompUuid(transport, taskUuid, taskConfig.uuid)
            if uuid then
                ae.getCpus(transport, taskUuid, uuid, taskConfig.targetAeUuid)
            end
        end
    elseif mode == "getComponent" then
        return function()
            ae.getAeComponents(transport, taskUuid)
        end
    elseif mode == "request" then
        return function()
            local uuid = resolveCompUuid(transport, taskUuid, taskConfig.uuid)
            if uuid then
                ae.request(
                    transport,
                    taskUuid,
                    uuid,
                    taskConfig.name,
                    taskConfig.damage,
                    taskConfig.amount,
                    taskConfig.type,
                    taskConfig.nbt,
                    taskConfig.cpuName,
                    taskConfig.ignoreMissing,
                    taskConfig.lite
                )
            end
        end
    elseif mode == "getItems" then
        local firstRun = true
        return function()
            local uuid = resolveCompUuid(transport, taskUuid, taskConfig.uuid)
            if uuid then
                ae.getItems(transport, taskUuid, uuid, taskConfig.targetAeUuid, firstRun or taskConfig.forceFull == true)
                firstRun = false
            end
        end
    elseif mode == "levelMaintain" then
        return function()
            local uuid = resolveCompUuid(transport, taskUuid, taskConfig.uuid)
            if uuid then
                ae.levelMaintain(
                    transport,
                    taskUuid,
                    uuid,
                    taskConfig.enabled,
                    taskConfig.list,
                    taskConfig.enabledCpuList
                )
            end
        end
    else
        ws_log.warn(transport, "unknown ae mode: " .. tostring(mode), file, "newTask", taskUuid)
        return function() end
    end
end

return ae
