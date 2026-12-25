import { packager } from '@electron/packager';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import config from '../src/pixshaft-config.cjs';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const { CREDENTIAL_FILE, readCredentials, requireCredentials } = config;
const credentials = readCredentials({ root });
const configured = Boolean(credentials.clientId || credentials.clientSecret);

if (configured || process.argv.includes('--release')) {
  // Fail before the packaging step if a release would lack either value.
  requireCredentials(credentials);
} else {
  console.warn('预览构建未内嵌 PixShaft 凭据。正式发布请配置两个变量后执行 npm run package:release。');
}

await packager({
  dir: root,
  name: 'Pexiov',
  platform: 'win32',
  arch: 'x64',
  icon: path.join(root, 'assets', 'Pexiov.ico'),
  electronVersion: require('electron/package.json').version,
  download: {
    cacheRoot: process.env.electron_config_cache,
    checksums: require('electron/checksums.json'),
  },
  out: path.join(root, 'dist'),
  overwrite: true,
  prune: true,
  ignore: [
    /^\/(?!(?:src|assets|node_modules)(?:\/|$)|(?:package\.json|LICENSE|README\.md|CHANGELOG\.md)$)/,
    /\/(?:local\.properties|pixshaft\.credentials\.json|\.env(?:\..*)?)$/i,
  ],
  afterCopy: [async ({ buildPath }) => {
    if (!configured) return;
    // Write exactly two values in the staging copy. Do not copy local.properties.
    await writeFile(path.join(buildPath, CREDENTIAL_FILE), JSON.stringify(credentials), { flag: 'wx' });
  }],
});
