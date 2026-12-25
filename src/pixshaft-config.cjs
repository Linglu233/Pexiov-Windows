'use strict';

// Main process and build scripts only. Never put these values in renderer state.
const fs = require('node:fs');
const path = require('node:path');

const CREDENTIAL_FILE = 'pixshaft.credentials.json';
const MISSING = '此版本未配置 PixShaft 凭据。请使用已配置的版本，或在构建前设置 PIXSHAFT_CLIENT_ID 和 PIXSHAFT_CLIENT_SECRET。';

function readOptional(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw new Error('无法读取 PixShaft 配置，请检查文件权限。');
  }
}

function parseProperties(text) {
  const pairs = {};
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = /^\s*PIXSHAFT_CLIENT_(ID|SECRET)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) pairs[match[1]] = match[2];
  }
  return pairs;
}

function requireCredentials(credentials) {
  const { clientId, clientSecret } = credentials ?? {};
  if (!clientId || !clientSecret) throw new Error(MISSING);
  if (typeof clientId !== 'string' || !/^ps_[^:\s\x00-\x1f\x7f]+$/.test(clientId) ||
      typeof clientSecret !== 'string' || /[\x00-\x1f\x7f]/.test(clientSecret)) {
    throw new Error('PixShaft 凭据格式不正确，请检查构建配置。');
  }
  return { clientId, clientSecret };
}

function readCredentials({ root = path.join(__dirname, '..'), packaged = false, env = process.env } = {}) {
  if (packaged) {
    const embedded = readOptional(path.join(root, CREDENTIAL_FILE));
    if (embedded) {
      try {
        return requireCredentials(JSON.parse(embedded));
      } catch {
        throw new Error('内嵌的 PixShaft 配置无效，请重新构建。');
      }
    }
  }
  const id = env.PIXSHAFT_CLIENT_ID?.trim();
  const secret = env.PIXSHAFT_CLIENT_SECRET?.trim();
  // Never search the working directory or the user's home for secrets.
  const local = packaged || (id && secret) ? {} : parseProperties(readOptional(path.join(root, 'local.properties')));
  return { clientId: id || local.ID || '', clientSecret: secret || local.SECRET || '' };
}

module.exports = { CREDENTIAL_FILE, readCredentials, requireCredentials };
