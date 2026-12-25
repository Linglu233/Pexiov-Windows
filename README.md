# Pexiov-Windows

非官方 Pexiov Windows 客户端 — Electron 桌面复刻，fork 自 [Rinrroy/Pexiov](https://github.com/Rinrroy/Pexiov)（AGPL-3.0）。

基于 Pexiov Android v1.6.126 的界面与 API 独立重写，并持续同步新功能。保留液态玻璃、插画 / 漫画 / 小说分类推荐与搜索、瀑布流、收藏、排版小说阅读、漫画、动图、下载、系列追更、屏蔽与 AI 翻译。与 pixiv 官方无关。

## Windows 下载

已发布版本见 [GitHub Releases](https://github.com/Linglu233/Pexiov-Windows/releases)。Windows x64 便携包请完整解压后运行 `Pexiov.exe`。源码包请解压到新目录，再按下方步骤构建。

## Windows 本地构建

要求 Windows 10/11 x64、Node.js 22.12 或更新版本及 npm。推荐 Node.js 24。

特色榜、作品库搜索、题材画师与多标签推荐需要 PixShaft 应用凭据。构建前设置 `PIXSHAFT_CLIENT_ID` 和 `PIXSHAFT_CLIENT_SECRET` 环境变量，或将 `local.properties.example` 复制为根目录的 `local.properties` 并填写两项值。环境变量优先。请勿提交本地配置。

```powershell
npm ci
npm test
npm run smoke
npm start
npm run package
```

`npm run package` 输出到 `dist/Pexiov-win32-x64/`。未配置凭据时会生成预览版，仍可使用原有 pixiv 功能。配置后可运行 `npm run check:pixshaft` 进行联网自检，使用 `npm run package:release` 构建正式包。正式构建会检查两项凭据是否齐全，详见 [PixShaft 直连接入说明](docs/pixshaft.md)。

程序无需安卓模拟器。账号在 pixiv 官方网页登录。成功登录后，刷新令牌由 Windows 本机加密保存，并在后续启动时自动恢复会话；网络暂时断开时会保留登录信息，恢复连接后自动续期。pixiv 网页、作品、图片和账号功能需要能访问 pixiv 的网络。

小说阅读器支持章节目录、注音、着重号、正文跳转、插图、单页翻页、连续滚动、书签和记忆阅读进度；字号、字重、字体、纸张、行距、段落、缩进和边距都可保存并跨次使用。

支持跟随 Windows 系统代理或手动填写运行中的 HTTP/SOCKS5 代理。翻译支持 OpenAI 兼容服务；被选择的原文或漫画图像会发送至用户设置的服务。账号令牌和 AI 密钥不会储存在项目源码中，使用 Windows 本机加密保护。

## 本次同步

Windows 0.1.4 将 PixShaft 数据接口迁移到 Electron 主进程直连。可以在「设置 → 网络与登录 → 检查 PixShaft 直连」验证认证及榜单响应。Windows 端未集成借号 SDK，非会员的 pixiv 热门搜索最多预览前 30 条。详见 [更新记录](CHANGELOG.md)。

## AGPL-3.0

本移植版遵循随附的 [AGPL-3.0](LICENSE)，源项目为 Rinrroy/Pexiov。可在网络正常且使用本人账号时验证 pixiv 登录及在线数据功能。
