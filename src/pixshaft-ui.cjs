'use strict';

// Pure view helpers. The renderer only passes endpoint names and filter values.
const PixShaftUI = (() => {
  function splitTags(input) {
    return [...new Set(String(input ?? '').split(/[\s,，、]+/u)
      .map(s => s.replace(/^[#＃]+/u, '').trim()).filter(Boolean))].slice(0, 12);
  }

  function rankingParams(args, catalog, settings) {
    const name = args.special ?? 'conversion-works';
    const entry = catalog?.catalog?.find(row => row.name === name);
    const params = { limit: 12, ...args.pixshaftParams };
    delete params.cursor;
    if (name === 'wallpapers') params.screen ??= entry?.parameters.screen?.default ?? 'desktop';
    if (name === 'consistent-artists') params.min_works = String(params.min_works ?? entry?.parameters.min_works?.default ?? '20');
    if (params.min_bookmarks != null) params.min_bookmarks = String(params.min_bookmarks);
    if (!settings.showAi && entry?.parameters.ai) params.ai = 'exclude';
    if (params.type !== 'novel') delete params.length;
    return params;
  }

  function feedRequest(route, args, settings, catalog) {
    if (route === 'ranking' && args.section === 'special') {
      return {
        route: 'v1/rankings/' + (args.special ?? 'conversion-works'),
        params: rankingParams(args, catalog, settings),
      };
    }
    if (route === 'search' && args.source === 'pixshaft') {
      if (args.type === 'user' && args.topic) {
        return { route: 'v1/corpus/topic-authors', params: {
          tag: String(args.query ?? '').replace(/^[#＃]+/u, '').trim(), limit: 12,
        } };
      }
      const params = { q: args.query, limit: 12 };
      if (args.type === 'user') return { route: 'v1/search/artists', params };
      params.type = ['manga', 'novel'].includes(args.type) ? args.type : 'illust';
      if (!settings.showAi) params.ai = 'exclude';
      return { route: 'v1/search/works', params };
    }
    if (route === 'recommend' && args.topic) {
      return { route: 'v1/corpus/topic-updates', params: {
        tags: splitTags(args.tags), limit: 12, ai: settings.showAi ? 'all' : 'exclude',
      } };
    }
    return null;
  }

  function pageRequest(first, cursor, attempt) {
    const params = { ...first.params };
    if (cursor != null) params.cursor = cursor;
    return { route: first.route, params, attempt };
  }

  function appendUnique(previous, incoming) {
    const key = row => (row.snapshot ? 'work' : row.kind) + ':' + row.id;
    const seen = new Set(previous.map(key));
    return [...previous, ...incoming.filter(row => {
      if (seen.has(key(row))) return false;
      seen.add(key(row));
      return true;
    })];
  }

  // A single timer for the current topic. Normal list pages never schedule a refresh.
  function topicRetry({ schedule = setTimeout, cancel = clearTimeout, now = Date.now } = {}) {
    let timer;
    function stop() {
      if (timer != null) cancel(timer);
      timer = null;
    }
    function start(route, meta, callback) {
      stop();
      if (!['v1/corpus/topic-authors', 'v1/corpus/topic-updates'].includes(route) ||
          !(meta?.pending || meta?.incomplete) || !Number.isFinite(meta.retryAt) ||
          !Number.isInteger(meta.attempt) || meta.attempt < 0 || meta.attempt >= 3) return;
      timer = schedule(() => {
        timer = null;
        callback(meta.attempt + 1);
      }, Math.max(0, meta.retryAt - now()));
    }
    return { start, stop };
  }

  return { splitTags, feedRequest, pageRequest, appendUnique, topicRetry };
})();

if (typeof module !== 'undefined') module.exports = PixShaftUI;
