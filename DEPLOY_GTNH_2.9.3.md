# ONi for GTNH 2.9.3 独立服务器单端口部署指南

本分支针对 **GTNH 2.9.3**（`OpenComputers 1.12.72-GTNH`、`AE2 rv3-beta-1104-GTNH`、`GT5u 5.09.54.279`）进行了深度兼容改造，专为 **“GTNH 跑在面板服 + ONi 独立部署在外部单端口服务器”** 场景设计。

---

## 1. 独立服务器部署 ONi（单端口 5600）

需要 **Node.js 22+ / 24+**（无需 Bun）。

```bash
# 1. 构建共享协议
cd interface && npm install && npm run build

# 2. 构建前端 SPA
cd ../frontend && npm install && npm run build

# 3. 安装并构建后端
cd ../backend && npm install && npm run build

# 4. 修改配置（端口、MC 服务器地址等）
#    编辑 backend/config.yml，并在 backend/data/user/user.json 与 backend/data/bot/bot.json 中修改默认 Token！

# 5. 启动（单端口同时提供前端页面、WebSocket /ws/web 与 OC HTTP/HTTPS API /api/oc/*）
npm start
```

> 建议使用 `pm2` 或 `systemd` 守护 `node ./lib/index.js`（工作目录设为 `backend/`）。

### Nginx HTTPS 单端口反代示例（推荐公网使用）

OC 的 `component.internet.request` 使用 JVM 原生 TLS，可直接通过 HTTPS 连接反代，避免 Token 明文暴露：

```nginx
server {
    listen 443 ssl http2;
    server_name oni.yourdomain.com;

    # ssl_certificate ...
    # ssl_certificate_key ...

    client_max_body_size 50m;

    location /ws/ {
        proxy_pass http://127.0.0.1:5600;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:5600;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # 大于 config.yml 中 oc_poll_timeout_ms (默认 25s)
        proxy_read_timeout 65s;
    }
}
```

---

## 2. GTNH 2.9.3 面板服游戏内 OC 部署

### 硬件准备
- 推荐配置：**T3 机箱 / Server** + **T3 CPU（Lua 5.2 或 5.3 均可）** + **2× T3.5 RAM** + **T3 硬盘（已装 OpenOS）** + **Internet Card**。
- 通过 **Adapter**（或 MFU）连接你的 ME 控制器 / ME 接口、LSC 控制器（GTNH 2.9.3 原生识别为 `LSC` 组件）或储罐/红石 IO。
- 记得用 ServerUtilities **强加载** OC 主机与 AE 核心所在区块。

### 面板服配置检查
- 确认面板服 `config/opencomputers/settings.conf` 中 `opencomputers.internet.enableHttp = true`（GTNH 默认开启）。
- 由于 ONi 独立部署在公网域名/IP，无需放开 `127.0.0.1` 或内网黑名单，安全性更好。

### 游戏内一条命令安装 / 更新
在 OpenOS 终端中运行（将地址、Bot Token、Bot UUID 替换为你自己的值）：

```lua
wget -f https://oni.yourdomain.com/api/oc/installer /tmp/oni_install.lua
/tmp/oni_install.lua https://oni.yourdomain.com YOUR_BOT_TOKEN YOUR_BOT_UUID
cd /home/oni
task_handler.lua
```

> 若设为开机自启，可将 `sh -c "cd /home/oni && /home/oni/task_handler.lua"` 写入 `/home/.shrc` 或创建 OpenOS `rc` 服务。

---

## 3. GTNH 2.9.3 新物品名与图标说明

- **物品名称自动兜底**：即使你的 GTNH 2.9.3 新增了未收录在 `backend/data/itempanel/item.csv` 中的物品，OC 端会自动上报游戏内真实 `label`，Web 端会直接显示中文/本地化名称，不会空白。
- **如需补全最新 2.9.3 物品贴图**：可在 GTNH 2.9.3 客户端内用 NEI 的 `Dump -> Item Panel` 导出最新 `itempanel.csv`，替换 `backend/data/itempanel/item.csv` 后重启后端即可。

---

## 4. 本次 GTNH 2.9.3 关键特性与性能保护

- **零第三方 Lua 依赖**：内置纯 Lua `lib/json.lua` 与非阻塞 `lib/http_client.lua`，彻底告别第三方 Lua WebSocket 库大包崩溃问题。
- **面板服防卡顿设计**：
  - 初同步采用 `allItems()` 迭代器 + 分批 `DataAeItemsChunk`（默认每批 250 条，每 100 条 `os.sleep(0)` 主动让出主线程），大幅降低内存峰值与 TPS 抖动；
  - 启用 GTNH 2.9.3 原生 `setItemEventSubscription` / `setFluidEventSubscription`，后续仅对发生变动的物品按 1 秒节流执行 O(1) `getItemInNetwork` 精准校验并推送 `DataAeItemsDelta`；
  - 合成下单与库存维持全部改为 O(1) `getCraftable` / `getItemInNetwork` + 非阻塞异步状态追踪，并支持流体与 SNBT 区分。
- **LSC & 储罐免版本失效**：优先调用 GTNH 2.9.3 原生 `DriverLSC`（`getStoredEUString` / `getEUCapacityString`）并自动计算实时 `avgIO`；所有储罐解析均改为去色码 + 关键词正则匹配，不再依赖固定行号。

---

## 5. 网页版 3D 实时世界预览（`/world3d` + 纯服务端 Mod）

- **前端入口**：登录 ONi 网页后点击左侧导航栏 **「3D 视界」**（支持轨道视角与 WASD 自由漫游、点击机器查看实时状态、在线玩家跟随，以及一键加载「示范工厂」体验）。
- **面板服接入**：将 [mcmod](mcmod/README.md) 编译出的 `oniworldsync-*.jar` 仅放入 GTNH 2.9.3 面板服的 `mods/` 目录（**玩家客户端无需安装**），并在 `config/oniworldsync.cfg` 中填写：
  - `endpointUrl = https://oni.yourdomain.com/api/world/sync`
  - `token = <backend/config.yml 中的 world_sync_token 或任意 Bot Token>`
  - 使用 `/onisync region add <dim> <x1> <z1> <x2> <z2>` 添加常驻监控基地范围。
