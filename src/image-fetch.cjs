'use strict';

const { WEB, imageAllowed } = require('./core.cjs');
const MAX_BYTES = 150 * 1024 * 1024;

// Image requests never inherit the OAuth client's headers, even on redirects.
async function fetchImage(session, raw, signal = AbortSignal.timeout(45_000)) {
  let url = raw;
  for (let i = 0; i < 4; i++) {
    if (!imageAllowed(url)) throw new Error('不允许访问此图片地址');
    const response = await session.fetch(url, {
      headers: { Referer: WEB + '/' }, credentials: 'omit', redirect: 'manual', signal,
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      const target = response.headers.get('location');
      if (!target) throw new Error('图片重定向地址无效');
      url = new URL(target, url).href;
      continue;
    }
    if (!response.ok) throw new Error('图片下载失败 HTTP ' + response.status);
    if (Number(response.headers.get('content-length')) > MAX_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw new Error('文件超过 150 MB 限制');
    }
    const chunks = [];
    let count = 0;
    for await (const chunk of response.body) {
      count += chunk.byteLength;
      if (count > MAX_BYTES) throw new Error('文件过大');
      chunks.push(chunk);
    }
    return { bytes: Buffer.concat(chunks), type: response.headers.get('content-type') ?? 'image/jpeg' };
  }
  throw new Error('图片重定向次数过多');
}

module.exports = { fetchImage };
