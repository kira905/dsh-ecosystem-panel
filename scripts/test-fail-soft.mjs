// 失败软着陆夹具（0.5.7）：宿主 API 缺了以后，插件必须「不抛 + 一行 warn + 零副作用」。
//
// 为什么要有这个夹具：
//   删掉 peerDependencies 之后 pnpm 不再拦宿主版本；一旦某个 API 被改名/移除，
//   插件会在加载期直接抛，**连带整个 profile 起不来** —— 比"版本不匹配"严重得多。
//   本夹具造一个「宿主缺该 API」的假 ctx / 假 client，断言三件事：
//     ① 不抛异常  ② 打出了那条 warn（含包名与 API 名）  ③ 后续副作用一次都没执行
//
// 跑法：node scripts/test-fail-soft.mjs
import { fileURLToPath } from 'node:url'

let pass = 0
let fail = 0
function ok(cond, label, detail = '') {
  if (cond) {
    pass += 1
    console.log(`[OK]   ${label}${detail ? ` :: ${detail}` : ''}`)
  } else {
    fail += 1
    console.log(`[FAIL] ${label}${detail ? ` :: ${detail}` : ''}`)
  }
}
function section(title) {
  console.log(`\n=== ${title} ===`)
}

const PKG = '@kira905/dsh-ecosystem-panel'
const EXPECT_WARN = (api) => `[${PKG}] 宿主缺 ${api}（版本可能不匹配），本插件已跳过，不影响其它插件`

function captureWarn() {
  const lines = []
  const orig = console.warn
  console.warn = (...args) => lines.push(args.map((a) => String(a)).join(' '))
  return { lines, restore: () => { console.warn = orig } }
}

/** 客户端 factory 只加载一次（CJS 模块缓存 ⇒ 二次 import 不会重跑 load）。 */
async function loadClientFactory() {
  const captured = []
  globalThis.window = { __ModuleLoader__: { load: (def) => captured.push(def) } }
  await import(new URL('../lib/client.js', import.meta.url).href)
  return { captured, def: captured[0] ?? null }
}

// ───────────────────────────────────────────────────────────────────────────
section('① 服务端 /lib/index.js：宿主连 ctx.effect 都没有')
{
  const plugin = await import(new URL('../lib/index.js', import.meta.url).href)
  const { getConfig, resetConfig } = await import(new URL('../lib/config.js', import.meta.url).href)
  resetConfig()
  const warn = captureWarn()
  let threw = null
  try {
    // 连 effect 都没有（宿主把合成 API 改了名）⇒ 第一条 check 就该拦
    plugin.apply({ webServer: { register() {} } }, { profile: '__FAILSOFT_SHOULD_NOT_APPLY__' })
  } catch (error) {
    threw = error
  }
  warn.restore()

  ok(threw === null, '缺 ctx.effect：apply 不抛异常', threw === null ? 'threw=null' : `threw=${String(threw?.message ?? threw)}`)
  ok(warn.lines.some((line) => line === EXPECT_WARN('effect')), '打出预期 warn（包名 + effect）', warn.lines.join(' | ') || '(没有 warn)')
  const cfg = getConfig()
  ok(
    String(cfg.sources?.profile?.from ?? '') !== 'cli',
    '零副作用：setConfigOverride 没执行（配置来源未被改成 cli）',
    `profile.from=${String(cfg.sources?.profile?.from ?? '')}`,
  )
}

// ───────────────────────────────────────────────────────────────────────────
section('② 服务端：effect 在、但宿主没有 webServer.register')
{
  const plugin = await import(new URL('../lib/index.js', import.meta.url).href)
  const warn = captureWarn()
  let effectCalls = 0
  let threw = null
  const ctx = {
    effect(fn) { effectCalls += 1; return () => {} },  // 不执行 fn（执行会起预热/建车道）
    // 服务在、方法不在
    webServer: {},
    get() { return undefined },
  }
  try {
    plugin.apply(ctx, { profile: '__FAILSOFT_SHOULD_NOT_APPLY__' })
  } catch (error) {
    threw = error
  }
  warn.restore()

  ok(threw === null, '缺 webServer.register：apply 不抛异常', threw === null ? 'threw=null' : `threw=${String(threw?.message ?? threw)}`)
  ok(warn.lines.some((line) => line === EXPECT_WARN('webServer.register')), '打出预期 warn（包名 + webServer.register）', warn.lines.join(' | ') || '(没有 warn)')
  ok(effectCalls === 0, '零 effect 注册（预热器/路由都没起）', `effectCalls=${effectCalls}`)
}

// ───────────────────────────────────────────────────────────────────────────
section('③ 服务端：不误伤 —— 宿主 API 都在时照旧注册 effect（一次）')
{
  const plugin = await import(new URL('../lib/index.js', import.meta.url).href)
  const warn = captureWarn()
  let effectCalls = 0
  let labels = []
  let threw = null
  const ctx = {
    effect(fn, label) { effectCalls += 1; labels.push(label); return () => {} },
    webServer: { register: () => () => {} },
    get() { return undefined },
  }
  try {
    plugin.apply(ctx)
  } catch (error) {
    threw = error
  }
  warn.restore()

  ok(threw === null, '正常路径不抛', threw === null ? 'threw=null' : String(threw?.message ?? threw))
  ok(warn.lines.length === 0, '正常路径不 warn', warn.lines.join(' | ') || '(没有 warn)')
  ok(effectCalls === 1, 'effect 注册一次（行为不变）', `effectCalls=${effectCalls}`)
  ok(labels[0] === 'ecosystem-panel: state route', 'effect 标签不变', String(labels[0]))
}

// ───────────────────────────────────────────────────────────────────────────
const client = await loadClientFactory()
ok(client.captured.length === 1, '客户端模块已登记（window.__ModuleLoader__.load 被调 1 次）', `defs=${client.captured.length}`)
ok(client.def?.id === PKG, '登记 id == 包名', String(client.def?.id))
const clientMod = client.def.factory((id) => { throw new Error('夹具：意料之外的 require(' + id + ')') })

section('④ 客户端 /lib/client.js：宿主缺 ctx.effect')
{
  // document 只要被碰过就说明 UI 真的开始装了（零副作用的判据）
  let docTouches = 0
  globalThis.document = new Proxy({}, {
    get() { docTouches += 1; return undefined },
  })
  const warn = captureWarn()
  let effectCalls = 0
  let threw = null
  const ctx = {
    // 只有一个无关服务，effect 缺席
    get() { return undefined },
  }
  try {
    clientMod.apply(ctx)
  } catch (error) {
    threw = error
  }
  warn.restore()
  delete globalThis.document

  ok(threw === null, '缺 ctx.effect：apply 不抛', threw === null ? 'threw=null' : `threw=${String(threw?.message ?? threw)}`)
  ok(warn.lines.some((line) => line === EXPECT_WARN('effect')), '打出预期 warn（包名 + effect）', warn.lines.join(' | ') || '(没有 warn)')
  ok(effectCalls === 0, '零 effect 注册', `effectCalls=${effectCalls}`)
  ok(docTouches === 0, '零 DOM 触碰（没注 CSS、没挂按钮）', `docTouches=${docTouches}`)
}

section('⑤ 客户端：不误伤 —— ctx.effect 在时照旧注册（一次）')
{
  let docTouches = 0
  globalThis.document = new Proxy({}, {
    get() { docTouches += 1; return undefined },
  })
  const warn = captureWarn()
  let effectCalls = 0
  let threw = null
  // effect 只登记不执行（真执行会去碰 DOM：本夹具只验"注册了"，行为由原 124 条测试覆盖）
  const ctx = { effect(fn, label) { effectCalls += 1; return () => {} } }
  try {
    clientMod.apply(ctx)
  } catch (error) {
    threw = error
  }
  warn.restore()
  delete globalThis.document

  ok(threw === null, '正常路径不抛', threw === null ? 'threw=null' : String(threw?.message ?? threw))
  ok(warn.lines.length === 0, '正常路径不 warn', warn.lines.join(' | ') || '(没有 warn)')
  ok(effectCalls === 1, 'effect 注册一次（行为不变）', `effectCalls=${effectCalls}`)
  ok(docTouches === 0, '没执行注册体 ⇒ 零 DOM 触碰', `docTouches=${docTouches}`)
}

// ───────────────────────────────────────────────────────────────────────────
console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`)
if (fail > 0) {
  console.log('FAIL-SOFT FIXTURE FAILED')
  process.exitCode = 1
} else {
  console.log('FAIL-SOFT FIXTURE PASSED')
}
