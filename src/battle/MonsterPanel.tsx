// 怪物面板（布置桌面·怪物）：怪物库（搜索+筛选+点击进入放置模式）与 怪物编队（新建/识别场上怪物/改名/设色/双栏条目放图）
import { useMemo, useState } from "react";
import type { Combatant, CombatantStats, LogEntry } from "../types";
import type { MonsterTeam } from "../uiPrefs";
import { fmtMod } from "../engine";
import {
  monsterKeyOf,
  newTeamId,
  resolveTeamColor,
  statsFromCombatant,
  unassignedFieldMonsters,
  uniqueTeamName,
} from "./monsterTeams";
import ColorSwatch from "./ColorSwatch";

/** 怪物身份键：优先条目 id（同名不同书是不同单位），无 id 时退回名称 */
const monsterKey = monsterKeyOf;

/** 怪物所属书目（DDI 条目多书；现有条目 source） */
function monsterBooks(m: CombatantStats): string[] {
  if (Array.isArray(m.books) && m.books.length) return m.books;
  return m.source ? [m.source] : [];
}

interface Props {
  monsters: CombatantStats[];
  teams: MonsterTeam[];
  /** 当前场上棋子（用于「识别场上怪物」与编队成员描边色回写） */
  combatants?: Combatant[];
  /** 放置一只怪物：color 为编队解析出的描边色（可空）；team 为所属队伍标识（怪物编队 `mt:${teamId}`） */
  onAdd: (stats: CombatantStats, color?: string, team?: string) => void;
  /** 场上已放置棋子计数（怪物键＝`monster|怪物id`，同名不同书分别计数；队伍成员为 `队伍id|名称`），键不存在即未上场 */
  onFieldCount: Map<string, number>;
  /** 保存怪物编队（新建 / 改名 / 删除 / 设色 / 移除成员） */
  onSaveTeams: (teams: MonsterTeam[]) => void;
  /** 把指定场上棋子登记到某怪物编队（`mt:${teamId}`），自动识别成队时调用 */
  onAssignTeam: (cids: string[], team: string) => void;
  notify?: (text: string, tone?: LogEntry["tone"]) => void;
}

export default function MonsterPanel({ monsters, teams, combatants, onAdd, onFieldCount, onSaveTeams, onAssignTeam, notify }: Props) {
  const [sub, setSub] = useState<"library" | "team">("library");
  const [q, setQ] = useState("");
  // 筛选状态（与 MonstersView 怪物库一致）
  const [lvlMin, setLvlMin] = useState<number | "">("");
  const [lvlMax, setLvlMax] = useState<number | "">("");
  const [xpMin, setXpMin] = useState<number | "">("");
  const [xpMax, setXpMax] = useState<number | "">("");
  const [roleSel, setRoleSel] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState("");
  const [origin, setOrigin] = useState("");
  const [species, setSpecies] = useState("");
  const [sizeSel, setSizeSel] = useState("");
  const [book, setBook] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);

  // 各维度的可选值（来自当前怪物库）
  const roleOpts = useMemo(() => [...new Set(monsters.map((m) => m.role).filter((r): r is string => !!r))].sort(), [monsters]);
  const categoryOpts = useMemo(() => [...new Set(monsters.map((m) => m.category).filter((c): c is string => !!c))].sort(), [monsters]);
  const originOpts = useMemo(() => [...new Set(monsters.map((m) => m.origin).filter((o): o is string => !!o))].sort(), [monsters]);
  const speciesOpts = useMemo(() => [...new Set(monsters.map((m) => m.species).filter((s): s is string => !!s))].sort(), [monsters]);
  const sizeLabel = (m?: CombatantStats): string =>
    m?.sizeClass ?? ((m?.size??1) >= 4 ? "超巨型" : m?.size === 3 ? "巨型" : m?.size === 2 ? "大型" : "中型");
  // 体型类别按万律体格从小到大排序（避免微型/小型/中型被 1 格合并漏掉）
  const SIZE_CLASS_ORDER = ["超小型", "微型", "小型", "中型", "大型", "大型或巨型", "超大型", "巨型", "超巨型"];
  const bookOpts = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of monsters) for (const b of monsterBooks(x)) m.set(b, (m.get(b) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [monsters]);
  const sizeOpts = useMemo(
    () => Array.from(new Set(monsters.map((m) => sizeLabel(m)).filter((s) => s)))
      .filter((s) => s !== "大型或巨型") // 不单列混合体格，由「大型/巨型」选中时兜住
      .sort((a, b) => SIZE_CLASS_ORDER.indexOf(a) - SIZE_CLASS_ORDER.indexOf(b)),
    [monsters],
  );
  // 选「大型」或「巨型」时，一并包含体格为「大型或巨型」的目标
  const matchesSize = (m: CombatantStats, sel: string): boolean => {
    const c = sizeLabel(m);
    if (c === sel) return true;
    if (sel === "大型" && c === "大型或巨型") return true;
    if (sel === "巨型" && c === "大型或巨型") return true;
    return false;
  };

  // 职能行的额外筛选项：杂兵/精英/头目 匹配 tier，召唤生物 匹配 summoned；其余匹配 role
  const ROLE_TIER_CHIPS = ["杂兵", "精英", "头目", "强者"];
  const matchesRoleChip = (m: CombatantStats, r: string): boolean => {
    if (r === "召唤生物") return m.summoned === true;
    if (ROLE_TIER_CHIPS.includes(r)) return m.tier === r || (m.tierTags ?? []).includes(r);
    return m.role === r;
  };
  const roleFilterChips = useMemo(() => [...ROLE_TIER_CHIPS, "召唤生物", ...roleOpts], [roleOpts]);

  const toggleRole = (r: string) => {
    setRoleSel((prev) => {
      const n = new Set(prev);
      if (n.has(r)) n.delete(r);
      else n.add(r);
      return n;
    });
  };

  const resetFilters = () => {
    setLvlMin("");
    setLvlMax("");
    setXpMin("");
    setXpMax("");
    setRoleSel(new Set());
    setCategory("");
    setOrigin("");
    setSpecies("");
    setSizeSel("");
    setBook("");
  };

  // 已激活的标签筛选数（不含搜索词）
  const activeFilters = useMemo(() => {
    let n = 0;
    if (lvlMin !== "") n++;
    if (lvlMax !== "") n++;
    if (xpMin !== "") n++;
    if (xpMax !== "") n++;
    n += roleSel.size;
    if (category) n++;
    if (origin) n++;
    if (species) n++;
    if (sizeSel) n++;
    if (book) n++;
    return n;
  }, [lvlMin, lvlMax, xpMin, xpMax, roleSel, category, origin, species, sizeSel, book]);

  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    let arr = monsters;
    if (lvlMin !== "") arr = arr.filter((m) => (m.level ?? 0) >= Number(lvlMin));
    if (lvlMax !== "") arr = arr.filter((m) => (m.level ?? 0) <= Number(lvlMax));
    // 经验值：无 XP 数据（召唤生物/坐骑等）在设了下限时视为不匹配
    if (xpMin !== "") arr = arr.filter((m) => m.xp !== undefined && m.xp >= Number(xpMin));
    if (xpMax !== "") arr = arr.filter((m) => m.xp !== undefined && m.xp <= Number(xpMax));
    if (roleSel.size > 0) arr = arr.filter((m) => [...roleSel].every((r) => matchesRoleChip(m, r)));
    if (category) arr = arr.filter((m) => m.category === category);
    if (origin) arr = arr.filter((m) => m.origin === origin);
    if (species) arr = arr.filter((m) => m.species === species);
    if (sizeSel) arr = arr.filter((m) => matchesSize(m, sizeSel));
    if (book) arr = arr.filter((m) => monsterBooks(m).includes(book));
    if (kw) {
      // 名称搜索：名称 + 类型/职能 + 等级 + 威能名/效果 + 原始文本
      arr = arr.filter(
        (m) =>
          m.name.toLowerCase().includes(kw) ||
          monsterBooks(m).some((b) => b.toLowerCase().includes(kw)) ||
          (m.tier ?? "").toLowerCase().includes(kw) ||
          (m.role ?? "").toLowerCase().includes(kw) ||
          String(m.level ?? "").includes(kw) ||
          m.attacks.some(
            (a) =>
              a.name.toLowerCase().includes(kw) ||
              a.range.toLowerCase().includes(kw) ||
              a.target.toLowerCase().includes(kw) ||
              (a.effectText ?? "").toLowerCase().includes(kw),
          ) ||
          (m.rawText ?? "").toLowerCase().includes(kw),
      );
    }
    // 默认按名称排序（首字母，中英文混合时按拼音/字母序）
    return [...arr]
      .sort((a, b) => (a.name || "").localeCompare(b.name || "", "zh-Hans-CN"))
      .slice(0, 300);
  }, [monsters, q, lvlMin, lvlMax, xpMin, xpMax, roleSel, category, origin, species, sizeSel, book]);

  // 每支编队内按身份键统计出现次数（同名不同书分别成组）
  const teamGroups = useMemo(
    () =>
      teams.map((t) => {
        const m = new Map<string, { stats: CombatantStats; count: number }>();
        for (const s of t.stats) {
          const k = monsterKey(s);
          const g = m.get(k);
          if (g) g.count++;
          else m.set(k, { stats: s, count: 1 });
        }
        return { team: t, groups: [...m.entries()] };
      }),
    [teams],
  );

  // ---------- 怪物编队编辑（在本栏内直接新建 / 识别场上怪物 / 改名 / 设色） ----------
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");

  /** 地图上尚未编队的怪物棋子 */
  const unassigned = useMemo(() => unassignedFieldMonsters(combatants ?? [], teams), [combatants, teams]);

  const createTeam = () => {
    const id = newTeamId();
    const name = uniqueTeamName("未命名编队", teams);
    onSaveTeams([...teams, { id, name, stats: [] }]);
    // 立即进入改名，方便直接命名
    setEditingId(id);
    setDraftName(name);
  };

  /** 自动识别地图上的怪物：把尚未编队的怪物按条目分组，组成一支新编队并标记上场棋子 */
  const detectFieldMonsters = () => {
    if (unassigned.length === 0) {
      notify?.("地图上没有未编队的怪物。", "warn");
      return;
    }
    const id = newTeamId();
    const name = uniqueTeamName("场上编队", teams);
    const team: MonsterTeam = { id, name, stats: unassigned.map(statsFromCombatant) };
    onSaveTeams([...teams, team]);
    onAssignTeam(
      unassigned.map((c) => c.cid),
      `mt:${id}`,
    );
    notify?.(`已识别场上 ${unassigned.length} 只怪物，组成编队「${name}」。`, "normal");
  };

  /** 把地图上未编队的怪物并入已有编队（空编队/补员用） */
  const fillTeamFromField = (team: MonsterTeam) => {
    if (unassigned.length === 0) {
      notify?.("地图上没有未编队的怪物。", "warn");
      return;
    }
    onSaveTeams(teams.map((t) => (t.id === team.id ? { ...t, stats: [...t.stats, ...unassigned.map(statsFromCombatant)] } : t)));
    onAssignTeam(
      unassigned.map((c) => c.cid),
      `mt:${team.id}`,
    );
    notify?.(`已把场上 ${unassigned.length} 只未编队怪物并入「${team.name}」。`, "normal");
  };

  const startRename = (team: MonsterTeam) => {
    setEditingId(team.id);
    setDraftName(team.name);
  };

  const commitRename = () => {
    if (!editingId) return;
    const id = editingId;
    const nm = draftName.trim() || "未命名编队";
    setEditingId(null);
    const cur = teams.find((t) => t.id === id);
    if (cur && cur.name !== nm) onSaveTeams(teams.map((t) => (t.id === id ? { ...t, name: nm } : t)));
  };

  const removeMemberGroup = (teamId: string, key: string) => {
    onSaveTeams(teams.map((t) => (t.id === teamId ? { ...t, stats: t.stats.filter((s) => monsterKey(s) !== key) } : t)));
  };

  /** 设置整队颜色（undefined = 清除） */
  const setTeamColor = (teamId: string, c: string | undefined) => {
    onSaveTeams(teams.map((t) => (t.id === teamId ? { ...t, color: c } : t)));
  };
  /** 设置/清除队内某类怪物的专属颜色（title 传显示名，兼容旧存档按名称存色） */
  const setMemberColor = (teamId: string, key: string, name: string | undefined, c: string | undefined) => {
    onSaveTeams(
      teams.map((t) => {
        if (t.id !== teamId) return t;
        const memberColors = { ...(t.memberColors ?? {}) };
        if (c) memberColors[key] = c;
        else {
          delete memberColors[key];
          if (name) delete memberColors[name]; // 旧存档按名称存的颜色一并清掉
        }
        return { ...t, memberColors };
      }),
    );
  };

  return (
    <div className="es-mon">
      <div className="es-lib-tabs">
        <button className={"es-lib-tab" + (sub === "library" ? " on" : "")} onClick={() => setSub("library")}>怪物库</button>
        <button className={"es-lib-tab" + (sub === "team" ? " on" : "")} onClick={() => setSub("team")}>怪物编队</button>
      </div>

      {sub === "library" ? (
        <>
          <div className="es-mon-toolbar">
            <input className="es-search" placeholder="搜索怪物名 / 类型 / 职能 / 威能 / 效果…" value={q} onChange={(e) => setQ(e.target.value)} />
            <button
              className={"es-mon-filters-toggle" + (filterOpen ? " open" : "")}
              onClick={() => setFilterOpen((v) => !v)}
              title={filterOpen ? "收起筛选器" : "展开筛选器"}
            >
              <span className="material-symbols-outlined">filter_list</span>
              {activeFilters > 0 && <span className="es-mon-filters-badge">{activeFilters}</span>}
              <span className="es-mon-filters-caret">{filterOpen ? "▴" : "▾"}</span>
            </button>
            <span className="es-f-result-count" title="当前筛选结果数">{list.length} 条</span>
            {activeFilters > 0 && (
              <button className="md-btn es-btn-sm" onClick={resetFilters} title="清除全部筛选">
                <span className="material-symbols-outlined">filter_alt_off</span>
              </button>
            )}
          </div>
          {filterOpen && (
            <div className="es-mon-filters">
              <div className="es-f-field">
                <span className="es-f-label">等级</span>
                <input
                  className="es-search es-filter-num" type="number" min={1} max={40} placeholder="≥"
                  value={lvlMin === "" ? "" : lvlMin} onChange={(e) => setLvlMin(e.target.value === "" ? "" : Number(e.target.value))}
                />
                <span className="es-f-sep">–</span>
                <input
                  className="es-search es-filter-num" type="number" min={1} max={40} placeholder="≤"
                  value={lvlMax === "" ? "" : lvlMax} onChange={(e) => setLvlMax(e.target.value === "" ? "" : Number(e.target.value))}
                />
              </div>
              <div className="es-f-field">
                <span className="es-f-label">经验</span>
                <input
                  className="es-search es-filter-num" type="number" min={0} placeholder="≥"
                  value={xpMin === "" ? "" : xpMin} onChange={(e) => setXpMin(e.target.value === "" ? "" : Number(e.target.value))}
                />
                <span className="es-f-sep">–</span>
                <input
                  className="es-search es-filter-num" type="number" min={0} placeholder="≤"
                  value={xpMax === "" ? "" : xpMax} onChange={(e) => setXpMax(e.target.value === "" ? "" : Number(e.target.value))}
                />
              </div>
              <div className="es-f-field">
                <span className="es-f-label">类别</span>
                <select className="es-search es-filter-select" value={category} onChange={(e) => setCategory(e.target.value)} title="按生物类别筛选">
                  <option value="">全部</option>
                  {categoryOpts.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="es-f-field">
                <span className="es-f-label">界域</span>
                <select className="es-search es-filter-select" value={origin} onChange={(e) => setOrigin(e.target.value)} title="按界域筛选">
                  <option value="">全部</option>
                  {originOpts.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div className="es-f-field">
                <span className="es-f-label">种群</span>
                <select className="es-search es-filter-select" value={species} onChange={(e) => setSpecies(e.target.value)} title="按生物种群筛选">
                  <option value="">全部</option>
                  {speciesOpts.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div className="es-f-field">
                <span className="es-f-label">书目</span>
                <select className="es-search es-filter-select" value={book} onChange={(e) => setBook(e.target.value)} title="按所属书目筛选（多书目怪物命中任一本）">
                  <option value="">全部</option>
                  {bookOpts.map(([b, n]) => <option key={b} value={b}>{b}（{n}）</option>)}
                </select>
              </div>
              <div className="es-f-field">
                <span className="es-f-label">体型</span>
                <select className="es-search es-filter-select" value={sizeSel} onChange={(e) => setSizeSel(e.target.value)} title="按生物体型（占格）筛选">
                  <option value="">全部</option>
                  {sizeOpts.map((l) => <option key={l} value={l}>{l}</option>)}
                </select>
              </div>
              <div className="es-f-field es-f-field--chips">
                <span className="es-f-label">职能</span>
                <div className="es-fchips">
                  {roleFilterChips.map((r) => (
                    <button key={r} className={"es-fchip" + (roleSel.has(r) ? " on" : "")} onClick={() => toggleRole(r)} title="可多选，需同时满足">{r}</button>
                  ))}
                </div>
              </div>
              {activeFilters > 0 && (
                <div className="es-f-field es-f-field--full">
                  <button className="md-btn es-btn-sm" onClick={resetFilters} title="清除全部筛选">
                    <span className="material-symbols-outlined">filter_alt_off</span> 清除筛选
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="es-library-list">
            {list.length === 0 && <div className="es-library-empty">未找到匹配的怪物</div>}
            {list.map((m) => (
              <div
                key={m.id ?? m.name}
                className="es-library-item"
                onClick={() => onAdd(m)}
              >
                <div className="es-library-item-name es-library-item-name--meta">
                  <span className="es-library-item-title">
                    <span className="es-library-item-text">
                      {m.name}
                      {m.nameEn && m.nameEn !== m.name ? <span className="es-mon-en"> {m.nameEn}</span> : null}
                    </span>
                    {m.source && (
                      <span className="es-library-item-book" title={"所属书目：" + monsterBooks(m).join("、")}>
                        {m.source}{m.books && m.books.length > 1 ? ` +${m.books.length - 1}` : ""}
                      </span>
                    )}
                  </span>
                  {m.level !== undefined ? (
                    <span className="es-library-item-level">{m.level}级</span>
                  ) : (
                    <span className="es-library-item-level es-library-item-level--summon">召唤生物</span>
                  )}
                </div>
                <div className="es-library-item-row">
                  <span className="es-library-item-left">
                    {sizeLabel(m)}
                    {m.role ? " · " + m.role : ""}
                  </span>
                  <span className="es-library-item-right">速 {m.speed}</span>
                </div>
                <div className="es-library-item-row">
                  <span className="es-library-item-left">防御 {m.ac}/{m.fort}/{m.ref}/{m.will}</span>
                  <span className="es-library-item-right">先攻 {fmtMod(m.init)}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="es-team-view">
          <div className="es-team-toolbar">
            <button className="md-btn es-btn-sm" onClick={createTeam} title="新建一个空的怪物编队（可立即改名）">
              <span className="material-symbols-outlined">group_add</span> 新建编队
            </button>
            <button
              className="md-btn es-btn-sm"
              onClick={detectFieldMonsters}
              disabled={unassigned.length === 0}
              title={
                unassigned.length > 0
                  ? `把地图上尚未编队的 ${unassigned.length} 只怪物按种类组成新编队，并给它们设色做准备`
                  : "地图上没有未编队的怪物：先从怪物库放置怪物；已在编队里的怪物保留原编队"
              }
            >
              <span className="material-symbols-outlined">travel_explore</span> 识别场上怪物{unassigned.length > 0 ? `（${unassigned.length}）` : ""}
            </button>
          </div>
          <div className="es-team-hint">给编队或其中怪物设色后，地图上该编队棋子的描边与投影会同步变色。</div>
          <div className="es-team-list">
            {teams.length === 0 && (
              <div className="es-library-empty">还没有怪物编队。点「新建编队」创建，或点「识别场上怪物」把地图上的怪物自动组成编队。</div>
            )}
            {teamGroups.map(({ team, groups }) => (
              <div key={team.id} className="es-team-panel">
                <div className="es-team-panel-head">
                  <div className="es-team-panel-title">
                    <ColorSwatch
                      color={team.color}
                      label="设置编队颜色（地图上该编队棋子随即同步描边与投影颜色）"
                      clearTitle="清除编队颜色"
                      onChange={(c) => setTeamColor(team.id, c)}
                      onClear={() => setTeamColor(team.id, undefined)}
                    />
                    {editingId === team.id ? (
                      <input
                        className="es-team-rename"
                        autoFocus
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") commitRename();
                          else if (e.key === "Escape") {
                            setEditingId(null);
                            setDraftName("");
                          }
                        }}
                        onClick={(e) => e.stopPropagation()}
                      />
                    ) : (
                      <span className="es-team-panel-name" title="点击重命名" onClick={() => startRename(team)}>
                        {team.name}
                      </span>
                    )}
                    <span className="es-team-panel-count">{team.stats.length} 只</span>
                  </div>
                  <button
                    className="es-team-panel-del"
                    title="删除该编队（地图上的棋子保留）"
                    onClick={() => onSaveTeams(teams.filter((t) => t.id !== team.id))}
                  >
                    <span className="material-symbols-outlined">delete</span>
                  </button>
                </div>
                <div className="es-team-2col">
                  {groups.length === 0 && (
                    <div className="es-library-empty">
                      空编队：从怪物库放怪物到地图后，
                      <button
                        className="md-btn es-btn-sm es-team-empty-add"
                        disabled={unassigned.length === 0}
                        title={unassigned.length > 0 ? `把地图上 ${unassigned.length} 只未编队怪物并入此编队` : "地图上没有未编队的怪物"}
                        onClick={() => fillTeamFromField(team)}
                      >
                        把场上未编队怪物（{unassigned.length}）加入
                      </button>
                    </div>
                  )}
                  {groups.map(([key, { stats, count: total }]) => {
                    // “剩余/已有”统一以地图实有数为准：剩余 = 编队总数 − 场上同一条目实有只数
                    const onField = onFieldCount.get("monster|" + key) ?? 0;
                    const remain = total - onField;
                    const canAdd = remain > 0;
                    const memberColor = team.memberColors?.[key] ?? team.memberColors?.[stats.name];
                    const tokenColor = resolveTeamColor(team, key, stats.name);
                    return (
                      <div
                        key={key}
                        className={"es-team-entry" + (canAdd ? "" : " empty") + (onField > 0 ? " placed" : "")}
                        title={
                          canAdd
                            ? `场上有 ${onField}/${total} 只，还可放 ${remain} 只：点「＋」放一只到地图`
                            : `<${stats.name}> 编队配额已用尽（场上 ${onField} 只）：需先从地图移除才能再放`
                        }
                      >
                        <ColorSwatch
                          color={memberColor}
                          label={memberColor ? "该怪物在此编队中的专属颜色（清除后跟随编队颜色）" : "设置该怪物在此编队中的专属颜色（未设时跟随编队颜色）"}
                          clearTitle="跟随编队颜色"
                          onChange={(c) => setMemberColor(team.id, key, stats.name, c)}
                          onClear={() => setMemberColor(team.id, key, stats.name, undefined)}
                        />
                        <div className="es-team-entry-info">
                          <div className="es-team-entry-name">
                            {stats.name}
                            {stats.nameEn && stats.nameEn !== stats.name ? <span className="es-mon-en"> {stats.nameEn}</span> : null}
                            {stats.level !== undefined && <span className="es-library-item-level">{stats.level}级</span>}
                            {stats.source && <span className="es-team-entry-book" title={"所属书目：" + monsterBooks(stats).join("、")}>{stats.source}</span>}
                            {onField > 0 && <span className="es-char-member-badge">已有{onField > 1 ? `×${onField}` : ""}</span>}
                          </div>
                          <div className="es-team-entry-sub">
                            {stats.role ?? "怪物"} · 剩余 {Math.max(0, remain)}/{total}
                          </div>
                        </div>
                        <div className="es-team-entry-actions">
                          <button
                            className="md-btn add"
                            title="放一只到地图（带编队描边色）"
                            disabled={!canAdd}
                            onClick={() => onAdd(stats, tokenColor, `mt:${team.id}`)}
                          >
                            <span className="material-symbols-outlined">add</span>
                          </button>
                          <button
                            className="es-char-del"
                            title="从编队移除这类怪物"
                            onClick={() => removeMemberGroup(team.id, key)}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
