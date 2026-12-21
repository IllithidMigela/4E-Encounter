// 管理遭遇阶段：存档库遭遇卡片网格（靠左排序、固定尺寸、一行四个、无限行）
import { useMemo } from "react";
import MapThumbnail from "./MapThumbnail";
import { encounterSizeOf, formatBytes, parseSnapshotForThumb } from "./encounterLib";
import type { EncounterMeta } from "./encounterLib";

interface Props {
  lib: EncounterMeta[];
  /** 点击卡片：加载该遭遇并进入进行阶段 */
  onOpen: (meta: EncounterMeta) => void;
  onExport: (meta: EncounterMeta) => void;
  onDelete: (id: string) => void;
  onCreateMap: () => void;
}

/** 卡片固定尺寸 */
const CARD_W = 220;
const CARD_H = 150;

export default function ManageCards({ lib, onOpen, onExport, onDelete, onCreateMap }: Props) {
  // 单条占用只随存档库变化重算（快照 JSON 可能较大，避免每次渲染都序列化）
  const sizes = useMemo(() => {
    const map = new Map<string, number>();
    for (const meta of lib) map.set(meta.id, encounterSizeOf(meta));
    return map;
  }, [lib]);

  if (lib.length === 0) {
    return (
      <div className="es-manage-body">
        <div className="es-manage-empty">
          <div className="es-manage-empty-icon material-symbols-outlined">map</div>
          <div className="es-manage-empty-text">暂无遭遇 · 点击「创建地图」开始</div>
          <button className="md-btn primary" onClick={onCreateMap}>
            <span className="material-symbols-outlined">add</span> 创建地图
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="es-manage-body">
      <div className="es-manage-cards">
        {lib.map((meta) => {
          const t = parseSnapshotForThumb(meta.snapshot);
          const size = sizes.get(meta.id) ?? 0;
          return (
            <div key={meta.id} className="es-card" onClick={() => onOpen(meta)} title="点击加载该遭遇并进入进行阶段">
              <div className="es-card-thumb">
                <MapThumbnail
                  cols={t.cols}
                  rows={t.rows}
                  combatants={t.combatants}
                  obstacles={t.obstacles}
                  difficult={t.difficult}
                  fog={t.fog}
                  water={t.water}
                  chasm={t.chasm}
                  traps={t.traps}
                  width={CARD_W}
                  height={CARD_H}
                />
              </div>
              <div className="es-card-info">
                <button className="md-btn es-card-export" title="导出遭遇" aria-label={`导出遭遇「${meta.name}」`}
                  onClick={ev => { ev.stopPropagation(); onExport(meta); }}>
                  <span className="material-symbols-outlined">download</span>
                </button>
                <div className="es-card-name">{meta.name}</div>
                <div className="es-card-date">{new Date(meta.savedAt).toLocaleString()}</div>
                <div className="es-card-size">占用 {formatBytes(size)}</div>
              </div>
              <button
                className="md-btn danger es-card-del"
                title="删除存档"
                onClick={(ev) => {
                  ev.stopPropagation();
                  if (window.confirm(`删除遭遇「${meta.name}」？\n将从本机存档腾出约 ${formatBytes(size)}。`)) onDelete(meta.id);
                }}
              >
                <span className="material-symbols-outlined">delete</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
