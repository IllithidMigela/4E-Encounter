// 怪物图鉴1 里的「数据卡结构示意」不是代码，按数据卡区块排版展示。
export interface StatField {
  key: string;
  label: string;
  value: string;
  lead?: string;
  wide?: boolean;
}

export interface StatPower {
  type: string;
  name: string;
  meta: string;
  keywords: string;
  desc: string;
}

export interface StatAbility {
  label: string;
  value: string;
}

export interface StatCardSampleData {
  name: string;
  level: string;
  traits: string[];
  xp: string;
  stats: StatField[];
  powers: StatPower[];
  tags: string[];
  skills: string;
  abilities: StatAbility[];
  equipment: string;
}

export function isStatCardSample(lines: string[]): boolean {
  return lines.some((line) => line.trim().startsWith("怪物名(英文名)"))
    && lines.some((line) => line.trim().startsWith("[类型]"));
}

function splitColumns(line: string): string[] {
  return line.trim().split(/\s{2,}/).filter(Boolean);
}

const STAT_ORDER = ["initiative", "sense", "aura", "hp", "save", "defense", "speed", "actions"];

export function parseStatCardSample(lines: string[]): StatCardSampleData {
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (current.length) { blocks.push(current); current = []; }
    } else current.push(line);
  }
  if (current.length) blocks.push(current);

  const header = blocks[0] ?? [];
  const headCols = splitColumns(header[0] ?? "");
  const traitCols = splitColumns(header[1] ?? "");
  const name = headCols[0] ?? "";
  const level = headCols[1] ?? "";
  const traits = (traitCols[0] ?? "").split(/\s+/).filter(Boolean);
  const xp = traitCols[1] ?? "";

  const stats: StatField[] = [];
  const statLines = (blocks.find((b) => b[0]?.startsWith("先攻")) ?? []).flatMap(splitColumns);
  for (const line of statLines) {
    if (line.startsWith("先攻")) stats.push({ key: "initiative", label: "先攻", value: line.slice(2).trim() });
    else if (line.startsWith("感官：")) stats.push({ key: "sense", label: "感官", value: line.slice(3).trim() });
    else if (line.startsWith("灵气")) {
      const colon = line.indexOf("：");
      if (colon > 0) stats.push({ key: "aura", label: "灵气", lead: line.slice(0, colon), value: line.slice(colon + 1).trim(), wide: true });
      else stats.push({ key: "aura", label: "灵气", value: line, wide: true });
    } else if (line.startsWith("HP")) stats.push({ key: "hp", label: "生命值", value: line });
    else if (line.startsWith("AC")) stats.push({ key: "defense", label: "防御", value: line, wide: true });
    else if (line.startsWith("豁免")) stats.push({ key: "save", label: "豁免", value: line.slice(2).trim() });
    else if (line.startsWith("速度")) stats.push({ key: "speed", label: "速度", value: line.slice(2).trim() });
    else if (line.startsWith("行动点")) stats.push({ key: "actions", label: "行动点", value: line.slice(3).trim() });
    else stats.push({ key: "extra", label: "", value: line, wide: true });
  }
  stats.sort((a, b) => {
    const ai = STAT_ORDER.indexOf(a.key), bi = STAT_ORDER.indexOf(b.key);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });

  const powers: StatPower[] = [];
  for (const block of blocks) {
    if (!block[0]?.startsWith("[类型]")) continue;
    const match = block[0].match(/^\[([^\]]+)\]\s*(.*?)\((.*?)\)\s*◆\s*(.*)$/);
    powers.push(match
      ? { type: match[1], name: match[2], meta: match[3], keywords: match[4], desc: block.slice(1).join(" ") }
      : { type: "", name: block[0], meta: "", keywords: "", desc: block.slice(1).join(" ") });
  }

  const footer = blocks.find((b) => b[0]?.startsWith("阵营")) ?? [];
  const tags = splitColumns(footer[0] ?? "");
  const lineValue = (prefix: string) => {
    const line = footer.find((l) => l.startsWith(prefix));
    return line ? line.slice(prefix.length).trim() : "";
  };
  const abilities = footer
    .filter((line) => /\s{2,}/.test(line) && !line.startsWith("阵营") && !line.startsWith("技能") && !line.startsWith("装备"))
    .flatMap(splitColumns)
    .map((token) => {
      const match = token.match(/^(.+?)数值(\(.*\))$/);
      return match ? { label: match[1], value: "数值" + match[2] } : { label: token, value: "" };
    });

  return {
    name, level, traits, xp, stats, powers, tags,
    skills: lineValue("技能："),
    abilities,
    equipment: lineValue("装备："),
  };
}

export default function StatCardSample({ lines }: { lines: string[] }) {
  const data = parseStatCardSample(lines);
  return (
    <figure className="stat-sample" aria-label="怪物数据卡结构示意">
      <div className="stat-sample-head">
        <div className="stat-sample-headrow">
          <span className="stat-sample-name">{data.name}</span>
          <span className="stat-sample-level">{data.level}</span>
        </div>
        <div className="stat-sample-headrow is-sub">
          <span className="stat-sample-traits">{data.traits.join(" ")}</span>
          <span className="stat-sample-xp">{data.xp}</span>
        </div>
      </div>

      <dl className="stat-sample-stats">
        {data.stats.map((field, i) => (
          <div className={"stat-sample-field" + (field.wide ? " is-wide" : "")} key={field.key + "-" + i}>
            <dt>{field.label}</dt>
            <dd>
              {field.lead && <span className="stat-sample-lead">{field.lead}：</span>}
              {field.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="stat-sample-cat">威能</div>

      <div className="stat-sample-powers">
        {data.powers.map((power, i) => (
          <div className="stat-power" key={i}>
            <div className="stat-power-head">
              {power.type && <span className="stat-power-type">{power.type}</span>}
              <strong className="stat-power-name">{power.name}</strong>
              {power.meta && <span className="stat-power-meta">（{power.meta}）</span>}
              {power.keywords && <span className="stat-power-kw">◆ {power.keywords}</span>}
            </div>
            {power.desc && <p>{power.desc}</p>}
          </div>
        ))}
      </div>

      <div className="stat-sample-footer">
        {data.tags.length > 0 && (
          <div className="stat-sample-tags">
            {data.tags.map((tag, i) => <span key={i}>{tag}</span>)}
          </div>
        )}
        {data.skills && (
          <div className="stat-sample-line">
            <span>技能</span>
            <p>{data.skills}</p>
          </div>
        )}
        {data.abilities.length > 0 && (
          <div className="stat-sample-abilities">
            {data.abilities.map((ability, i) => (
              <div className="stat-ability" key={i}>
                <b>{ability.label}</b>
                {ability.value && <span>{ability.value}</span>}
              </div>
            ))}
          </div>
        )}
        {data.equipment && (
          <div className="stat-sample-line">
            <span>装备</span>
            <p>{data.equipment}</p>
          </div>
        )}
      </div>
    </figure>
  );
}
