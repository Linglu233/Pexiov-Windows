'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { PixShaftClient, normalizeWork, normalizeItem } = require('../src/pixshaft.cjs');
const { BASE, TOKEN_PATH, buildRequest, seed, validateCatalog } = require('../src/pixshaft-request.cjs');
const { readCredentials, requireCredentials, CREDENTIAL_FILE } = require('../src/pixshaft-config.cjs');
const ui = require('../src/pixshaft-ui.cjs');
const { Pixiv } = require('../src/pixiv.cjs');

const credentials = { clientId: 'ps_' + randomUUID(), clientSecret: randomUUID() };
const access = randomUUID();
const works = 'v1/rankings/conversion-works';
const artists = 'v1/corpus/topic-authors';
const updates = 'v1/corpus/topic-updates';
const work = (id, ai) => ({ work_id: id, type: 'illust', artist_id: 7, is_ai: ai });
const page = (items = [], extra = {}) => ({ items, ...extra });

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pixshaft-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function fixture({ now = () => 10, cacheDir, respond = () => page(), catalog = seed } = {}) {
  const calls = [];
  let exchanges = 0;
  const client = new PixShaftClient({ now, cacheDir, credentials, catalog, transport: async req => {
    if (req.route === TOKEN_PATH) {
      exchanges++;
      return { status: 200, data: { access_token: access } };
    }
    calls.push(req);
    return { status: 200, data: await respond(req) };
  } });
  return { client, calls, exchanges: () => exchanges };
}

test('配置仅使用指定的两项，环境变量优先，保留值中的等号与特殊字符', async t => {
  const root = await temp(t);
  const secret = 'a=b#c\\d/+==';
  await fs.writeFile(path.join(root, 'local.properties'),
    '\uFEFF# config\r\nPIXSHAFT_CLIENT_ID=ps_local\r\n OTHER=private\r\nPIXSHAFT_CLIENT_SECRET = ' + secret + '\r\n');
  assert.deepEqual(readCredentials({ root, env: { PIXSHAFT_CLIENT_ID: 'ps_environment' } }),
    { clientId: 'ps_environment', clientSecret: secret });
  assert.deepEqual(readCredentials({ root, env: {}, packaged: true }), { clientId: '', clientSecret: '' });
  await fs.writeFile(path.join(root, CREDENTIAL_FILE), JSON.stringify(credentials));
  assert.deepEqual(readCredentials({ root, env: {}, packaged: true }), credentials);
  assert.equal(readCredentials({ root, env: {} }).clientId, 'ps_local');
  assert.throws(() => requireCredentials({ clientId: 'bad', clientSecret: secret }), /格式/);
  assert.throws(() => requireCredentials({ clientId: 'ps_x' }), /未配置/);
  await fs.writeFile(path.join(root, CREDENTIAL_FILE), 'malformed ' + secret);
  assert.throws(() => readCredentials({ root, env: {}, packaged: true }), err => !err.message.includes(secret));
});

test('只开放目录和允许列表的交集，不能请求凭据、任意路径或越界方法', () => {
  for (const route of ['https://evil.test', 'oauth/token', 'v1/account/online', 'v1/borrow/token',
    '../assets', 'v1/rankings/unknown', 'v1/rankings/../usage', 'v1/search/works?key=x', null]) {
    assert.throws(() => buildRequest(route));
  }
  const rules = structuredClone(seed);
  rules.catalog.push({ name: 'unknown', path: '/v1/rankings/unknown', parameters: {} });
  rules.endpoints[0].method = 'PUT';
  const validated = validateCatalog(rules);
  assert.equal(validated.catalog.length, seed.catalog.length);
  assert.equal(validated.endpoints.length, seed.endpoints.length - 1);
  assert.throws(() => validateCatalog({ catalog: [{ name: 'bookmarks', path: '/other' }] }));
  assert.throws(() => buildRequest(works, { constructor: 'bad' }));
  assert.throws(() => buildRequest(works, JSON.parse('{"__proto__":"bad"}')));
  assert.throws(() => buildRequest('v1/usage', { Authorization: 'bad' }));
});

test('所有内置榜单路由均可构造，作用域、日期、篇幅及互斥条件按目录校验', () => {
  for (const row of seed.catalog) {
    const params = Object.fromEntries(Object.entries(row.parameters).filter(([, rule]) => rule.required)
      .map(([name, rule]) => [name, rule.example]));
    assert.equal(buildRequest(row.path.slice(1), params).url.startsWith(BASE + 'v1/rankings/'), true);
  }
  assert.throws(() => buildRequest('v1/rankings/yearly', { limit: 5 }), /year/);
  assert.throws(() => buildRequest('v1/rankings/monthly', { month: '2026-13' }), /month/);
  assert.throws(() => buildRequest('v1/rankings/ai', { type: 'novel' }));
  assert.throws(() => buildRequest('v1/rankings/single-works', { scope: 'gem' }));
  assert.throws(() => buildRequest('v1/rankings/gallery-works', { tier: '12p' }));
  assert.throws(() => buildRequest('v1/corpus/works', { tag: '猫', artist: 7 }));
  assert.throws(() => buildRequest('v1/corpus/works', { sort: 'shelf' }));
  assert.throws(() => buildRequest('v1/search/works', { q: '雪', month: '2026-12', year: '2026' }));
  assert.throws(() => buildRequest('v1/search/works', { q: '雪', type: 'manga', length: 'short' }));
  assert.throws(() => buildRequest(artists, { tag: '🐱'.repeat(65) }));
  assert.throws(() => buildRequest(artists, { tag: '雪', limit: 16 }));
  assert.throws(() => buildRequest(artists, {}));
  assert.throws(() => buildRequest(works, { limit: '2\r\n' }));
  assert.equal(buildRequest('v1/corpus/works', { min_bookmarks: 100 }).values.min_bookmarks, '100');
  assert.equal(buildRequest('v1/rankings/consistent-artists', { min_works: 20 }).values.min_works, '20');
});

test('首次使用加载实时目录，并优先遵从线上枚举和可用接口', async () => {
  const catalog = structuredClone(seed);
  catalog.catalog.find(row => row.name === 'conversion-works').parameters.scope.values = ['gem'];
  const f = fixture({ catalog: null, respond: req => req.route === 'v1/rankings' ? catalog : page([work(1)]) });
  await assert.rejects(f.client.feed({ params: { scope: 'all' } }), /scope/);
  assert.deepEqual(f.calls.map(req => req.route), ['v1/rankings']);
  await f.client.feed({ params: { scope: 'gem' } });
  assert.equal(f.calls.length, 2);
  assert.equal(f.exchanges(), 1);
  await assert.rejects(f.client.feed({ route: 'v1/usage' }), /不允许/);
});

test('查询只含 ASCII，中文、日文、保留字符与游标可完整往返', () => {
  const q = '初音ミク 猫&+/#_%';
  const cursor = '001+//==&?编码';
  const req = buildRequest('v1/search/works', { q, cursor, limit: 5 });
  assert.match(req.url, /^[\x21-\x7e]+$/);
  assert.equal(new URL(req.url).searchParams.get('q'), q);
  assert.equal(new URL(req.url).searchParams.get('cursor'), cursor);
  assert.equal(req.method, 'GET');
  assert.equal(req.body, undefined);
  const phone = ui.feedRequest('ranking', { section: 'special', special: 'wallpapers',
    pixshaftParams: { screen: 'phone' } }, { showAi: false }, seed);
  assert.deepEqual(phone.params, { screen: 'phone', limit: 12, ai: 'exclude' });
  assert.equal(ui.feedRequest('ranking', { section: 'special', special: 'wallpapers' }, { showAi: true }, seed).params.screen, 'desktop');
  assert.equal(ui.feedRequest('ranking', { section: 'special', special: 'consistent-artists' },
    { showAi: true }, seed).params.min_works, '20');
});

test('多标签 JSON POST 保留整数 limit，缓存隔离不同正文，Bearer 仅在请求头', async () => {
  const tags = ui.splitTags('#猫，＃初音ミク 猫');
  assert.deepEqual(tags, ['猫', '初音ミク']);
  const f = fixture();
  await f.client.request(updates, { tags, limit: 12, ai: 'exclude' });
  await f.client.request(updates, { ai: 'exclude', tags, limit: 12 });
  await f.client.request(updates, { tags: ['雪ミク'], limit: 12, ai: 'exclude' });
  assert.equal(f.calls.length, 2);
  const req = f.calls[0];
  assert.equal(req.url, BASE + updates);
  assert.equal(req.method, 'POST');
  assert.equal(req.headers['Content-Type'], 'application/json');
  assert.equal(req.headers.Authorization, 'Bearer ' + access);
  assert.deepEqual(JSON.parse(req.body), { tags, ai: 'exclude', limit: 12 });
  for (const invalid of [[], [''], ['\n'], Array(13).fill('猫'), ['🐱'.repeat(65)], [null]]) {
    assert.throws(() => buildRequest(updates, { tags: invalid }));
  }
});

test('分页原样传 cursor，保留所有筛选，跨页按 work_id 去重，终止条件各自有效', async () => {
  const cursor = '003+x/y=';
  const f = fixture({ respond: req => req.values.cursor == null
    ? page([work(1), work(1)], { next_cursor: cursor })
    : page([work(1), work(2)], { next_cursor: 'unused', has_more: false }) });
  const first = ui.feedRequest('ranking', { section: 'special', special: 'conversion-works',
    pixshaftParams: { scope: 'gem', ai: 'exclude' } }, { showAi: true }, seed);
  const a = await f.client.feed(ui.pageRequest(first, null, 0));
  const b = await f.client.feed(ui.pageRequest(first, a.next, 0));
  assert.equal(a.items.length, 1);
  assert.equal(b.next, null);
  assert.equal('cursor' in f.calls[0].values, false);
  assert.deepEqual(f.calls[1].values, { ...f.calls[0].values, cursor });
  assert.deepEqual(ui.appendUnique(a.items, [...b.items, ...b.items]).map(row => row.id), ['1', '2']);
  const last = fixture({ respond: () => page([], { next_cursor: null, has_more: true }) });
  assert.equal((await last.client.feed()).next, null);
});

test('作品字段和多图原址，处理无图、未知 AI 与画师统计', async () => {
  const mapped = normalizeWork({ work_id: 123, title: null, artist_id: 7, type: 'manga',
    original_url: 'https://i.pximg.net/first.png', is_ai: null, page_count: 2,
    meta_pages: [{ image_urls: { original: 'https://i.pximg.net/p0.jpg' } },
      { image_urls: { original: 'https://i.pximg.net/p1.png' } }] });
  assert.equal(mapped.thumbUrl, 'https://i.pximg.net/first.png');
  assert.deepEqual(mapped.pages, ['https://i.pximg.net/p0.jpg','https://i.pximg.net/p1.png']);
  assert.equal(mapped.snapshot, true);
  assert.equal(mapped.aiType, 0);
  assert.equal(normalizeWork({ ...work(5), url: 'https://evil.test/a.png' }).thumbUrl, '');
  assert.equal(normalizeWork({ ...work(3), type: 'novel' }).kind, 'novel');
  const artist = normalizeItem({ artist_id: 11, p50_bookmarks: 27, works: [work(1), work(1), work(2, true)] }, 0, true);
  assert.equal(artist.stats.median, 27);
  assert.equal(artist.thumbUrl, '');
  assert.equal(artist.works.length, 1);
  const f = fixture({ respond: () => page([work(1, true), work(2, false), work(3, null)]) });
  const data = await f.client.feed({ params: { ai: 'exclude' } });
  assert.deepEqual(data.items.map(x => x.id), ['2','3']);
});

test('合并同 URL 并发请求，精确 60 秒过期，磁盘复用不带令牌或凭据', async t => {
  const cacheDir = await temp(t);
  let clock = 1;
  const options = { cacheDir, now: () => clock, respond: () => page([work(3)]) };
  const a = fixture(options);
  const results = await Promise.all([a.client.request(works, { limit: 5, scope: 'gem' }),
    a.client.request(works, { scope: 'gem', limit: 5 })]);
  assert.equal(a.calls.length, 1);
  assert.deepEqual(results[0], results[1]);
  const files = await fs.readdir(cacheDir);
  for (const file of files) {
    const text = await fs.readFile(path.join(cacheDir, file), 'utf8');
    for (const value of [access, credentials.clientId, credentials.clientSecret, 'Authorization', 'access_token']) {
      assert.equal(text.includes(value), false);
    }
  }
  clock = 60_000;
  const b = fixture(options);
  assert.equal((await b.client.request(works, { scope: 'gem', limit: 5 })).cache, 'local');
  assert.equal(b.exchanges(), 0);
  clock++;
  assert.equal((await b.client.request(works, { scope: 'gem', limit: 5 })).cache, 'network');
  assert.equal(b.exchanges(), 1);
  await b.client.clearCache();
  assert.deepEqual(await fs.readdir(cacheDir), []);
});

test('目录先过期时仍可断网读取未到期的列表，重启不需要重新换令牌', async t => {
  const cacheDir = await temp(t);
  let clock = 0;
  const online = fixture({ cacheDir, now: () => clock, catalog: null,
    respond: req => req.route === 'v1/rankings' ? seed : page([work(42)]) });
  await online.client.loadCatalog();
  clock = 30_000;
  await online.client.feed();
  clock = 65_000;
  const offline = fixture({ cacheDir, now: () => clock, catalog: null, respond: () => { throw Error('offline'); } });
  assert.equal((await offline.client.feed()).items[0].id, '42');
  assert.equal(offline.exchanges(), 0);
  assert.equal(offline.calls.length, 0);
  clock = 90_000;
  await assert.rejects(offline.client.feed(), /offline/);
});

test('列表 IPC 对非法路由直接拒绝，错误的列表形状不进入缓存', async () => {
  const f = fixture({ catalog: null, respond: req => req.route === 'v1/rankings' ? seed : { items: {}, pending: true } });
  for (const route of ['oauth/token', 'v1/rankings', 'v1/usage', 'https://evil.test/']) {
    await assert.rejects(f.client.feed({ route }), /不允许/);
  }
  assert.equal(f.exchanges(), 0);
  for (let i = 0; i < 2; i++) await assert.rejects(f.client.feed({ route: artists, params: { tag: '猫' } }), /items/);
  assert.equal(f.calls.filter(x => x.route === artists).length, 2);
});

test('内存及磁盘总共只保留 64 个响应，命中会更新 LRU 顺序但不延长 TTL', async t => {
  const cacheDir = await temp(t);
  const f = fixture({ cacheDir });
  const get = (client, i) => client.request('v1/search/works', { q: '猫' + i });
  for (let i = 0; i < 64; i++) await get(f.client, i);
  assert.equal((await get(f.client, 0)).cache, 'local');
  await get(f.client, 64);
  assert.equal((await fs.readdir(cacheDir)).filter(name => name.endsWith('.json')).length, 64);
  const restarted = fixture({ cacheDir });
  assert.equal((await get(restarted.client, 0)).cache, 'local');
  assert.equal((await get(restarted.client, 1)).cache, 'network');
  assert.equal((await get(f.client, 1)).cache, 'network');
});

test('清缓存不会被晚到的请求写回；损坏的缓存可重新获取', async t => {
  const cacheDir = await temp(t);
  const gate = Promise.withResolvers();
  const f = fixture({ cacheDir, respond: () => gate.promise });
  const first = f.client.request(works);
  await f.client.clearCache();
  gate.resolve(page([work(1)]));
  await first;
  assert.deepEqual(await fs.readdir(cacheDir), []);
  await f.client.request(works);
  const file = (await fs.readdir(cacheDir)).find(x => x.endsWith('.json'));
  await fs.writeFile(path.join(cacheDir, file), '<html>');
  assert.equal((await fixture({ cacheDir }).client.request(works)).cache, 'network');
});

test('题材生成中按 15、30、60 秒重试，提前访问命中缓存，最多三次', async () => {
  for (const [route, params, status] of [[artists, { tag: '雪ミク' }, 'pending'], [updates, { tags: ['猫'] }, 'incomplete']]) {
    let clock = 0;
    const f = fixture({ now: () => clock, respond: req => req.route === 'v1/rankings' ? seed : { [status]: true } });
    for (const [attempt, delay] of [15000,30000,60000].entries()) {
      const result = await f.client.feed({ route, params, attempt });
      assert.equal(result.retryAt, clock + delay);
      assert.equal(result.attempt, attempt);
      clock += delay - 1;
      assert.equal((await f.client.feed({ route, params })).cache, 'local');
      clock++;
    }
    const last = await f.client.feed({ route, params, attempt: 3 });
    assert.equal(last.retryAt, null);
    assert.equal(f.calls.filter(req => req.route === route).length, 4);
  }
});

test('仅当前题材有单次定时器，退出页面、已完成或达到上限后不再请求', () => {
  const timers = new Map();
  const actions = [];
  const retry = ui.topicRetry({ now: () => 5,
    schedule: (fn, delay) => { timers.set(delay, fn); return delay; }, cancel: id => timers.delete(id) });
  const meta = { attempt: 0, pending: true, retryAt: 15005 };
  retry.start(works, meta, () => {});
  assert.equal(timers.size, 0);
  retry.start(artists, meta, () => {});
  retry.stop();
  assert.equal(timers.size, 0);
  retry.start(updates, { ...meta, incomplete: true }, attempt => actions.push(attempt));
  timers.get(15000)();
  timers.clear();
  retry.start(artists, { ...meta, attempt: 3 }, () => {});
  retry.start(artists, { ...meta, pending: false }, () => {});
  assert.deepEqual(actions, [1]);
  assert.equal(timers.size, 0);
});

test('非会员热门预览限制前 30 条，不使用返回的翻页地址；会员沿用个人 OAuth', async () => {
  let member = false;
  let account = { refresh: randomUUID(), access: randomUUID(), expires: Date.now() + 3600_000, user: { id: '7', premium: false } };
  const api = new Pixiv({ getAuth: () => account, setAuth: async state => { account = state; } });
  const hits = [];
  const next = 'https://app-api.pixiv.net/v1/search/illust?word=cat&offset=30';
  api.user = async () => ({ premium: member });
  api.json = async (url, options) => {
    assert.equal(options.auth, true);
    hits.push(url);
    return { illusts: Array.from({ length: 35 }, (_, id) => ({ id })), next_url: next };
  };
  const args = { type: 'illust', query: 'cat', sort: 'popular_desc' };
  const preview = await api.list('search', args);
  assert.equal(preview.items.length, 30);
  assert.equal(preview.next, null);
  assert.match(preview.notice, /30/);
  assert.equal(new URL(hits[0]).pathname, '/v1/search/popular-preview/illust');
  assert.equal((await api.list('search', { ...args, page: 2, next })).items.length, 0);
  assert.equal(hits.length, 1);
  member = true;
  const full = await api.list('search', args);
  assert.equal(full.next, next);
  await api.list('search', { ...args, page: 2, next: full.next });
  assert.equal(hits[2], next);
});
