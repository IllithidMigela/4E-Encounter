// 左侧导航栏（76px）：七视图切换
import type { AppView } from "../types";

const NAV: { view: AppView; icon: string; label: string }[] = [
  { view: "battle", icon: "map", label: "遭遇" },
  { view: "monsters", icon: "skull", label: "怪物" },
  { view: "characters", icon: "person", label: "角色卡" },
  { view: "carbuild", icon: "edit_note", label: "车卡" },
  { view: "homebrew", icon: "inventory_2", label: "私设" },
  { view: "builder", icon: "extension", label: "怪物构建" },
  { view: "rules", icon: "menu_book", label: "万律" },
  { view: "settings", icon: "settings", label: "设置" },
  { view: "export", icon: "ios_share", label: "导出" },
];

interface Props {
  modeButton?: React.ReactNode;
  view: AppView;
  onView: (v: AppView) => void;
  /** 调试指令窗口是否已展开（高亮入口用） */
  debugOpen?: boolean;
  /** 点击调试入口切换展开/收起 */
  onToggleDebug?: () => void;
  /** 是否显示调试入口（仅战斗进行阶段可用） */
  showDebug?: boolean;
}

export default function NavRail({ modeButton, view, onView, debugOpen, onToggleDebug, showDebug }: Props) {
  // 遭遇流 / 演算：只在遭遇视图打开时出现，固定在导航栏最底部，层级与其它视图相同
  const encounterOpen = view === "battle" || view === "flow" || view === "analyze";
  return (
    <nav className="es-nav">
      {NAV.map(({ view: v, icon, label }) => (
        <button key={v} className={"es-nav-item" + (view === v ? " on" : "")} onClick={() => onView(v)}>
          <span className="material-symbols-outlined">{icon}</span>
          <span className="es-nav-label">{label}</span>
        </button>
      ))}
      <div className="es-nav-bottom">
          {modeButton}
          {encounterOpen && showDebug && (
            <button
              className={"es-nav-item" + (debugOpen ? " on" : "")}
              onClick={onToggleDebug}
              title="调试指令窗口（B5）：快速布置验收场景"
            >
              <span className="material-symbols-outlined">terminal</span>
              <span className="es-nav-label">调试</span>
            </button>
          )}
          {encounterOpen && <button
            className={"es-nav-item" + (view === "flow" ? " on" : "")}
            onClick={() => onView("flow")}
            title="查看整场遭遇的时间线"
          >
            <span className="material-symbols-outlined">timeline</span>
            <span className="es-nav-label">遭遇流</span>
          </button>}
          {encounterOpen && <button
            className={"es-nav-item" + (view === "analyze" ? " on" : "")}
            onClick={() => onView("analyze")}
            title="演算：分组统计玩家与怪物的命中概率、伤害期望与能力"
          >
            <span className="material-symbols-outlined">calculate</span>
            <span className="es-nav-label">演算</span>
          </button>}
      </div>
    </nav>
  );
}
