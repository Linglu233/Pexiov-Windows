'use strict';

const { PixShaftClient } = require('../src/pixshaft.cjs');
const { readCredentials } = require('../src/pixshaft-config.cjs');

const client = new PixShaftClient({ credentials: readCredentials });
client.diagnostics().then(({ count, ms }) => {
  console.log('PixShaft 认证成功，一眼沦陷榜（小众佳作）返回 ' + count + ' 条，耗时 ' + ms + ' ms。');
}).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
