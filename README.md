# Invigiflow V2 · Render + PostgreSQL

这个版本供原有 Render Web Service 和 PostgreSQL 数据库使用。一次部署同时提供登录页面、注册、教师管理、考试周和排班 API。访问 Render 的 HTTPS 地址即可使用。账号在不同浏览器中登录后能读取同一份排班，其他账号使用独立工作区。

## 同学上传和部署

1. 请数据库管理员先确认原数据库有可恢复的备份，记录当前 Render 的仓库、分支、部署版本和构建设置。安排切换时暂停在旧版排班。
2. 解压 ZIP。打开原项目的 GitHub 仓库，建议先建一个新分支。在 **Add file → Upload files** 中拖入解压后的 `backend` 文件夹、`README.md` 和可见的 `.gitignore`。提交后检查仓库中有 `backend/package.json` 和 `backend/public/login.html`。请勿上传 ZIP 本身、数据库备份、旧版的 .env、个人证书或真实教师资料。
3. 打开原来的 Render **Web Service**，确认它连接到这份 GitHub 仓库。先核对下表和环境变量，再合并到服务跟踪的分支。开启自动部署时，合并可能直接触发上线。若使用手动部署，选择 **Manual Deploy → Deploy latest commit**。
4. 部署日志出现 `Invigiflow ready` 后，打开该服务的 HTTPS 地址。根路径会进入登录页。请用已有账号登录，无需重建账号。这个版本需要运行 Node.js，请使用 Render 网址，GitHub Pages 无法运行这里的后端。

| Render 设置 | 值 |
|---|---|
| Runtime | Node，建议 Node.js 24，最低 22 |
| Root Directory | `backend` |
| Build Command | `npm ci --omit=dev` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |

若维持仓库根目录为空，可将 Build Command 设为 `npm ci --prefix backend --omit=dev`，Start Command 设为 `npm start --prefix backend`。只选一套配置。服务自动读取 Render 的 `PORT` 并监听 `0.0.0.0`。不要在根目录启动旧的 Mac 程序。

参考 [Render Web Service](https://render.com/docs/web-services) 和 [服务根目录设置](https://render.com/docs/monorepo-support)。

## 在 Render 核对连接

- **DATABASE_URL** 必填。保留旧服务指向原学校数据库的 PostgreSQL URI。只在 Render 的 Environment 中设置。应用会校验数据库服务器证书和主机名。连接串中的 SSL 参数不会关闭校验。
- **Aiven 证书**。使用 Aiven 项目 CA 时，在 Aiven 控制台下载对应项目的 CA 证书。在 Render 的 **Environment → Secret Files** 中添加 `ca.pem`，将证书全文作为内容。应用会在 Render 自动读取 `/etc/secrets/ca.pem`。如果原服务保存了不同文件名，用 `DATABASE_CA_FILE` 指向其绝对路径。也可以使用 `DATABASE_CA_CERT` 保存完整 PEM 文本，该变量优先。如果服务证书已经由系统信任的 CA 签发，无需额外提供证书。详见 [Aiven 的证书说明](https://aiven.io/docs/platform/concepts/tls-ssl-certificates)、[Render 的环境变量和 Secret Files](https://render.com/docs/configure-environment-variables) 和 [pg 的 TLS 配置](https://node-postgres.com/features/ssl)。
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

示例 CSV 位于 `backend/public/examples/`。浏览器测试脚本 `backend/tests/browser.py` 需要独立本机测试服务和 Playwright Chromium，执行时会用随机生成的测试账号走完整个流程。
