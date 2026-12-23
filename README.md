# Pexiov-Windows

非官方 Pexiov Windows 客户端 — Electron 桌面复刻，fork 自 [Rinrroy/Pexiov](https://github.com/Rinrroy/Pexiov)（AGPL-3.0）。

基于 Pexiov Android v1.6.126 的界面与 API 独立重写，并持续同步新功能。保留液态玻璃、插画 / 漫画 / 小说分类推荐与搜索、瀑布流、收藏、排版小说阅读、漫画、动图、下载、系列追更、屏蔽与 AI 翻译。与 pixiv 官方无关。

## Windows 下载

从 [GitHub Releases](https://github.com/Linglu233/Pexiov-Windows/releases) 下载完整 Windows x64 便携版，解压后在文件夹内运行 `Pexiov.exe`。

## Windows 本地构建

要求 Windows 10/11 x64、Node.js 22.12 或更新版本及 npm。

```powershell
npm ci
npm test
npm start
npm run package
```

程序无需安卓模拟器。账号在 pixiv 官方网页登录。成功登录后，刷新令牌由 Windows 本机加密保存，并在后续启动时自动恢复会话；网络暂时断开时会保留登录信息，恢复连接后自动续期。pixiv 网页、作品、图片和账号功能需要能访问 pixiv 的网络。

小说阅读器支持章节目录、注音、着重号、正文跳转、插图、单页翻页、连续滚动、书签和记忆阅读进度；字号、字重、字体、纸张、行距、段落、缩进和边距都可保存并跨次使用。

支持跟随 Windows 系统代理或手动填写运行中的 HTTP/SOCKS5 代理。翻译支持 OpenAI 兼容服务；被选择的原文或漫画图像会发送至用户设置的服务。账号令牌和 AI 密钥不会储存在项目源码中，使用 Windows 本机加密保护。

## 本次同步

Windows 0.1.3 同步上游 v1.6.126：特色榜、题材画师、多标签推荐、短文本翻译与看图缩放。中转接入说明见 [数据中转](docs/relay.md)。具体功能、验证和平台差异见 [更新记录](CHANGELOG.md)。

## AGPL-3.0

本移植版遵循随附的 [AGPL-3.0](LICENSE)，源项目为 Rinrroy/Pexiov。可在网络正常且使用本人账号时验证 pixiv 登录及在线数据功能。
