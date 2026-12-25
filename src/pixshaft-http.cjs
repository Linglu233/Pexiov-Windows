'use strict';

const https = require('node:https');
const { BASE, TOKEN_PATH, methodFor } = require('./pixshaft-request.cjs');
const { requireCredentials } = require('./pixshaft-config.cjs');

const TOKEN_BODY = 'grant_type=client_credentials';
const MAX_RESPONSE = 4 * 1024 * 1024;

function retrySeconds(value, now = Date.now()) {
  if (/^\d+(?:\.\d+)?$/.test(String(value)) && Number.isFinite(Number(value))) {
    return Math.max(1, Math.ceil(Number(value)));
  }
  const until = Date.parse(String(value));
  return Number.isFinite(until) ? Math.max(1, Math.ceil((until - now) / 1000)) : 60;
}

class PixShaftError extends Error {
  constructor(status, seconds) {
    const messages = {
      400: '筛选参数不正确，请核对查询条件。',
      401: '认证没过，请检查 PixShaft 凭据或更新客户端。',
      403: '当前网络出口被 Cloudflare 拦截，请切换网络后再试。',
      429: '请求太快，请 ' + seconds + ' 秒后重试。',
    };
    super('PixShaft HTTP ' + status + ' · ' + (messages[status] ??
      (status >= 500 && status < 600 ? '上游服务暂不可用，请稍后再试。' : '请求失败。')));
    this.status = status;
    this.retryAfter = seconds;
  }
}

// Node HTTPS uses normal trusted roots. It neither follows redirects nor shares
// the pixiv browser session. Construct an allowlisted set of headers at this boundary.
function createTransport(request = https.request) {
  return async req => {
    const url = new URL(req.url);
    const token = req.route === TOKEN_PATH;
    const auth = req.headers?.Authorization;
    if (url.origin !== new URL(BASE).origin || url.username || url.password || url.hash ||
        url.pathname !== '/' + req.route ||
        (token ? url.href !== BASE + TOKEN_PATH || req.method !== 'POST' || req.body !== TOKEN_BODY ||
          !/^Basic [A-Za-z0-9+/]+=*$/.test(auth) :
          !methodFor(req.route) || req.method !== methodFor(req.route) || !/^Bearer [\x21-\x7e]+$/.test(auth))) {
      throw new Error('不允许的 PixShaft 请求');
    }
    const headers = { Accept: 'application/json', Authorization: auth };
    if (req.method === 'POST') {
      headers['Content-Type'] = token ? 'application/x-www-form-urlencoded' : 'application/json';
      headers['Content-Length'] = Buffer.byteLength(req.body);
    }

    return new Promise((resolve, reject) => {
      const options = { method: req.method, headers, rejectUnauthorized: true, timeout: 20_000 };
      const outgoing = request(url, options, response => {
        clearTimeout(connectTimer);
        const status = response.statusCode;
        const result = { status, headers: response.headers };
        if (status < 200 || status >= 300) {
          // In particular, a Cloudflare 403 can be an entire HTML page.
          response.destroy();
          resolve(result);
          return;
        }
        const chunks = [];
        let size = 0;
        response.on('error', () => reject(new Error('PixShaft 响应中断，请稍后重试。')));
        response.on('data', chunk => {
          size += chunk.length;
          if (size > MAX_RESPONSE) {
            response.destroy();
            reject(new Error('PixShaft 响应超过 4 MB'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          try {
            result.data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(result);
          } catch {
            reject(new Error('PixShaft 未返回有效的 JSON 数据。'));
          }
        });
      });
      const timeout = () => {
        reject(new Error('PixShaft 连接或读取超时，请稍后重试。'));
        outgoing.destroy();
      };
      const connectTimer = setTimeout(timeout, 15_000);
      outgoing.once('socket', socket => {
        if (socket.connecting) socket.once('secureConnect', () => clearTimeout(connectTimer));
        else clearTimeout(connectTimer);
      });
      outgoing.once('close', () => clearTimeout(connectTimer));
      outgoing.on('timeout', timeout);
      outgoing.on('error', () => {
        clearTimeout(connectTimer);
        reject(new Error('无法连接 PixShaft，请检查网络连接。'));
      });
      outgoing.end(req.body);
    });
  };
}

class PixShaftHttp {
  #credentials;
  #token = null;
  #refreshing = null;
  #blockedUntil = 0;

  constructor({ credentials, transport = createTransport(), now = Date.now,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
    this.#credentials = credentials;
    this.transport = transport;
    this.now = now;
    this.sleep = sleep;
  }

  async #send(req) {
    const remaining = this.#blockedUntil - this.now();
    if (remaining > 0) throw new PixShaftError(429, Math.ceil(remaining / 1000));
    const response = await this.transport(req);
    const { status } = response;
    if (status === 429) {
      const headers = response.headers;
      const seconds = retrySeconds(headers?.['retry-after'] ?? headers?.['Retry-After'] ??
        headers?.get?.('Retry-After'), this.now());
      this.#blockedUntil = Math.max(this.#blockedUntil, this.now() + seconds * 1000);
      throw new PixShaftError(429, seconds);
    }
    if (status < 200 || status >= 300 || !Number.isInteger(status)) throw new PixShaftError(status);
    const data = response.data;
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.error) {
      throw new Error('PixShaft 返回了无效数据。');
    }
    return data;
  }

  async #exchange() {
    const config = typeof this.#credentials === 'function' ? this.#credentials() : this.#credentials;
    const { clientId, clientSecret } = requireCredentials(config);
    const basic = Buffer.from(clientId + ':' + clientSecret, 'utf8').toString('base64');
    const request = {
      url: BASE + TOKEN_PATH, route: TOKEN_PATH, method: 'POST', body: TOKEN_BODY,
      headers: { Accept: 'application/json', Authorization: 'Basic ' + basic,
        'Content-Type': 'application/x-www-form-urlencoded' },
    };
    let data;
    try {
      data = await this.#send(request);
    } catch (error) {
      if (!(error.status >= 500 && error.status < 600)) throw error;
      await this.sleep(1500);
      data = await this.#send(request);
    }
    const lifetime = Number(data.expires_in ?? 3600);
    if (typeof data.access_token !== 'string' || !/^[\x21-\x7e]+$/.test(data.access_token) ||
        !Number.isFinite(lifetime) || lifetime <= 0) throw new Error('PixShaft 令牌响应无效。');
    this.#token = { value: data.access_token, expiresAt: this.now() + lifetime * 1000 };
    return this.#token;
  }

  #access() {
    if (this.#token && this.now() < this.#token.expiresAt - 60_000) return this.#token;
    if (!this.#refreshing) {
      this.#refreshing = this.#exchange().finally(() => { this.#refreshing = null; });
    }
    return this.#refreshing;
  }

  async fetch(req) {
    if (!methodFor(req.route)) throw new Error('不允许的 PixShaft 数据接口');
    let refreshed = false;
    let retried = false;
    for (;;) {
      const token = await this.#access();
      const headers = { Accept: 'application/json', Authorization: 'Bearer ' + token.value };
      if (req.method === 'POST') headers['Content-Type'] = 'application/json';
      try {
        const data = await this.#send({ ...req, headers });
        // An OAuth response must never reach the data cache or renderer.
        if ('access_token' in data || 'refresh_token' in data || 'client_secret' in data) {
          throw new Error('PixShaft 数据响应无效。');
        }
        return data;
      } catch (error) {
        if (error.status === 401) {
          // A late 401 for a previous token must not invalidate its replacement.
          if (this.#token === token) this.#token = null;
          if (refreshed) throw error;
          refreshed = true;
        } else if (error.status >= 500 && error.status < 600 && !retried) {
          retried = true;
          await this.sleep(1500);
        } else {
          throw error;
        }
      }
    }
  }
}

module.exports = { createTransport, retrySeconds, PixShaftError, PixShaftHttp };
