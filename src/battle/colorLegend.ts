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
  const colors = new Set<string>();
  for (const [key, color] of Object.entries(cells)) {
    const [x,y] = key.split(",").map(Number);
    if (x >= 0 && x < cols && y >= 0 && y < rows) colors.add(color.toLowerCase());
  }
  return [...colors];
}
