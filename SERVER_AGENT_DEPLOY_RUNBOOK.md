# ONi (GTNH 2.9.3 + 3D World Sync) 独立服务器部署操作手册

> 本手册面向独立 Linux 服务器上的自动化部署 Agent 或运维人员。执行完成后，ONi 将以**单端口模式（默认 `5600`，可配 Nginx/Caddy HTTPS 反代）**同时承载：Web 前端 SPA、WebSocket (`/ws/web`)、OpenComputers HTTP/HTTPS 通道 (`/api/oc/*`)、OC 一键安装脚本 (`/api/oc/installer`) 以及 3D 实时世界同步接口 (`/api/world/*`)。

---

## 1. 环境前置要求

- **操作系统**：Linux（Ubuntu 22.04/24.04 或 Debian 12 推荐）
- **Node.js**：**v22.18+ 或 v24.x**（推荐 Node 24 LTS，必须支持原生执行 `.ts` 以便构建 `interface/`；无需安装 Bun）
- **工具**：`git`、`curl`、进程守护工具（`systemd` 推荐，或 `pm2`）
- **防火墙/安全组**：仅需开放 1 个对外端口（直接访问开放 `5600/tcp`；若使用域名 + HTTPS 反代则仅开放 `80/tcp` & `443/tcp`，`5600` 保持仅本机监听即可）

---

## 2. 拉取代码并全量构建

推荐部署目录：`/opt/oni`

```bash
sudo mkdir -p /opt/oni
sudo chown -R $(whoami):$(whoami) /opt/oni

git clone https://github.com/TechieBreeze/ONi.git /opt/oni
cd /opt/oni
git checkout main

# 1) 构建共享协议 (@oni/interface)
cd /opt/oni/interface
npm install
npm run build

# 2) 构建前端 SPA (含 Three.js 3D 视界)
cd /opt/oni/frontend
npm install
npm run build

# 3) 构建后端服务
cd /opt/oni/backend
npm install
npm run build
```

---

## 3. 安全配置与凭据初始化（务必替换默认 Token）

### 3.1 生成 3 个高强度随机 Token
```bash
USER_TOKEN=$(openssl rand -hex 20)
BOT_TOKEN=$(openssl rand -hex 20)
WORLD_SYNC_TOKEN=$(openssl rand -hex 20)

echo "USER_TOKEN=$USER_TOKEN"
echo "BOT_TOKEN=$BOT_TOKEN"
echo "WORLD_SYNC_TOKEN=$WORLD_SYNC_TOKEN"
```
> 请妥善记录上述 3 个 Token 并汇报给管理员，后续用于网页登录、OC 电脑连接与面板服 Mod 配置。

### 3.2 修改 `backend/config.yml`
```yaml
log_level: INFO
port: 5600
# 填 GTNH 面板服游戏连接地址（ip:port）；留空 "" 则跳过 MC Ping 轮询
mc_server_ip: ""
mc_server_status_update_interval: 60
debug: false
data_auto_save_interval: 60
# 长轮询超时，必须小于 Nginx proxy_read_timeout
oc_poll_timeout_ms: 25000
# 3D 世界同步专用令牌（填入上一步生成的 WORLD_SYNC_TOKEN）
world_sync_token: "<WORLD_SYNC_TOKEN>"
```

### 3.3 修改登录用户令牌 `backend/data/user/user.json`
将 `token` 替换为 `<USER_TOKEN>`（可顺便修改 `name`）：
```json
[
  {
    "uuid": "c478c317-d12b-454c-b29a-c8958504c3b9",
    "name": "TechieBreeze",
    "token": "<USER_TOKEN>"
  }
]
```

### 3.4 修改 OC Bot 令牌 `backend/data/bot/bot.json`
将第一个 Bot（`uuid: 308f3581-1e64-4d10-953a-39d1103c9ddb`）的 `token` 替换为 `<BOT_TOKEN>`，并删除或轮换其余不需要的示例 Bot Token。

---

## 4. 配置 systemd 持久化运行

创建 `/etc/systemd/system/oni.service`（将 `<RUN_USER>` 替换为运行用户，如 `ubuntu` 或 `root`）：

```ini
[Unit]
Description=ONi GTNH 2.9.3 Management & 3D World Panel
After=network.target

[Service]
Type=simple
User=<RUN_USER>
WorkingDirectory=/opt/oni/backend
ExecStart=/usr/bin/env node /opt/oni/backend/lib/index.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

启用并启动：
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now oni
sudo systemctl status oni --no-pager
```

---

## 5. （可选但强烈推荐）配置单端口 HTTPS 反向代理

> **注意**：若使用公网 HTTPS，请配置 Nginx 或 Caddy 反代到 `http://127.0.0.1:5600`；前端会自动升级 `wss://`，GTNH 面板服的 OC `internet.request` 和 `oniworldsync` Mod 均原生支持 HTTPS。

### Nginx 示例（`/etc/nginx/sites-available/oni.conf`）
```nginx
server {
    listen 443 ssl http2;
    server_name <YOUR_DOMAIN>;

    # ssl_certificate /etc/letsencrypt/live/<YOUR_DOMAIN>/fullchain.pem;
    # ssl_certificate_key /etc/letsencrypt/live/<YOUR_DOMAIN>/privkey.pem;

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
        proxy_read_timeout 65s;
    }
}
```

### Caddy 示例（自动申请 HTTPS 证书，最简）
```caddyfile
<YOUR_DOMAIN> {
    reverse_proxy 127.0.0.1:5600
}
```

---

## 6. 部署后自动化自检清单（Agent 必须全部验证通过）

```bash
# 1) 健康检查（应返回 {"ok":true,"port":5600,...}）
curl -fsS http://127.0.0.1:5600/api/health

# 2) 单端口前端 SPA 托管（应返回 HTTP 200）
curl -fsS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5600/
curl -fsS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5600/world3d

# 3) OC 一键安装脚本端点（应返回 HTTP 200）
curl -fsS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5600/api/oc/installer

# 4) OC HTTP 握手校验（替换 <BOT_TOKEN>，应返回 {"ok":true,...}）
curl -fsS -X POST http://127.0.0.1:5600/api/oc/hello \
  -H "Authorization: Bearer <BOT_TOKEN>" \
  -H "Content-Type: application/json" -d '{}'

# 5) 3D 世界同步接口校验（替换 <WORLD_SYNC_TOKEN>，应返回 {"ok":true,...}）
curl -fsS -X POST http://127.0.0.1:5600/api/world/sync \
  -H "Authorization: Bearer <WORLD_SYNC_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"dimensions":[{"dim":0,"name":"Overworld"}],"players":[]}'
```

---

## 7. 交付给 GTNH 2.9.3 面板服的对接信息

部署完成后，将以下信息交回给管理员即可完成面板服联动：

1. **网页控制台访问**：
   - 打开 `http(s)://<YOUR_DOMAIN_OR_IP>`
   - 登录弹窗填后端地址 `<YOUR_DOMAIN_OR_IP>` 与 `<USER_TOKEN>`
   - 点击左侧 **「3D 视界」→「示范工厂」** 可立即验证 3D 渲染正常。
2. **GTNH 2.9.3 游戏内 OpenComputers 一键安装**：
   ```lua
   wget -f http(s)://<YOUR_DOMAIN_OR_IP>/api/oc/installer /tmp/oni_install.lua
   /tmp/oni_install.lua http(s)://<YOUR_DOMAIN_OR_IP> <BOT_TOKEN> 308f3581-1e64-4d10-953a-39d1103c9ddb
   cd /home/oni
   task_handler.lua
   ```
3. **GTNH 2.9.3 面板服 3D 同步纯服务端 Mod（`oniworldsync`）**：
   - 从 GitHub Actions `Build ONi World Sync` 的 Artifacts 下载 `oniworldsync-gtnh-2.9.3`（`.jar`），上传到面板服 `mods/` 目录重启（客户端无需安装）；
   - 编辑面板服 `config/oniworldsync.cfg`：
     - `S:endpointUrl=http(s)://<YOUR_DOMAIN_OR_IP>/api/world/sync`
     - `S:token=<WORLD_SYNC_TOKEN>`
   - 进服执行 `/onisync reload`、`/onisync region add 0 <x1> <z1> <x2> <z2>`、`/onisync status`。

---

## 8. 后续更新步骤

```bash
cd /opt/oni
git pull origin main
(cd interface && npm install && npm run build)
(cd frontend && npm install && npm run build)
(cd backend && npm install && npm run build)
sudo systemctl restart oni
```
