'use strict';

const { normalizeIllust, normalizeNovel, imageAllowed, isId } = require('./core.cjs');
const { buildRequest, methodFor, seed, validateCatalog, TOPICS } = require('./pixshaft-request.cjs');
const { PixShaftHttp } = require('./pixshaft-http.cjs');
const { TTL, PageCache, cacheKey } = require('./pixshaft-cache.cjs');

const TOPIC_DELAYS = [15_000, 30_000, 60_000];

function localResult(cached, now) {
  if (!cached || (cached.retryAt != null && now >= cached.retryAt)) return null;
  return { ...cached.data, cache: 'local', cachedAt: cached.time,
    retryAt: cached.retryAt, attempt: cached.attempt };
}

function isArtworkImage(value) {
  return typeof value === 'string' && imageAllowed(value) && new URL(value).hostname.endsWith('.pximg.net');
}

function normalizeWork(x, index = 0) {
  if (!x || !isId(x.work_id)) return null;
  const original = [x.original_url, x.image_urls?.original].find(isArtworkImage) ?? '';
  const pages = (Array.isArray(x.meta_pages) ? x.meta_pages : []).filter(Boolean);
  const mapped = {
    ...x, id: x.work_id, title: x.title || '未命名作品',
    userId: x.artist_id, userName: x.artist_name || '未知作者',
    bookmarkCount: x.bookmark_count, viewCount: x.view_count,
    aiType: x.is_ai === true ? 2 : x.is_ai === false ? 1 : 0,
    createDate: x.created_at, rank: Number(x.rank) || index + 1,
    meta_pages: pages, meta_single_page: { original_image_url: original },
  };
  const item = x.type === 'novel' ? normalizeNovel(mapped) : normalizeIllust(mapped, index + 1);
  item.original = original;
  item.pages = pages.map(p => [p.image_urls?.original, p.image_urls?.large, p.image_urls?.medium]
    .find(isArtworkImage)).filter(Boolean);
  item.thumbUrl = [item.thumbUrl, x.image_urls?.large, x.image_urls?.medium, original, item.pages[0]]
    .find(isArtworkImage) ?? '';
  if (!item.pages.length && (original || item.thumbUrl)) item.pages = [original || item.thumbUrl];
  item.sourceUrl = 'https://www.pixiv.net/' + (item.kind === 'novel' ? 'novel/show.php?id=' : 'artworks/') + item.id;
  item.dataSource = 'pixshaft';
  item.snapshot = true;
  return item;
}

function normalizeItem(x, index = 0, excludeAi = false) {
  if (!x || typeof x !== 'object') return null;
  if (x.work_id != null) return excludeAi && x.is_ai === true ? null : normalizeWork(x, index);
  if (isId(x.artist_id) && x.series_id == null) {
    const works = (Array.isArray(x.works) ? x.works : []).map(normalizeWork)
      .filter(item => item && (!excludeAi || item.aiType !== 2));
    return {
      kind: 'user', id: String(x.artist_id), title: x.artist_name || '未知画师',
      userName: '', userId: String(x.artist_id), thumbUrl: '', rank: Number(x.rank) || index + 1,
      works: unique(works).slice(0, 3),
      stats: {
        workCount: x.work_count, median: x.p50_bookmarks, lowerQuartile: x.p25_bookmarks,
        hitRate: x.hit_rate, consistency: x.consistency_score, totalBookmarks: x.total_bookmarks,
        averageBookmarks: x.avg_bookmarks,
      },
      dataSource: 'pixshaft', tags: [],
    };
  }
  if (typeof x.tag === 'string' && x.tag) {
    return { kind: 'pixshaftTag', id: x.tag, title: x.tag, translation: x.translated_name ?? '',
      workCount: x.work_count, rank: Number(x.rank) || index + 1 };
  }
  if (isId(x.series_id)) {
    return { kind: 'pixshaftSeries', id: String(x.series_id), title: x.title || '未命名系列',
      novel: x.type === 'novel', thumbUrl: isArtworkImage(x.cover_url) ? x.cover_url : '',
      workCount: x.work_count, bookmarkCount: x.total_bookmarks };
  }
  return null;
}

function unique(items) {
  const seen = new Set();
  return items.filter(item => {
    if (!item) return false;
    const key = (item.snapshot ? 'work' : item.kind) + ':' + item.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

class PixShaftClient {
  #inflight = new Map();
  #generation = 0;

  constructor(options = {}) {
    this.http = new PixShaftHttp(options);
    this.cache = new PageCache(options);
    this.now = options.now ?? Date.now;
    this.catalog = options.catalog ?? seed;
    this.catalogAt = options.catalog ? this.now() : null;
  }

  async clearCache() {
    this.#generation++;
    this.#inflight.clear();
    this.catalog = seed;
    this.catalogAt = null;
    await this.cache.clear();
  }

  async request(route, params = {}, attempt = 0) {
    const req = buildRequest(route, params, this.catalog);
    const key = cacheKey(req);
    if (this.#inflight.has(key)) return this.#inflight.get(key);
    const generation = this.#generation;
    const pending = this.#page(req, key, attempt, generation).finally(() => {
      if (this.#inflight.get(key) === pending) this.#inflight.delete(key);
    });
    this.#inflight.set(key, pending);
    return pending;
  }

  async #page(req, key, attempt, generation) {
    const cached = await this.cache.get(key);
    const hit = localResult(cached, this.now());
    if (hit) return hit;
    const data = await this.http.fetch(req);
    const generating = TOPICS.has(req.route) && (data.pending || data.incomplete);
    if (req.route === 'v1/rankings') validateCatalog(data);
    else if (req.route !== 'v1/usage' && !Array.isArray(data.items) && !(generating && data.items == null)) {
      throw new Error('PixShaft 返回的列表缺少 items。');
    }
    const time = this.now();
    const step = generating ? Math.min(TOPIC_DELAYS.length, Math.max(
      Number.isInteger(attempt) ? attempt : 0, Number.isInteger(cached?.attempt) ? cached.attempt + 1 : 0)) : 0;
    const retryAt = generating && step < TOPIC_DELAYS.length ? time + TOPIC_DELAYS[step] : null;
    if (generation === this.#generation) {
      await this.cache.set(key, { time, data, attempt: step, retryAt });
    }
    return { ...data, cache: 'network', cachedAt: time, attempt: step, retryAt };
  }

  async loadCatalog() {
    const generation = this.#generation;
    const data = await this.request('v1/rankings');
    const catalog = validateCatalog(data);
    if (generation === this.#generation) {
      this.catalog = catalog;
      this.catalogAt = data.cachedAt;
    }
    return catalog;
  }

  async #list(route, params, attempt) {
    if (!methodFor(route) || route === 'v1/rankings' || route === 'v1/usage') {
      throw new Error('不允许的列表接口');
    }
    if (this.catalogAt == null || this.now() - this.catalogAt >= TTL) {
      // A page can still be fresh when the older catalog expires. A cache hit
      // needs no network, even when opening an existing profile offline.
      let key;
      try { key = cacheKey(buildRequest(route, params, this.catalog)); } catch {
        // The live catalog may have added a value since the bundled snapshot.
      }
      const hit = key && localResult(await this.cache.get(key), this.now());
      if (hit) return hit;
      await this.loadCatalog();
    }
    return this.request(route, params, attempt);
  }

  async feed({ route = 'v1/rankings/conversion-works', params = {}, attempt = 0 } = {}) {
    const data = await this.#list(route, params, attempt);
    const excludeAi = params.ai === 'exclude';
    const items = unique((data.items ?? []).map((row, i) => normalizeItem(row, i, excludeAi)));
    const cursor = data.next_cursor;
    if (cursor != null && !['string', 'number'].includes(typeof cursor)) throw new Error('PixShaft 翻页游标无效。');
    const next = data.has_more === false || cursor == null || cursor === '' ? null : String(cursor);
    return {
      items, next, pending: TOPICS.has(route) && !!data.pending, incomplete: TOPICS.has(route) && !!data.incomplete,
      cache: data.cache, cachedAt: data.cachedAt, retryAt: data.retryAt, attempt: data.attempt,
    };
  }

  async diagnostics() {
    // A health check must not succeed solely because an earlier page is cached.
    const req = buildRequest('v1/rankings/conversion-works', { scope: 'gem', limit: 5 }, this.catalog);
    const start = this.now();
    const data = await this.http.fetch(req);
    if (!Array.isArray(data.items)) throw new Error('PixShaft 自检失败，响应缺少 items。');
    return { ok: true, count: data.items.length, ms: this.now() - start };
  }
}

module.exports = { PixShaftClient, normalizeWork, normalizeItem };
