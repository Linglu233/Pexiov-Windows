# Pexiov Windows

Independent Windows desktop port of [Rinrroy/Pexiov](https://github.com/Rinrroy/Pexiov), licensed under AGPL-3.0. This project is not affiliated with pixiv.

Pexiov Windows recreates the original glass navigation, liquid-glass and theme settings, ranking and search experience, illustration waterfall, work detail, local and account bookmarks, novel reader, manga viewer, ugoira playback, download queue, favorites history, artist following, series subscriptions, collections, pixivision articles, local content filters and OpenAI-compatible text/manga translation.

The Windows app uses pixiv's official web authorization in a separate Chromium window. Users log in with their own pixiv account; the app does not need a pre-existing Refresh Token. Credentials never go into the app renderer or repository. Tokens and translation API keys are protected with Windows DPAPI-backed Electron safe storage. Image and pagination requests are restricted to expected pixiv hosts.

## Build and run

Requirements: 64-bit Windows 10/11, Node.js 22.12 or later and npm.

```powershell
npm ci
npm test
npm start
npm run package
```

The `package` script produces a portable Windows application. Run `Pexiov.exe` inside the generated `dist/Pexiov-win32-x64` directory.

## Login and network

Open **My space → Settings → Network & login → Check login connections**, then choose **Open pixiv login window**. No Refresh Token is required. The application can use the Windows system proxy or an explicitly configured local HTTP/SOCKS5 proxy. The proxy must already be running and able to reach pixiv. A failed network diagnostic is shown with the relevant host and timeout or HTTP status.

Online work lists and account actions need a working pixiv connection. AI translation requires a configured OpenAI-compatible endpoint; the selected text or image is sent to that endpoint.

## Local data

Windows settings and the offline library are saved in the per-user Electron data directory. Access and refresh tokens and AI API keys use the Windows-provided encryption service. Image cache, bookmarks, viewing history, download tasks and novel reading positions stay local unless their related account or translation feature requires a network request.

## Scope and limitations

This is an independently implemented Windows port, not a cross-compiled Android app. Basic desktop UI, local settings, favorites persistence, novel reading and the packaged Windows shell have automated local smoke checks. Pixiv account login, live ranking/search responses and image access need a network that can reach pixiv and must be verified with the user's own account.

Some mobile-specific behavior is not reproduced, including Android wallpaper-derived colors, Android notifications, mobile external-rule import and every language string. pixivision article layout is reimplemented for desktop but can need updates if the site changes its HTML.

## Upstream attribution

Upstream source commit used during this port: `ab4b6f18bd8ba17d53433f95baecc681d05d1038`.

Keep the accompanying [AGPL-3.0 license](LICENSE) with this source. The port contains no upstream account tokens, Refresh Tokens, API keys or Windows user data.
