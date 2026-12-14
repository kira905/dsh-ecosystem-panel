// dsh-ecosystem-panel / lib/index.js（服务端）
// 注册 GET /api/dsh-ecosystem-panel/state —— 只读聚合，无副作用，不加请求栅栏。
// 本 API 只暴露一个只读 GET（没有任何写操作入口），因此不需要控制面栅栏。
//
// 首屏三件（SWR / 周期预热 / 分片取数）的接线都在这里：
//   · 车道（fetch-lane）按当前配置建一条，route 与预热器**共用同一条** ——
//     否则预热填的是另一份缓存，首屏照样吃冷启动（"预热开着却没用"最常见的写法错误）；
//   · 预热器由配置层决定开不开（缺省关），生命周期跟着插件 effect 走，卸载时 timer 一并停掉。
import { API_PREFIX, buildState, getLane, setWarmupReporter } from './state.js';
import { startWarmup } from './warmup.js';
// 宿主服务名常量（自带，不依赖任何外部适配层；服务名可经环境变量覆盖，见 host-protocol.js）
import { SVC, CLIENT_MODULES_SERVICE } from './host-protocol.js';
import { getConfig, setConfigOverride } from './config.js';

export const inject = [SVC.webServer];
export const name = 'dsh-ecosystem-panel';

// ── 宿主 API 守卫（失败软着陆）─────────────────────────────────────────────
// 宿主（dsh）升级时可能把 webServer 服务或 ctx.effect 改名/删掉。此前会直接抛
// TypeError —— 异常顺着插件加载链把整个 profile 拖下来，比"版本不匹配"严重得多。
// 现在的姿势：缺谁就打一行 warn，然后整插件 no-op（不建车道、不起预热、不注册路由）。
// **禁止 throw / process.exit / 改写宿主状态。**
const PKG = '@kira905/dsh-ecosystem-panel';
const warnedApis = new Set();

function hasMethod(obj, key) {
  try {
    return obj !== null && obj !== undefined && typeof obj[key] === 'function';
  } catch {
    return false;
  }
}

/**
 * @param {object} ctx 宿主上下文
 * @param {Array<[string, () => boolean]>} checks 每项 [对外显示名, 探测函数]
 * @returns {boolean} true = 全在；false = 已打 warn，调用方立刻 no-op
 */
/**
 * 取宿主 web server 服务（优先 ctx.get，退回 ctx[服务名]）。
 * 服务名可被 DSH_ECOSYSTEM_PANEL_WEBSERVER_SERVICE 覆盖（见 host-protocol.js），
 * 因此**不能**写死 ctx.webServer —— 覆盖后那样取会拿到 undefined。
 */
function webServerOf(ctx) {
  try {
    const byGet = typeof ctx?.get === 'function' ? ctx.get(SVC.webServer) : undefined;
    if (byGet !== undefined && byGet !== null) return byGet;
  } catch {
    // ctx.get 自己抛（服务未 inject 就读属性）⇒ 退回属性访问
  }
  try {
    return ctx?.[SVC.webServer];
  } catch {
    return undefined;
  }
}

/**
 * 同进程读「已装配的 client 条目运行图」：宿主 dsh-client-modules 的服务 clientModules 公开 graph()，
 * 返回的就是页面 window.__DSH_BOOT__ 那份 { entries:[{id,...}], ... }。只调用公开方法，不碰私有字段。
 * 旧宿主没这个服务 / graph() 抛错 / 形状不对 ⇒ 返回 null，boot 源自动回退到带 bootHeaders 的 HTTP 抓取。
 */
function readClientGraph(ctx) {
  try {
    const svc = typeof ctx?.get === 'function' ? ctx.get(CLIENT_MODULES_SERVICE) : undefined;
    if (!svc || typeof svc.graph !== 'function') return null;
    return svc.graph();
  } catch {
    return null;
  }
}

function guardHostApis(ctx, checks) {
  for (const [label, probe] of checks) {
    let ok = false;
    try {
      ok = probe() === true;
    } catch {
      ok = false;
    }
    if (!ok) {
      if (!warnedApis.has(label)) {
        warnedApis.add(label);
        console.warn(`[${PKG}] 宿主缺 ${label}（版本可能不匹配），本插件已跳过，不影响其它插件`);
      }
      return false;
    }
  }
  return true;
}

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'referrer-policy': 'no-referrer'
};
function writeJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { ...JSON_HEADERS, ...headers });
  res.end(payload);
}

/**
 * @param {object} ctx 宿主上下文（cordis）
 * @param {object} [pluginConfig] 宿主传给插件的 config（可含 home / profile / toolsDir / patchManifest …
 *                                等任意配置层键；优先级高于配置文件与环境变量，见 lib/config.js）
 */
function apply(ctx, pluginConfig) {
  // ── 守卫：宿主 API 不全就整插件 no-op（绝不抛、绝不半残运行）───────────────
  // 放在最前面：连 setConfigOverride 这种副作用都必须排在守卫之后。
  if (!guardHostApis(ctx, [
    ['effect', () => hasMethod(ctx, 'effect')],
    ['webServer.register', () => hasMethod(ctx?.get?.(SVC.webServer), 'register') || hasMethod(ctx?.[SVC.webServer], 'register')],
  ])) return;

  if (pluginConfig && typeof pluginConfig === 'object') setConfigOverride(pluginConfig);
  // 【0.5.2 · 2026-11-09】默认读**正在跑的那个 profile**，而不是写死的 web。
  // 桌面版（Electron）用的是 profiles/desktop：本面板过去只读 profiles/web，
  // 于是"在桌面版上把某个包改坏，面板读数一动不动"（A-8 关 4 实测）。
  // 优先级不变：显式配置（cli/env/配置文件）＞ 宿主报的 profileContext ＞ 默认 web。
  try {
    const pcRaw = typeof ctx.get === 'function' ? ctx.get('profileContext') : undefined;
    const pc = pcRaw && typeof pcRaw === 'object' ? pcRaw : null;
    const before = getConfig();
    const hint = {};
    const profileFrom = String(before?.sources?.profile?.from ?? '');
    if (pc?.name && profileFrom.startsWith('default')) hint.profile = String(pc.name);
    const homeFrom = String(before?.sources?.home?.from ?? '');
    if (pc?.home && homeFrom.startsWith('default')) hint.home = String(pc.home);
    if (Object.keys(hint).length > 0) setConfigOverride(hint);
  } catch {
    // 拿不到 profileContext 就按旧口径（web）走，绝不因为这一层把面板整体弄挂
  }
  ctx.effect(() => {
    const disposers = [];
    const cfg = getConfig();
    const lane = getLane(cfg);
    const host = { clientGraph: () => readClientGraph(ctx) };
    const warm = startWarmup({
      lane,
      cfg,
      host,
      log: (m) => console.log('[ecosystem-panel] ' + m)
    });
    // 预热状态进 SLI（页脚与 /state 都能看到"开没开、跑过几次、上次多久"）
    setWarmupReporter(() => warm.status());
    try {
      const server = webServerOf(ctx);
      disposers.push(server.register({
        kind: 'exact',
        path: `${API_PREFIX}/state`,
        handler: async (req, res) => {
          if (req.method !== 'GET') {
            return writeJson(res, 405, { ok: false, error: 'method-not-allowed' }, { 'cache-control': 'no-store' });
          }
          try {
            // ?refresh=1 只强制重查升级体检（默认走 TTL 缓存，面板打开不卡）；
            // ?refresh=all 则整屏丢缓存重取（排障用，别日常按）
            const url = req.url ?? '';
            const refresh = /(?:\?|&)refresh=1(?:&|$)/.test(url);
            const forceAll = /(?:\?|&)refresh=all(?:&|$)/.test(url);
            const state = await buildState({ lane, host, refreshUpgrades: refresh, ...(forceAll ? { force: true } : {}) });
            writeJson(res, 200, state, { 'cache-control': 'no-store' });
          } catch (error) {
            writeJson(res, 500, { ok: false, error: String(error?.message ?? error) }, { 'cache-control': 'no-store' });
          }
        }
      }));
    } catch (error) {
      for (const dispose of disposers) dispose();
      warm.stop();
      setWarmupReporter(null);
      // 失败软着陆：注册失败**不再抛到宿主**（那会连累整个 profile 起不来），
      // 改一行 warn + 本轮 no-op；面板不可用但其它插件照常。
      console.warn(`[${PKG}] 注册 /state 路由失败（宿主 API 可能已变）：${String(error?.message ?? error)}；本插件已跳过，不影响其它插件`);
    }
    return () => {
      warm.stop();
      setWarmupReporter(null);
      for (const dispose of disposers) dispose();
    };
  }, 'ecosystem-panel: state route');
}

export { apply };
