local ocComponent = require("component")
local ws_log = require("oni/ws_log")
local sides = require("sides")
local json = require("lib/json")

local file = "oni/redstone.lua"

local redstone = {}
local redstoneComponents = {}

local function resolveSide(side)
    if side == nil then
        return nil
    end
    if type(side) == "number" then
        return side
    end
    if type(side) == "string" then
        return sides[side]
    end
    return nil
end

function redstone.isRedstoneEnabled()
    local enabled = false
    redstoneComponents = {}
    for address in ocComponent.list("redstone", false) do
        enabled = true
        redstoneComponents[address] = ocComponent.proxy(address)
    end
    return enabled
end

function redstone.updateComponent()
    redstoneComponents = {}
    for address in ocComponent.list("redstone", false) do
        redstoneComponents[address] = ocComponent.proxy(address)
    end
end

function redstone.setOutput(transport, uuid, taskUuid, side, _color, strength)
    local comp = redstoneComponents[uuid]
    local val = strength == nil and 15 or strength
    local resolvedSide = resolveSide(side)
    if resolvedSide ~= nil then
        comp.setOutput(resolvedSide, val)
    else
        for s = 0, 5 do
            comp.setOutput(s, val)
        end
    end
end

function redstone.setBundledOutput(transport, uuid, taskUuid, side, color, strength)
    local comp = redstoneComponents[uuid]
    local val = strength == nil and 255 or strength
    local resolvedSide = resolveSide(side)

    local sideMin = resolvedSide or 0
    local sideMax = resolvedSide or 5
    local colorMin = color or 0
    local colorMax = color or 15

    for s = sideMin, sideMax do
        for c = colorMin, colorMax do
            comp.setBundledOutput(s, c, val)
        end
    end
end

function redstone.getInput(transport, uuid, taskUuid, side, _color, _strength, targetRedstoneUuid)
    local comp = redstoneComponents[uuid]
    local resolvedSide = resolveSide(side)
    local message = {
        type = "DataRedstone",
        data = {
            taskUuid = taskUuid,
            uuid = uuid,
            targetRedstoneUuid = targetRedstoneUuid,
            allColor = false,
            allSides = resolvedSide == nil,
            data = {}
        }
    }

    if resolvedSide ~= nil then
        message.data.data = comp.getInput(resolvedSide)
    else
        local result = comp.getInput()
        for s = 0, 5 do
            message.data.data[sides[s]] = result[s]
        end
    end
    transport:send(message)
end

function redstone.getBundledInput(transport, uuid, taskUuid, side, color, _strength, targetRedstoneUuid)
    local comp = redstoneComponents[uuid]
    local resolvedSide = resolveSide(side)
    local message = {
        type = "DataRedstone",
        data = {
            taskUuid = taskUuid,
            uuid = uuid,
            targetRedstoneUuid = targetRedstoneUuid,
            allColor = color == nil,
            allSides = resolvedSide == nil,
            data = {}
        }
    }

    if resolvedSide ~= nil then
        if color ~= nil then
            message.data.data = comp.getBundledInput(resolvedSide, color)
        else
            message.data.data = comp.getBundledInput(resolvedSide)
        end
    elseif color == nil then
        local result = comp.getBundledInput()
        for s = 0, 5 do
            message.data.data[sides[s]] = result[s]
        end
    else
        for s = 0, 5 do
            message.data.data[sides[s]] = comp.getBundledInput(s, color)
        end
    end

    transport:send(message)
end

function redstone.getOutput(transport, uuid, taskUuid, side, _color, _strength, targetRedstoneUuid)
    local comp = redstoneComponents[uuid]
    local resolvedSide = resolveSide(side)
    local message = {
        type = "DataRedstone",
        data = {
            taskUuid = taskUuid,
            uuid = uuid,
            targetRedstoneUuid = targetRedstoneUuid,
            allColor = false,
            allSides = resolvedSide == nil,
            data = {}
        }
    }

    if resolvedSide ~= nil then
        message.data.data = comp.getOutput(resolvedSide)
    else
        local result = comp.getOutput()
        for s = 0, 5 do
            message.data.data[sides[s]] = result[s]
        end
    end
    transport:send(message)
end

function redstone.getBundledOutput(transport, uuid, taskUuid, side, color, _strength, targetRedstoneUuid)
    local comp = redstoneComponents[uuid]
    local resolvedSide = resolveSide(side)
    local message = {
        type = "DataRedstone",
        data = {
            taskUuid = taskUuid,
            uuid = uuid,
            targetRedstoneUuid = targetRedstoneUuid,
            allColor = color == nil,
            allSides = resolvedSide == nil,
            data = {}
        }
    }

    if resolvedSide ~= nil then
        if color ~= nil then
            message.data.data = comp.getBundledOutput(resolvedSide, color)
        else
            message.data.data = comp.getBundledOutput(resolvedSide)
        end
    elseif color == nil then
        local result = comp.getBundledOutput()
        for s = 0, 5 do
            message.data.data[sides[s]] = result[s]
        end
    else
        for s = 0, 5 do
            message.data.data[sides[s]] = comp.getBundledOutput(s, color)
        end
    end

    transport:send(message)
end

function redstone.newTask(transport, taskUuid, taskConfig)
    local mode = taskConfig and taskConfig.mode
    if mode == "getComponent" then
        return function()
            redstone.updateComponent()
            local components = json.array({})
            for k in pairs(redstoneComponents) do
                components[#components + 1] = k
            end
            transport:send({
                type = "DataRedstone",
                data = {
                    taskUuid = taskUuid,
                    allColor = false,
                    allSides = false,
                    data = components
                }
            })
        end
    end

    return function()
        redstone.updateComponent()
        local uuid = taskConfig and taskConfig.uuid
        if not uuid then
            for k in pairs(redstoneComponents) do
                uuid = k
                break
            end
        end

        if not uuid or not redstoneComponents[uuid] then
            ws_log.error(transport,
                "redstone I/O with uuid = " .. tostring(uuid) .. " doesn't exist",
                file, "newTask", taskUuid)
            return
        end

        local strength = taskConfig.strength
        if strength ~= nil and (strength < 0 or strength > 255) then
            ws_log.error(transport,
                "redstone strength: " .. tostring(strength) .. " out of bound (0 ~ 255)",
                file, "newTask", taskUuid)
            return
        end

        local fn = redstone[mode]
        if type(fn) ~= "function" then
            ws_log.warn(transport, "unknown redstone mode: " .. tostring(mode), file, "newTask", taskUuid)
            return
        end

        -- Never mutate taskConfig.side in place so periodic timers remain idempotent
        fn(transport, uuid, taskUuid, taskConfig.side, taskConfig.color, strength, taskConfig.targetRedstoneUuid)
    end
end

return redstone
