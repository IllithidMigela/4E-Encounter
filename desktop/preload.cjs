// 桌面版渲染层桥（preload）。
//
// 主窗口是唯一的状态源，四个悬浮面板可以「拖出」成独立窗口放到其它显示器上。
// 独立窗口只是视图：主窗口把状态快照推下去，面板窗口把用户操作当成命令发回来，
// 战斗逻辑仍然全部留在主窗口里执行。这里只暴露这一点点能力，不碰 Node。
//
// sandbox + contextIsolation 下可用：contextBridge / ipcRenderer。
const { contextBridge, ipcRenderer } = require("electron");

/** 订阅主进程推送，返回取消订阅函数（React effect 清理用） */
function subscribe(channel, cb) {
  const listener = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("fightflow", {
  // ---- 主窗口用：把悬浮面板拖出成独立窗口 / 收回 ----
  pinMonster: cid => ipcRenderer.invoke("ff:pin", cid),
  onPins: cb => subscribe("ff:pins", cb),
  pinned: () => ipcRenderer.invoke("ff:pinned"),
  closePins: () => ipcRenderer.send("ff:close-pins"),
  openPlayers: id => ipcRenderer.invoke("ff:players", id),
  openPanel: (id, rect) => ipcRenderer.invoke("ff:panel-open", id, rect),
  closePanel: (id) => ipcRenderer.send("ff:panel-close", id),
  /** 当前已经开着的面板窗口（渲染层刷新后据此恢复「已拖出」状态） */
  openPanels: () => ipcRenderer.invoke("ff:panel-list"),
  onPanelClosed: (cb) => subscribe("ff:panel-closed", cb),

  // ---- 主窗口 → 面板窗口：状态快照 ----
  publishSnapshot: (snapshot) => ipcRenderer.send("ff:snapshot", snapshot),
  onSnapshot: (cb) => subscribe("ff:snapshot", cb),
  /** 面板窗口挂载完监听后主动要一次最新快照（新窗口/刷新会错过之前推的那一份） */
  requestSnapshot: () => ipcRenderer.send("ff:snapshot-request"),

  // ---- 面板窗口 → 主窗口：用户操作 ----
  sendCommand: (command) => ipcRenderer.send("ff:command", command),
  onCommand: (cb) => subscribe("ff:command", cb),

  // ---- 面板窗口用：收回主窗口（关掉本窗口，主窗口恢复内嵌浮窗） ----
  setRosterOpacity: (value) => ipcRenderer.send("ff:roster-opacity", value),
  minimizeRoster: () => ipcRenderer.send("ff:roster-minimize"),
  dockSelf: () => ipcRenderer.send("ff:panel-dock"),
});
