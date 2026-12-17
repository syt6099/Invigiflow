# Invigiflow V2 · GitHub Pages 登录入口 + Render + PostgreSQL

仓库根目录可直接执行 npm ci 和 npm start。HTML、app.js、schedule.js、setup.js、style.css、brand.svg 和 examples/ 位于仓库根目录。Node 服务、依赖清单和测试保留在 backend/ 下。

## 处理 Render 启动错误

- **ENOENT 或找不到 /opt/render/project/src/package.json**。确认 GitHub 仓库根目录直接包含 package.json、package-lock.json、login.html 以及 backend 文件夹。Render 的 Root Directory 留空，Build Command 用 `npm ci --omit=dev`，Start Command 用 `npm start`。使用上一版时请保留 `npm ci --prefix backend --omit=dev` 和 `npm start --prefix backend`，这组命令在新版也可用。
- **SELF_SIGNED_CERT_IN_CHAIN**。Node 无法把 PostgreSQL 服务端证书验证到可信根。检查是否用了当前数据库项目的 CA 证书，更新下方的 Render Secret File。无需更改账号、数据库表或关闭校验。
- **DB_CA_INVALID 或 DB_CA_UNREADABLE**。核对文件名、路径、完整的 PEM 内容和换行，确保证书来自数据库提供商。请勿上传私钥。
- **验证**。部署成功时日志应出现 `Invigiflow ready on port`。在已安装依赖且具有相同环境的服务终端用 `npm run check-db` 可以只读检查连接和原表，不会显示密码。

## 更新已有的网站

1. 在原项目的 GitHub 仓库中，解压后将 **ZIP 内的所有内容** 拖入仓库根目录，覆盖同名文件并提交。请同时上传 backend 文件夹。提交后确认首页是 `index.html`，登录页是 `login.html`，服务入口是 `backend/server.js`。请勿直接上传 ZIP 或将整个项目套在另一层目录中。请勿上传原项目的 .env、真实记录、数据库备份或 CA 文件。
2. GitHub Pages 可继续使用 `main` 的 `/ (root)`。原链接 [登录页](https://syt6099.github.io/Invigiflow/login.html) 会先检查 Render 的公开健康状态，再自动打开 Render 登录页。注册和找回密码也会进入对应页面。页面不会向 GitHub Pages 提交密码。
3. 请核对已有 Render Web Service 已关联这个仓库和更新后的部署分支，地址与 [原服务](https://invigiflow.onrender.com/login.html) 一致。若服务已更名，请先把根目录 `app.js` 中的 `renderOrigin` 改成实际 HTTPS 源地址，末尾不要加斜杠。若 GitHub Pages 换了域名，请同步更新 `backend/server.js` 中健康检查的 `Access-Control-Allow-Origin`，只填写源地址。
4. 保留原数据库连接和证书，按下表检查服务，发布最新提交。切换前请确认数据库备份可用。自动部署已开启时，提交到所跟踪分支可能直接上线。必要时使用 **Manual Deploy → Deploy latest commit**。请核对部署的提交编号。

| Render 设置 | 推荐值 |
|---|---|
| Runtime | Node.js 24，最低 22 |
| Root Directory | 留空，使用仓库根目录 |
| Build Command | `npm ci --omit=dev` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |

原来的 Render 原生 Node 服务若继续使用 `backend` 作为 Root Directory，Build Command 用 `npm ci --omit=dev`，Start Command 用 `npm start`。这种设置下，只改根目录 HTML 可能不会触发 Render 自动部署。请确保部署时能读取上一级的页面和 schedule.js。详细说明见 [Render 服务根目录](https://render.com/docs/monorepo-support) 和 [Render Web Service](https://render.com/docs/web-services)。

## 验证登录

- 打开 [Render 健康检查](https://invigiflow.onrender.com/api/health)。部署成功后会返回 JSON，包含 `"service":"invigiflow"`、`"apiVersion":2` 和 `"loginPage":"/login.html"`。如果返回 404，请检查 Render 的域名、分支、启动命令和部署日志。503 时请检查数据库连接和服务状态。
- 先从 Render 域名打开登录页，再打开原 GitHub Pages 网址。看到密码输入框时，地址栏应该是 Render 服务的 HTTPS 地址。若 Pages 仍显示旧版，请确认 Pages 部署已完成，再强制刷新。身份验证与 API 都在 Render 的同一个域名上运行，浏览器无需接受第三方 Cookie。
- 若出现 **Try again**，可能是服务仍在启动或新版后端尚未上线。可在 Render 直接检查上一项的状态。只有公开健康检查允许指定的 Pages 域名跨域读取，账号、密码和记录不会通过健康检查传输。


## 在 Render 核对连接

- **DATABASE_URL** 必填。保留旧服务指向原学校数据库的 PostgreSQL URI。只在 Render 的 Environment 中设置。应用会校验数据库服务器证书和主机名。连接串中的 SSL 参数不会关闭校验。
- **Aiven 项目 CA**。在当前 PostgreSQL 服务的 **Overview → Connection information → CA Certificate → Download** 下载证书。其他提供商请使用其数据库控制台提供的 CA。
- **Render 设置**。选择现有 Web Service，在 **Environment → Secret Files → Add file** 添加名为 `ca.pem` 的文件，已有文件就更新。用文本编辑器打开下载的文件，把包括头尾行在内的全部 PEM 内容粘贴进去。若证书轮换期间有多段，请完整保留。再到 Environment Variables 设置 `DATABASE_CA_FILE` 为 `/etc/secrets/ca.pem`，保存并发布最新提交。网站无需把证书提交到 GitHub。
- **证书读取顺序**。新版依次使用 `DATABASE_CA_FILE` 指定的文件、`DATABASE_CA_CERT` 中的完整 PEM 文本、默认文件 `/etc/secrets/ca.pem`，最后才使用 Node 默认信任库。建议只保留一种配置，避免旧值盖过新证书。始终验证服务器身份，不要禁用 TLS 校验。详见 [Aiven 的证书说明](https://aiven.io/docs/platform/concepts/tls-ssl-certificates)、[Render 的环境变量和 Secret Files](https://render.com/docs/configure-environment-variables)。
- **NODE_ENV** 建议设为 `production`。Render 自动提供 `RENDER=true`。生产登录使用 HTTPS、HttpOnly 会话 Cookie。会话有效期 7 天，更改密码会注销该账号的所有会话。新版不再依赖旧 JWT 密钥。
- **密码重置** 可选。SMTP 可用时配置 `EMAIL_HOST`、`EMAIL_PORT`、`EMAIL_USER`、`EMAIL_PASS`。请先撤销和更换曾提交到旧仓库的凭据。未配置发信时仍可注册和登录。重置码有效期 10 分钟。排班页面仅提供邮件预览。[Render 免费服务](https://render.com/docs/free)限制通用 SMTP 端口，免费实例请先核对邮件服务可用性。

## 首次上线与数据

- 兼容旧后端的 `users`、`teachers`、`exam_weeks` 表结构，包括 bcrypt 的 `password_hash` 和 `week_data`。连接必须能读取这三张表。注册需要向 users 插入用户，密码重置需要更新密码。可在具备应用环境变量的服务终端进入 backend 后执行 `npm run check-db`，只读检查连接与必要列，不显示真实记录。
- 启动时仅自动建三个新表 `invigiflow_v2_workspaces`、`invigiflow_v2_sessions`、`invigiflow_v2_resets`。数据库角色首次启动需要建表及引用 users.id 的权限。缺少原表时会停止启动，请检查连接所指的数据库和 schema。**不要在生产库运行 tests/fixture.sql**，它仅用于模拟旧环境。
- 每个账号首次读取工作区时，按其用户 ID 复制教师、考试周、考试和可匹配的监考安排。原 teachers 和 exam_weeks 表保持不变。旧版只在浏览器中暂存的可用时段、Mac 本地文件以及静态演示版的数据不会自动迁入。
- 旧记录有冲突或缺项时，Dashboard 会提示复核。可用 **Download original records** 导出当前账号的旧教师及考试周记录，文件可能包含个人资料，请私下保管。无法可靠匹配的安排会保留为待复核草稿。课程表和不可用时段也请逐项核对。
- 首次导入后，新排班只写入新版工作区。请使用同一套新版网站。旧服务之后的编辑不会自动同步。两个窗口同时编辑时，过期页面需要刷新后重试。
- 验收时用原账号核对教师数、考试时间和已确认安排，再用第二个浏览器登录同一账号核对结果。若需要回退，可在 Render 恢复先前版本与设置。旧程序读取旧表，新版改动仍留在新版表中。

## 本地测试

在 backend 执行 `npm ci` 和 `npm test` 可检查排班、导入及 TLS 配置。数据库集成测试只对本机专用 PostgreSQL Unix 套接字启用，要求设置 `TEST_PG_SOCKET` 并清除 `DATABASE_URL`，使用隔离的 postgres 库、测试角色 invigi_test 和端口 54831。测试只在随机临时 schema 中建立模拟数据。请勿用真实库测试。

示例 CSV 位于 `examples/`。浏览器测试脚本 `backend/tests/browser.py` 和 `backend/tests/pages.py` 需要独立本机测试服务和 Playwright Chromium，执行时会用随机生成的测试账号走完整个流程。
