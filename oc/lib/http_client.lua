-- Non-blocking HTTP/HTTPS transport for OpenComputers (GTNH 2.9.3)
-- Uses component.internet.request directly so long-polling NEVER blocks OC events
local component = require("component")
local computer = require("computer")
local json = require("lib/json")

local HttpClient = {}
HttpClient.__index = HttpClient

local MAX_OUTBOUND_QUEUE = 200
local MAX_PUSH_BATCH = 20

function HttpClient.new(config)
    local internet = component.internet
    if not internet then
        error("No Internet Card installed in this computer!")
    end

    local self = setmetatable({
        internet = internet,
        baseUrl = (config.baseUrl or "http://127.0.0.1:5600"):gsub("/+$", ""),
        token = config.token or "",
        pollTimeout = config.pollTimeout or 25,
        outboundQueue = {},
        pushReq = nil,
        pollReq = nil,
        nextPollRetryAt = 0,
        nextPushRetryAt = 0,
        pollBackoff = 1,
        pushBackoff = 1,
        onCommands = nil,
        connected = false,
    }, HttpClient)

    return self
end

function HttpClient:headers(hasBody)
    local h = {
        ["Authorization"] = "Bearer " .. self.token,
        ["Accept"] = "application/json",
    }
    if hasBody then
        h["Content-Type"] = "application/json"
    end
    return h
end

function HttpClient:startRequest(method, path, bodyTable)
    local url = self.baseUrl .. path
    local bodyStr = nil
    if bodyTable ~= nil then
        bodyStr = json.encode(bodyTable)
    end
    local handle, err = self.internet.request(url, bodyStr, self:headers(bodyStr ~= nil), method)
    if not handle then
        return nil, tostring(err)
    end
    return {
        handle = handle,
        method = method,
        path = path,
        startedAt = computer.uptime(),
        connected = false,
        chunks = {},
        status = nil,
    }
end

local function closeReq(req)
    if req and req.handle then
        pcall(function() req.handle.close() end)
        req.handle = nil
    end
end

-- Advance a non-blocking request one step.
-- Returns: state ("pending" | "done" | "error"), payloadOrErr, statusCode
function HttpClient:stepRequest(req, maxDuration)
    if not req or not req.handle then
        return "error", "invalid handle", nil
    end

    if (computer.uptime() - req.startedAt) > maxDuration then
        closeReq(req)
        return "error", "timeout", nil
    end

    if not req.connected then
        local ok, ready, err = pcall(req.handle.finishConnect)
        if not ok then
            closeReq(req)
            return "error", tostring(ready), nil
        end
        if ready == nil then
            closeReq(req)
            return "error", tostring(err or "connection failed"), nil
        end
        if ready == false then
            return "pending", nil, nil
        end
        req.connected = true
        local okResp, code = pcall(req.handle.response)
        if okResp then
            req.status = code
        end
    end

    -- Drain currently buffered bytes without blocking
    for _ = 1, 8 do
        local okRead, chunk, err = pcall(req.handle.read, 8192)
        if not okRead then
            closeReq(req)
            return "error", tostring(chunk), req.status
        end
        if chunk == nil then
            if err then
                closeReq(req)
                return "error", tostring(err), req.status
            end
            closeReq(req)
            return "done", table.concat(req.chunks), req.status
        elseif #chunk == 0 then
            return "pending", nil, req.status
        else
            req.chunks[#req.chunks + 1] = chunk
        end
    end

    return "pending", nil, req.status
end

-- Blocking startup handshake (runs once on boot / reconnect)
function HttpClient:hello()
    local req, err = self:startRequest("POST", "/api/oc/hello", { token = self.token })
    if not req then
        return nil, err
    end

    while true do
        local state, body, status = self:stepRequest(req, 15)
        if state == "done" then
            if status and status >= 400 then
                return nil, "HTTP " .. tostring(status) .. ": " .. tostring(body)
            end
            local parsed, perr = json.decode(body)
            if not parsed then
                return nil, "JSON decode failed: " .. tostring(perr)
            end
            if not parsed.ok then
                return nil, tostring(parsed.error or "hello rejected")
            end
            self.connected = true
            self.pollBackoff = 1
            self.pushBackoff = 1
            return parsed
        elseif state == "error" then
            return nil, body
        end
        os.sleep(0.05)
    end
end

-- Enqueue a message object ({ type = "...", data = { ... } }) for batched HTTP push
-- Also accepts pre-encoded JSON string for backward compatibility with ws:send(json.encode(...))
function HttpClient:send(messageOrJson)
    local obj = messageOrJson
    if type(messageOrJson) == "string" then
        local decoded = json.decode(messageOrJson)
        if decoded then
            obj = decoded
        else
            return false
        end
    end
    if type(obj) ~= "table" then
        return false
    end
    if #self.outboundQueue >= MAX_OUTBOUND_QUEUE then
        table.remove(self.outboundQueue, 1)
    end
    self.outboundQueue[#self.outboundQueue + 1] = obj
    return true
end

function HttpClient:close()
    closeReq(self.pollReq)
    closeReq(self.pushReq)
    self.pollReq = nil
    self.pushReq = nil
    self.connected = false
end

-- Non-blocking tick driven by main event loop
function HttpClient:tick()
    local now = computer.uptime()

    -- 1. Advance outbound batched push
    if self.pushReq then
        local state, body, status = self:stepRequest(self.pushReq, 20)
        if state == "done" then
            self.pushReq = nil
            if status and status >= 400 then
                print("[ONi HTTP] push error HTTP " .. tostring(status) .. ": " .. tostring(body))
                self.nextPushRetryAt = now + self.pushBackoff
                self.pushBackoff = math.min(self.pushBackoff * 2, 15)
            else
                self.pushBackoff = 1
            end
        elseif state == "error" then
            print("[ONi HTTP] push failed: " .. tostring(body))
            self.pushReq = nil
            self.nextPushRetryAt = now + self.pushBackoff
            self.pushBackoff = math.min(self.pushBackoff * 2, 15)
        end
    elseif #self.outboundQueue > 0 and now >= self.nextPushRetryAt then
        local batch = json.array({})
        local n = math.min(#self.outboundQueue, MAX_PUSH_BATCH)
        for i = 1, n do
            batch[i] = table.remove(self.outboundQueue, 1)
        end
        local req, err = self:startRequest("POST", "/api/oc/push", { messages = batch })
        if req then
            self.pushReq = req
        else
            print("[ONi HTTP] failed to start push: " .. tostring(err))
            self.nextPushRetryAt = now + self.pushBackoff
            self.pushBackoff = math.min(self.pushBackoff * 2, 15)
        end
    end

    -- 2. Advance inbound long-poll for commands
    if self.pollReq then
        local state, body, status = self:stepRequest(self.pollReq, self.pollTimeout + 15)
        if state == "done" then
            self.pollReq = nil
            if status and status >= 400 then
                print("[ONi HTTP] poll error HTTP " .. tostring(status))
                self.nextPollRetryAt = now + self.pollBackoff
                self.pollBackoff = math.min(self.pollBackoff * 2, 30)
            else
                self.pollBackoff = 1
                local parsed = json.decode(body)
                if parsed and parsed.ok and type(parsed.commands) == "table" and #parsed.commands > 0 then
                    if self.onCommands then
                        local ok, cerr = pcall(self.onCommands, parsed.commands)
                        if not ok then
                            print("[ONi HTTP] command handler error: " .. tostring(cerr))
                        end
                    end
                end
            end
        elseif state == "error" then
            print("[ONi HTTP] poll failed: " .. tostring(body))
            self.pollReq = nil
            self.nextPollRetryAt = now + self.pollBackoff
            self.pollBackoff = math.min(self.pollBackoff * 2, 30)
        end
    elseif now >= self.nextPollRetryAt then
        local req, err = self:startRequest("GET", "/api/oc/poll?timeout=" .. tostring(self.pollTimeout), nil)
        if req then
            self.pollReq = req
        else
            print("[ONi HTTP] failed to start poll: " .. tostring(err))
            self.nextPollRetryAt = now + self.pollBackoff
            self.pollBackoff = math.min(self.pollBackoff * 2, 30)
        end
    end
end

return HttpClient
