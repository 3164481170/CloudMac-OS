# CloudMac OS

个人 Linux 服务器上的响应式 Web 桌面。同一端口提供 Vite 静态资源、Fastify API、事件同步和真实 PTY。前端采用 React、Tailwind CSS、Framer Motion、Zustand 和 react-rnd，服务端通过 Drizzle 将账号、备忘录和外观写入 SQLite。

**仅适合一个可信管理员。** 登录即可使用服务用户的真实 Shell。访达的路径限制只保护文件 API，终端仍可读取该账号能访问的数据库、CLI 凭据和进程信息。请勿挂载 Docker 套接字、宿主机根目录或敏感系统目录。原生部署使用独立低权限账号。建议通过私网、VPN 或 HTTPS 访问。

## Docker Compose 快速部署

需要 Linux、Docker Engine、Compose v2 和 BuildKit。默认映射 **3000:3000**，会在所有网卡监听。若只需 SSH 隧道或同机反向代理，在启动前向 .env 加入 `CLOUDMAC_PORT=127.0.0.1:3000`。HTTP 明文连接只建议在本机测试。

```bash
git clone https://github.com/3164481170/CloudMac-OS.git
cd CloudMac-OS
# 仅新安装时生成配置，已有 .env 会保留
if [ ! -e .env ]; then
  (umask 077
   printf 'ADMIN_USERNAME=admin\nADMIN_PASSWORD=%s\nJWT_SECRET=%s\nCOOKIE_SECURE=false\nMAX_UPLOAD_MB=500\n' \
     "$(openssl rand -hex 24)" "$(openssl rand -hex 32)" > .env)
fi
# 在本机私密查看初始密码并存入密码管理器
grep '^ADMIN_PASSWORD=' .env
docker compose config --quiet
docker compose up -d --build
docker compose logs -f cloudmac
```

服务器本机打开 http://127.0.0.1:3000 。客户端可以执行 `ssh -N -L 3000:127.0.0.1:3000 user@server` 后在本机使用相同地址。远程访问前请设置防火墙与 TLS。容器内 Fastify 监听 0.0.0.0:3000，不需要单独运行 Vite。

### 持久化与权限

| 宿主机路径或命名卷 | 容器路径 | 用途 |
|---|---|---|
| ./workspace | /data/workspace | 访达根目录与终端初始目录 |
| ./db-data | /data/db | cloudmac.db 及 SQLite WAL 文件 |
| codex-config | /root/.codex | CODEX_HOME、登录凭据与配置 |
| npm-global | /root/.npm-global | 全局 npm 包和 bin 目录 |

镜像沿用项目的 Node 24 Bookworm Slim。构建阶段安装 Python 3、make、g++，运行镜像提供 Bash、Git、curl 和 CA 证书。一次性 init-dirs 服务只对空的、属于容器 root 的绑定目录设置属主，成功后退出。应用及其 PTY 以 UID/GID 1000 运行，HOME 为 /home/node。/root 只开放目录穿越权限，两个 CLI 目录归 node 所有。已有文件树、NFS 或 rootless Docker 可能需要单独设置映射用户的读写权限。可运行以下命令检查。

```bash
docker compose exec cloudmac id
docker compose exec cloudmac sh -ec 'for d in "$WORKSPACE_DIR" "$DATA_DIR" "$CODEX_HOME" "$NPM_CONFIG_PREFIX"; do ls -ld "$d"; test -w "$d"; done'
```

- 更新时执行 `git pull --ff-only` 和 `docker compose up -d --build`。正常停止用 `docker compose down`。**不要使用 -v**，否则会删除 CLI 命名卷。保持 Compose 项目名一致以复用命名卷。
- 备份时先执行 `docker compose stop`。备份 .env、workspace、db-data，并用 `docker compose cp cloudmac:/root/.codex ./codex-backup` 与 `docker compose cp cloudmac:/root/.npm-global ./npm-backup` 导出命名卷。请将备份放在仓库外，限制访问并加密保管。恢复时先停服务，保留目录权限及 UID 1000 对数据的读写权。
- 从旧版 Compose 的 cloudmac-data 卷升级时，在旧容器仍存在时先停止写入，将旧 /data 中的数据库和 WAL 文件一起复制到 ./db-data。旧工作区若使用了自定义路径，请同步修改绑定源。核实迁移结果前保留旧卷。若只有旧版 cloud.db，服务会备份到 cloudmac.db 并迁移表结构。旧笔记缺少创建时间时沿用原修改时间。

### 环境参数

| 变量 | 默认值或要求 |
|---|---|
| ADMIN_USERNAME、ADMIN_PASSWORD | 首次启动时设置。密码至少 12 字符、最多 72 个 UTF-8 字节，使用 bcrypt 哈希保存。修改环境变量不会覆盖已有账号 |
| JWT_SECRET | 必填，至少 32 字符。建议用 openssl rand -hex 32 生成 |
| COOKIE_SECURE | HTTP 本机测试用 false，外部 HTTPS 必须改为 true |
| MAX_UPLOAD_MB | 每个文件上限，默认 500，按 MiB 计算 |
| CLOUDMAC_PORT | 仅 Compose 使用，默认 3000，支持 127.0.0.1:3000 |
| HOST、PORT | 原生启动默认 127.0.0.1 和 3000 |
| WORKSPACE_DIR、DATA_DIR | 原生默认 ./workspace、./data，均以项目根目录为基准。数据库需位于工作区外。Compose 使用上表所列固定容器路径 |
| SHELL | 原生使用登录 Shell 或 /bin/bash。容器固定 /bin/bash |

JWT 写入 HttpOnly、SameSite=Strict Cookie，有效期 12 小时。注销、过期或重启使当前会话失效，需重新登录。会话存于内存，部署单个实例。

## 本地开发

Linux 需要 /proc、Bash、Node.js 24、npm 11、Python 3、make、g++。在 Debian 或 Ubuntu 可用 `sudo apt install build-essential python3` 补齐工具。安装依赖时需允许 node-pty 和 better-sqlite3 执行原生构建脚本。

```bash
# 如尚未生成 .env，复制模板并填入管理员账号、密码和随机密钥
cp -n .env.example .env
npm ci
npm run dev
```

访问 http://localhost:5173 。Vite 会代理 /api 和 /ws 到本机 3000 端口。后端配置优先级从高到低为进程环境、server/.env、根目录 .env。生产原生部署先停止开发进程，再执行 `npm run build && npm start`。

```bash
npx tsc --noEmit
npm run check
npm run build
npm test
CHROMIUM_PATH=/usr/bin/chromium npm run test:shell -w client
```

两套测试分别使用临时工作区和 39173、39174 端口。浏览器测试依赖已安装的 Chromium 和最新的生产构建，覆盖断点、窗口、上传预览、笔记保存、终端按键、重连、壁纸持久化和会话失效。可设置 SCREENSHOT_DIR 输出截图。

## HTTPS 和 WebSocket

在同机反代场景，设置 `CLOUDMAC_PORT=127.0.0.1:3000` 与 `COOKIE_SECURE=true` 后重新执行 `docker compose up -d`。替换域名和证书路径。代理应保留浏览器的 Host 与 Origin，支持 /ws/terminal 和 /api/events 的 Upgrade。出现“来源无效”时检查外部协议、域名和端口。

### Caddy

```caddyfile
desktop.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy 默认处理 HTTPS 和 WebSocket 转发。域名和证书签发条件需预先满足。

### Nginx

把 map 放在 http 上下文。请求上限要比单文件限制略大，以容纳 multipart 边界。

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    '' close;
}
server {
    listen 443 ssl;
    server_name desktop.example.com;
    ssl_certificate /etc/letsencrypt/live/desktop.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/desktop.example.com/privkey.pem;
    client_max_body_size 510m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_read_timeout 12h;
        proxy_send_timeout 12h;
    }
}
```

运行 `nginx -t` 检查配置再重载服务。iOS Safari 通过分享菜单选择“添加到主屏幕”，Android Chrome 选择“安装应用”。清单使用 standalone，应用依赖在线服务。

## 国内服务器配置 Codex 局部代理与首次登录授权说明

Docker 镜像已预装 Codex CLI 和 Xray-core，支持 amd64 和 arm64。无需手动安装。构建时需要访问 GitHub Releases 和 npm，运行时的代理不会加速构建。原生部署不执行容器启动脚本。

### 可选的 VLESS + REALITY 代理

仅在服务器本地的 `.env` 填写以下六项，执行 `chmod 600 .env` 保护配置。不要把实际值写进 Compose 文件、镜像、示例或 Git。节点需支持 TCP、REALITY 和 `xtls-rprx-vision`。

| 变量 | 对应节点参数 |
|---|---|
| VLESS_ADDRESS | 节点域名或 IP，不含协议和端口 |
| VLESS_PORT | 端口号，范围 1–65535 |
| VLESS_UUID | 用户 UUID |
| VLESS_SNI | REALITY 的 serverName |
| VLESS_PBK | REALITY 公钥，使用节点提供的 pbk |
| VLESS_SID | shortId，保留前导零 |

首次部署执行 `docker compose up -d --build`。以后只修改环境变量时执行 `docker compose up -d --force-recreate cloudmac`，仅重启旧容器不会重新读取 `.env`。

- 任一项留空时不启动 Xray，清除上次生成的配置，Codex 默认直连。填写不完整时会输出警告。六项齐全但端口无效或 Xray 启动失败时，容器启动报错。查看容器内的 `/tmp/xray.log` 排查，日志可能含连接信息，请勿公开。
- 启用后，入口脚本生成 `/root/.codex/proxy/config.json`（权限 600）。此文件会随命名卷持久化，备份时按密钥文件保护。Xray 的 HTTP 端口只监听容器内的 `127.0.0.1:10809`，无需发布端口。监听成功不代表远端节点可用。
- 网页终端执行 `codex` 时，包装脚本读取 `CODEX_LOCAL_PROXY`，只为本次 CLI 进程设置 HTTP 和 HTTPS 代理。它启动的子进程也可能继承这些变量。Web 服务和独立运行的 npm、curl 等命令不受影响。不要在全局导出 `HTTP_PROXY` 或 `HTTPS_PROXY`。
- 网页终端可用 `command -v codex` 确认入口为 `/usr/local/bin/codex`，用 `echo "$CODEX_LOCAL_PROXY"` 查看本地地址。若要停用，清空六项后重建容器。

可选的离线自检需要 Docker、Bash 和 Node.js 24。在仓库根目录执行以下命令。测试会生成临时参数，禁止测试容器访问外网，也不会挂载生产数据卷。

```bash
docker build -t cloudmac:phase5 .
bash test-codex.sh cloudmac:phase5
```

### 在网页终端首次授权

打开 CloudMac 的终端，依次执行以下命令。镜像将全局 npm 包保存在 `/root/.npm-global`，将 Codex 登录状态保存在 `/root/.codex`。旧卷中已有的 Codex 版本会保留。

```bash
codex --version
codex login --device-auth
```

在自己的浏览器打开终端显示的官方授权地址，登录并输入一次性代码。若账号未启用设备代码登录，按页面提示启用，或使用 `codex login` 提供的其他可用方式。不要把设备代码、密钥或 auth.json 发给他人。授权完成后回到终端检查登录状态，再进入项目目录。

```bash
codex login status
cd /data/workspace
codex
```

- 执行 `stty size` 查看当前行列数。窗口缩放和最大化后，前端会重新适配 xterm 并同步 PTY 尺寸。手机和平板横向滚动快捷栏，点亮 Ctrl 后按 c 即可中断命令。
- 连接断开会销毁 PTY。“重新连接”创建新 Shell。已安装的 CLI 和持久化配置仍在，未结束的交互进程不会恢复。容器重建不保留未挂载目录内的改动。
- Codex 可以使用服务账号的文件权限。运行前确认当前目录和工作区的信任范围。更新 CLI 可执行 `npm install -g @openai/codex@latest`。

## AI 工作台

从 Dock 或手机主屏打开 **AI 工作台**。右上角的设置可保存密钥、模型、命令和审批选项。输入 `@` 可搜索并插入工作区文件路径，文件内容由工具按需读取。切换引擎或目录会清空当前对话。内置引擎最多保留最近 6 组问答作为上下文，关闭窗口后不保留会话。每次外部 CLI 请求会新建一个进程。

- **DeepSeek Harness** 默认直连 `https://api.deepseek.com/chat/completions`。填写 API Key，选择 `deepseek-chat` 或 `deepseek-reasoner`，点击“测试连接”后保存。测试会消耗少量额度。基础地址不含 `/chat/completions`，仅允许 HTTPS 或本机回环 HTTP。更换服务来源时需重新输入密钥。
- **自定义 CLI Harness** 使用服务账号可运行的命令，例如 `python3 /opt/harness.py --task {prompt}`。请将 `{prompt}` 作为单独参数，省略时自动追加任务文本。支持标准输出、错误输出和标准输入上的 `[y/n]` 或 `(yes/no)` 交互。需要全屏终端的应用请从“终端”打开。
- **Codex CLI** 使用 `codex exec` 非交互模式，沿用本机 Codex 授权和权限策略。首次授权见上一节。局部代理字段只作用于两种外部 CLI 的子进程，留空时 Codex 仍使用容器包装脚本的设置。

工作目录默认取 `WORKSPACE_DIR`，可手动选择其父目录（不会选择系统根目录）。例如 `/workspace/cloudmac-data/workspace` 可切换到 `/workspace/cloudmac-data`。Compose 环境对应 `/data/workspace` 和 `/data`，只能访问容器内已有的挂载。工作区内的文件修改可以通过 Diff 卡片定位到访达。

**权限和数据**。配置以明文保存在 `DATA_DIR/.ai-studio/config.json`，文件权限为 600。接口只返回掩码密钥。保护好服务账号和数据备份。内置文件工具跳过链接、常见私密目录和环境变量文件。模型会收到任务文本和工具返回内容，请检查工作目录内是否包含不应发送给第三方的数据。工作目录不能隔离 Shell 或外部 CLI，它们拥有服务账号的真实权限。请仅配置可信命令并保留默认审批开关。关闭开关后，内置工具可直接修改文件和运行命令。

内置引擎每个任务最多调用 15 轮工具。默认每次写文件、执行命令前都要确认。单条命令超时 30 秒，外部 CLI 超时 10 分钟，等待审批超时 3 分钟。停止、关闭窗口或注销会取消当前任务，已完成的修改仍然保留。

工作台接口位于 `/api/ai-studio`，沿用登录鉴权。聊天通过 POST SSE 返回事件流，反向代理应关闭该路径的响应缓冲。开发环境完成构建后执行 `npm run test:ai -w client`，使用 Chromium、本机模拟服务和临时工作区验证，无需真实模型密钥。

## 应用与扩展

- 桌面宽度 ≥1024px。标题栏拖动，边缘缩放，红黄绿键关闭、最小化、最大化或还原。访达与终端支持加号新建窗口。平板 768–1023px 默认最大化。手机 <768px 点击主屏图标进入应用，通过底部操作条返回或切换任务。
- 访达支持列表和网格、拖放与批量上传。右键或点击行尾的 ··· 打开菜单。文件夹下载为 ZIP。路径逐级检查，忽略符号链接、特殊文件与多硬链接文件。同名上传不会覆盖，删除目录会递归删除其内容。图片预览上限 20 MiB，文本和 Markdown 上限 2 MiB。SVG 用图片模式展示。
- 备忘录支持标题搜索和 Markdown 编辑、分栏、预览。停止输入 800 毫秒后自动保存。看到“已保存”再退出。在线设备通过事件推送同步。冲突时先复制草稿再刷新。
- 设置可查看当前账号和服务端目录，切换主题、五张内置壁纸或指定 HTTP(S) 图片直链。自定义图片由浏览器向图片站请求，需考虑访问隐私和链接长期有效性。HTTPS 页面请使用 HTTPS 图片。

### 注册新应用

在 client/src/apps/hello/index.tsx 导出响应式组件。容器会提供完整可用高度，窄布局建议使用容器查询。

```tsx
export default function Hello() {
  return <main className="h-full overflow-auto p-6">你好，CloudMac！</main>
}
```

在 client/src/registry/apps.ts 的 lucide-react 导入列表加入 Smile，在 apps 数组内添加以下记录。

```ts
{
  id: 'hello',
  name: '问候',
  icon: Smile,
  color: 'linear-gradient(#73d6bc, #178772)',
  component: lazy(() => import('../apps/hello')),
  defaultSize: { width: 640, height: 440 },
  minSize: { width: 320, height: 240 },
  allowMultiple: false,
  pinToDock: true,
},
```

id 必须唯一。手机 Dock 仅显示前四个固定应用，新应用仍会出现在主屏。外壳位于 client/src/components/shell，登录、外观和窗口分别由 client/src/store 中的 auth、system 和 windows 管理。HTTP 请求用 client/src/api 的 api 函数，跨端类型放在 shared/src/index.ts，新增受保护路由在 server/src/index.ts 的 auth(api) 之后注册。

三张风景图片来自 Unsplash，见[许可](https://unsplash.com/license)和原图 [星夜雪山](https://images.unsplash.com/photo-1519681393784-d120267933ba)、[静谧湖畔](https://images.unsplash.com/photo-1470770841072-f978cf4d019e)、[晨曦原野](https://images.unsplash.com/photo-1470252649378-9c29740c9fa8)。其余两张为本地 SVG 渐变壁纸。

## API 参考

JSON 成功响应为 `{"success":true,"data":...}`，失败响应为 `{"success":false,"error":"说明"}`。文件下载直接返回字节流。时间字段为 Unix 毫秒。登录后请求需携带 session Cookie。浏览器的 Origin 应与服务地址一致。

| 方法 | 路径 | 参数或用途 |
|---|---|---|
| POST | /api/auth/login | JSON 传 username 和 password，每个来源 IP 每分钟最多 10 次 |
| GET | /api/auth/me | 当前账号、workspace 及 preferences |
| POST | /api/auth/logout | 注销 Cookie 并断开此会话的连接 |
| GET | /api/files/list | 查询参数 path，空字符串或 / 为根目录，文件夹优先 |
| POST | /api/files/mkdir | JSON 传完整 path 或父目录 path 和 name |
| POST | /api/files/upload | multipart 的 file 字段，目录 path 可放在查询或表单中，可通过查询参数 name 指定文件名 |
| GET | /api/files/download | 查询参数 path 为文件或目录路径，安全类型可用 preview=1 内联预览 |
| PATCH | /api/files/rename | JSON 传 oldPath、newPath，支持移动，不覆盖目标 |
| DELETE | /api/files | JSON 或查询参数 path，递归删除，禁止删除根目录 |
| GET | /api/notes | q 或 keyword 搜索标题和正文，按修改时间倒序 |
| POST | /api/notes | JSON 传 title、content，允许空白新建 |
| PUT | /api/notes/:id | JSON 传 title、content，可附 updatedAt 做版本校验，冲突返回 409 |
| DELETE | /api/notes/:id | 删除备忘录 |
| GET、PUT | /api/settings | 读取或更新 wallpaper（0–4 或 HTTP(S) URL）和 theme（light、dark） |
| WebSocket | /api/events | 推送备忘录和设置变动 |
| WebSocket | /ws/terminal | 一个连接对应一个 PTY，握手时验证 Cookie |

终端采用 JSON 文本帧。客户端发送 `{"type":"input","data":"pwd\r"}` 或 `{"type":"resize","cols":100,"rows":32}`。行列范围为 1–65535 的整数。服务端返回 `{"type":"output","data":"..."}` 和 `{"type":"exit","code":0}`。PTY 使用 TERM=xterm-256color、LANG=C.UTF-8。Shell 仅继承必要变量，启动目录是工作区。
