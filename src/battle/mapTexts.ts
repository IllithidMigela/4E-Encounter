import type { MapText } from "../types";

export function readMapTexts(raw: unknown): MapText[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  return raw.filter(n => {
    if (!n || typeof n.id !== "string" || !n.id || ids.has(n.id) ||
        typeof n.text !== "string" || !n.text.trim() ||
        !Number.isFinite(n.x) || !Number.isFinite(n.y)) return false;
    ids.add(n.id);
    return true;
  });
}

// Text stays upright. Its centre is in continuous grid coordinates.
export function rotateMapTexts(notes: MapText[], cols: number, rows: number, dir: number) {
  return notes.map(n => dir === 1 ? {...n, x: rows - n.y, y: n.x}
                                 : {...n, x: n.y, y: cols - n.x});
}
