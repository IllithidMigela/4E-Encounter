import { useRef, type ReactNode } from "react";
import type { CombatantStats, Party, PartyMember } from "../types";
import type { LogEntry } from "../types";
import CharacterPane from "../battle/CharacterPane";
interface Props {
  parties: Party[];
  monsters: CombatantStats[];
  charPool: CombatantStats[];
  onImportD4e: (files: File[]) => void;
  onCreateParty: () => void;
  onRenameParty: (id: string, name: string) => void;
  onDeleteParty: (id: string) => void;
  onAddPartyMember: (partyId: string, member: PartyMember) => void;
  onRemovePartyMember: (partyId: string, memberId: string) => void;
  onMemberColor: (partyId: string, memberId: string, color: string | undefined) => void;
  onPlacePartyMember: (partyId: string, stats: CombatantStats, color?: string) => void;
  /** 「改卡」：把角色的原始车卡数据带入车卡视图编辑 */
  onEditChar: (rawChar: Record<string, unknown>) => void;
  /** 「删除」：按角色名从角色池移除该卡（已放入遭遇的棋子不受影响） */
  onDeleteChar: (name: string) => void;
  /** 卡片右下角「玩家名」输入：按角色名写回玩家本人名字 */
  onSetPlayerName: (name: string, playerName: string) => void;
  children: ReactNode;
  activeId: string;
  notify: (text: string, tone?: LogEntry["tone"]) => void;
}

export default function CharactersView(props: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const poolCount = props.charPool.length;

  return (
    <div className="es-view chars">
      <header className="es-view-head">
        <h2>角色卡</h2>
        <span className="es-view-sub">管理队伍与编辑角色（{poolCount} 张已导入）</span>
      </header>

      <div className="es-chars-cols">
        {/* 左栏：导入 + 队伍管理（布置桌面栏的角色面板）+ 角色池列表（点选 → 右栏编辑） */}
        <aside className="es-chars-left">
          <div className="es-chars-import">
            <button className="md-btn primary" onClick={() => fileRef.current?.click()} title="导入车卡器导出的 .d4e.json 角色卡（可多选）">
              <span className="material-symbols-outlined">upload_file</span> 导入角色卡 .d4e.json
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                const files = e.target.files;
                if (files) props.onImportD4e(Array.from(files));
                e.target.value = "";
              }}
            />
          </div>
          <CharacterPane
            parties={props.parties}
            monsters={props.monsters}
            charPool={props.charPool}
            onImportD4e={props.onImportD4e}
            onCreateParty={props.onCreateParty}
            onRenameParty={props.onRenameParty}
            onDeleteParty={props.onDeleteParty}
            onAddPartyMember={props.onAddPartyMember}
            onRemovePartyMember={props.onRemovePartyMember}
            onMemberColor={props.onMemberColor}
            onViewCard={stats => {
              const raw = props.charPool.find(card => card.id && card.id === stats.id)?.rawChar ?? stats.rawChar ?? props.charPool.find(card => card.name === stats.name)?.rawChar;
              if (raw) props.onEditChar(raw);
              else window.alert("该成员缺少原始角色卡，请先导入 .d4e.json。");
            }}
            onPlacePartyMember={props.onPlacePartyMember}
            notify={props.notify}
          />

          <div className="es-chars-pool">
            <div className="es-chars-pool-head">角色池（{poolCount}）</div>
            {poolCount === 0 ? (
              <div className="es-library-empty">尚未导入角色卡。点击上方「导入角色卡 .d4e.json」选择车卡器导出的文件（可一次多选）。</div>
            ) : (
              props.charPool.map((s, i) => (
                <div
                  key={i + "-" + s.name}
                  className={"es-char-mini" + (props.activeId === (s.id ?? s.name) ? " on" : "")}
                  onClick={() => s.rawChar && props.onEditChar(s.rawChar)}
                  title="点击在右侧编辑该角色"
                >
                  <button
                    className="es-char-mini-del"
                    title="从角色池删除此卡（已放入遭遇的棋子不会被移除）"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`确定从角色池删除「${s.name}」？已放入遭遇的棋子不会被移除。`)) props.onDeleteChar(s.name);
                    }}
                  >
                    ×
                  </button>
                  <span className="es-char-mini-name">{s.name}</span>
                  {s.char && <span className="es-char-mini-sub">{s.char.race ? s.char.race + " · " : ""}{s.char.className ?? ""}{s.level ? ` · ${s.level}级` : ""}</span>}
                  <div className="es-char-mini-foot">
                    {s.rawChar && (
                      <button
                        className="es-char-mini-edit"
                        title="在车卡视图中编辑此角色（修改会自动同步到角色池与存档）"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onEditChar(s.rawChar!);
                        }}
                      >
                        <span className="material-symbols-outlined">edit_note</span> 改卡
                      </button>
                    )}
                    <input
                      className="es-char-mini-player"
                      value={s.playerName ?? ""}
                      placeholder="玩家名"
                      title="填写这张卡归属的玩家本人名字"
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => props.onSetPlayerName(s.name, e.target.value)}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>

        <main className="es-chars-main">{props.children}</main>
      </div>
    </div>
  );
}
