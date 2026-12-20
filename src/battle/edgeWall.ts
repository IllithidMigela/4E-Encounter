import {contactWall,insideFootprint,sameWallKeys,segment,wallKey} from "./freeWall";
type Walls = ReadonlySet<string>;

/** 该整格边是否已有墙（旧 H/V 键或等价的整格墙段键，任意材质）。 */
export function hasEdgeWall(walls: Walls, key: string) {
  return sameWallKeys(key).some(k => walls.has(k));
}

/**
 * 指针所在的格边（V=竖边 x 坐标在格线，H=横边 y 坐标在格线）；不在有效命中区返回空串。
 * 命中区 = 格边中段 1/3（沿边方向 frac 落在 [1/3, 2/3]）× 靠近格线（垂直距离 ≤ 0.24 格）：
 * 靠近格点/边角（每条边两端各 1/3）一律不命中，避免在交点附近误触相邻或垂直方向的格边。
 */
export function edgeAt(x: number, y: number, cols: number, rows: number) {
  if (x < 0 || y < 0 || x > cols || y > rows) return "";
  const ix = Math.round(x), iy = Math.round(y);
  const dx = Math.abs(x - ix), dy = Math.abs(y - iy);
  const fx = x - Math.floor(x), fy = y - Math.floor(y);
  const inMid = (f: number) => f >= 1 / 3 && f <= 2 / 3;
  if (dx <= 0.24 && inMid(fy)) return "V" + ix + "," + Math.min(rows - 1, Math.floor(y));
  if (dy <= 0.24 && inMid(fx)) return "H" + Math.min(cols - 1, Math.floor(x)) + "," + iy;
  return "";
}

/** 擦除只命中已有墙段，使用与绘制一致的格边命中区。 */
export function eraseEdgeAt(walls: Walls, x: number, y: number, cols: number, rows: number) {
  const key = edgeAt(x, y, cols, rows);
  return key && hasEdgeWall(walls, key) ? key : "";
}

/** 格边键是否落在当前地图范围内。 */
export function validEdge(k: string, w: number, h: number) {
  const free=segment(k);
  if(free)return [free.a,free.b].every(p=>p.x<=w && p.y<=h);
  if (!/^[HV]\d+,\d+$/.test(k)) return false;
  const [x, y] = k.slice(1).split(",").map(Number);
  return k[0] === "V" ? x <= w && y < h : x < w && y <= h;
}

/** 顺时针旋转 90°：旧 rows=h。连转 4 次回到原格边。 */
export function rotateEdge(k: string, h: number) {
  const f=segment(k);
  if(f)return wallKey({x:h-f.a.y,y:f.a.x},{x:h-f.b.y,y:f.b.x},f.material);
  const [x, y] = k.slice(1).split(",").map(Number);
  return k[0] === "V" ? "H" + (h - y - 1) + "," + x : "V" + (h - y) + "," + x;
}

/** 逆时针旋转 90°：旧 cols=w（顺时针的逆运算）。连转 4 次回到原格边。 */
export function rotateEdgeCCW(k: string, w: number) {
  const f=segment(k);
  if(f)return wallKey({x:f.a.y,y:w-f.a.x},{x:f.b.y,y:w-f.b.x},f.material);
  const [x, y] = k.slice(1).split(",").map(Number);
  return k[0] === "V" ? "H" + y + "," + (w - x) : "V" + y + "," + (w - 1 - x);
}

/**
 * 拖动时沿途采样的格边键（去重保序）。
 * 指针快速拖动会跳过若干 pointermove 采样点：在两点间按 ≤step 格距插值，
 * 沿格线拖动即可连续命中每一段的格边（同一键只返回一次）。
 */
export function edgesAlong(x0: number, y0: number, x1: number, y1: number, cols: number, rows: number, step = 0.2) {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
  const out: string[] = [], seen = new Set<string>();
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const k = edgeAt(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, cols, rows);
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

/** 某格的四条边键。 */
export function edgesOfCell(x: number, y: number) {
  return ["V" + x + "," + y, "V" + (x + 1) + "," + y, "H" + x + "," + y, "H" + x + "," + (y + 1)];
}

/** 相邻（含斜向）两格之间是否被格边墙挡住。 */
export function crossesEdge(walls: Walls, x: number, y: number, u: number, v: number) {
  if (!walls.size) return false;
  const vx = "V" + Math.max(x, u) + ",", hy = "," + Math.max(y, v);
  if (x === u) return y !== v && walls.has("H" + x + hy);
  if (y === v) return walls.has(vx + y);
  return (walls.has(vx + y) || walls.has("H" + u + hy)) && (walls.has("H" + x + hy) || walls.has(vx + v));
}

/** size×size 棋子的一步移动是否跨过格边墙（逐占格检查）。 */
export function stepCrossesEdge(walls: Walls, from: { x: number; y: number }, to: { x: number; y: number }, size = 1) {
  for(const key of walls){
    const f=segment(key);
    if(!f || f.material==="L")continue;
    for(let i=0;i<size;i++)for(let j=0;j<size;j++){
      if(isFinite(contactWall({x:from.x+i+.5,y:from.y+j+.5},{x:to.x+i+.5,y:to.y+j+.5},f)))return true;
    }
  }
  for (let dx = 0; dx < size; dx++) {
    for (let dy = 0; dy < size; dy++) {
      const x = from.x + dx, y = from.y + dy, u = to.x + dx, v = to.y + dy;
      if (x === u || y === v) {
        if (crossesEdge(walls, x, y, u, v)) return true;
        continue;
      }
      // 对角移动经过公共顶点，连到该点的任一段墙都挡住这一步。
      const vx = "V" + Math.max(x, u) + ",", hy = "," + Math.max(y, v);
      if (walls.has(vx + y) || walls.has(vx + v) ||
          walls.has("H" + x + hy) || walls.has("H" + u + hy)) return true;
    }
  }
  return false;
}

/** 棋子占地内部是否夹着格边墙（跨墙占格）。 */
export function insideEdge(walls: Walls, x: number, y: number, size = 1) {
  for(const key of walls){
    const f=segment(key);
    if(f && f.material!=="L" && insideFootprint(f,x,y,size))return true;
  }
  for (let i = 1; i < size; i++)
    for (let j = 0; j < size; j++)
      if (walls.has("H" + (x + j) + "," + (y + i)) || walls.has("V" + (x + i) + "," + (y + j))) return true;
  return false;
}
