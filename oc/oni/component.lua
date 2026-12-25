local computer = require("computer")
local json = require("lib/json")
local appConfig = require("config")

local componentMod = {}

local previous_component = {}

function componentMod.getComponent()
    local componentList = json.array({})
    local deviceInfo = computer.getDeviceInfo() or {}

    local index = 1
    for k, v in pairs(deviceInfo) do
        componentList[index] = {
            class = tostring(v.class or "unknown"),
            uuid = tostring(k),
            description = tostring(v.description or "")
        }
        index = index + 1
    end

    return componentList
end

function componentMod.update()
    local componentTable = {}
    local componentList = componentMod.getComponent()

    for _, v in ipairs(componentList) do
        componentTable[v.uuid] = true
    end

    if #previous_component ~= #componentList then
        previous_component = componentList
        return true, componentList
    end

    for _, v in ipairs(previous_component) do
        if not componentTable[v.uuid] then
            previous_component = componentList
            return true, componentList
        end
    end

    return false, componentList
end

function componentMod.newTask(transport, taskUuid, taskConfig)
    return function()
        local componentList = componentMod.getComponent()
        transport:send({
            type = "DataBotComponent",
            data = {
                components = componentList,
                uuid = (taskConfig and taskConfig.uuid) or appConfig.uuid
            }
        })
    end
end

return componentMod
