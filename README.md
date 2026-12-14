# CloudMac OS

面向单个可信管理员的 Linux 自托管 Web 桌面。React 19、Vite、Tailwind CSS、Framer Motion、Zustand 和 react-rnd 构成外壳。Fastify 同源托管静态文件、API 与 WebSocket。Drizzle 和 better-sqlite3 保存账号、备忘录和外观。

## 先明确权限

**登录者可以通过真实 Bash 执行服务账号有权执行的任何操作。** 访达的根目录限制仅适用于文件 API。终端可以切换目录、访问同一系统用户可读的数据、数据库和进程信息。只授予本人使用，建议通过 VPN 或 SSH 隧道连接。禁止以 root 直接启动服务，禁止挂载 Docker 套接字、宿主机根目录和敏感配置目录。

Compose 默认以容器内 UID/GID 1000 运行。终端是在容器内运行的 Bash，文件通过绑定挂载同步到宿主机。需要本机原生 Shell 时，用下文的本机方式在专用低权限 Linux 账号下运行。切勿把服务作为不可信用户共享的沙箱。

## 准备配置

在项目根目录执行。以下命令适用于全新安装，已有 .env 时请保留原配置。

```bash
umask 077
cp -n .env.example .env
openssl rand -hex 24
openssl rand -hex 32
```

把两个不同的随机值依次填入 .env 的 ADMIN_PASSWORD 和 JWT_SECRET。保管好登录密码。配置文件不要提交到版本库。

| 变量 | 说明 |
| --- | --- |
| ADMIN_USERNAME | 首次初始化管理员名称，示例为 admin |
| ADMIN_PASSWORD | 首次初始化密码，至少 12 字符、至多 72 字节，以 bcrypt 成本 12 存储 |
| JWT_SECRET | 至少 32 字符，推荐随机 32 字节的十六进制编码 |
| WORKSPACE_DIR | 本机运行的文件根目录或 Compose 绑定的宿主机路径，默认 ./workspace |
| DATA_DIR | 本机数据库目录，默认 ./data，必须在工作区之外。Compose 固定使用 /data 命名卷 |
| COOKIE_SECURE | 本地 HTTP 设 false，HTTPS 反向代理必须设 true |
| HOST、PORT | 本机 Fastify 默认 127.0.0.1 和 3000，开发代理指向此端口 |
| CLOUDMAC_PORT | Compose 对外映射到回环地址的端口，默认 3000 |

本机相对路径以项目根目录为准。账号初始化后修改环境变量不会重置已保存的密码。服务重启使内存中的会话全部失效。JWT 通过 SameSite=Strict、HttpOnly Cookie 传递，12 小时后到期。退出登录会关闭对应会话的所有 WebSocket。使用单实例运行，暂无多进程会话共享。

## Docker Compose 部署

需要 Linux、Docker Engine、BuildKit、Compose v2。先完成 .env。为默认工作区创建一个空目录。已有网盘时将 WORKSPACE_DIR 改为绝对路径，并仅给容器账号授予必要权限。

```bash
mkdir -p ./workspace
# 普通 rootful Docker 且当前用户不是 UID 1000 时，仅针对新建空目录执行
# sudo chown 1000:1000 ./workspace
docker compose config --quiet
docker compose up -d --build
docker compose logs -f cloudmac
```

在服务器上打开 http://127.0.0.1:3000 。远程电脑可以执行 `ssh -N -L 3000:127.0.0.1:3000 user@server` 后访问相同地址。rootless Docker 使用不同的 UID 映射，可执行 `docker compose exec cloudmac id` 和 `docker compose exec cloudmac test -w /workspace` 排查权限。不要对已有文件树递归放宽权限。

- 更新源码后再次执行 `docker compose up -d --build`。停止用 `docker compose down`，避免使用会删除数据卷的 -v。
- 备份前停止写入，用 `docker compose stop`，再用 `docker compose cp cloudmac:/data ./cloudmac-backup` 复制完整数据目录，并单独备份宿主机工作区和 .env。备份后执行 `docker compose start`。恢复时在服务停止期间还原整个目录并确保 UID 1000 可写。
- 镜像构建可选 BuildKit secret 名为 ca，用于企业代理的可信 CA 证书。默认直接使用系统证书。

## 本地开发与原生部署

Linux 需挂载 /proc，安装 Bash、Node.js 24、npm 11、Python 3、make 和 g++。Debian/Ubuntu 可用 `sudo apt install build-essential python3` 补齐编译工具。node-pty 和 SQLite 驱动需要执行 npm 安装脚本。

```bash
npm ci
npm run check
npm run build
npm test
npm run dev
```

开发时打开 http://localhost:5173 ，Vite 将 /api 和 /ws 转发到本机 3000 端口。开发服务器仅用于本机调试。生产请停止开发服务，执行 `npm run build && npm start`，在 http://127.0.0.1:3000 访问同源生产包。测试在本机 39173 端口运行独立临时数据库和工作区，覆盖匿名拒绝、符号链接、路径穿越、文件操作、笔记版本冲突、PTY 和注销。

前端桌面回归测试需要已安装的 Chromium。执行 `npm run build` 后，从根目录执行 `npm run test:shell -w client`。测试默认使用 /usr/bin/chromium，可通过 CHROMIUM_PATH 指定可执行文件。测试在本机 39174 端口使用临时数据库，覆盖登录失败、窗口管理、响应式断点、触屏任务切换、外观持久化与 401 回锁。

## HTTPS、手机与 PWA

手机安装需使用受信任的 HTTPS 域名。建议在私有网络内用 Caddy 终止 TLS，将域名指向服务器并配置证书。例如将以下内容放入 Caddyfile，替换示例域名。

```caddyfile
desktop.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

设置 COOKIE_SECURE=true 后重新创建容器。代理必须保留浏览器的 Host 和 Origin，支持 WebSocket Upgrade，并允许所需上传大小和长连接。登录出现来源无效时检查协议、主机和非标准端口。iOS Safari 使用分享菜单中的“添加到主屏幕”，Android Chrome 选择“安装应用”或“添加到主屏幕”。清单采用 standalone，依赖在线服务，无离线文件缓存。

## 使用和扩展

- 阶段 3 中四个应用先显示响应式占位页。点击“打开”后才加载已有业务组件，终端也在这时建立 PTY。可直接通过顶栏切换主题和三张内置壁纸。
- 桌面 ≥1024px。标题栏拖动，边缘缩放，红黄绿依次为关闭、最小化、最大化或还原。访达与终端可以用标题栏加号开新窗口。Dock 末尾切换任务。
- 平板 768–1023px 默认最大化。手机 <768px 主屏网格启动应用，顶部主屏按钮或底部横条返回，右下角切换任务。终端 Ctrl 对下一个按键生效。关闭窗口或网络中断会结束当前 PTY，需要长期任务请自行使用 tmux 等工具。
- 访达使用 Linux 目录描述符逐级打开目录，拒绝点路径、符号链接、特殊文件和多硬链接文件。每个文件限制 500 MiB，同名上传不覆盖，目录会递归删除全部内容。删除不可撤回。图片预览上限 20 MiB，文本及 Markdown 预览上限 2 MiB，Markdown 不加载外部图片。
- 备忘录输入停止 400 毫秒后保存，其他在线设备通过 /api/events 收到更新。并发修改出现冲突时先复制草稿再刷新。确认显示已保存再退出。设置支持三张内置高清壁纸与深浅模式。
- 新应用在 client/src/apps 下默认导出响应式 React 组件，然后在 client/src/registry/apps.ts 添加记录，使用唯一 id、name、Lucide icon、lazy 加载的 component、defaultSize、minSize、allowMultiple 和 pinToDock。可选 color 设置图标底色，placeholder 提供启动前的说明文字，省略后直接打开应用。容器提供完整可用高度，用容器查询适应大小。外壳位于 client/src/components/shell。client/src/store 下的 auth.ts、system.ts 和 windows.ts 分别管理登录、外观和窗口。client/src/api 统一携带 Cookie 和处理 401。跨端类型在 shared/src/index.ts。
- 服务入口为 server/src/index.ts。数据库初始化位于 server/src/db，业务路由位于 server/src/routes。新路由在 auth(api) 之后注册，共用 requireAuth 钩子。

## 壁纸

三张本地壁纸来自 Unsplash，见[使用许可](https://unsplash.com/license)与原图 [星夜雪山](https://images.unsplash.com/photo-1519681393784-d120267933ba)、[静谧湖畔](https://images.unsplash.com/photo-1470770841072-f978cf4d019e)、[晨曦原野](https://images.unsplash.com/photo-1470252649378-9c29740c9fa8)。

## 阶段 2 接口

本机启动时，环境变量优先级从高到低为进程环境、server/.env、根目录 .env。可复制 server/.env.example 单独配置后端。Compose 使用根目录 .env。SHELL 默认取登录 Shell，取不到时使用 /bin/bash。请使用支持交互模式的 Shell。

数据库默认位于 ./data/cloudmac.db。首次升级前请停掉旧进程并备份。若仅存在旧版 cloud.db，服务会通过 SQLite 备份接口创建新库，保留原文件。旧备忘录以原修改时间作为初始创建时间。确认升级成功后再归档旧库。

JSON 成功响应为 `{"success":true,"data":...}`，失败响应为 `{"success":false,"error":"说明"}`。文件下载直接返回字节流。时间字段为 Unix 毫秒。登录后请求需携带 session Cookie。浏览器的 Origin 应与服务地址一致。

| 方法 | 路径 | 参数或用途 |
|---|---|---|
| POST | /api/auth/login | JSON 传 username 和 password，每个来源 IP 每分钟最多 10 次 |
| GET | /api/auth/me | 当前账号及 preferences |
| POST | /api/auth/logout | 注销 Cookie 并断开此会话的连接 |
| GET | /api/files/list | 查询参数 path，空字符串或 / 为根目录，文件夹优先 |
| POST | /api/files/mkdir | JSON 传完整 path 或父目录 path 和 name |
| POST | /api/files/upload | multipart 的 file 字段，目录 path 可放在查询或表单中，可通过查询参数 name 指定文件名 |
| GET | /api/files/download | 查询参数 path 为文件路径，安全类型可用 preview=1 内联预览 |
| PATCH | /api/files/rename | JSON 传 oldPath、newPath，支持移动，不覆盖目标 |
| DELETE | /api/files | JSON 或查询参数 path，递归删除，禁止删除根目录 |
| GET | /api/notes | q 或 keyword 搜索标题和正文，按修改时间倒序 |
| POST | /api/notes | JSON 传 title、content，允许空白新建 |
| PUT | /api/notes/:id | JSON 传 title、content，可附 updatedAt 做版本校验，冲突返回 409 |
| DELETE | /api/notes/:id | 删除备忘录 |
| GET、PUT | /api/settings | 读取或更新 wallpaper（0–2）和 theme（light、dark） |
| WebSocket | /api/events | 推送备忘录和设置变动 |
| WebSocket | /ws/terminal | 一个连接对应一个 PTY，握手时验证 Cookie |

终端采用 JSON 文本帧。客户端发送 `{"type":"input","data":"pwd\r"}` 或 `{"type":"resize","cols":100,"rows":32}`。行列范围为 1–65535 的整数。服务端返回 `{"type":"output","data":"..."}` 和 `{"type":"exit","code":0}`。PTY 使用 TERM=xterm-256color、LANG=C.UTF-8。Shell 仅继承必要变量，启动目录是工作区。
