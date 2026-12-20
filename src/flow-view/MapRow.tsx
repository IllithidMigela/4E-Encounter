/**
 * 遭遇流内部的地图行（P4）：与主地图同源（WorldView），只做只读缩略。
 * 不做交互；点击/拖动仍然在主地图上完成。
 */
import type { WorldView } from "../core/selectors";
import { cellKey } from "../core/map";

interface Props {
  view: WorldView;
  /** 当前行动者 id，用于高亮。 */
  activeId?: string | null;
  /** 单格最大像素；整页显示时传更大值。 */
  maxCellSize?: number;
}

export default function MapRow({ view, activeId, maxCellSize = 18 }: Props) {
  const walls = new Set(view.map.obstacles);
  const difficult = new Set(view.map.difficult);
  const fog = new Set(view.map.sightBlocking);
  const water = new Set<string>();
  const chasm = new Set<string>();
  const traps = new Set<string>();
  const zones = new Set<string>();
  const auras = new Set<string>();

  for (const t of view.terrain) {
    const tag = typeof t.data?.terrain === "string" ? (t.data.terrain as string) : t.kind;
    for (const key of t.cells) {
      if (tag === "water") water.add(key);
      else if (tag === "chasm") chasm.add(key);
      else if (tag === "trap") traps.add(key);
      else if (tag === "zone") zones.add(key);
      else if (tag === "aura") auras.add(key);
    }
  }

  const cellPx = Math.max(6, Math.min(maxCellSize, Math.floor(720 / Math.max(1, view.map.width))));

  // 棋子按占地格跨格绘制（大型生物 size×size），不再每格复制一个小圆点。
  const tokenEls: React.ReactElement[] = [];
  for (const token of view.tokens) {
    const anchor = token.cell;
    if (!anchor) continue;
    const size = Math.max(1, token.size || 1);
    tokenEls.push(
      <div
        key={token.id}
        className={
          "ffv-token " +
          (token.role === "pc" ? "pc" : "monster") +
          (token.id === activeId ? " cur" : "") +
          (token.dead ? " dead" : "")
        }
        title={`${token.name} ${token.hp}/${token.maxHp}`}
        style={{
          gridColumn: `${anchor.x + 1} / span ${size}`,
          gridRow: `${anchor.y + 1} / span ${size}`,
          borderRadius: size > 1 ? Math.max(3, cellPx * 0.18) : "50%",
          zIndex: 1,
        }}
      >
        {token.name.slice(0, 1)}
      </div>,
    );
  }

  const cells: React.ReactElement[] = [];
  for (let y = 0; y < view.map.height; y++) {
    for (let x = 0; x < view.map.width; x++) {
      const key = cellKey(x, y);
      const layer = chasm.has(key)
        ? "ffv-t-chasm"
        : walls.has(key)
          ? "ffv-t-wall"
          : zones.has(key)
            ? "ffv-t-zone"
            : auras.has(key)
              ? "ffv-t-aura"
              : water.has(key)
                ? "ffv-t-water"
                : traps.has(key)
                  ? "ffv-t-trap"
                  : difficult.has(key)
                    ? "ffv-t-difficult"
                    : fog.has(key)
                      ? "ffv-t-fog"
                      : "";
      cells.push(
        <div
          key={key}
          className={"ffv-cellmap " + layer}
          title={`(${x}, ${y})`}
          style={{ gridColumn: `${x + 1}`, gridRow: `${y + 1}` }}
        />,
      );
    }
  }

  return (
    <div className="ffv-maprow">
      <div className="ffv-maprow-head">
        <span className="ffv-section-title">地图行</span>
        <span className="ffv-section-sub">
          {view.map.width} × {view.map.height} · 与主地图同一世界
        </span>
      </div>
      <div className="ffv-maprow-scroll">
        <div
          className="ffv-mapgrid"
          style={{
            gridTemplateColumns: `repeat(${view.map.width}, ${cellPx}px)`,
            gridTemplateRows: `repeat(${view.map.height}, ${cellPx}px)`,
          }}
        >
          {cells}
          {tokenEls}
        </div>
      </div>
    </div>
  );
}
