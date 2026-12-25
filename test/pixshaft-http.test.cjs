'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { PixShaftClient } = require('../src/pixshaft.cjs');
const { createTransport, retrySeconds } = require('../src/pixshaft-http.cjs');
const { BASE, TOKEN_PATH, buildRequest, seed } = require('../src/pixshaft-request.cjs');
const { fetchImage } = require('../src/image-fetch.cjs');

const credentials = { clientId: 'ps_' + randomUUID(), clientSecret: randomUUID() };
const works = 'v1/rankings/conversion-works';
const ok = (data = { items: [] }) => ({ status: 200, data });
const token = (value = randomUUID(), expires_in) => ok({ access_token: value, expires_in });

function client(transport, options = {}) {
  return new PixShaftClient({ credentials, transport, catalog: seed, ...options });
}

// Exercise the real wire adapter without sending any credentials to a server.
function fakeRequest(reply) {
  return (url, options, onResponse) => {
    const req = new EventEmitter();
    req.destroy = () => req.emit('close');
    req.end = body => queueMicrotask(() => {
      const result = reply(url, options, body);
      const res = Readable.from([Buffer.from(result.text ?? JSON.stringify(result.data ?? {}))]);
      res.headers = result.headers ?? {};
      res.statusCode = result.status;
      onResponse(res);
    });
    return req;
  };
}

test('真实传输层固定 HTTPS，令牌请求仅 Basic，数据仅 Bearer，自检绕过列表缓存', async () => {
  const calls = [];
  const access = randomUUID();
  const transport = createTransport(fakeRequest((url, options, body) => {
    calls.push({ url: url.href, ...options, body });
    return url.pathname === '/oauth/token' ? token(access) : ok({ items: [{ work_id: 7 }] });
  }));
  const api = client(transport);
  const health = await api.diagnostics();
  assert.equal(health.count, 1);
  assert.equal(health.ok, true);
  await api.diagnostics();
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, 'https://open.pixshaft.com/oauth/token');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body, 'grant_type=client_credentials');
  assert.equal(calls[0].headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(calls[0].headers.Authorization, 'Basic ' +
    Buffer.from(credentials.clientId + ':' + credentials.clientSecret).toString('base64'));
  for (const req of calls) {
    assert.equal(req.headers.Accept, 'application/json');
    assert.equal(req.rejectUnauthorized, true);
    assert.equal(req.timeout, 20_000);
    assert.equal(req.ca, undefined);
    assert.equal(req.headers.Cookie, undefined);
  }
  for (const req of calls.slice(1)) {
    assert.equal(req.url, 'https://open.pixshaft.com/v1/rankings/conversion-works?scope=gem&limit=5');
    assert.equal(req.method, 'GET');
    assert.deepEqual(req.headers, { Accept: 'application/json', Authorization: 'Bearer ' + access });
    assert.equal(req.body, undefined);
  }
  assert.ok(!JSON.stringify(health).includes(access));
});

test('拒绝跨域、令牌路径混用、请求方法替换和渲染层自带认证头', async () => {
  const transport = createTransport(() => assert.fail('不应发请求'));
  const req = { ...buildRequest(works), headers: { Authorization: 'Bearer test' } };
  for (const url of ['https://i.pximg.net/' + works, 'https://user@open.pixshaft.com/' + works,
    BASE + 'oauth/token', BASE + works + '#bad', BASE + 'v1/usage', 'http://open.pixshaft.com/' + works]) {
    await assert.rejects(transport({ ...req, url }), /不允许/);
  }
  await assert.rejects(transport({ ...req, method: 'POST' }), /不允许/);
  await assert.rejects(transport({ ...req, headers: { Authorization: 'Basic eA==' } }), /不允许/);
  await assert.rejects(transport({ ...req, url: BASE + TOKEN_PATH, route: TOKEN_PATH, method: 'POST',
    body: 'grant_type=client_credentials' }), /不允许/);
  assert.throws(() => buildRequest(works, { Authorization: 'Basic' }), /不支持/);
});

test('无凭据不向上游发送占位值，拒绝错误令牌或非列表自检结果', async () => {
  const off = client(() => assert.fail('不应发请求'), { credentials: {} });
  await assert.rejects(off.diagnostics(), /未配置 PixShaft/);
  for (const invalid of [{}, { access_token: 'a\nb' }, { access_token: 'a', expires_in: -1 }]) {
    await assert.rejects(client(async () => ok(invalid)).diagnostics(), /令牌响应无效/);
  }
  await assert.rejects(client(async req => req.route === TOKEN_PATH ? token() : ok({})).diagnostics(), /items/);
  await assert.rejects(client(async () => token()).diagnostics(), /数据响应无效/);
});

test('并发换令牌合并，缺省有效期 3600 秒，恰好提前 60 秒刷新', async () => {
  let now = 0, exchanges = 0;
  const seen = [];
  const api = client(async req => {
    if (req.route === TOKEN_PATH) return token('access' + ++exchanges);
    seen.push(req.headers.Authorization);
    return ok();
  }, { now: () => now });
  await Promise.all(Array.from({ length: 8 }, (_, i) => api.request(works, { limit: i + 1 })));
  assert.equal(exchanges, 1);
  now = 3_539_999;
  await api.diagnostics();
  assert.equal(exchanges, 1);
  now++;
  await Promise.all([api.diagnostics(), api.diagnostics()]);
  assert.equal(exchanges, 2);
  assert.deepEqual(seen.slice(-2), ['Bearer access2', 'Bearer access2']);
});

test('自定义有效期与失败的换令牌不会留下挂起的刷新任务', async () => {
  let now = 1234, exchanges = 0;
  const api = client(async req => {
    if (req.route !== TOKEN_PATH) return ok();
    if (++exchanges === 1) return { status: 401 };
    return token(randomUUID(), 90);
  }, { now: () => now });
  await assert.rejects(api.diagnostics(), /401.*认证/);
  assert.equal(exchanges, 1);
  await api.diagnostics();
  now += 29_999;
  await api.diagnostics();
  assert.equal(exchanges, 2);
  now++;
  await api.diagnostics();
  assert.equal(exchanges, 3);
});

test('并发返回 401 时仅刷新一次，迟到的旧令牌失败不清除新令牌', async () => {
  let exchanges = 0, dataCalls = 0;
  const wait = Promise.withResolvers();
  const api = client(async req => {
    if (req.route === TOKEN_PATH) {
      if (++exchanges === 2) queueMicrotask(wait.resolve);
      return token('access' + exchanges);
    }
    dataCalls++;
    if (req.headers.Authorization === 'Bearer access1') {
      if (dataCalls === 1) await wait.promise;
      return { status: 401 };
    }
    return ok();
  });
  await Promise.all([api.diagnostics(), api.diagnostics(), api.diagnostics()]);
  assert.equal(exchanges, 2);
  assert.equal(dataCalls, 6);
});

test('连续 401 只重试一次，不回传上游可能含敏感内容的错误正文', async () => {
  let exchanges = 0, requests = 0;
  const api = client(async req => {
    if (req.route === TOKEN_PATH) return token('access' + ++exchanges);
    requests++;
    return { status: 401, data: { message: 'private text' } };
  });
  await assert.rejects(api.request(works), error => error.status === 401 &&
    /PixShaft HTTP 401.*认证/.test(error.message) && !error.message.includes('private text'));
  assert.equal(exchanges, 2);
  assert.equal(requests, 2);
});

test('HTML 403 和非 JSON 重定向不读正文、不跟随，400 不重试', async () => {
  for (const [status, message] of [[403, /403.*Cloudflare/], [302, /HTTP 302/], [400, /400.*参数/]]) {
    let calls = 0;
    const transport = createTransport(fakeRequest(url => {
      if (url.pathname === '/oauth/token') return token();
      calls++;
      return { status, text: '<html>blocked</html>', headers: { location: 'https://evil.test' } };
    }));
    await assert.rejects(client(transport).request(works), message);
    assert.equal(calls, 1);
  }
});

test('响应体限制为 4 MB，无效 JSON 不回显上游正文', async () => {
  for (const [text, message] of [['<html>error', /有效的 JSON/], ['x'.repeat(4 * 1024 * 1024 + 1), /4 MB/]]) {
    const transport = createTransport(fakeRequest(() => ({ status: 200, text })));
    await assert.rejects(client(transport).diagnostics(), message);
  }
});

test('429 共享 Retry-After 冷却，秒数和 HTTP 日期有效，不阻止读缓存', async () => {
  let now = 100_000, requests = 0;
  const api = client(async req => {
    if (req.route === TOKEN_PATH) return token();
    if (++requests === 2) return { status: 429, headers: { 'retry-after': '15' } };
    return ok();
  }, { now: () => now });
  await api.request(works);
  await assert.rejects(api.request(works, { scope: 'gem' }), /429.*15 秒/);
  assert.equal((await api.request(works)).cache, 'local');
  now += 10_001;
  await assert.rejects(api.request('v1/usage'), /429.*5 秒/);
  assert.equal(requests, 2);
  now += 4999;
  await api.request('v1/usage');
  assert.equal(requests, 3);
  assert.equal(retrySeconds(new Date(now + 10_000).toUTCString(), now), 10);
  assert.equal(retrySeconds('bad', now), 60);
});

test('换令牌 429 同样遵守冷却，届时可以重试', async () => {
  let now = 0, exchanges = 0;
  const api = client(async req => {
    if (req.route === TOKEN_PATH) return ++exchanges === 1 ? { status: 429, headers: { 'Retry-After': '7' } } : token();
    return ok();
  }, { now: () => now });
  await assert.rejects(api.diagnostics(), /7 秒/);
  await assert.rejects(api.diagnostics(), /7 秒/);
  assert.equal(exchanges, 1);
  now = 7000;
  await api.diagnostics();
  assert.equal(exchanges, 2);
});

test('令牌或数据接口 5xx 退避后最多重试一次', async () => {
  for (const route of [TOKEN_PATH, works]) {
    let calls = 0;
    const delays = [];
    const api = client(async req => {
      if (req.route !== route) return token();
      calls++;
      return { status: 504 };
    }, { sleep: async ms => delays.push(ms) });
    await assert.rejects(api.diagnostics(), /504.*上游/);
    assert.equal(calls, 2);
    assert.deepEqual(delays, [1500]);
  }
  let count = 0;
  const recovered = client(async req => req.route === TOKEN_PATH ? token() :
    (++count === 1 ? { status: 502 } : ok()), { sleep: async () => {} });
  assert.equal((await recovered.diagnostics()).ok, true);
  assert.equal(count, 2);
});

test('图片和每次重定向均仅携带 pixiv Referer，拒绝转往其他服务', async () => {
  const calls = [];
  const session = { fetch: async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) return new Response(null, { status: 302, headers: { location: '/b.png' } });
    return new Response('image');
  } };
  assert.equal((await fetchImage(session, 'https://i.pximg.net/a.jpg')).bytes.toString(), 'image');
  assert.equal(calls.length, 2);
  for (const { options } of calls) {
    assert.deepEqual(options.headers, { Referer: 'https://www.pixiv.net/' });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
  }
  let count = 0;
  const redirect = { fetch: async () => {
    count++;
    return new Response(null, { status: 302, headers: { location: BASE + 'oauth/token' } });
  } };
  await assert.rejects(fetchImage(redirect, 'https://i.pximg.net/a.jpg'), /不允许/);
  assert.equal(count, 1);
});
