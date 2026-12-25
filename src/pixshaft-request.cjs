'use strict';

const seed = require('../assets/pixshaft-catalog.json');
const BASE = 'https://open.pixshaft.com/';
const TOKEN_PATH = 'oauth/token';
const RANKINGS = new Set(seed.catalog.map(row => row.name));
const ENDPOINTS = new Map(seed.endpoints.map(row => [row.path.slice(1), row.method]));
const TOPICS = new Set(['v1/corpus/topic-authors', 'v1/corpus/topic-updates']);

function methodFor(route) {
  if (typeof route !== 'string') return null;
  if (route === 'v1/rankings' || route === 'v1/usage') return 'GET';
  if (route.startsWith('v1/rankings/') && RANKINGS.has(route.slice(12))) return 'GET';
  return ENDPOINTS.get(route) ?? null;
}

function validateCatalog(data) {
  if (!Array.isArray(data?.catalog)) throw new Error('PixShaft 榜单目录无效');
  // New upstream paths must be reviewed before the main process can call them.
  const catalog = data.catalog.filter(row => row && RANKINGS.has(row.name) &&
    row.path === '/v1/rankings/' + row.name && row.parameters && typeof row.parameters === 'object');
  if (!catalog.length) throw new Error('PixShaft 榜单目录没有可用榜单');
  const endpoints = (Array.isArray(data.endpoints) ? data.endpoints : seed.endpoints).filter(row =>
    row && typeof row.path === 'string' && row.path.startsWith('/') &&
    ENDPOINTS.has(row.path.slice(1)) && ENDPOINTS.get(row.path.slice(1)) === row.method && row.parameters);
  return { catalog, endpoints };
}

function parameter(key, value, rule) {
  if (rule.type === 'array') {
    if (!Array.isArray(value) || value.length < (rule.minItems ?? 1) || value.length > (rule.maxItems ?? 12) ||
        value.some(tag => typeof tag !== 'string' || !tag.trim() || [...tag].length > 64 || /[\x00-\x1f\x7f]/u.test(tag))) {
      throw new Error('标签必须为 1–12 个，每个 1–64 字');
    }
    return [...new Set(value)];
  }
  if (!['string', 'number'].includes(typeof value)) throw new Error('参数格式不正确：' + key);
  const text = String(value);
  if (/[\x00-\x1f\x7f]/u.test(text) || [...text].length > (key === 'cursor' ? 2048 : 256)) {
    throw new Error('参数过长或包含控制字符');
  }
  // Opaque cursors do not represent page numbers. Preserve padding and leading zeros.
  if (key === 'cursor') return text;
  if (rule.values && !rule.values.map(String).includes(text)) throw new Error('参数取值不合法：' + key);
  if (rule.pattern) {
    const pattern = String(rule.pattern);
    if (pattern.length > 512) throw new Error('不支持的目录参数规则');
    if (!new RegExp(pattern, 'u').test(text)) throw new Error('参数格式不正确：' + key);
  }
  if (key === 'min_works' || key === 'min_bookmarks') return text;
  if (rule.type !== 'integer') return text;
  if (!Number.isSafeInteger(Number(text))) throw new Error('需要整数：' + key);
  return Number(text);
}

function buildRequest(route, params = {}, catalog = seed) {
  const method = methodFor(route);
  if (!method) throw new Error('不允许的 PixShaft 接口路径');
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('请求参数无效');

  let schema;
  if (route.startsWith('v1/rankings/')) {
    schema = catalog.catalog.find(row => row.name === route.slice(12) && row.path === '/' + route);
  } else if (ENDPOINTS.has(route)) {
    schema = catalog.endpoints.find(row => row.path === '/' + route && row.method === method);
  }
  if (!schema && route !== 'v1/rankings' && route !== 'v1/usage') {
    throw new Error('当前 PixShaft 目录不包含此接口，请稍后重试');
  }
  const rules = schema?.parameters ?? {};
  for (const key of Object.keys(params)) {
    if (!Object.hasOwn(rules, key) || !/^[a-z][a-z0-9_]*$/.test(key) ||
        /^(?:authorization|cookie|access_token|client_id|client_secret)$/.test(key)) {
      throw new Error('不支持的参数：' + key);
    }
  }

  // Use catalog order, so equivalent requests have identical cache keys.
  const values = {};
  for (const [key, rule] of Object.entries(rules)) {
    const value = Object.hasOwn(params, key) ? params[key] : undefined;
    if (value == null || value === '') {
      if (rule.required) throw new Error('需要填写：' + key);
    } else {
      values[key] = parameter(key, value, rule);
    }
  }
  if (route === 'v1/corpus/works') {
    if (['tag','keyword','artist'].filter(key => values[key]).length > 1) throw new Error('标签、关键词与画师 ID 只能选择一种');
    if (values.sort === 'shelf' && !values.keyword) throw new Error('收录顺序需要关键词');
  }
  if (route === 'v1/search/works' && values.year && values.month) throw new Error('年份与月份只能选择一种');
  if (values.length && values.type !== 'novel') throw new Error('篇幅筛选仅用于小说');

  const url = new URL(route, BASE);
  if (method === 'GET') {
    for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  }
  const body = method === 'POST' ? JSON.stringify(values) : undefined;
  if (url.href.length > 8192 || /[^\x21-\x7e]/.test(url.pathname + url.search)) throw new Error('请求地址无效或过长');
  if (body && Buffer.byteLength(body) > 8192) throw new Error('请求内容超过 8 KB');
  return { url: url.href, method, body, route, values };
}

module.exports = { BASE, TOKEN_PATH, TOPICS, seed, methodFor, validateCatalog, buildRequest };
