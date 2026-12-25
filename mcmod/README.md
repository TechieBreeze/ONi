# ONi World Sync (GTNH 2.9.3 纯服务端 Companion Mod)

本模组仅需放入 GTNH 2.9.3 面板服的 `mods/` 目录，**玩家客户端无需安装任何文件**（`acceptableRemoteVersions = "*"`）。

## 功能特点
- **低 TPS 影响**：主线程仅做内存级快速采样，HTTP/HTTPS POST 在独立守护线程异步发送；队列满时自动丢弃旧帧，永不阻塞主线程。
- **SubChunk 哈希差分 + RLE 压缩**：16×16×16 子区块使用调色板 + RLE 压缩与 FNV-1a 哈希缓存，未变动的区域 0 流量，按 `maxSubChunksPerPush` 分摊推送。
- **GT5u & AE2 机器反射识别**：无硬依赖，运行时安全读取 GT5u 多方块/单方块状态（名称、运行状态、进度、EU、维护故障、扫描仪信息）以及 AE2 核心组件。
- **玩家实时同步**：默认每 0.5 秒推送全服在线玩家坐标、视角朝向（Yaw/Pitch）、血量与手持物品。

## 构建 `.jar`

需要 **JDK 21**（已内置 GTNH 官方 RetroFuturaGradle Wrapper）：

```bash
cd mcmod
./gradlew build
```

构建产物位于 `mcmod/build/libs/oniworldsync-*.jar`（选取不含 `-dev` / `-sources` 的正式 jar 放入服务器 `mods/`）。

## 服务端配置（`config/oniworldsync.cfg`）

首次启动后自动生成：
- `endpointUrl`：独立 ONi 服务器地址，例如 `https://oni.yourdomain.com/api/world/sync`
- `token`：`backend/config.yml` 中的 `world_sync_token` 或 `data/bot/bot.json` 中的任意 Bot Token
- `watchedRegions`：常驻监控的基地坐标框，格式 `dim:x1:z1:x2:z2`（例如 `0:-64:-64:64:64`）
- `playerScanRadiusChunks`：围绕在线玩家自动扫描的区块半径（默认 `2`，即 5×5 区块）

## 游戏内 OP 指令
- `/onisync status` — 查看同步状态、成功/失败计数与缓存区块数
- `/onisync resync` — 清空哈希缓存并重新全量推送
- `/onisync region add <dim> <x1> <z1> <x2> <z2>` — 动态添加常驻 3D 监控区域
- `/onisync region list` / `/onisync region clear` — 查看或清空监控区域
- `/onisync toggle` / `/onisync reload` — 启停同步或热重载配置
