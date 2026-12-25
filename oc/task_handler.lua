-- ONi OpenComputers Main Runner for GTNH 2.9.3 (OpenComputers 1.12.72-GTNH)
-- Transport: Single-port HTTP/HTTPS non-blocking long polling + batched push (no 3rd-party Lua WS lib required)

-- Ensure local modules resolve regardless of current working directory
local shell = require("shell")
local filesystem = require("filesystem")
local src = (debug and debug.getinfo and debug.getinfo(1, "S").source) or ""
local scriptPath = src:sub(1, 1) == "@" and src:sub(2) or shell.resolve("task_handler.lua")
local scriptDir = (filesystem.path(scriptPath) or "."):gsub("/+$", "")
if #scriptDir == 0 then scriptDir = "." end
package.path = scriptDir .. "/?.lua;" .. scriptDir .. "/lib/?.lua;" .. package.path

local event = require("event")
local computer = require("computer")
local config = require("config")
local HttpClient = require("lib/http_client")
local ws_log = require("oni/ws_log")
local componentMod = require("oni/component")
local redstone = require("oni/redstone")
local ae = require("oni/ae")
local gt_machine = require("oni/gt_machine")

local file = "task_handler.lua"
ws_log.debugLevel = config.debugLevel or 2

local client = HttpClient.new(config)

local executeMap = {
    component = componentMod.newTask,
    redstone = redstone.newTask,
    ae = ae.newTask,
    gt_machine = gt_machine.newTask,
}

local taskList = {}

local function cleanTasks()
    for k, timerId in pairs(taskList) do
        event.cancel(timerId)
        taskList[k] = nil
    end
end

local function safeWrap(fn, taskUuid)
    return function()
        local ok, err = pcall(fn)
        if not ok then
            ws_log.error(client, "task execution error: " .. tostring(err), file, "safeWrap", taskUuid)
        end
    end
end

local function applyTaskList(list)
    if type(list) ~= "table" then
        return
    end

    if #list == 0 then
        cleanTasks()
        return
    end

    -- Replace existing periodic tasks when receiving a full periodic schedule
    for _, v in ipairs(list) do
        if type(v.interval) == "number" and v.interval >= 0 then
            cleanTasks()
            break
        end
    end

    for _, v in ipairs(list) do
        local factory = executeMap[v.task]
        if type(factory) ~= "function" then
            ws_log.warn(client, "unknown task type: " .. tostring(v.task), file, "applyTaskList", v.taskUuid)
        else
            local runner = safeWrap(factory(client, v.taskUuid, v.config or {}), v.taskUuid)
            if type(v.interval) ~= "number" or v.interval < 0 then
                event.timer(0, runner, 1)
            else
                -- Trigger once immediately on schedule load, then repeat every interval seconds
                event.timer(0.1, runner, 1)
                local interval = math.max(1, v.interval)
                local timerHandle = event.timer(interval, runner, math.huge)
                taskList[v.taskUuid] = timerHandle
            end
        end
    end
end

local function handleServerCommands(commands)
    for _, cmd in ipairs(commands) do
        if type(cmd) == "table" and cmd.type == "Task" then
            applyTaskList(cmd.data)
        elseif type(cmd) == "table" then
            ws_log.debug(client, "ignored server message type: " .. tostring(cmd.type), file, "handleServerCommands", "")
        end
    end
end

client.onCommands = handleServerCommands

-- Upload component changes periodically
local function updateComponent()
    local modified, componentList = componentMod.update()
    if modified then
        client:send({
            type = "DataBotComponent",
            data = {
                uuid = config.uuid,
                components = componentList
            }
        })
    end
end

print("[ONi] Connecting to " .. config.baseUrl .. " ...")
local helloResp = nil
while not helloResp do
    local res, err = client:hello()
    if res then
        helloResp = res
        break
    end
    print("[ONi] Handshake failed: " .. tostring(err) .. " (retrying in 3s)")
    local ev = event.pull(3, "interrupted")
    if ev == "interrupted" then
        print("[ONi] Aborted by user.")
        return
    end
end

if helloResp.bot and helloResp.bot.uuid then
    config.uuid = helloResp.bot.uuid
end
print("[ONi] Connected as bot: " .. tostring(helloResp.bot and helloResp.bot.name or config.uuid))

-- Register component monitor and initial task schedule
updateComponent()
local compTimer = event.timer(10, updateComponent, math.huge)
applyTaskList(helloResp.tasks or {})

-- Listen for GTNH 2.9.3 real-time AE2 network events
local function onAeItemEvent(evName, ...)
    ae.onNetworkChanged(evName, ...)
end

local function onAeFluidEvent(evName, ...)
    ae.onNetworkChanged(evName, ...)
end

event.listen("network_item_changed", onAeItemEvent)
event.listen("network_fluid_changed", onAeFluidEvent)

print("[ONi] Running GTNH 2.9.3 client (Ctrl+C to stop)")

-- Main non-blocking event loop
local running = true
while running do
    local ev = event.pull(0.1, "interrupted")
    if ev == "interrupted" then
        running = false
        break
    end

    local okAe, errAe = pcall(ae.tick, client)
    if not okAe then
        print("[ONi] ae.tick error: " .. tostring(errAe))
    end

    local okHttp, errHttp = pcall(client.tick, client)
    if not okHttp then
        print("[ONi] http.tick error: " .. tostring(errHttp))
    end
end

-- Clean shutdown: release timers, AE2 event listeners, and HTTP handles
print("[ONi] Shutting down cleanly...")
cleanTasks()
event.cancel(compTimer)
event.ignore("network_item_changed", onAeItemEvent)
event.ignore("network_fluid_changed", onAeFluidEvent)
ae.unsubscribeAll()
client:close()
print("[ONi] Stopped.")
