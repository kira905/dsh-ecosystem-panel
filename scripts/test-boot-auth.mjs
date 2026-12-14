#!/usr/bin/env node
// scripts/test-boot-auth.mjs —— boot 清单取数（同进程优先 + HTTP 回退可带凭据）
//
// 覆盖：
//   [A] 配置层 bootHeaders：默认空、cli / env(JSON) / 配置文件对象三层、优先级、坏输入、不泄露值
//   [B] 401 宿主：无头 / 坏头 ⇒ 未知（null）不降级成 0 条；正确头 ⇒ 200 解析出 ids；env / 配置文件同样生效
//   [C] 同进程优先：宿主提供 clientModules.graph() 时不打 HTTP；graph() 抛错 ⇒ 回退 HTTP（带头）
//   [D] 预热透传 host：lane.prime 也走同进程运行图
//
// 用法：node scripts/test-boot-auth.mjs     退出码：0 = 全通过；1 = 有失败项。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log('[OK]   ' + name + (detail ? ' :: ' + detail : '')); }
  else { fail += 1; console.log('[FAIL] ' + name + (detail ? ' :: ' + detail : '')); }
};

// ---------------------------------------------------------------- 沙箱（隔离三件套 + 本插件 HOME）
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-boot-auth-'));
const home = path.join(sandbox, 'home');
const profileDir = path.join(home, 'profiles', 'web');
const profileNm = path.join(profileDir, 'node_modules');
for (const name of ['example-plugin', 'patchable-plugin']) {
  fs.mkdirSync(path.join(profileNm, name), { recursive: true });
  fs.writeFileSync(path.join(profileNm, name, 'package.json'), JSON.stringify({
    name, version: '1.0.0', dsh: { client: { inject: [], platform: 'web' } }
  }), 'utf8');
}
fs.writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({
  name: 'fixture-profile',
  dependencies: { 'example-plugin': '1.0.0', 'patchable-plugin': '1.0.0' },
  dsh: { profile: { bundles: ['example-plugin', 'patchable-plugin'] } }
}), 'utf8');

process.env.USERPROFILE = sandbox;
process.env.HOME = sandbox;
process.env.DSH_HOME = home;
process.env.DSH_ECOSYSTEM_PANEL_HOME = home;
process.env.NO_PROXY = '127.0.0.1,localhost';
process.env.no_proxy = '127.0.0.1,localhost';
delete process.env.DSH_ECOSYSTEM_PANEL_BOOT_HEADERS;
delete process.env.DSH_ECOSYSTEM_PANEL_CONFIG;

const cfgMod = await import(pathToFileURL(path.join(ROOT, 'lib', 'config.js')).href);
const stateMod = await import(pathToFileURL(path.join(ROOT, 'lib', 'state.js')).href);
const { startWarmup } = await import(pathToFileURL(path.join(ROOT, 'lib', 'warmup.js')).href);

// ---------------------------------------------------------------- 401-or-200 最小 HTTP 服务
const TOKEN_VALUE = 'fixture-token';
const EXPECTED_COOKIE = 'dsh_auth=' + TOKEN_VALUE;
const BOOT_HTML = '<!doctype html><html><head><script>window["__DSH_BOOT__"] = {"rev":"fixture-rev","entries":[{"id":"example-plugin"},{"id":"patchable-plugin"}]};</script></head><body></body></html>';
let hits = 0;
let hitsWithExpectedCookie = 0;
let lastCookie = null;
const resetHits = () => { hits = 0; hitsWithExpectedCookie = 0; lastCookie = null; };
const server = http.createServer((req, res) => {
  hits += 1;
  const cookie = String(req.headers.cookie ?? '');
  lastCookie = cookie;
  if (req.method === 'GET' && cookie.includes(EXPECTED_COOKIE)) {
    hitsWithExpectedCookie += 1;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(BOOT_HTML);
  } else {
    res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('dsh web authentication required: reopen the URL printed by dsh web.');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const stubUrl = `http://127.0.0.1:${server.address().port}`;
const baseCfg = { home, profile: 'web', webUrl: stubUrl };

const rowOf = (s, name = 'example-plugin') => (s.groups.bundles ?? []).find((b) => b.name === name);
async function runState(config, extra = {}) {
  cfgMod.resetConfig();
  stateMod.resetLanes();
  return stateMod.buildState({ config, ...extra });
}

try {
  // ============================================================ [A] 配置层
  console.log('\n=== [A] 配置层 bootHeaders：三层来源 / 优先级 / 坏输入 / 不泄露值 ===');
  const d0 = cfgMod.resolveConfig({ home }, {});
  ok('默认 = 空对象（不带任何头）', Object.keys(d0.bootHeaders).length === 0 && d0.sources.bootHeaders.from === 'default(空)', JSON.stringify(d0.sources.bootHeaders));

  const cCli = cfgMod.resolveConfig({ home, bootHeaders: { cookie: 'cli=secret-cookie-value' } }, {});
  ok('cli / 插件 config 对象生效', cCli.bootHeaders.cookie === 'cli=secret-cookie-value' && cCli.sources.bootHeaders.from === 'cli', JSON.stringify(cCli.sources.bootHeaders));

  const ENV_JSON = JSON.stringify({ cookie: 'env=1', 'x-extra': '2' });
  const cEnv = cfgMod.resolveConfig({ home }, { DSH_ECOSYSTEM_PANEL_BOOT_HEADERS: ENV_JSON });
  ok('env JSON 对象串生效', cEnv.bootHeaders.cookie === 'env=1' && cEnv.bootHeaders['x-extra'] === '2'
    && String(cEnv.sources.bootHeaders.from).includes('BOOT_HEADERS'), JSON.stringify(cEnv.sources.bootHeaders));

  const cfgFile = path.join(sandbox, 'panel-config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ bootHeaders: { cookie: 'file=1' } }), 'utf8');
  const cFile = cfgMod.resolveConfig({ home, configFile: cfgFile }, {});
  ok('配置文件同名键 bootHeaders（对象）生效', cFile.bootHeaders.cookie === 'file=1'
    && String(cFile.sources.bootHeaders.from).startsWith('config-file'), JSON.stringify(cFile.sources.bootHeaders));

  const cEnvOverFile = cfgMod.resolveConfig({ home, configFile: cfgFile }, { DSH_ECOSYSTEM_PANEL_BOOT_HEADERS: '{"cookie":"env=1"}' });
  ok('优先级 env > 配置文件', cEnvOverFile.bootHeaders.cookie === 'env=1' && String(cEnvOverFile.sources.bootHeaders.from).includes('BOOT_HEADERS'));
  const cCliOverEnv = cfgMod.resolveConfig({ home, configFile: cfgFile, bootHeaders: { cookie: 'cli=1' } }, { DSH_ECOSYSTEM_PANEL_BOOT_HEADERS: '{"cookie":"env=1"}' });
  ok('优先级 cli > env > 配置文件', cCliOverEnv.bootHeaders.cookie === 'cli=1' && cCliOverEnv.sources.bootHeaders.from === 'cli');

  const cBadEnv = cfgMod.resolveConfig({ home }, { DSH_ECOSYSTEM_PANEL_BOOT_HEADERS: '{not-json' });
  ok('坏 JSON 不抛、回落空对象并记 errors', Object.keys(cBadEnv.bootHeaders).length === 0
    && cBadEnv.errors.some((e) => /bootHeaders/.test(e) && /BOOT_HEADERS/.test(e)), JSON.stringify(cBadEnv.errors));
  const cBadType = cfgMod.resolveConfig({ home, bootHeaders: ['cookie=1'] }, {});
  ok('数组等非对象输入被拒、不污染其它键', Object.keys(cBadType.bootHeaders).length === 0 && cBadType.home === home
    && cBadType.errors.some((e) => /bootHeaders/.test(e)));

  const cRes = cfgMod.describeResolution(cCli);
  ok('来源自证只列头名、不泄露头的值', cRes.bootHeaders.value === '{cookie}' && !JSON.stringify(cRes).includes('secret-cookie-value'), JSON.stringify(cRes.bootHeaders));

  // ============================================================ [B] 401 宿主上的 HTTP 回退
  console.log('\n=== [B] 401 宿主：不配 / 坏头 ⇒ 未知；配对头 ⇒ 解析出 ids ===');
  resetHits();
  const sNo = await runState(baseCfg);
  const rNo = rowOf(sNo);
  ok('不配 bootHeaders：bootEntries = null（未知，不是 0）', sNo.meta.bootEntries === null, String(sNo.meta.bootEntries));
  ok('不配 bootHeaders：bootError 含 HTTP 401', /HTTP 401/.test(String(sNo.meta.bootError)), String(sNo.meta.bootError));
  ok('不配 bootHeaders：插件行「加载状态未知」黄，不误报未加载', rNo?.bootLoaded === null && rNo?.status === 'yellow'
    && /加载状态未知/.test((rNo?.problems ?? []).join(' ')), JSON.stringify({ status: rNo?.status, problems: rNo?.problems }));
  ok('不配 bootHeaders：请求确实不带 cookie', hits === 1 && hitsWithExpectedCookie === 0 && (lastCookie === null || lastCookie === ''), `hits=${hits} cookie=${JSON.stringify(lastCookie)}`);

  resetHits();
  const sWrong = await runState({ ...baseCfg, bootHeaders: { cookie: 'dsh_auth=wrong-token' } });
  const rWrong = rowOf(sWrong);
  ok('配了错误凭据仍 401：bootEntries = null（绝不降级成 0 条）', sWrong.meta.bootEntries === null, String(sWrong.meta.bootEntries));
  ok('配了错误凭据仍 401：bootError 含 HTTP 401 且说明 bootHeaders 未被接受', /HTTP 401/.test(String(sWrong.meta.bootError)) && /bootHeaders/.test(String(sWrong.meta.bootError)), String(sWrong.meta.bootError));
  ok('配了错误凭据仍 401：插件行仍「加载状态未知」', rWrong?.bootLoaded === null && rWrong?.status === 'yellow' && /加载状态未知/.test((rWrong?.problems ?? []).join(' ')));
  ok('错误凭据确实发给了服务端（收到 wrong-token）', hits === 1 && hitsWithExpectedCookie === 0 && String(lastCookie).includes('wrong-token'), `hits=${hits} cookie=${JSON.stringify(lastCookie)}`);

  resetHits();
  const sOk = await runState({ ...baseCfg, bootHeaders: { cookie: EXPECTED_COOKIE } });
  const rOk = rowOf(sOk);
  const rOk2 = rowOf(sOk, 'patchable-plugin');
  ok('配了 bootHeaders：bootEntries = 2（不再是 null）', sOk.meta.bootEntries === 2, String(sOk.meta.bootEntries));
  ok('配了 bootHeaders：bootError = null', sOk.meta.bootError === null, String(sOk.meta.bootError));
  ok('配了 bootHeaders：两条 client 条目都认出来了（bootLoaded = true）', rOk?.bootLoaded === true && rOk2?.bootLoaded === true,
    JSON.stringify({ example: rOk?.bootLoaded, patchable: rOk2?.bootLoaded }));
  ok('配了 bootHeaders：example-plugin 行转绿', rOk?.status === 'green', String(rOk?.status));
  ok('配了 bootHeaders：服务端确实收到这个头', hits === 1 && hitsWithExpectedCookie === 1 && lastCookie === EXPECTED_COOKIE, `hits=${hits} cookieHits=${hitsWithExpectedCookie} cookie=${JSON.stringify(lastCookie)}`);
  ok('meta.config 里只出头名，不出凭据值', sOk.meta.config.bootHeaders.value === '{cookie}' && !JSON.stringify(sOk.meta.config).includes(TOKEN_VALUE), JSON.stringify(sOk.meta.config.bootHeaders));

  resetHits();
  // 每条场景用不同的头值（仍含正确凭据）：避开模块内 15 s bootCache 命中，确保真的再走一次 HTTP
  const cookieFor = (tag) => EXPECTED_COOKIE + '; scenario=' + tag;
  process.env.DSH_ECOSYSTEM_PANEL_BOOT_HEADERS = JSON.stringify({ cookie: cookieFor('env') });
  let sEnv;
  try {
    sEnv = await runState(baseCfg);
  } finally {
    delete process.env.DSH_ECOSYSTEM_PANEL_BOOT_HEADERS;
  }
  ok('env 同名键端到端：bootEntries = 2、bootError = null', sEnv.meta.bootEntries === 2 && sEnv.meta.bootError === null,
    JSON.stringify({ bootEntries: sEnv.meta.bootEntries, bootError: sEnv.meta.bootError }));
  ok('env 同名键端到端：服务端收到凭据头', hits === 1 && hitsWithExpectedCookie === 1 && lastCookie === cookieFor('env'), `hits=${hits} cookieHits=${hitsWithExpectedCookie}`);
  ok('env 来源写进 meta.config.bootHeaders.from', String(sEnv.meta.config.bootHeaders.from).includes('BOOT_HEADERS'), String(sEnv.meta.config.bootHeaders.from));

  resetHits();
  const cfgAuthFile = path.join(sandbox, 'panel-config-auth.json');
  fs.writeFileSync(cfgAuthFile, JSON.stringify({ bootHeaders: { cookie: cookieFor('file') } }), 'utf8');
  const sFile = await runState({ ...baseCfg, configFile: cfgAuthFile });
  ok('配置文件同名键端到端：bootEntries = 2、bootError = null', sFile.meta.bootEntries === 2 && sFile.meta.bootError === null,
    JSON.stringify({ bootEntries: sFile.meta.bootEntries, bootError: sFile.meta.bootError }));
  ok('配置文件端到端：服务端收到凭据头', hits === 1 && hitsWithExpectedCookie === 1 && lastCookie === cookieFor('file'), `hits=${hits} cookieHits=${hitsWithExpectedCookie}`);
  ok('配置文件端到端：meta.config 不泄露凭据值', String(sFile.meta.config.bootHeaders.from).startsWith('config-file') && !JSON.stringify(sFile.meta.config).includes(TOKEN_VALUE));

  // ============================================================ [C] 同进程优先
  console.log('\n=== [C] 同进程优先：宿主 clientModules.graph() 可用时不打 HTTP ===');
  resetHits();
  const graph = { rev: 'fixture-rev', release: { version: '0.0.0-fixture' }, entries: [{ id: 'example-plugin' }, { id: 'patchable-plugin' }], batches: [] };
  const sIn = await runState(baseCfg, { host: { clientGraph: () => graph } });
  ok('同进程路径：bootEntries = 2、bootError = null', sIn.meta.bootEntries === 2 && sIn.meta.bootError === null,
    JSON.stringify({ bootEntries: sIn.meta.bootEntries, bootError: sIn.meta.bootError }));
  ok('同进程路径：example-plugin 行 bootLoaded = true / 绿', rowOf(sIn)?.bootLoaded === true && rowOf(sIn)?.status === 'green');
  ok('同进程路径：完全没有打 HTTP（401 服务 hits = 0）', hits === 0, `hits=${hits}`);

  resetHits();
  const sThrow = await runState({ ...baseCfg, bootHeaders: { cookie: cookieFor('throw-fallback') } }, { host: { clientGraph: () => { throw new Error('fixture graph unavailable'); } } });
  ok('graph() 抛错 ⇒ 回退 HTTP（带头）仍拿到 2 条、不打崩', sThrow.meta.bootEntries === 2 && sThrow.meta.bootError === null
    && hits === 1 && hitsWithExpectedCookie === 1 && lastCookie === cookieFor('throw-fallback'), `bootEntries=${sThrow.meta.bootEntries} hits=${hits}`);

  resetHits();
  const sShape = await runState({ ...baseCfg, bootHeaders: { cookie: cookieFor('shape-fallback') } }, { host: { clientGraph: () => ({ entries: 'not-an-array' }) } });
  ok('graph() 形状不对 ⇒ 回退 HTTP 仍拿到 2 条', sShape.meta.bootEntries === 2 && hits === 1 && lastCookie === cookieFor('shape-fallback'), `bootEntries=${sShape.meta.bootEntries} hits=${hits}`);
  resetHits();
  const sBadItem = await runState({ ...baseCfg, bootHeaders: { cookie: cookieFor('bad-item-fallback') } }, { host: { clientGraph: () => ({ entries: [{ id: 'example-plugin' }, { noId: true }] }) } });
  ok('graph() 条目缺 id ⇒ 不当成 0 条，回退 HTTP 仍拿到 2 条', sBadItem.meta.bootEntries === 2 && hits === 1 && lastCookie === cookieFor('bad-item-fallback'), `bootEntries=${sBadItem.meta.bootEntries} hits=${hits}`);

  // ============================================================ [D] 预热也透传 host
  console.log('\n=== [D] 预热透传 host：lane.prime 也走同进程运行图 ===');
  resetHits();
  cfgMod.resetConfig();
  stateMod.resetLanes();
  const warmCfgRaw = { ...baseCfg, warmup: { enabled: true, intervalMs: 60000, sources: ['boot'] } };
  const warmCfg = cfgMod.resolveConfig(warmCfgRaw, process.env);
  const lane = stateMod.getLane(warmCfg);
  const warm = startWarmup({ lane, cfg: warmCfg, host: { clientGraph: () => graph } });
  try {
    const summary = await warm.primeNow();
    ok('预热首轮成功且 boot 源取到 2 条（未打 HTTP）', summary?.sources?.boot?.status !== 'degraded' && hits === 0,
      JSON.stringify({ boot: summary?.sources?.boot, hits }));
  } finally {
    warm.stop();
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
console.log(fail === 0 ? 'BOOT AUTH PASSED' : 'BOOT AUTH FAILED');
process.exitCode = fail === 0 ? 0 : 1;
