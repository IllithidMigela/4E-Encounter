import type { TerrainKey } from "./terrainLegend";
// 布置桌面栏：场景 / 怪物 / 角色 互斥 tab（可按面板设置只保留部分 tab），并可追加怪物 / 角色详情 tab
import type { ReactNode } from "react";
import type { Combatant, CombatantStats, Party, PartyMember, TerrainTool } from "../types";
import type { LogEntry } from "../types";
import { SETUP_TABS, type MonsterTeam, type PanelKey, type SetupTabKey } from "../uiPrefs";
import ScenePane from "./ScenePane";
import MonsterPanel from "./MonsterPanel";
import CharacterPane from "./CharacterPane";

interface Props {
  /** 当前栏内显示的布置 tab */
  tabs: SetupTabKey[];
  /** 追加在本栏末尾的面板（如怪物 / 角色详情） */
  extraTabs?: { key: PanelKey; label: string; pane: ReactNode }[];
  /** 当前标签（受控） */
  activeTab: PanelKey;
  onActiveTab: (t: PanelKey) => void;
  sceneTool: TerrainTool;
  onSetSceneTool: (tool: TerrainTool) => void;
  mapCols: number;
  mapRows: number;
  onSetMapSize: (cols: number, rows: number) => void;
  colors: string[];
  colorNotes: Record<string, string>;
  onColorNote: (color: string, text: string) => void;
  mapColor: string;
  onSetMapColor: (c: string) => void;
  /** 历史涂色（最近 16 个，最新在前） */
  colorHistory: string[];
  /** 地形工具在地图上的显示不透明度（0~1） */
  currentTerrain: TerrainKey[];
  terrainOpacity: number;
  onSetTerrainOpacity: (v: number) => void;
  monsters: CombatantStats[];
  teams: MonsterTeam[];
  /** 场上棋子（怪物编队识别与描边色同步用） */
  combatants: Combatant[];
  onAdd: (stats: CombatantStats, color?: string, team?: string) => void;
  onFieldCount: Map<string, number>;
  onSaveTeams: (teams: MonsterTeam[]) => void;
  onAssignTeam: (cids: string[], team: string) => void;
  parties: Party[];
  charPool: CombatantStats[];
  onImportD4e: (files: File[]) => void;
  onCreateParty: () => void;
  onRenameParty: (id: string, name: string) => void;
  onDeleteParty: (id: string) => void;
  onAddPartyMember: (partyId: string, member: PartyMember) => void;
  onRemovePartyMember: (partyId: string, memberId: string) => void;
  onMemberColor: (partyId: string, memberId: string, color: string | undefined) => void;
  onPlacePartyMember: (partyId: string, stats: CombatantStats, color?: string) => void;
  notify: (text: string, tone?: LogEntry["tone"]) => void;
}

export default function SetupPanel(props: Props) {
  const tabs = SETUP_TABS.filter((t) => props.tabs.includes(t.key));
  const extraTabs = props.extraTabs ?? [];
  const active = props.activeTab;

  const switchTab = (k: PanelKey) => {
    // 切离「场景」tab 时退出绘制模式，避免画笔在怪物/角色栏残留
    if (active === "scene" && k !== "scene") props.onSetSceneTool(null);
    props.onActiveTab(k);
  };

  if (tabs.length === 0 && extraTabs.length === 0) {
    return <div className="es-side-empty">本侧暂无面板，可在「设置 · 面板设置」中调整。</div>;
  }

  const activeExtra = extraTabs.find((e) => e.key === active);

  return (
    <div className="es-setup">
      <div className="es-setup-tabs">
        {tabs.map((t) => (
          <button
            key={t.key}
            className={"es-setup-tab" + (active === t.key ? " on" : "")}
            onClick={() => switchTab(t.key)}
          >
            {t.label}
          </button>
        ))}
        {extraTabs.map((e) => (
          <button
            key={e.key}
            className={"es-setup-tab" + (active === e.key ? " on" : "")}
            onClick={() => switchTab(e.key)}
          >
            {e.label}
          </button>
        ))}
      </div>
      <div className={"es-setup-body" + (activeExtra ? " es-setup-body--flush" : "")}>
        {active === "scene" && (
          <ScenePane
            sceneTool={props.sceneTool}
            onSetSceneTool={props.onSetSceneTool}
            mapCols={props.mapCols}
            mapRows={props.mapRows}
            onSetMapSize={props.onSetMapSize}
            mapColor={props.mapColor}
            onSetMapColor={props.onSetMapColor}
            colorHistory={props.colorHistory}
            colors={props.colors} colorNotes={props.colorNotes} onColorNote={props.onColorNote}
            currentTerrain={props.currentTerrain}
            terrainOpacity={props.terrainOpacity}
            onSetTerrainOpacity={props.onSetTerrainOpacity}
          />
        )}
        {active === "monster" && (
          <MonsterPanel
            monsters={props.monsters}
            teams={props.teams}
            combatants={props.combatants}
            onAdd={props.onAdd}
            onFieldCount={props.onFieldCount}
            onSaveTeams={props.onSaveTeams}
            onAssignTeam={props.onAssignTeam}
            notify={props.notify}
          />
        )}
        {active === "character" && (
          <CharacterPane
            parties={props.parties}
            monsters={props.monsters}
            charPool={props.charPool}
            onFieldCount={props.onFieldCount}
            onImportD4e={props.onImportD4e}
            onCreateParty={props.onCreateParty}
            onRenameParty={props.onRenameParty}
            onDeleteParty={props.onDeleteParty}
            onAddPartyMember={props.onAddPartyMember}
            onRemovePartyMember={props.onRemovePartyMember}
            onMemberColor={props.onMemberColor}
            onPlacePartyMember={props.onPlacePartyMember}
            notify={props.notify}
          />
        )}
        {activeExtra?.pane}
      </div>
    </div>
  );
}