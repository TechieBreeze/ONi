-- ONi OpenComputers Client Configuration (GTNH 2.9.3)
local config = {
    -- ONi 服务端完整地址（单端口，支持 http:// 或 https://，末尾不要带斜杠）
    -- 示例: "https://oni.yourdomain.com" 或 "http://1.2.3.4:5600"
    baseUrl = "http://127.0.0.1:5600",

    -- 在 ONi 后端 data/bot/bot.json 中配置的 Bot Token
    token = "CWN78VN0MB00WFYIL8AN",

    -- 当前 Bot 的 UUID（与 bot.json 中一致）
    uuid = "308f3581-1e64-4d10-953a-39d1103c9ddb",

    -- 长轮询单次等待秒数（建议略小于服务端/反代超时，推荐 20~25）
    pollTimeout = 25,

    -- AE2 初同步分批大小（面板服建议 200~300，降低 OC 内存峰值与 TPS 波动）
    aeChunkSize = 250,

    -- AE2 实时事件增量聚合发送间隔（秒）
    aeDeltaFlushInterval = 1.0,

    -- 是否启用 GTNH 2.9.3 原生 AE2 事件订阅（network_item_changed / network_fluid_changed）
    useAeEvents = true,

    -- 日志等级: 0=仅ERROR, 1=WARN+, 2=INFO+, 3=DEBUG+, 4=TRACE+
    debugLevel = 2,
}

return config
