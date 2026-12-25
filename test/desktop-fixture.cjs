'use strict';

// Electron-only entry point used by npm run smoke. This file is not packaged.
if (!process.env.PEXIOV_SMOKE || !process.env.PEXIOV_TEST_DATA) throw new Error('需要隔离的测试目录');
const { app } = require('electron');
const { randomUUID } = require('node:crypto');
const { seed } = require('../src/pixshaft-request.cjs');
const moduleApi = require('../src/pixshaft.cjs');
const work = id => ({ type: 'illust', work_id: id, artist_id: 42, title: '作品 ' + id });

async function transport({ route, values, headers }) {
  const ok = data => ({ status: 200, data });
  if (route === 'oauth/token') return ok({ access_token: randomUUID() });
  if (!headers.Authorization.startsWith('Bearer ')) throw new Error('缺少 Bearer');
  if (route === 'v1/rankings') return ok(seed);
  if (route === 'v1/rankings/conversion-works') {
    if (values.scope !== 'gem') throw new Error('筛选条件发生变化');
    if (values.limit === '5') return ok({ items: [work(3)] });
    if (!values.cursor) return ok({ items: [work(1), work(1)], next_cursor: '00x+应/==', has_more: true });
    if (values.cursor !== '00x+应/==') throw new Error('翻页游标发生变化');
    return ok({ items: [work(1), work(2)], next_cursor: null });
  }
  if (route === 'v1/rankings/wallpapers' && values.screen === 'phone') return ok({ items: [work(4)] });
  if (route === 'v1/rankings/consistent-artists' && values.min_works === '20') {
    return ok({ items: [{ artist_id: 7, artist_name: '测试画师', p50_bookmarks: 100 }] });
  }
  if (route === 'v1/search/works' && values.q === '初音ミク') return ok({ items: [work(5)] });
  if (route === 'v1/corpus/topic-authors' && values.tag === '猫') return ok({ items: [], pending: true });
  if (route === 'v1/corpus/topic-updates' && values.tags.join(',') === '雪ミク,猫') return ok({ items: [work(6)] });
  throw new Error('意外的测试请求');
}

moduleApi.PixShaftClient = class extends moduleApi.PixShaftClient {
  constructor(options) {
    super({ ...options, transport, credentials: { clientId: 'ps_' + randomUUID(), clientSecret: randomUUID() } });
  }
};

function installUiChecks() {
  const previous = window.__runSmoke;
  window.__runSmoke = async () => {
    const result = await previous();
    const check = (name, ok) => result.checks.push({ name, ok: !!ok });
    const ranking = (special, pixshaftParams) => navigate('ranking', { section: 'special', special, pixshaftParams });
    await ranking('conversion-works', { scope: 'gem' });
    check('IPC ranking, filters and cursor', items.length === 1 && next === '00x+应/==' &&
      $('#pixshaftRankingForm select').value === 'gem' && !!$('.loadMore'));
    await load(true);
    check('pagination deduplicates work IDs', items.map(x => x.id).join() === '1,2' && !next);
    await ranking('conversion-works', { scope: 'gem' });
    check('cached page when returning to filter', $('.pixshaftStatus')?.textContent.includes('本地缓存'));
    await ranking('wallpapers', { screen: 'phone' });
    check('explicit phone wallpaper filter', items[0]?.id === '4' && $('[name=screen]').value === 'phone');
    await ranking('consistent-artists');
    check('artist fallback without pixiv API', $('.userHeader .avatar')?.textContent === '测');
    await ranking('yearly');
    check('wait for mandatory filter', !!$('[name=year][required]') && !loadError && !busy);
    await navigate('search', { source: 'pixshaft', type: 'illust', query: '初音ミク' });
    check('work search', items[0]?.id === '5');
    await navigate('search', { source: 'pixshaft', type: 'user', topic: true, query: '#猫' });
    check('pending topic is not an error', !loadError && $('.pixshaftStatus')?.textContent.includes('1/3') &&
      !$('#pageContent .empty'));
    await navigate('recommend', { topic: true, tags: '雪ミク #猫 猫' });
    check('multi-tag POST', items[0]?.id === '6' && !pixshaftMeta.pending);
    await navigate('settings');
    const diagnostics = await call('pixshaftDiagnostics');
    check('diagnostic IPC returns summary only', !!$('[data-action=pixshaftDiagnostics]') &&
      diagnostics.ok && diagnostics.count === 1 && Object.keys(diagnostics).sort().join() === 'count,ms,ok');
    result.pixshaftFixture = true;
    result.passed = result.passed && result.checks.every(row => row.ok);
    return result;
  };
}

app.on('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', () => {
    win.webContents.executeJavaScript('(' + installUiChecks.toString() + ')()');
  });
});

require('../src/main.cjs');
