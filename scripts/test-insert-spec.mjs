#!/usr/bin/env node
// scripts/test-insert-spec.mjs —— 客户端装配 B 层：insert.name 的两种合法写法（GitHub issue #1 附带报告）
//
// 覆盖：
//   [A] 相对路径 name: ./index.js（相对 patch 文件所在目录，文件存在）⇒ 合法，不报红
//   [B] 包内子路径导出 name: pkg/subpath（该包 package.json#exports 声明了 ./subpath）⇒ 合法，不报红
//       · scoped 包的子路径导出（@scope/pkg/sub）也要认
//       · exports 的 `./*` 通配也要认
//       · 没有 exports 字段的老式包：子路径文件存在即合法
//   [C] 反例（不是合法写法，或指不到）：仍判红，且给的是针对该写法的建议，绝不是「把 name 改成包真名」
//       · ./missing-file.js（相对路径但文件不存在）
//       · pkg/no-such-export（包在，但 exports 没声明这个子路径）
//       · 确实写错的包名（old-name）⇒ 仍走原判据，建议改成真名
//   [D] 阴性对照：健康包（name = 自己真名）不产出任何行
//
// 用法：node scripts/test-insert-spec.mjs     退出码：0 = 全通过；1 = 有失败项。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log('[OK]   ' + name + (detail ? ' :: ' + detail : '')); }
  else { fail += 1; console.log('[FAIL] ' + name + (detail ? ' :: ' + detail : '')); }
};

// ---------------------------------------------------------------- 沙箱
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-insert-spec-'));
const home = path.join(sandbox, 'home');
const profileDir = path.join(home, 'profiles', 'web');
const profileNm = path.join(profileDir, 'node_modules');

const write = (p, text) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
};
const writeJson = (p, obj) => write(p, JSON.stringify(obj, null, 2));

// js-yaml stub：夹具的 patch 用 flow（JSON）写法，JSON.parse 就能当 yaml.load 用
writeJson(path.join(profileNm, 'js-yaml', 'package.json'), { name: 'js-yaml', version: '0.0.0-fixture', main: 'index.js' });
write(path.join(profileNm, 'js-yaml', 'index.js'), "module.exports = { load: (t) => JSON.parse(t) };\n");

/**
 * 造一个带自带 cordis.patch.yml 的 bundle。
 * @param {string} pkgName         包名（也决定目录）
 * @param {string[]} insertNames   patch 里每条 insert 的 name
 * @param {object} extraPkg        额外 package.json 字段（如 exports）
 * @param {(dir:string)=>void} [afterDir]  往包目录里补文件（如 index.js）
 */
const addBundle = (pkgName, insertNames, extraPkg = {}, afterDir = null) => {
  const dir = path.join(profileNm, ...pkgName.split('/'));
  writeJson(path.join(dir, 'package.json'), {
    name: pkgName, version: '1.0.0',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    ...extraPkg
  });
  write(path.join(dir, 'cordis.patch.yml'), JSON.stringify([{
    insert: insertNames.map((n, i) => ({ id: `ins-${i}`, name: n }))
  }]) + '\n');
  if (afterDir) afterDir(dir);
  return dir;
};

// [D] 阴性对照
addBundle('neg-plugin', ['neg-plugin']);
// [A] 相对路径：patch 同目录下有 index.js
addBundle('rel-plugin', ['./index.js'], {}, (dir) => write(path.join(dir, 'index.js'), 'export default {};\n'));
// [B] 包内子路径导出
addBundle('subpath-plugin', ['subpath-plugin/compaction-gate'], {
  exports: { './compaction-gate': './dist/agent/dsh-compaction-gate.js' }
}, (dir) => write(path.join(dir, 'dist', 'agent', 'dsh-compaction-gate.js'), 'export default {};\n'));
addBundle('@fixture/scoped-sub', ['@fixture/scoped-sub/gate'], {
  exports: { '.': './lib/index.js', './gate': './lib/gate.js' }
}, (dir) => write(path.join(dir, 'lib', 'gate.js'), 'export default {};\n'));
addBundle('wildcard-plugin', ['wildcard-plugin/anything'], {
  exports: { './*': './dist/*.js' }
}, (dir) => write(path.join(dir, 'dist', 'anything.js'), 'export default {};\n'));
addBundle('noexports-plugin', ['noexports-plugin/lib/tool.js'], {}, (dir) => write(path.join(dir, 'lib', 'tool.js'), 'export default {};\n'));
// [C] 反例
addBundle('badrel-plugin', ['./missing-file.js']);
addBundle('badsub-plugin', ['badsub-plugin/no-such-export'], {
  exports: { './gate': './lib/gate.js' }
}, (dir) => write(path.join(dir, 'lib', 'gate.js'), 'export default {};\n'));
addBundle('wrongname-plugin', ['wrongname-old']);

const bundles = [
  'neg-plugin', 'rel-plugin', 'subpath-plugin', '@fixture/scoped-sub', 'wildcard-plugin',
  'noexports-plugin', 'badrel-plugin', 'badsub-plugin', 'wrongname-plugin'
];
writeJson(path.join(profileDir, 'package.json'), {
  name: 'insert-spec-profile', version: '0.0.0',
  dependencies: Object.fromEntries(bundles.map((b) => [b, '1.0.0'])),
  dsh: { profile: { bundles } }
});

// ---------------------------------------------------------------- 载入被测模块
process.env.USERPROFILE = sandbox;
process.env.HOME = sandbox;
process.env.DSH_HOME = home;
process.env.DSH_ECOSYSTEM_PANEL_HOME = home;
for (const k of ['DSH_ECOSYSTEM_PANEL_CONFIG', 'DSH_ECOSYSTEM_PANEL_BOOT_HEADERS', 'DSH_ECOSYSTEM_PANEL_WEB_URL', 'DSH_WEB_URL', 'DSH_ECOSYSTEM_PANEL_TOOLS_DIR']) {
  delete process.env[k];
}
const stateMod = await import(pathToFileURL(path.join(ROOT, 'lib', 'state.js')).href);
ok('YAML 依赖在夹具数据根上解析成功（模块加载期）', stateMod.YAML_AVAILABLE === true, String(stateMod.YAML_ERROR ?? ''));

const s = await stateMod.buildState({ config: { home, profile: 'web', webUrl: 'http://127.0.0.1:1' } });
const rows = s.groups.client ?? [];

// ---------------------------------------------------------------- [A][B] 合法写法不报红
for (const [label, pkg] of [
  ['① 相对路径 ./index.js（同目录文件存在）', 'rel-plugin'],
  ['② 包内子路径导出（exports 有 ./compaction-gate）', 'subpath-plugin'],
  ['② scoped 包的子路径导出（@fixture/scoped-sub/gate）', '@fixture/scoped-sub'],
  ['② exports 通配 ./ *', 'wildcard-plugin'],
  ['② 无 exports 的老式包：子路径文件存在', 'noexports-plugin'],
]) {
  ok(`${label} ⇒ 不报「插件挂载不上：${pkg}」`,
    !rows.some((r) => r.title === `插件挂载不上：${pkg}`),
    JSON.stringify(rows.map((r) => r.title)));
}

// [D] 阴性对照
ok('④ 阴性对照：健康包（name = 自己真名）不产出任何行', !rows.some((r) => JSON.stringify(r).includes('neg-plugin')));

// [C] 反例仍红、且建议不叫用户改成包真名
const rowOfTitle = (needle) => rows.find((r) => String(r.title).includes(needle));
const badrel = rowOfTitle('badrel-plugin');
ok('③ 反例 ./missing-file.js ⇒ 仍红', badrel?.status === 'red', String(badrel?.status));
ok('③ 反例 ./missing-file.js ⇒ 文案点明相对路径指的文件不存在，且不叫用户改成包真名',
  /相对路径/.test(badrel?.description ?? '') && /相对 patch 文件所在目录/.test(badrel?.problems?.[0] ?? '')
  && !/name: 'badrel-plugin'/.test(badrel?.problems?.[0] ?? ''),
  badrel?.problems?.[0]);
const badsub = rowOfTitle('badsub-plugin');
ok('③ 反例 badsub-plugin/no-such-export ⇒ 仍红', badsub?.status === 'red', String(badsub?.status));
ok('③ 反例 badsub-plugin/no-such-export ⇒ 文案点明 exports 没声明该子路径，且不叫用户改成包真名',
  /exports/.test(badsub?.description ?? '') && /no-such-export/.test(badsub?.description ?? '')
  && !/name: 'badsub-plugin'/.test(badsub?.problems?.[0] ?? ''),
  badsub?.problems?.[0]);
const wrong = rowOfTitle('wrongname-plugin');
ok('③ 原判据保留：写错包名（wrongname-old）⇒ 仍红且建议改成真名',
  wrong?.status === 'red' && /把 \`name: wrongname-old\` 改成 \`name: 'wrongname-plugin'\`/.test(wrong?.problems?.[0] ?? ''),
  wrong?.problems?.[0]);

// ---------------------------------------------------------------- 清理
try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }
ok('夹具沙箱已清理', !fs.existsSync(sandbox));

console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
console.log(fail === 0 ? 'INSERT-SPEC PASSED' : 'INSERT-SPEC FAILED');
process.exitCode = fail === 0 ? 0 : 1;
