-- Fixed log level logic: higher debugLevel = more verbose
-- 0=error, 1=warn, 2=info, 3=debug, 4=trace
local ws_log = {}

ws_log.debugLevel = 2

local LEVEL_RANK = {
    error = 0,
    warn = 1,
    info = 2,
    debug = 3,
    trace = 4,
}

local function emit(transport, level, message, file, location, taskUuid)
    local rank = LEVEL_RANK[level] or 2
    if rank > ws_log.debugLevel then
        return
    end

    local text = tostring(message or "")
    local srcFile = tostring(file or "unknown")
    local srcLoc = tostring(location or "unknown")
    local tid = tostring(taskUuid or "")

    print(string.format("[%s] %s:%s (%s) %s", level:upper(), srcFile, srcLoc, tid, text))

    if transport and type(transport.send) == "function" then
        transport:send({
            type = "Log",
            data = {
                level = level,
                message = text,
                file = srcFile,
                location = srcLoc,
                taskUuid = tid,
            }
        })
    end
end

function ws_log.trace(transport, message, file, location, taskUuid)
    emit(transport, "trace", message, file, location, taskUuid)
end

function ws_log.debug(transport, message, file, location, taskUuid)
    emit(transport, "debug", message, file, location, taskUuid)
end

function ws_log.info(transport, message, file, location, taskUuid)
    emit(transport, "info", message, file, location, taskUuid)
end

function ws_log.warn(transport, message, file, location, taskUuid)
    emit(transport, "warn", message, file, location, taskUuid)
end

function ws_log.error(transport, message, file, location, taskUuid)
    emit(transport, "error", message, file, location, taskUuid)
end

return ws_log
