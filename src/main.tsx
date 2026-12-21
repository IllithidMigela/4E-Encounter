import { PlayerDisplay } from "./battle/PlayerDisplay";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import FlowLab from "./flow/FlowLab";
import PanelWindow from "./battle/PanelWindow";
import { panelKindFromLocation } from "./battle/panelBridge";
import "./styles.css";
import { installDiagLog } from "./diagLog";
import { initRipple } from "./4ebuild/lib/ripple";
import { initOverlayLock } from "./4ebuild/lib/overlayLock";

// 应用启动即安装程序日志收集（console / 全局错误），供「导出程序日志」使用
installDiagLog();

// 车卡器交互增强（全局事件委托，弹层渲染在 document.body 下必须全局安装）：
// - initRipple：MD3 水波纹；宿主按钮命中的 ink 节点由 styles.css 的兜底规则
//   （0s 动画立即触发 animationend）自移除，无可见副作用
// - initOverlayLock：自定义弹层打开期间锁定页面滚动（md-dialog 走浏览器原生模态）
initRipple();
initOverlayLock();

// /#flowlab 进入独立的工作流实验页；默认仍是旧战斗页，旧逻辑不受影响
const isFlowLab = window.location.hash.startsWith("#flowlab");

// 桌面版把悬浮面板拖出成独立窗口时，同一个 dist 会带 ?panel=<id> 打开：
// 这些窗口只渲染那一块面板，数据由主窗口推送（见 battle/panelBridge.ts）。
const playerId = new URLSearchParams(location.search).get("players");
const panelKind = panelKindFromLocation();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {playerId ? <PlayerDisplay id={playerId} /> : panelKind ? <PanelWindow kind={panelKind} /> : isFlowLab ? <FlowLab /> : <App />}
  </StrictMode>,
);
