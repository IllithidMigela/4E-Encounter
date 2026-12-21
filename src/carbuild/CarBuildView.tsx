import { parseD4eJson } from "../characterParse";
// 车卡视图：内嵌最新版车卡器（4E-NEXT 同步副本 src/4ebuild）的完整交互建卡/改卡界面。
// - 多卡管理与角色卡界面共用 App 的角色池；新建/编辑/重命名/删除/导入均直接写回角色池
// - 编辑/渲染模式、单/双栏布局切换（偏好存 kcc-layout，与独立车卡器一致）
// - 「改卡」种子：从角色池带入 rawChar，并激活对应卡
//
// 样式隔离：车卡器 UI 全部在 .es-4e 容器内（scripts/scope-sheet-css.mjs 生成的作用域 sheet.css）；
// portal 弹窗（.picker-overlay/.crop-overlay 渲染到 document.body）的样式由 scope 脚本保持全局。
import { useEffect, useMemo, useRef, useState } from "react";
import CharacterSheet from "../4ebuild/sheet/CharacterSheet";
import { defaultCharacter, migrateCharacter, type Character } from "../4ebuild/sheet/character";
import { loadActiveId, saveActiveId, uid, type SavedCard } from "../4ebuild/lib/storage";
import { TextButton } from "../4ebuild/components/md";
import SheetDialog from "../4ebuild/components/SheetDialog";
import type { CombatantStats } from "../types";
import ThemeScope from "./ThemeScope";
import { inflateRawForExport } from "../battle/portraitStore";
import "../4ebuild/sheet.css";
import "../4ebuild/sheet-extra.css";
import "../4ebuild/sheet-glance.css";

interface Props {
  onActive: (id: string) => void;
  /** 唯一角色数据源；角色卡界面与这里的存档列表都读取它 */
  charPool: CombatantStats[];
  /** 新建或保存角色卡（按稳定 id 更新） */
  onSaveCard: (id: string, char: Character, replacing?: boolean) => Promise<void>;
  /** 删除角色卡（已放入遭遇的棋子不受影响） */
  onDeleteCard: (name: string) => void;
  /** 改卡种子：角色池角色的原始数据（rawChar），消费后由 App 侧清空 */
  seed: Record<string, unknown> | null;
  onSeedConsumed: () => void;
}

function poolToCards(pool: CombatantStats[]): SavedCard[] {
  return pool.map((stats) => {
    const fallback = defaultCharacter();
    const char = stats.rawChar
      ? migrateCharacter(stats.rawChar as Partial<Character>)
      : { ...fallback, name: stats.name, level: stats.level ?? fallback.level };
    return {
      id: stats.id ?? stats.name,
      name: stats.name,
      char,
      updatedAt: stats.updatedAt ?? 0,
    };
  });
}

export default function CarBuildView(props: Props) {
  const [layout, setLayout] = useState<"single" | "double">(() =>
    localStorage.getItem("kcc-layout") !== "single" ? "double" : "single",
  );
  const [mode, setMode] = useState<"edit" | "render">("edit");
  const cards = useMemo(() => poolToCards(props.charPool), [props.charPool]);
  const [activeId, setActiveId] = useState<string>(() => {
    const saved = loadActiveId();
    return cards.find((card) => card.id === saved)?.id ?? cards[0]?.id ?? "";
  });
  const [char, setChar] = useState<Character>(() => {
    const saved = loadActiveId();
    const target = cards.find((card) => card.id === saved) ?? cards[0];
    return target?.char ?? defaultCharacter();
  });
  const replaceInput = useRef<HTMLInputElement>(null);
  const [revision, setRevision] = useState(0);
  const [cardOpen, setCardOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const charRef = useRef(char);
  charRef.current = char;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  // 首次使用且角色池为空时，直接创建一张共享角色卡。
  const autoCreatedRef = useRef(false);
  useEffect(() => {
    if (cards.length > 0 || autoCreatedRef.current) return;
    autoCreatedRef.current = true;
    newCard();
    // 仅在空池首次挂载时创建
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards.length]);

  // 当前卡被移除后，切换到剩余的第一张卡。
  useEffect(() => {
    if (cards.length === 0 || cards.some((card) => card.id === activeId)) return;
    const first = cards[0];
    setActiveId(first.id);
    saveActiveId(first.id);
    setChar(first.char);
  }, [cards, activeId]);

  useEffect(() => {
    props.onActive(activeId);
    if (activeId) saveActiveId(activeId);
  }, [activeId]);

  // ---------- 改卡种子消费 ----------
  useEffect(() => {
    if (!props.seed) return;
    const migrated = migrateCharacter(props.seed as Partial<Character>);
    const name = migrated.name || "未命名";
    const source = props.charPool.find(entry => entry.rawChar === props.seed);
    const existing = source
      ? cards.find(card => card.id === (source.id ?? source.name))
      : cards.find(card => card.name === name);
    if (existing && activeId === existing.id) { setMode("edit"); props.onSeedConsumed(); return; }
    const id = existing?.id ?? uid();
    if (activeId && activeId !== id) props.onSaveCard(activeId, char);
    if (!existing) props.onSaveCard(id, migrated);
    setActiveId(id);
    saveActiveId(id);
    setChar(migrated);
    setMode("edit");
    props.onSeedConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.seed]);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // 自动保存：编辑后直接写回角色池，角色卡界面与车卡存档即时保持一致。
  useEffect(() => {
    if (!activeId || !cardsRef.current.some((card) => card.id === activeId)) return;
    const timer = setTimeout(() => props.onSaveCard(activeId, char), 400);
    saveTimer.current = timer;
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [char, activeId]);

  // 卸载时冲刷最后 400ms 内的改动。
  useEffect(() => {
    return () => {
      if (activeIdRef.current && cardsRef.current.some((card) => card.id === activeIdRef.current)) {
        props.onSaveCard(activeIdRef.current, charRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleLayout() {
    setLayout((current) => {
      const next = current === "single" ? "double" : "single";
      localStorage.setItem("kcc-layout", next);
      return next;
    });
  }

  function switchCard(id: string) {
    const target = cards.find((card) => card.id === id);
    if (!target) return;
    if (activeId && activeId !== id) props.onSaveCard(activeId, char);
    setChar(target.char);
    setActiveId(id);
    saveActiveId(id);
    setCardOpen(false);
  }

  function newCard() {
    if (activeId && cards.some(card => card.id === activeId)) props.onSaveCard(activeId, char);
    const base = defaultCharacter();
    let number = cards.length + 1;
    while (cards.some(card => card.name === "角色 " + number)) number++;
    const card: SavedCard = {
      id: uid(),
      name: "角色 " + number,
      char: { ...base, name: "角色 " + number },
      updatedAt: Date.now(),
    };
    props.onSaveCard(card.id, card.char);
    setChar(card.char);
    setActiveId(card.id);
    saveActiveId(card.id);
    setCardOpen(false);
  }

  function deleteCard(id: string) {
    if (cards.length <= 1) return;
    const target = cards.find((card) => card.id === id);
    if (!target) return;
    const rest = cards.filter((card) => card.id !== id);
    if (activeId === id) {
      const next = rest[0];
      setChar(next.char);
      setActiveId(next.id);
      saveActiveId(next.id);
    }
    props.onDeleteCard(target.name);
    if (renamingId === id) setRenamingId(null);
  }

  function saveCardNow(id: string) {
    const target = cards.find((card) => card.id === id);
    if (!target) return;
    props.onSaveCard(id, id === activeId ? char : target.char);
  }

  function confirmRename() {
    const name = renameText.trim();
    const target = cards.find((card) => card.id === renamingId);
    if (target && name) {
      const renamed = { ...target.char, name };
      props.onSaveCard(target.id, renamed);
      if (target.id === activeId) setChar(renamed);
    }
    setRenamingId(null);
  }

  async function replaceCard(file: File) {
    const id = activeId;
    try {
      const result = parseD4eJson(await file.text(), true);
      if (!result.ok || !result.char) return window.alert(result.error ?? "角色卡无效。");
      if (activeIdRef.current !== id || !replaceInput.current) return;
      const next = result.char as unknown as Character;
      const current = charRef.current;
      if (cardsRef.current.some(card => card.id !== id && card.name === next.name)) {
        return window.alert("角色池中已有另一张同名角色卡，请先修改名称。");
      }
      if (!window.confirm(
        `用「${next.name}」Lv${next.level} 替换「${current.name}」Lv${current.level}？\n当前卡的内容和立绘将被覆盖，玩家名和队伍归属会保留。`
      )) return;
      clearTimeout(saveTimer.current);
      await props.onSaveCard(id, next, true);
      if (activeIdRef.current !== id || !replaceInput.current) return;
      charRef.current = next;
      setChar(next);
      setRevision(n => n + 1);
      setMode("edit");
    } catch {
      window.alert("替换失败，请检查角色卡 JSON 文件。");
    }
  }

  // 导出存档：单文件 JSON（与独立车卡器格式互通）。
  // 立绘字节平时在 IndexedDB，导出前回填 data URL，保证单文件仍自带立绘。
  async function exportSave() {
    const exportChar = (await inflateRawForExport(char as unknown as Record<string, unknown>)) as unknown as Character;
    const data = {
      app: "dnd4e-kcc",
      format: 1,
      exportedAt: new Date().toISOString(),
      pages: {
        character: exportChar,
        reserve: { spellbook: exportChar.spellbook ?? [], backpack: exportChar.backpack ?? [] },
        overview: {},
        background: exportChar.creation ?? {},
      },
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = (exportChar.name || "角色").replace(/[\\/:*?"<>|]/g, "_") + ".d4e.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  const activeCard = cards.find((card) => card.id === activeId);

  return (
    <div className="es-view carbuild">
      <header className="es-view-head">
        <button className="md-btn primary" onClick={newCard}>新建角色</button>
        <span className="es-carbuild-ver" title="内嵌车卡器版本（4E-NEXT 同步源）">v{__CARBUILD_VERSION__}</span>
        <span className="es-view-sub">
          建卡 / 改卡（当前：{activeCard ? activeCard.name : "无卡"} · Lv{char.level}）
        </span>
        <div className="es-carbuild-tools">
          <input hidden ref={replaceInput} type="file" accept=".json,application/json"
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void replaceCard(file);
            }} />
          <button className="md-btn" disabled={!activeCard} onClick={() => replaceInput.current?.click()}
            title="用角色卡 JSON 替换当前角色卡">
            <span className="material-symbols-outlined">swap_horiz</span> 替换
          </button>
          <button className="md-btn" onClick={() => setCardOpen(true)} title="管理多张人物卡（与角色池共用同一份数据）">
            <span className="material-symbols-outlined">folder</span> 存档
          </button>
          <button className="md-btn" onClick={() => setMode((m) => (m === "edit" ? "render" : "edit"))} title={mode === "edit" ? "切换到渲染模式（只读预览）" : "切换到编辑模式"}>
            <span className="material-symbols-outlined">{mode === "edit" ? "lock" : "edit"}</span>
            {mode === "edit" ? "渲染" : "编辑"}
          </button>
          <button className="md-btn" onClick={toggleLayout} title={layout === "single" ? "切换到双栏布局" : "切换到单栏布局"}>
            <span className="material-symbols-outlined">{layout === "single" ? "view_module" : "view_agenda"}</span>
            {layout === "single" ? "双栏" : "单栏"}
          </button>
          <button className="md-btn" onClick={exportSave} title="导出当前卡为 .d4e.json（与独立车卡器互通）">
            <span className="material-symbols-outlined">download</span> 导出
          </button>
          <button className="md-btn primary" onClick={() => saveCardNow(activeId)} title="保存当前卡；角色池与车卡存档会自动保持同步">
            <span className="material-symbols-outlined">save</span> 保存
          </button>
        </div>
      </header>


      {/* 车卡器主体：作用域容器 .es-4e；内部复用其 .content/.view-anim 布局（居中 960px + 视图切换动画） */}
      <div className="es-4e es-carbuild-body">
        <ThemeScope key={revision}>
          <div className="content">
            <div className="view-anim" key={mode + layout}>
              <CharacterSheet layout={layout} mode={mode} char={char} setChar={setChar} />
            </div>
          </div>
          {/* 存档管理对话框（md-dialog 原生顶层渲染；样式按 .es-4e 后代作用域化，必须挂在容器内） */}
          {cardOpen && (
            <SheetDialog
              open
              headline="存档"
              sub={`${cards.length} 张卡`}
              onClose={() => setCardOpen(false)}
              actions={
                <>
                  <TextButton onClick={newCard}>＋ 新建人物卡</TextButton>
                </>
              }
            >
              <div className="preset-list">
                {cards.map((card) => (
                  <div key={card.id} className={card.id === activeId ? "card-row active" : "card-row"}>
                    <div className="card-row-main">
                      {renamingId === card.id ? (
                        <input
                          className="card-rename-input"
                          value={renameText}
                          autoFocus
                          onChange={(e) => setRenameText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") confirmRename();
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setRenamingId(null);
                            }
                          }}
                          onBlur={() => setRenamingId(null)}
                        />
                      ) : (
                        <button type="button" className="card-row-name" onClick={() => switchCard(card.id)} title="切换到这张卡">
                          <span className="preset-name">{card.name}{card.id === activeId ? "（当前）" : ""}</span>
                          <span className="preset-label">Lv{card.char.level} · {new Date(card.updatedAt).toLocaleString("zh-CN")}</span>
                        </button>
                      )}
                    </div>
                    <div className="card-row-btns">
                      <button type="button" className="crop-btn" onClick={() => saveCardNow(card.id)}>保存</button>
                      <button type="button" className="crop-btn" onClick={() => { setRenamingId(card.id); setRenameText(card.name); }}>重命名</button>
                      {cards.length > 1 && <button type="button" className="crop-btn crop-danger" onClick={() => deleteCard(card.id)}>删除</button>}
                    </div>
                  </div>
                ))}
              </div>
            </SheetDialog>
          )}
        </ThemeScope>
      </div>
    </div>
  );
}
