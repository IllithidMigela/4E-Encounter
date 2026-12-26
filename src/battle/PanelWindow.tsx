import { PlayerControls } from "./PlayerDisplay";
import {undoKey} from "./undoKey";
// 面板独立窗口：与主窗口加载同一份 dist，只渲染被拖出的那一块面板。
//
// 数据全部来自主窗口推送的快照（PanelSnapshot），组件只负责显示；
// 用户的每个操作都通过命令（PanelCommand）回传主窗口，由主窗口原有的处理函数执行。
// 因此这里没有战斗逻辑、没有存档写入，关掉窗口就等于把面板收回主窗口。
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Combatant } from "../types";
import InitiativeBar from "./InitiativeBar";
import SetupPanel from "./SetupPanel";
import TurnPanel from "./TurnPanel";
import TokenSidePanel from "./TokenSidePanel";
import RosterCopyButtons from "./RosterCopyButtons";
import RosterPanel from "./RosterPanel";
import { getPanelBridge, type PanelCommand, type PanelKind, type PanelSnapshot } from "./panelBridge";
import type { PlayerView } from "./playerRoster";

interface Props {
  kind: PanelKind;
}

/** 怪物 / 角色详情面板：动作全部按「本面板展示的棋子」定位，不受主窗口当前选中影响 */
export default function PanelWindow({ kind }: Props) {
  const [snap, setSnap] = useState<PanelSnapshot | null>(null);

  useEffect(() => {
    const bridge = getPanelBridge();
    if (!bridge) return;
    const off = bridge.onSnapshot(setSnap);
    // 窗口刚开/刚刷新时，主窗口那一份快照可能已经推过了，这里主动要一次
    bridge.requestSnapshot();
    return off;
  }, []);

  const send = useCallback((command: PanelCommand) => {
    getPanelBridge()?.sendCommand(command);
  }, []);

  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(undoKey(e)){e.preventDefault();send({type:"undoUnit",unitId:-1})}};
    window.addEventListener("keydown",key);
    return ()=>window.removeEventListener("keydown",key);
  },[send]);
  const onFieldCount = useMemo(() => new Map(Object.entries(snap?.onFieldCount ?? {})), [snap?.onFieldCount]);

  if (!snap || snap.stage !== "run") {
    return (
      <div className="es-panelwin es-panelwin--wait">
        <span className="material-symbols-outlined">hourglass_top</span>
        <p>等待主窗口的遭遇数据…</p>
        <button className="md-btn" onClick={() => getPanelBridge()?.dockSelf()}>
          收回主窗口
        </button>
      </div>
    );
  }

  /** 详情面板（怪物 / 角色）：所有动作都发 cid，主窗口按 cid 落在同一只棋子上 */
  const detailPane = (c: Combatant | null, emptyText: string) => (
    <TokenSidePanel round={snap.round} combatants={snap.combatants}
      c={c}
      sceneTool={c ? null : snap.sceneTool}
      emptyText={emptyText}
      onPatch={(patch) => c && send({ type: "patchCid", cid: c.cid, patch })}
      onPatchCid={(cid, patch, groupValues) => send({ type: "patchCid", cid, patch, groupValues })}
      onApplyDamage={(n) => c && send({ type: "damageTo", cid: c.cid, n })}
      onApplyHeal={(n) => c && send({ type: "healTo", cid: c.cid, n })}
      onUseSurge={() => c && send({ type: "useSurge", cid: c.cid })}
      onRemove={() => c && send({ type: "remove", cid: c.cid })}
      onSetAttacks={(attacks) => c && send({ type: "setAttacks", cid: c.cid, attacks })}
      onHoverAttack={(cid, attack) => send({type:"hoverAttack",cid,attack})}
      onSelectAttack={(cid, attack) => send({ type: "selectAttack", cid, attack })}
      onOpenCharacter={(cc) => send({ type: "openCharacter", c: cc })}
      onOpenRules={(keyword) => send({ type: "openRules", keyword })}
    />
  );

  /** 布置面板：左栏 / 棋子栏两个窗口共用，只是标签集合与当前标签不同（详情已拆成独立窗口） */
  const setupPanel = (surface: "left" | "right") => {
    const isLeft = surface === "left";
    return (
      <SetupPanel
        tabs={isLeft ? snap.leftSetupTabs : snap.rightSetupTabs}
        activeTab={isLeft ? snap.leftSetupTab : snap.sideTab}
        onActiveTab={(key) => send({ type: "selectTab", surface, key })}
        sceneTool={snap.sceneTool}
        onSetSceneTool={(tool) => send({ type: "setSceneTool", tool })}
        mapCols={snap.mapCols}
        mapRows={snap.mapRows}
        onSetMapSize={(cols, rows) => send({ type: "setMapSize", cols, rows })}
        mapColor={snap.mapColor}
        onSetMapColor={(color) => send({ type: "setMapColor", color })}
        colorHistory={snap.colorHistory}
        colors={snap.colors} colorNotes={snap.colorNotes}
        onColorNote={(color, text) => send({ type: "setColorNote", color, text })}
        currentTerrain={snap.currentTerrain}
        terrainOpacity={snap.terrainOpacity}
        onSetTerrainOpacity={(v) => send({ type: "setTerrainOpacity", v })}
        monsters={snap.monsters}
        teams={snap.teams}
        combatants={snap.combatants}
        onAdd={(stats, color, team) => send({ type: "addCombatant", stats, color, team })}
        onFieldCount={onFieldCount}
        onSaveTeams={(teams) => send({ type: "saveTeams", teams })}
        onAssignTeam={(cids, team) => send({ type: "assignTeam", cids, team })}
        parties={snap.parties}
        charPool={snap.charPool}
        // 车卡文件不能跨进程传 File：这里先读出文本，主窗口再还原成文件交给原导入流程
        onImportD4e={(files) => {
          void Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))).then((payload) =>
            send({ type: "importD4e", files: payload }),
          );
        }}
        onCreateParty={() => send({ type: "createParty" })}
        onRenameParty={(id, name) => send({ type: "renameParty", id, name })}
        onDeleteParty={(id) => send({ type: "deleteParty", id })}
        onAddPartyMember={(partyId, member) => send({ type: "addPartyMember", partyId, member })}
        onRemovePartyMember={(partyId, memberId) => send({ type: "removePartyMember", partyId, memberId })}
        onMemberColor={(partyId, memberId, color) => send({ type: "memberColor", partyId, memberId, color })}
        onPlacePartyMember={(partyId, stats, color) => send({ type: "placePartyMember", partyId, stats, color })}
        notify={(text, tone) => send({ type: "notify", text, tone })}
      />
    );
  };

  const pinned = new URLSearchParams(location.search).get("pin");
  if (pinned) {
    const monster = snap.combatants.find(c => c.cid === pinned && c.kind === "monster");
    return <div className="es-panelwin es-panelwin--right">
      <div className="es-panelwin-body es-pinned-monster">
        {monster ? detailPane(monster, "") : <p>这只怪物已离开遭遇。</p>}
      </div>
    </div>;
  }

  if (kind === "initiative") {
    return (
      <div className="es-panelwin es-panelwin--initiative">
        <div className="es-panelwin-body">
          <InitiativeBar
            turnOrder={snap.turnOrder}
            turnIndex={snap.turnIndex}
            round={snap.round}
            combatants={snap.combatants}
            canRoll={snap.combatants.filter((c) => c.pos).length >= 2}
            onRollInitiative={() => send({ type: "rollInitiative" })}
            onManualInitiative={() => send({ type: "manualInitiative" })}
            onSurprise={() => send({ type: "surprise" })}
            onSelectCombatant={(cid) => send({ type: "select", cid })}
            onEndTurn={() => send({ type: "endTurn" })}
            autoActionBudget={snap.autoActionBudget}
            onDeathSave={() => send({ type: "deathSave" })}
            onToggleSlot={(cid,slot)=>send({type:"toggleSlot",cid,slot})}
            onSpendActionPoint={() => send({ type: "spendActionPoint" })}
          />
        </div>
        <div className="es-float-hint">{snap.hint}</div>
      </div>
    );
  }

  if (kind === "left" || kind === "turn") {
    return (
      <div className="es-panelwin es-panelwin--left">
        <div className="es-left-body">
          {kind === "turn" ? (
            <TurnPanel
              round={snap.round}
              turnOrder={snap.turnOrder}
              turnIndex={snap.turnIndex}
              combatants={snap.combatants}
              log={snap.log}
              onUndoUnit={(unitId) => send({ type: "undoUnit", unitId })}
              onUndoTurn={(cid, round) => send({ type: "undoTurn", cid, round })}
              onExportLog={(kind) => send({ type: "exportLog", kind })}
              onEditLog={(id, text) => send({ type: "editLog", id, text })}
            />
          ) : (
            setupPanel("left")
          )}
        </div>
      </div>
    );
  }

  if (kind === "right") {
    return (
      <div className="es-panelwin es-panelwin--right">
        <div className="es-panelwin-body">{setupPanel("right")}</div>
      </div>
    );
  }

  /** 怪物 / 角色详情各自一个独立窗口：不与布置面板共用标签，也不互相覆盖 */
  if (kind === "monsterDetail" || kind === "characterDetail") {
    return (
      <div className="es-panelwin es-panelwin--detail">
        <div className="es-panelwin-body es-panelwin-body--detail">
          {kind === "monsterDetail"
            ? detailPane(snap.monsterToken, "点击地图上的怪物查看详情与操作")
            : detailPane(snap.characterToken, "点击地图上的角色查看详情与操作")}
        </div>
      </div>
    );
  }

  return <RosterWindow snap={snap} send={send} />;
}

/** 战斗数据独立窗口：DM 拖出的面板窗口与玩家展示窗口共用这一个组件。
 *  players 存在时只渲染公开文字（RosterPanel 的只读投影），隐藏所有会改动遭遇的按钮。 */
export function RosterWindow({ snap, send, players }: { snap: Pick<PanelSnapshot, "round"|"combatants"|"turnOrder"|"turnIndex"|"playerChoice">; send: (c: PanelCommand) => void; players?: PlayerView }) {
  const [compact, setCompact] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [opacity, setOpacity] = useState(100);
  const cmd = players ? () => {} : send;
  return (
    <div className={"es-panelwin es-panelwin--roster es-float-win--roster" + (compact ? " is-compact" : "") + (players ? " es-panelwin--players" : "")}
      style={players ? { opacity: opacity / 100 } : undefined}>
      <header className="es-float-head">
        <span className="material-symbols-outlined es-float-icon">table_chart</span>
        <span className="es-float-title">战斗数据</span>
        {snap.round != null && <span className="es-float-round">第 {players ? players.round : snap.round} 轮</span>}
        <input type="range" className="es-panel-opacity" min={20} max={100} value={opacity}
          aria-label="战斗数据窗口不透明度" title={"窗口不透明度 " + opacity + "%"}
          onChange={e => {
            setOpacity(e.currentTarget.valueAsNumber);
            if (!players) getPanelBridge()?.setRosterOpacity?.(e.currentTarget.valueAsNumber);
          }} />
        <button className="es-float-btn" aria-pressed={compact} title={compact ? "恢复完整视图" : "精简视图"}
          onClick={() => setCompact(value => !value)}>
          <span className="material-symbols-outlined">{compact ? "open_in_full" : "close_fullscreen"}</span>
        </button>
        {!players && <PlayerControls list={snap.combatants} choice={snap.playerChoice} present={choice=>send({type:"present", choice})} />}
        <RosterCopyButtons />
        {!players && <>
          <button className="es-float-btn" title="收回主窗口" onClick={() => getPanelBridge()?.dockSelf()}>
            <span className="material-symbols-outlined">open_in_browser</span>
          </button>
          <button className="es-float-btn" title="最小化" onClick={() => getPanelBridge()?.minimizeRoster?.()}>
            <span className="material-symbols-outlined">remove</span>
          </button>
          <button className="es-float-btn" title="关闭独立窗口" onClick={() => window.close()}>
            <span className="material-symbols-outlined">close</span>
          </button>
        </>}
      </header>
      <RosterPanel
        player={players}
        combatants={snap.combatants}
        turnOrder={snap.turnOrder}
        turnIndex={snap.turnIndex}
        onSelect={(cid) => cmd({ type: "select", cid })}
        onApplyDamageTo={(cid, n) => cmd({ type: "damageTo", cid, n })}
        onApplyHealTo={(cid, n) => cmd({ type: "healTo", cid, n })}
        onToggleCondition={(cid, k) => cmd({ type: "toggleCondition", cid, k })}
        onPatchCid={(cid, patch) => cmd({ type: "patchCid", cid, patch })}
        onSetInitiative={(cid, total) => cmd({ type: "setInitiative", cid, total })}
        expanded={expanded}
        onToggleExpanded={() => setExpanded(value => !value)}
        onRemove={(cid) => cmd({ type: "remove", cid })}
      />
    </div>
  );
}
