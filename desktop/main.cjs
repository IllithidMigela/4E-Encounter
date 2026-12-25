// 4E 遭遇战模拟器 · Electron 桌面外壳（绿色版）
//
// 渲染层就是现有的 Vite 构建产物（dist/），主进程只负责四件事：
//   1. 用 app:// 自定义协议提供 dist 静态文件 —— 让页面里的 fetch("data/...")、
//      localStorage、IndexedDB、剪贴板等能力都处在正常的“安全上下文”里；
//   2. 窗口、外链、下载、单实例；
//   3. 绿色版数据目录（放在 exe 同级，换机器/换目录时数据跟着走）；
//   4. 热重载：监听 dist 里的构建戳（或联调模式的 Vite HMR），刷新前让渲染层热存档；
//   5. 面板独立窗口：主窗口把先攻栏 / 左栏 / 棋子栏 / 战斗数据拖出成独立窗口（可跨显示器），
//      窗口之间只转发「状态快照下行 + 操作命令上行」，业务逻辑仍只在渲染层主窗口里。
// 业务逻辑一律不在这里实现，改动请回到 src/。

const { app, BrowserWindow, Menu, ipcMain, protocol, screen, session, shell, dialog } = require("electron");
const {
  createReadStream,
  existsSync,
  statSync,
  mkdirSync,
  accessSync,
  constants,
  readFileSync,
  writeFileSync,
  watchFile,
  unwatchFile,
} = require("node:fs");
const { Readable } = require("node:stream");
const path = require("node:path");

const APP_SCHEME = "app";
const APP_HOST = "fightflow";
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const ROOT = path.join(__dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const INDEX_FILE = path.join(DIST_DIR, "index.html");
const PRODUCT_NAME = "4E遭遇模拟器";
const DATA_DIR_NAME = "4E-FightFlow-Data";
// 是否「直接跑源码」的开发态（electron . / desktop:dev）。
// 注意别用 app.isPackaged 判断：Electron 45 里它在 `electron <dir>` 下也返回 true。
const IS_DEV_RUN = !!process.defaultApp;
// 联调模式：npm run desktop:dev 由脚本注入，直接加载 Vite dev server（带 HMR）
const DEV_URL = process.env.FIGHTFLOW_DEV_URL || "";
// 构建戳：npm run build 结束时写入；文件变化 = 有新版本，可以刷渲染层
const BUILD_STAMP = path.join(DIST_DIR, ".build-stamp");
// 预加载脚本：把「面板独立窗口」的最小桥能力暴露给渲染层（沙箱内只有 contextBridge/ipcRenderer）
const PRELOAD_FILE = path.join(__dirname, "preload.cjs");


// ---------- 绿色版数据目录 ----------
// 绿色版是「解压即用」的文件夹形态：exe 与 resources/app 同级，不带安装包。
// 这里把 Chromium 的 userData 指到 exe 旁边的 4E-FightFlow-Data，
// 存档（IndexedDB）、设置（localStorage）、缓存都留在绿色版文件夹里，整个文件夹可随意搬动。
// portable（单文件自解压）形态仍用 PORTABLE_EXECUTABLE_DIR，两者共存。
function isWritableDir(dir) {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function configureDataDir() {
  const baseDir = process.env.PORTABLE_EXECUTABLE_DIR
    || (IS_DEV_RUN ? "" : path.dirname(app.getPath("exe")));
  if (!baseDir) return;
  const dataDir = path.join(baseDir, DATA_DIR_NAME);
  // 放在只读目录（例如 Program Files）时回退到默认 userData，避免启动即失败
  if (isWritableDir(dataDir)) app.setPath("userData", dataDir);
}

configureDataDir();
app.setAppUserModelId("com.dnd4e.fightflow");

// 必须在 app ready 之前登记协议权限：standard + secure 才能让
// localStorage / IndexedDB / crypto.subtle / navigator.clipboard 正常工作。
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
};

function contentType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

/** 把 app://fightflow/<路径> 映射到 dist 下的真实文件；越界或不存在返回 null。 */
function resolveFile(requestUrl) {
  let url;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return null;

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (pathname === "/" || pathname === "") pathname = "/index.html";

  const target = path.normalize(path.join(DIST_DIR, pathname));
  if (target !== DIST_DIR && !target.startsWith(DIST_DIR + path.sep)) return null;
  if (existsSync(target) && statSync(target).isFile()) return target;

  // 应用目前用 hash 路由，这里只是给无扩展名路径兜底
  if (!path.extname(pathname)) return INDEX_FILE;
  return null;
}

// ---------- AI 工作流代理（/api/llm/*）----------
// 开发期由 Vite 中间件（scripts/llm-proxy.mjs）提供；绿色版没有 dev server，
// 这里在 app:// 协议下复刻同一组接口，行为保持一致：
//   GET  /api/llm/config  → { baseURL, apiKey, model }
//   POST /api/llm/config  → 覆盖保存，返回 { ok, baseURL, model, hasKey }
//   POST /api/llm/chat    → 按 OpenAI 兼容协议转发到 baseURL/chat/completions
// 配置写在 userData/llm.json（绿色版里就是 4E-FightFlow-Data/llm.json），不进 dist、不入库。
const LLM_DEFAULTS = { baseURL: "http://localhost:11434/v1", apiKey: "", model: "" };

function llmConfigPath() {
  return path.join(app.getPath("userData"), "llm.json");
}

function readLlmConfig() {
  try {
    return { ...LLM_DEFAULTS, ...JSON.parse(readFileSync(llmConfigPath(), "utf8")) };
  } catch {
    return { ...LLM_DEFAULTS };
  }
}

function jsonResponse(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function handleLlmApi(request) {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/llm\/?/, "");

  if (route === "config") {
    if (request.method === "GET") return jsonResponse(200, readLlmConfig());
    if (request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) ?? {};
      const next = { ...readLlmConfig(), ...body };
      try {
        writeFileSync(llmConfigPath(), JSON.stringify(next, null, 2), "utf8");
      } catch (e) {
        return jsonResponse(500, { error: `模型配置写入失败：${String(e?.message ?? e)}` });
      }
      return jsonResponse(200, { ok: true, baseURL: next.baseURL, model: next.model, hasKey: Boolean(next.apiKey) });
    }
    return jsonResponse(405, { error: "method not allowed" });
  }

  if (route === "chat") {
    if (request.method !== "POST") return jsonResponse(405, { error: "method not allowed" });
    const cfg = readLlmConfig();
    if (!cfg.baseURL || !cfg.model) {
      return jsonResponse(400, {
        error: "尚未配置模型：请填写 baseURL 与 model（本地 Ollama 默认 http://localhost:11434/v1）",
      });
    }
    const body = (await request.json().catch(() => ({}))) ?? {};
    try {
      const upstream = await fetch(`${String(cfg.baseURL).replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: cfg.model,
          messages: body.messages ?? [],
          temperature: body.temperature ?? 0,
          ...(body.json ? { response_format: { type: "json_object" } } : {}),
        }),
      });
      const text = await upstream.text();
      if (!upstream.ok) return jsonResponse(upstream.status, { error: `模型服务返回 ${upstream.status}：${text.slice(0, 500)}` });
      try {
        return jsonResponse(200, JSON.parse(text));
      } catch {
        return jsonResponse(502, { error: `模型服务返回的不是 JSON：${text.slice(0, 300)}` });
      }
    } catch (e) {
      return jsonResponse(502, { error: `无法连接模型服务（${cfg.baseURL}）：${String(e?.message ?? e)}` });
    }
  }

  return jsonResponse(404, { error: "unknown llm route" });
}

function serve(request) {
  // AI 工作流接口优先于静态文件：/api/llm/* 不落盘，直接由主进程转发
  if (new URL(request.url).pathname.startsWith("/api/llm/")) return handleLlmApi(request);

  const filePath = resolveFile(request.url);
  if (!filePath) {
    return new Response("Not Found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  const stream = Readable.toWeb(createReadStream(filePath));
  return new Response(stream, {
    status: 200,
    headers: { "content-type": contentType(filePath), "cache-control": "no-cache" },
  });
}

// ---------- 热重载 ----------
// 刷新渲染层之前先让页面把当前遭遇落成「热存档」（IndexedDB），刷新后自动恢复。
// 页面刚加载完那一瞬间钩子可能还没挂上，这里最多等 4 秒。
const HOT_SAVE_SCRIPT = `(async () => {
  for (let i = 0; i < 40; i += 1) {
    const api = window.__FIGHTFLOW_HOT__;
    if (api && typeof api.save === "function") {
      try {
        return await api.save();
      } catch {
        return false;
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
})()`;

/** 正在刷新中的窗口（每个窗口各自一把锁，避免主窗口刷新时吞掉面板窗口的刷新） */
const reloadingWins = new WeakSet();

/** 热存档 + 强制忽略缓存刷新渲染层（主进程逻辑改动仍需重启软件）。 */
function reloadRenderer(win) {
  if (!win || win.isDestroyed() || reloadingWins.has(win)) return;
  reloadingWins.add(win);
  win.webContents
    .executeJavaScript(HOT_SAVE_SCRIPT, true)
    .catch(() => false)
    .then((saved) => {
      if (win.isDestroyed()) return;
      if (win === mainWin && !saved) {
        void dialog.showMessageBox(win, {
          type: "warning", title: "已保留当前遭遇",
          message: "有动作尚未结算，或热存档未成功。已取消刷新。",
          detail: "请先处理待决动作，再按 F5。若仍无法刷新，请手动导出遭遇备份。",
        });
        return;
      }
      console.log(`[hot] ${saved ? "热存档已写入" : "未取到热存档"}，刷新渲染层`);
      win.webContents.reloadIgnoringCache();
    })
    .finally(() => {
      setTimeout(() => {
        reloadingWins.delete(win);
      }, 1500);
    });
}

/** 监听构建戳：dist 被重新构建（不管是项目目录还是绿色版目录）就热重载一次。 */
function watchBuildStamp(win) {
  let lastMtime = 0;
  try {
    lastMtime = statSync(BUILD_STAMP).mtimeMs;
  } catch {
    /* 首次构建前没有戳文件，等它出现 */
  }
  let timer = null;
  const onChange = () => {
    let mtime = 0;
    try {
      mtime = statSync(BUILD_STAMP).mtimeMs;
    } catch {
      return; // 构建中途 dist 被清空，戳文件暂时不存在
    }
    if (!mtime || mtime === lastMtime) return;
    lastMtime = mtime;
    clearTimeout(timer);
    // 构建刚写完可能还有后续文件落盘，稍等一下再刷新
    timer = setTimeout(() => reloadRenderer(win), 500);
  };
  watchFile(BUILD_STAMP, { interval: 700 }, onChange);
  return () => {
    clearTimeout(timer);
    unwatchFile(BUILD_STAMP, onChange);
  };
}

/** 所有窗口共用：站外链接走系统浏览器、F5 热重载、开发态 F12。 */
function hardenWindow(win) {
  // 站外链接（例如车卡器地址、规则资料）交给系统浏览器，不在应用内打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  // 站内允许：app:// 自身，以及联调模式的 Vite dev server
  const internalPrefixes = [`${APP_ORIGIN}/`];
  if (DEV_URL) internalPrefixes.push(DEV_URL);
  win.webContents.on("will-navigate", (event, url) => {
    if (!internalPrefixes.some((prefix) => url.startsWith(prefix))) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  // F5：手动热重载（先热存档再刷新），联调模式下也走同一入口
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F5") {
      event.preventDefault();
      reloadRenderer(win);
      return;
    }
    // 开发时（npm run desktop / desktop:dev）保留 F12 开发者工具；打包后不暴露
    if (IS_DEV_RUN && input.key === "F12") {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1200,
    minHeight: 780,
    backgroundColor: "#faf9fd",
    title: PRODUCT_NAME,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_FILE,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once("ready-to-show", () => win.show());
  hardenWindow(win);
  mainWin = win;
  const layout=readPanelState();
  if(layout.mainBounds){
    const bounds=initialPanelBounds("mainBounds");
    const area=screen.getDisplayMatching(bounds).workArea;
    bounds.x=Math.max(area.x,Math.min(bounds.x,area.x+area.width-bounds.width));
    bounds.y=Math.max(area.y,Math.min(bounds.y,area.y+area.height-bounds.height));
    win.setBounds(bounds);
    if(layout.maximized)win.maximize();
  }
  if(Array.isArray(layout.openPanels) && !process.argv.some(a=>a.startsWith("--restore-panels="))){
    for(const id of PANEL_IDS)if(layout.openPanels.includes(id))openPanel(id);
  }
  // 切回主窗口时带回被其他应用遮住的面板，不抢键盘焦点，也不恢复主动最小化的面板。
  win.on("focus", () => {
    for (const panel of panelWins.values()) {
      if (!panel.isDestroyed() && !panel.isMinimized() && panel.isVisible()) {
        panel.moveTop();
      }
    }
  });
  win.on("close", () => {
    const state = readPanelState();
    state.openPanels = PANEL_IDS.filter(id=>panelWins.has(id));
    for(const id of state.openPanels){
      const panel=panelWins.get(id);
      if(!panel.isDestroyed())state[id]=panel.getNormalBounds();
    }
    state.mainBounds = win.getNormalBounds();
    state.maximized = win.isMaximized();
    try { writeFileSync(panelStatePath(), JSON.stringify(state,null,2),"utf8"); } catch {}
  });
  // 主窗口关掉 = 整个应用退出：面板窗口一并关掉，不留后台窗口
  win.on("closed", () => {
    if (mainWin === win) mainWin = null;
    closeAllPanels();
  });

  // 联调模式直接吃 Vite 的 HMR；绿色版/打包版监听构建戳
  if (DEV_URL) {
    void win.loadURL(DEV_URL);
  } else {
    watchBuildStamp(win);
    void win.loadURL(`${APP_ORIGIN}/index.html`);
  }
  return win;
}

// ---------- 面板独立窗口（跨显示器） ----------
// 主窗口是唯一的状态源：遭遇视图的四个悬浮面板（先攻栏 / 左栏 / 棋子栏 / 战斗数据）可以「拖出」
// 成独立 BrowserWindow，放到任意显示器上。主进程只做三件事：开窗、记住每个面板的位置尺寸、
// 在两个方向转发消息（主窗口 → 面板：状态快照；面板 → 主窗口：操作命令）。战斗逻辑不在这里。
const PANEL_TITLES = {
  initiative: "先攻轮",
  left: "桌面工具",
  turn: "回合栏",
  right: "棋子栏",
  roster: "战斗数据",
  // 怪物 / 角色详情已各自独立成窗，可分别拖到其它显示器
  monsterDetail: "怪物详情",
  characterDetail: "角色详情",
};
const PANEL_IDS = Object.keys(PANEL_TITLES);
/** 面板 id → 面板窗口 */
const panelWins = new Map();
const isPin = id => typeof id === "string" && /^pin:[A-Za-z0-9%_.!~*'()-]{1,512}$/.test(id);
const pins = () => [...panelWins.keys()].filter(isPin);
function syncPins() {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("ff:pins", pins());
}
/** 主窗口引用（命令要回传到这里） */
let mainWin = null;
let playerWin = null;
/** 最近一次推给面板窗口的状态快照：新开 / 刷新的面板窗口靠它立刻补上数据 */
let lastSnapshot = null;

function panelStatePath() {
  return path.join(app.getPath("userData"), "panels.json");
}

function readPanelState() {
  try {
    const parsed = JSON.parse(readFileSync(panelStatePath(), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** 记住面板窗口的位置尺寸（下次拖出时回到原位；显示器变了再夹回来） */
function savePanelBounds(id, win) {
  if (!win || win.isDestroyed()) return;
  const bounds = win.getBounds();
  const state = readPanelState();
  state[id] = { ...bounds, displayId: String(screen.getDisplayMatching(bounds).id) };
  try {
    writeFileSync(panelStatePath(), JSON.stringify(state, null, 2), "utf8");
  } catch {
    /* 写不进去只丢位置记忆，不影响使用 */
  }
}

/** 新窗口位置：优先沿用上次的位置尺寸，没有就贴着主窗口右侧，最后夹到最近的显示器里。 */
function initialPanelBounds(id, rect) {
  const saved = readPanelState()[id] ?? {};
  const width = Math.round(Number.isFinite(saved.width) ? saved.width : rect?.w || 360);
  const height = Math.round(Number.isFinite(saved.height) ? saved.height : rect?.h || 420);
  const base = mainWin && !mainWin.isDestroyed() ? mainWin.getBounds() : screen.getPrimaryDisplay().workArea;
  let x = Number.isFinite(saved.x) ? Math.round(saved.x) : base.x + Math.round(base.width * 0.6);
  let y = Number.isFinite(saved.y) ? Math.round(saved.y) : base.y + 96;
  // 上次那块显示器可能已经拔掉，按实际可用大小把整个窗口放回最近的屏幕。
  const area = screen.getDisplayMatching({ x, y, width, height }).workArea;
  const w = Math.min(area.width, Math.max(220, width));
  const h = Math.min(area.height, Math.max(120, height));
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - w)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - h)),
    width: w,
    height: h,
  };
}

/** 面板窗口地址：同一个 dist，只带一个 ?panel= 参数决定渲染哪一块（联调模式直接用 dev server）。 */
function panelUrl(id) {
  if (!DEV_URL) return `${APP_ORIGIN}/index.html?panel=${id}`;
  const url = new URL(DEV_URL);
  url.searchParams.set("panel", id);
  return url.toString();
}

/** 打开（或聚焦）一个面板窗口；返回是否成功。 */
function openPanel(id, rect) {
  const pinned = isPin(id);
  if (!PANEL_IDS.includes(id) && !pinned) return false;
  const exist = panelWins.get(id);
  if (exist && !exist.isDestroyed()) {
    if (exist.isMinimized()) exist.restore();
    exist.show();
    exist.focus();
    return true;
  }

  const win = new BrowserWindow({
    ...initialPanelBounds(id, pinned ? { w: 440, h: 680 } : rect),
    minWidth: 220,
    minHeight: 120,
    title: `${PRODUCT_NAME} · ${pinned ? "怪物详情" : PANEL_TITLES[id]}`,
    backgroundColor: "#faf9fd",
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_FILE,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  panelWins.set(id, win);
  if (pinned) syncPins();
  win.once("ready-to-show", () => win.show());
  hardenWindow(win);
  if (!DEV_URL) watchBuildStamp(win);
  // 面板窗口加载完就把最近一份快照补上（渲染层订阅好之后还会再主动要一次）
  win.webContents.on("did-finish-load", () => {
    if (!win.isDestroyed() && lastSnapshot) win.webContents.send("ff:snapshot", lastSnapshot);
  });

  // 拖动 / 缩放停下来以后再落盘，避免拖动过程中频繁写文件
  let saveTimer = null;
  const saveLater = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => savePanelBounds(id, win), 400);
  };
  win.on("moved", saveLater);
  win.on("resized", saveLater);
  win.on("close", () => savePanelBounds(id, win));
  // 关掉面板窗口 = 收回主窗口（渲染层据此把内嵌浮窗放回来）
  win.on("closed", () => {
    clearTimeout(saveTimer);
    panelWins.delete(id);
    if (pinned) return syncPins();
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("ff:panel-closed", id);
  });

  void win.loadURL(pinned ? panelUrl("right") + "&pin=" + id.slice(4) : panelUrl(id));
  return true;
}

function closePanel(id) {
  const win = panelWins.get(id);
  if (win && !win.isDestroyed()) win.close();
}

/** 从 IPC 发送方反查是哪个面板窗口 */
function panelIdOf(sender) {
  for (const [id, win] of panelWins) {
    if (!win.isDestroyed() && win.webContents === sender) return id;
  }
  return null;
}

/** 主窗口关掉时把面板窗口一并关掉，不留后台窗口 */
function closeAllPanels() {
  if (playerWin && !playerWin.isDestroyed()) playerWin.destroy();
  for (const win of panelWins.values()) {
    if (!win.isDestroyed()) win.destroy();
  }
  panelWins.clear();
}

function registerPanelIpc() {
  // 玩家窗不加入 DM 面板集合，不注入 preload，也不接收完整战斗快照。
  ipcMain.handle("ff:players", async (event, id) => {
    if (event.sender !== mainWin?.webContents || typeof id !== "string" || !/^[0-9-]{7,48}$/.test(id)) throw Error("无效的展示请求");
    const url = new URL(DEV_URL || APP_ORIGIN + "/index.html");
    url.searchParams.set("players", id);
    if (!playerWin || playerWin.isDestroyed()) {
      const win = new BrowserWindow({
        ...initialPanelBounds("players", {w:1040,h:560}),
        title:"战斗数据 · 玩家展示", autoHideMenuBar:true, show:false,
        webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}
      });
      playerWin = win;
      hardenWindow(win);
      win.on("close", () => savePanelBounds("players",win));
      win.on("closed", () => { if (playerWin === win) playerWin = null; });
    }
    const win = playerWin;
    if (win.webContents.getURL() !== url.href) await win.loadURL(url.href);
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
  });
  // 主窗口 → 主进程：拖出 / 收回 / 刷新后恢复「已拖出」状态
  ipcMain.handle("ff:panel-open", (_event, id, rect) => openPanel(id, rect));
  ipcMain.handle("ff:panel-list", () => [...panelWins.keys()].filter(id => !isPin(id)));
  ipcMain.handle("ff:pin", (_, cid) => typeof cid === "string" && openPanel("pin:" + encodeURIComponent(cid)));
  ipcMain.handle("ff:pinned", pins);
  ipcMain.on("ff:close-pins", event => {
    if (event.sender === mainWin?.webContents) pins().forEach(closePanel);
  });
  ipcMain.on("ff:panel-close", (_event, id) => closePanel(id));

  // 主窗口 → 全部面板窗口：状态快照（顺手留一份，新开/刷新的面板窗口可以补发）
  ipcMain.on("ff:snapshot", (_event, snapshot) => {
    lastSnapshot = snapshot;
    for (const win of panelWins.values()) {
      if (!win.isDestroyed()) win.webContents.send("ff:snapshot", snapshot);
    }
  });

  // 面板窗口刚挂载完订阅：把最近一份快照补给它，否则会停在「等待主窗口数据」
  ipcMain.on("ff:snapshot-request", (event) => {
    if (lastSnapshot) event.sender.send("ff:snapshot", lastSnapshot);
  });

  // 面板窗口 → 主窗口：用户操作
  ipcMain.on("ff:command", (_event, command) => {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("ff:command", command);
  });

  ipcMain.on("ff:roster-opacity", (event, value) => {
    if (panelIdOf(event.sender) !== "roster" || !Number.isFinite(value)) return;
    BrowserWindow.fromWebContents(event.sender)?.setOpacity(Math.max(0.2, Math.min(1, value / 100)));
  });
  ipcMain.on("ff:roster-minimize", (event) => {
    if (panelIdOf(event.sender) === "roster") BrowserWindow.fromWebContents(event.sender)?.minimize();
  });

  // 面板窗口自己要求收回（面板里的「收回主窗口」按钮）
  ipcMain.on("ff:panel-dock", (event) => {
    const id = panelIdOf(event.sender);
    if (id) closePanel(id);
  });
}

// 根目录启动脚本指定联调；直接运行绿色版不依赖工程或 Node。
function startWorkspaceUpdates() {
  const watcher = path.resolve(ROOT, "../../../../..", "scripts/live-desktop.cjs");
  const report = error => {
    if (!mainWin || mainWin.isDestroyed()) return;
    void dialog.showMessageBox(mainWin, {
      type: "warning", title: "自动更新失败", message: "已保留当前窗口，请检查工程和 Node 环境。",
      detail: String(error.message).slice(0, 600),
    });
  };
  async function apply(restart, install, retry) {
    const win = mainWin;
    if (!win || win.isDestroyed()) return;
    const saved = await win.webContents.executeJavaScript(HOT_SAVE_SCRIPT, true);
    if (win.isDestroyed()) return;
    if (!saved) {
      const { response } = await dialog.showMessageBox(win, {
        type: "warning", title: "更新已暂停", message: "动作尚未结算或热存档失败，当前遭遇已保留。",
        detail: "选择稍后重试可在 15 秒后再次尝试。也可以等到下次修改或启动时更新。",
        buttons: ["稍后重试", "暂不更新"], cancelId: 1,
      });
      if (response === 0) setTimeout(retry, 15000);
      return;
    }
    install();
    if (restart) {
      const panels = [...panelWins.keys()].join(",");
      app.relaunch({ args: [...(IS_DEV_RUN ? [ROOT] : []), "--fightflow-watch", "--restore-panels=" + panels] });
      app.quit();
    } else {
      win.webContents.reloadIgnoringCache();
      for (const panel of panelWins.values()) {
        if (!panel.isDestroyed()) panel.webContents.reloadIgnoringCache();
      }
    }
  }
  try {
    const restore = process.argv.find(arg => arg.startsWith("--restore-panels="));
    if (restore) for (const id of restore.split("=")[1].split(",")) openPanel(id);
    const stop = require(watcher)({ target: ROOT, apply, report });
    app.once("before-quit", stop);
  } catch (error) {
    report(error);
  }
}

function configureDownloads() {
  session.defaultSession.on("will-download", (_event, item) => {
    item.setSaveDialogOptions({
      title: "保存导出文件",
      defaultPath: path.join(app.getPath("downloads"), item.getFilename()),
    });
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    // 只聚焦主窗口：面板窗口可能是用户故意丢在副屏上的，不要抢过来
    const win = mainWin && !mainWin.isDestroyed() ? mainWin : BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    protocol.handle(APP_SCHEME, serve);
    Menu.setApplicationMenu(null);
    configureDownloads();
    registerPanelIpc();
    createWindow();
    if (process.argv.includes("--fightflow-watch")) startWorkspaceUpdates();
    app.on("activate", () => {
      if (!mainWin || mainWin.isDestroyed()) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
