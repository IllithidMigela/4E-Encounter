// 实色仍使用旧档的 #RRGGBB，半透明格使用 CSS #RRGGBBAA。
export function brushColor(rgb: string, percent: number) {
  return rgb.slice(0, 7) + (percent === 100 ? "" : Math.round(percent * 255 / 100).toString(16).padStart(2, "0"));
}

export function brushOpacity(color: string) {
  return color.length === 9 ? Math.round(parseInt(color.slice(7), 16) * 100 / 255) : 100;
}

export function isCellColor(value: unknown): value is string {
  return typeof value === "string" && /^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(value);
}

export type ColorNotes = Record<string, string>;

export function readColorNotes(value: unknown): ColorNotes {
  const notes: ColorNotes = {};
  if (value && typeof value === "object") {
    for (const [key, text] of Object.entries(value)) {
      if (/^#[a-f0-9]{6}$/i.test(key) && typeof text === "string" && text.trim())
        notes[key.toLowerCase()] = text.trim();
    }
  }
  return notes;
}

export function paintedColors(cells: Record<string,string>, cols: number, rows: number) {
  const colors = new Map<string, string>();
  for (const [key, color] of Object.entries(cells)) {
    const [x,y] = key.split(",").map(Number);
    if (!(x >= 0 && x < cols && y >= 0 && y < rows)) continue;
    // 同色共用说明，图例选取最清晰的样本。
    const rgb = color.slice(0, 7).toLowerCase();
    const previous = colors.get(rgb);
    if (!previous || brushOpacity(color) > brushOpacity(previous)) colors.set(rgb, color.toLowerCase());
  }
  return [...colors.values()];
}
