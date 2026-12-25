'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

const TTL = 60_000;
const CAPACITY = 64;
const PAGE_NAME = /^[0-9a-f]{64}\.json$/;

function cacheKey({ url, body }) {
  // POSTed tag combinations share a URL, so their canonical bodies also matter.
  return createHash('sha256').update(body == null ? url : url + '\n' + body).digest('hex');
}

class PageCache {
  #entries = new Map();
  #pending = Promise.resolve();
  #loaded = false;

  constructor({ cacheDir, now = Date.now } = {}) {
    this.dir = cacheDir;
    this.now = now;
  }

  #fresh(time) {
    const age = this.now() - time;
    return Number.isFinite(time) && age >= 0 && age < TTL;
  }

  async #load() {
    if (this.#loaded || !this.dir) return;
    this.#loaded = true;
    await fs.mkdir(this.dir, { recursive: true });
    const order = await fs.readFile(path.join(this.dir, 'order'), 'utf8')
      .then(text => JSON.parse(text)).catch(() => []);
    if (Array.isArray(order)) {
      for (const row of order.slice(-CAPACITY)) {
        if (row && typeof row.key === 'string' && PAGE_NAME.test(row.key + '.json') && this.#fresh(row.time)) {
          this.#entries.set(row.key, { time: row.time });
        }
      }
    }
    // Drop expired pages and files orphaned by an interrupted write.
    for (const file of await fs.readdir(this.dir)) {
      if (PAGE_NAME.test(file) && !this.#entries.has(file.slice(0, -5))) {
        await fs.unlink(path.join(this.dir, file)).catch(() => {});
      }
    }
  }

  // Serialize short cache operations, never network traffic. A read-only profile
  // still has a working in-memory LRU.
  #run(operation) {
    const result = this.#pending.then(async () => {
      try { await this.#load(); } catch { this.dir = null; }
      return operation();
    });
    this.#pending = result.catch(() => {});
    return result;
  }

  async #write(name, data) {
    if (!this.dir) return;
    const file = path.join(this.dir, name);
    try {
      await fs.writeFile(file + '.tmp', JSON.stringify(data));
      await fs.rename(file + '.tmp', file);
    } catch {
      // Caching must never turn a successful upstream request into a failure.
      await fs.unlink(file + '.tmp').catch(() => {});
    }
  }

  #saveOrder() {
    return this.#write('order', Array.from(this.#entries, ([key, row]) => ({ key, time: row.time })));
  }

  async #remove(key) {
    this.#entries.delete(key);
    if (this.dir) await fs.unlink(path.join(this.dir, key + '.json')).catch(() => {});
  }

  get(key) {
    return this.#run(async () => {
      const row = this.#entries.get(key);
      if (!row) return null;
      if (this.#fresh(row.time) && !row.data && this.dir) {
        try {
          const record = JSON.parse(await fs.readFile(path.join(this.dir, key + '.json'), 'utf8'));
          if (record.time === row.time && record.data && typeof record.data === 'object') {
            row.data = record.data;
            row.retryAt = record.retryAt;
            row.attempt = record.attempt;
          }
        } catch { /* cache miss */ }
      }
      if (!row.data || !this.#fresh(row.time)) {
        await this.#remove(key);
        await this.#saveOrder();
        return null;
      }
      this.#entries.delete(key);
      this.#entries.set(key, row);
      await this.#saveOrder();
      return row;
    });
  }

  set(key, row) {
    return this.#run(async () => {
      this.#entries.delete(key);
      this.#entries.set(key, row);
      for (const [id, entry] of this.#entries) {
        if (!this.#fresh(entry.time) || this.#entries.size > CAPACITY) await this.#remove(id);
      }
      if (this.#entries.has(key)) await this.#write(key + '.json', row);
      await this.#saveOrder();
    });
  }

  clear() {
    return this.#run(async () => {
      for (const key of this.#entries.keys()) await this.#remove(key);
      if (this.dir) await fs.unlink(path.join(this.dir, 'order')).catch(() => {});
    });
  }
}

module.exports = { TTL, cacheKey, PageCache };
