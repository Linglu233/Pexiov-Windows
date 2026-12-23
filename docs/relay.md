# Pexiov VPS 数据中转

Windows 0.1.3 按 `pixshaft-relay-api.md` 接入 Pexiov VPS，只从 Electron 主进程的 Node HTTPS 客户端访问固定的 `/api/pixshaft/` 数据路径。

- 专用 CA 取自上游 `feedback-server/ca.crt`，校验 SHA-256 指纹；不安装系统根证书、不关闭全局 TLS 校验。
- 数据请求仅带 Accept 和必要的 Content-Type/Content-Length，不携带 pixiv 账号令牌、API Key、开发者 Secret 或浏览器 Cookie。
- 参数根据线上 `/v1/rankings` 的 catalog 校验。发布时的已验证目录作为离线种子，用户进入特色榜时更新。
- 每页默认 12 条。成功列表缓存 5 分钟，目录缓存 24 小时，pending/incomplete 缓存 60 秒。内存和磁盘缓存最多 256 条。
- 同一请求合并，所有请求串行，并至少间隔 6 秒。429 保存 Retry-After 冷却状态，不自动重试；502/503 退避后最多重试一次；400 不重试。
- 月额度归零后只用缓存；网络错误显示旧缓存和提示。不会轮询。题材生成中提供受冷却约束的手动重试，最多 3 次。
- 返回的 cursor 原样用于下一页，其余筛选参数保留。中转不代理图片；图片仍向 pximg 发请求，仅附带 pixiv Referer，并省略 Cookie。
- 特色榜接在排行页；题材画师接在用户搜索；多标签推荐位于推荐页；作品库搜索可在搜索页手动切换。

这里的数据中转不替代用户本人的 pixiv 登录。账号推荐、收藏、关注、完整小说正文仍使用既有 pixiv 授权通道。该数据客户端不接入借号 SDK，不发起共享账号会话；不从客户端获取开发者凭据。

小说/漫画 AI 翻译继续使用用户配置的服务。简介、标签与画师留言等短文本优先显示 pixiv 官方译文，缺少时由用户点击调用 Google 翻译，结果在本机缓存。
