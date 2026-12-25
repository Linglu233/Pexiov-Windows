'use strict';

// Run twice, in a temporary profile, to verify both the UI and session restore.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const packaged = process.argv.includes('--packaged');
const exe = packaged ? path.join(root, 'dist', 'Pexiov-win32-x64', 'Pexiov.exe') : require('electron');
const args = packaged ? [] : [path.join(root, 'test', 'desktop-fixture.cjs')];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pexiov-smoke-'));

function run(phase) {
  const file = path.join(dir, phase + '.json');
  const env = { ...process.env, PEXIOV_TEST_DATA: dir, PEXIOV_SMOKE: file, PEXIOV_SMOKE_PHASE: phase };
  for (const key of ['PIXSHAFT_CLIENT_ID', 'PIXSHAFT_CLIENT_SECRET', 'PEXIOV_SCREENSHOT', 'ELECTRON_RUN_AS_NODE']) delete env[key];
  const child = spawnSync(exe, args, { env, cwd: root, windowsHide: true, timeout: 60_000, encoding: 'utf8' });
  if (child.error) throw child.error;
  if (child.status !== 0 || !fs.existsSync(file)) throw new Error('Electron 检查未完成。' + (child.stderr ?? ''));
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (result.error) throw new Error(result.error);
  return result;
}

try {
  assert.equal(run('seed').seeded, true);
  const result = run('verify');
  for (const row of result.checks) console.log(row.ok ? '✓' : '✗', row.name);
  assert.equal(result.passed, true);
  assert.equal(result.rendererNodeUnavailable, true);
  assert.equal(result.authPersistence.ok, true);
  assert.equal(result.startupAccountRestored, true);
  if (!packaged) assert.equal(result.pixshaftFixture, true);
  console.log('已通过 ' + result.checks.length + ' 项界面检查、渲染进程隔离和跨进程加密会话恢复。');
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
}
