// 顶层框架：顶部操作栏 + 左导航 + 内容区（children 为当前视图，需自带 flex:1 或占满）
import type { ReactNode } from "react";
import type { AppView } from "../types";
import NavRail from "./NavRail";
import TopBar from "./TopBar";

interface Props {
  modeButton?: ReactNode;
  view: AppView;
  onView: (v: AppView) => void;
  /** 随视图切换的顶部操作按钮（battle 视图为地图尺寸+三栏开关等） */
  topActions?: ReactNode;
  /** 顶栏与下方三栏对齐（battle 运行阶段传入：leftW/rightW） */
  topAlign?: { leftW: number; rightW: number };
  /** 顶栏最右端元素（battle 运行阶段为「结束遭遇」按钮） */
  topEnd?: ReactNode;
  /** 调试指令窗口是否已展开（左栏入口高亮用） */
  debugOpen?: boolean;
  /** 点击左栏调试入口切换展开/收起 */
  onToggleDebug?: () => void;
  /** 是否显示左栏调试入口（仅战斗进行阶段） */
  showDebug?: boolean;
  children: ReactNode;
}

export default function AppShell({ modeButton, view, onView, topActions, topAlign, topEnd, debugOpen, onToggleDebug, showDebug, children }: Props) {
  return (
    <div className="app">
      <TopBar actions={topActions} align={topAlign} end={topEnd} />
      <div className="es-shell">
        <NavRail modeButton={modeButton} view={view} onView={onView} debugOpen={debugOpen} onToggleDebug={onToggleDebug} showDebug={showDebug} />
        {children}
      </div>
    </div>
  );
}
