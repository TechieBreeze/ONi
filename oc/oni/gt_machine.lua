-- GTNH 2.9.3 (OpenComputers 1.12.72-GTNH) GregTech & LSC integration
-- Supports native DriverLSC ("LSC") component + keyword-based sensor parsing (no hardcoded line indices)
local ocComponent = require("component")
local computer = require("computer")
local json = require("lib/json")
local ws_log = require("oni/ws_log")

local file = "oni/gt_machine.lua"

local gt_machine = {}
local machineList = {}
local lastEuSample = {}

-- Strip Minecraft §-style color & formatting codes (UTF-8 § = \194\167)
local function stripColors(str)
    if type(str) ~= "string" then
        return ""
    end
    local cleaned = str:gsub("\194\167.", "")
    cleaned = cleaned:gsub("§.", "")
    return cleaned
end

local function extractNumbers(str)
    local nums = {}
    local clean = stripColors(str)
    for word in string.gmatch(clean, "[%d,]+") do
        local compact = word:gsub(",", "")
        if #compact > 0 and compact:match("^%d+$") then
            nums[#nums + 1] = compact
        end
    end
    return nums
end

local function trim(s)
    return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

function gt_machine.updateMachine()
    machineList = {}

    -- GTNH 2.9.3 native LSC driver component ("LSC")
    for addr in pairs(ocComponent.list("LSC", true)) do
        local comp = ocComponent.proxy(addr)
        if comp then
            local name = "LSC"
            if type(comp.getName) == "function" then
                local ok, n = pcall(comp.getName)
                if ok and n then name = n end
            end
            machineList[addr] = {
                component = comp,
                name = name,
                compType = "LSC"
            }
        end
    end

    -- Standard GregTech machines ("gt_machine")
    for addr in pairs(ocComponent.list("gt_machine", true)) do
        if not machineList[addr] then
            local comp = ocComponent.proxy(addr)
            if comp then
                local name = "gt_machine"
                if type(comp.getName) == "function" then
                    local ok, n = pcall(comp.getName)
                    if ok and n then name = n end
                end
                machineList[addr] = {
                    component = comp,
                    name = name,
                    compType = "gt_machine"
                }
            end
        end
    end
end

function gt_machine.getMachine(transport, taskUuid)
    gt_machine.updateMachine()

    local machines = json.array({})
    for k, v in pairs(machineList) do
        machines[#machines + 1] = {
            uuid = k,
            name = v.name,
            type = v.compType
        }
    end

    transport:send({
        type = "DataGtMachine",
        data = {
            taskUuid = taskUuid,
            machine = machines
        }
    })
end

local function parseEuFromSensor(sensor)
    if type(sensor) ~= "table" then
        return nil, nil
    end
    local stored, capacity = nil, nil
    for _, rawLine in ipairs(sensor) do
        local line = stripColors(rawLine)
        local lower = line:lower()
        if not stored and (lower:find("stored") or lower:find("wireless") or line:find("存储") or line:find("电量")) then
            local nums = extractNumbers(line)
            if #nums >= 2 and (lower:find("/") or lower:find("eu")) then
                stored = nums[1]
                capacity = capacity or nums[2]
            elseif #nums >= 1 then
                stored = nums[1]
            end
        elseif not capacity and (lower:find("capacity") or lower:find("max") or line:find("容量")) then
            local nums = extractNumbers(line)
            if #nums >= 1 then
                capacity = nums[1]
            end
        end
    end
    return stored, capacity
end

function gt_machine.getEUInfo(transport, taskUuid, uuid, targetCommonUuid)
    gt_machine.updateMachine()

    -- If uuid omitted, auto-select the first LSC or gt_machine
    if not uuid then
        for k, v in pairs(machineList) do
            if v.compType == "LSC" or v.name:lower():find("supercapacitor") then
                uuid = k
                break
            end
        end
        if not uuid then
            for k in pairs(machineList) do
                uuid = k
                break
            end
        end
    end

    local entry = uuid and machineList[uuid]
    if not entry then
        ws_log.warn(transport,
            "gt machine with uuid: " .. tostring(uuid) .. " not found",
            file, "getEUInfo", taskUuid)
        return
    end

    local comp = entry.component
    local euStorage = nil
    local euCapacity = nil
    local avgIO = nil

    -- 1. Prefer native big-number string APIs (available in GTNH 2.9.3 DriverLSC & DriverEnergyContainer)
    if type(comp.getStoredEUString) == "function" then
        local ok, v = pcall(comp.getStoredEUString)
        if ok and v ~= nil then euStorage = tostring(v) end
    end
    if type(comp.getEUCapacityString) == "function" then
        local ok, v = pcall(comp.getEUCapacityString)
        if ok and v ~= nil then euCapacity = tostring(v) end
    end

    -- 2. Fallback to numeric APIs
    if not euStorage and type(comp.getStoredEU) == "function" then
        local ok, v = pcall(comp.getStoredEU)
        if ok and v ~= nil then euStorage = string.format("%.0f", v) end
    end
    if not euCapacity and type(comp.getEUCapacity) == "function" then
        local ok, v = pcall(comp.getEUCapacity)
        if ok and v ~= nil then euCapacity = string.format("%.0f", v) end
    end

    -- 3. Fallback to keyword-based sensor parsing (no hardcoded line indices!)
    if (not euStorage or not euCapacity or euStorage == "0") and type(comp.getSensorInformation) == "function" then
        local ok, sensor = pcall(comp.getSensorInformation)
        if ok and type(sensor) == "table" then
            local sStored, sCap = parseEuFromSensor(sensor)
            if sStored and (not euStorage or euStorage == "0") then
                euStorage = sStored
            end
            if sCap and (not euCapacity or euCapacity == "0") then
                euCapacity = sCap
            end
        end
    end

    euStorage = euStorage or "0"
    euCapacity = euCapacity or "0"

    -- 4. Native avg IO if running on newer OC (2.10+), otherwise compute from consecutive samples (EU/t)
    if type(comp.getAverageEUInput) == "function" and type(comp.getAverageEUOutput) == "function" then
        local okIn, inVal = pcall(comp.getAverageEUInput)
        local okOut, outVal = pcall(comp.getAverageEUOutput)
        if okIn and okOut and type(inVal) == "number" and type(outVal) == "number" then
            avgIO = math.floor(inVal - outVal)
        end
    end

    if avgIO == nil then
        local now = computer.uptime()
        local numStored = tonumber(euStorage)
        local prev = lastEuSample[uuid]
        if numStored and prev and (now - prev.ts) >= 0.5 then
            local deltaTicks = (now - prev.ts) * 20
            avgIO = math.floor((numStored - prev.val) / deltaTicks)
        end
        if numStored then
            lastEuSample[uuid] = { val = numStored, ts = now }
        end
    end

    transport:send({
        type = "DataEu",
        data = {
            taskUuid = taskUuid,
            uuid = uuid,
            targetCommonUuid = targetCommonUuid,
            EUCapacity = euCapacity,
            EUStorage = euStorage,
            avgIO = avgIO
        }
    })
end

-- Parse fluid tanks via color stripping + keyword matching (immune to GTNH 2.9.3 sensor line shifts)
local function parseFluidsFromSensor(machineName, sensor)
    local fluids = json.array({})
    local lowerName = (machineName or ""):lower()

    if lowerName:find("tfft") then
        local sharedCapacity = "0"
        for _, rawLine in ipairs(sensor) do
            local line = stripColors(rawLine)
            local l = line:lower()
            if l:find("capacity") or line:find("容量") then
                local nums = extractNumbers(line)
                if #nums >= 1 then sharedCapacity = nums[1] end
            end
        end
        for _, rawLine in ipairs(sensor) do
            local line = stripColors(rawLine)
            -- Typical TFFT slot line: "1 - Benzene: 123,456L" or "- Water: 500,000 L"
            local fname, amt = line:match("%-%s*(.-):%s*([%d,]+)%s*[Ll]")
            if fname and amt then
                fluids[#fluids + 1] = {
                    name = trim(fname),
                    storage = amt:gsub(",", ""),
                    capacity = sharedCapacity
                }
            end
        end
        return fluids
    end

    -- YottaFluidTank / SuperTank / QuantumTank generic keyword extraction
    local fluidName = nil
    local storage = nil
    local capacity = nil

    for i, rawLine in ipairs(sensor) do
        local line = stripColors(rawLine)
        local l = line:lower()

        if not fluidName then
            -- Match "Fluid: Water" or "流体: 水"
            local m = line:match("[Ff]luid[^:：]*[:：]%s*(.+)$") or line:match("流体[^:：]*[:：]%s*(.+)$")
            if m and #trim(m) > 0 then
                fluidName = trim(m)
            elseif i >= 2 and (l:find("fluid") == nil and l:find("stored") == nil and l:find("capacity") == nil) then
                -- Some tanks put the fluid name on the line right after "Fluid:"
                local prev = sensor[i - 1] and stripColors(sensor[i - 1]):lower() or ""
                if prev:find("fluid") or prev:find("流体") then
                    fluidName = trim(line)
                end
            end
        end

        -- Match combined "123,456 / 1,000,000 L" format (SuperTank / QuantumTank)
        if not storage and line:find("/") then
            local a, b = line:match("([%d,]+)%s*/%s*([%d,]+)")
            if a and b then
                storage = a:gsub(",", "")
                capacity = b:gsub(",", "")
            end
        end

        if not capacity and (l:find("capacity") or line:find("容量")) then
            local nums = extractNumbers(line)
            if #nums >= 1 then
                capacity = nums[1]
            elseif sensor[i + 1] then
                local nextNums = extractNumbers(sensor[i + 1])
                if #nextNums >= 1 then capacity = nextNums[1] end
            end
        end

        if not storage and (l:find("stored") or l:find("amount") or line:find("存储") or line:find("储量")) then
            local nums = extractNumbers(line)
            if #nums >= 1 then
                storage = nums[1]
            elseif sensor[i + 1] then
                local nextNums = extractNumbers(sensor[i + 1])
                if #nextNums >= 1 then storage = nextNums[1] end
            end
        end
    end

    if fluidName or storage or capacity then
        fluids[1] = {
            name = fluidName or "Empty",
            storage = storage or "0",
            capacity = capacity or "0"
        }
    end

    return fluids
end

function gt_machine.getFluidInfo(transport, taskUuid, uuid, targetCommonUuid)
    gt_machine.updateMachine()

    local entry = uuid and machineList[uuid]
    if not entry then
        ws_log.warn(transport,
            "gt machine with uuid: " .. tostring(uuid) .. " not found",
            file, "getFluidInfo", taskUuid)
        return
    end

    local comp = entry.component
    if type(comp.getSensorInformation) ~= "function" then
        ws_log.warn(transport, "machine does not expose getSensorInformation: " .. entry.name, file, "getFluidInfo", taskUuid)
        return
    end

    local ok, sensor = pcall(comp.getSensorInformation)
    if not ok or type(sensor) ~= "table" then
        ws_log.warn(transport, "getSensorInformation failed: " .. tostring(sensor), file, "getFluidInfo", taskUuid)
        return
    end

    local fluids = parseFluidsFromSensor(entry.name, sensor)
    transport:send({
        type = "DataFluid",
        data = {
            taskUuid = taskUuid,
            uuid = uuid,
            targetCommonUuid = targetCommonUuid,
            fluid = fluids
        }
    })
end

function gt_machine.newTask(transport, taskUuid, taskConfig)
    local mode = taskConfig and taskConfig.mode
    if mode == "getMachine" then
        return function()
            gt_machine.getMachine(transport, taskUuid)
        end
    elseif mode == "getEUInfo" then
        return function()
            gt_machine.getEUInfo(transport, taskUuid, taskConfig.uuid, taskConfig.targetCommonUuid)
        end
    elseif mode == "getFluidInfo" then
        return function()
            gt_machine.getFluidInfo(transport, taskUuid, taskConfig.uuid, taskConfig.targetCommonUuid)
        end
    else
        ws_log.warn(transport, "unknown task mode: " .. tostring(mode), file, "newTask", taskUuid)
        return function() end
    end
end

return gt_machine
