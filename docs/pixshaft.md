# Windows 版 PixShaft 直连

适用于 Windows 0.1.4。源码包含构建脚本和空白配置模板。应用凭据由维护者提供，和个人 pixiv 登录相互独立。

## 配置与构建

在解压后的项目根目录打开 PowerShell。安装 Node.js 22.12 以上版本及 npm 后执行以下命令。

```powershell
npm ci
npm test
npm run smoke
```

`npm test` 使用本地模拟响应。`npm run smoke` 启动两个隐藏的 Electron 进程，使用临时用户目录，检查界面、IPC、渲染进程隔离和跨进程会话恢复。第一次运行可能需要下载 Electron。

### 注入凭据

使用获授权的 `PIXSHAFT_CLIENT_ID`（以 `ps_` 开头）和 `PIXSHAFT_CLIENT_SECRET`。支持两种配置方式。

- 在启动 npm 的环境中设置这两个同名变量。构建脚本会优先读取非空环境变量。
- 在仓库根目录将 `local.properties.example` 复制为 `local.properties`。每行填写一个 `键=值`，不加引号。只读取这两个键，其余配置不会进入应用包。该文件已加入 `.gitignore`。

```powershell
npm run check:pixshaft
npm start
npm run package:release
npm run smoke -- --packaged
```

`npm run check:pixshaft` 启动独立进程，完成换令牌并请求 `GET /v1/rankings/conversion-works?scope=gem&limit=5`。只输出作品条数与耗时或错误提示。应用内可用「设置 → 网络与登录 → 检查 PixShaft 直连」自检，复用尚未过期的令牌并跳过列表缓存。

`npm run package:release` 缺少任一值时会停止。构建脚本在 Electron Packager 的临时副本中生成 `pixshaft.credentials.json`，最终随 `resources/app.asar` 分发。应用凭据可以从客户端包读取，请仅使用获准嵌入客户端的凭据。源代码、日志和配置模板中不应填写真实值。

`npm run package` 在两个值均为空时生成无内嵌凭据的预览版。仅设置一项会报错。预览版可以正常使用个人 pixiv 功能，也可在启动进程前设置两个环境变量来启用直连。打包后的程序不会扫描外部 `local.properties`。配置变化后需退出再启动程序。

便携目录为 `dist/Pexiov-win32-x64/`，请保留其中的 `resources`、`locales` 和运行库。直接运行 `Pexiov.exe`。GitHub Actions 在 main 推送时从同名 Actions Secrets 读取构建配置，拉取请求只做无凭据构建。

## 功能入口

| 入口 | 数据来源与行为 |
| --- | --- |
| 排行 → 特色榜 | 在线目录提供筛选项，包括一眼沦陷、无废片画师、壁纸、单图和多图。手机壁纸显式传 `screen=phone`。 |
| 搜索 → 作品库搜索 | 支持插画、漫画、小说和画师。中日文查询按 UTF-8 编码，翻页沿用当前筛选和上一页的 `next_cursor`。 |
| 搜索 → 用户 → 题材代表画师 | 使用 `v1/corpus/topic-authors`，最多 64 字，默认返回 12 位画师。 |
| 推荐 → 多标签推荐 | 使用 `POST v1/corpus/topic-updates`，正文包含 1–12 个标签，每个最多 64 字。 |
| 设置 → 保存与缓存 | 清理图片与列表缓存，保留下载文件、个人登录和星标。 |

无废片画师榜先显示统计和画师首字，再通过原有 pixiv 用户详情通道补头像。翻页按作品编号去重。排除 AI 时保留未标注的作品。作品封面、原图和头像沿用图片通道，使用 `Referer: https://www.pixiv.net/`，省略 Cookie 和认证头。

## 请求与错误处理

主进程使用 Node HTTPS 连接 `https://open.pixshaft.com/`，按正常公信证书链校验。渲染进程通过 preload 和 IPC 请求列表、可用筛选项或自检结果。主进程限制域名、路径、方法与参数，不跟随数据接口重定向。

- 只有 `POST /oauth/token` 使用 Basic 认证和表单 `grant_type=client_credentials`。其余数据请求用 Bearer。令牌只保存在主进程内存，缺省有效期为 3600 秒，提前 60 秒更新。并发换令牌和相同数据请求均会合并。
- 响应按完整 URL 缓存，POST 还区分请求正文。缓存位于 `app.getPath('userData')/pixshaft-cache`，有效期 60 秒，最多 64 条，按最近使用顺序淘汰。缓存不包含认证头或换令牌响应。
- 普通列表不轮询。只有两项题材接口返回 `pending` 或 `incomplete` 时，当前页面才会依次等待 15、30、60 秒，最多重试三次。切走页面后停止，窗口隐藏时暂停。

| 情况 | 行为 |
| --- | --- |
| 400 | 核对筛选参数，不自动重试。 |
| 401 | 数据请求换新令牌并重试一次。仍失败时检查配置或客户端版本。 |
| 403 | 不解析拦截页，提示切换网络。 |
| 429 | 根据 `Retry-After` 秒数或 HTTP 日期暂停上游请求，提示剩余时间。仍可读取有效缓存。 |
| 5xx | 等待 1.5 秒后再试一次。 |

## Windows 端的范围

该仓库没有集成 Android 的 `pixiv-premium-session` SDK，不创建借号会话，不调用借号接口。已登录用户按热度搜索插画时，会先检查个人会员状态。会员使用本人 OAuth 游标翻页，非会员最多显示热门预览前 30 条。借号设备额度和 SDK 退出处理仅适用于已接入借号的客户端。
