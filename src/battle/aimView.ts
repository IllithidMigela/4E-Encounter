import type { AttackOption, Combatant } from "../types";
import { auraRadius, blastSquare, burstCells, cellsInRect, centerOf, closeBurstCells, interveningEnemies as aimEnemies,
  losBlocked, parseRange, planCharge, reachCells, tokenDistance, type Point } from "../engine";
import { coverLines, effectLine, reachableCells } from "./effectLine";

type Aim = {attackerId:string;attack:AttackOption};
interface MapInput {
  aim:Aim|null; hoverAim?:Aim|null; hoverCell:Point|null; aimOrigin:Point|null;
  combatants:Combatant[]; obstacles:Set<string>; cols:number; rows:number;
  chasm:Set<string>; difficult:Set<string>; water:Set<string>;
}

// 预览只参与绘制，正式瞄准优先，悬停期间不用地图上残留的指针位置。
export function buildAimView({aim,hoverAim,hoverCell,aimOrigin,combatants,obstacles,cols,rows,chasm,difficult,water}:MapInput) {
  const drawAim=aim ?? hoverAim;
  const drawCell=aim ? hoverCell : null;
  if (!drawAim) return null;
  const attacker = combatants.find((c) => c.cid === drawAim.attackerId && c.pos);
  if (!attacker || !attacker.pos) return null;
  const pr = parseRange(drawAim.attack.range);
  const aCenter = centerOf(attacker.pos, attacker.size);
  const blocked = new Set(obstacles);

  const out: {
    cells: Set<string>; // 强高亮：近战范围 / 近程爆发 / 区域爆发
    ringCells: Set<string>; // 弱提示：射程环
    lineTo: Point | null; // 效果线终点
    cover?:ReturnType<typeof coverLines>;
    trace: ReturnType<typeof effectLine>;
    lineOk: boolean;
    from: Point; // 效果线起点（攻击者中心 / 爆发起始格）
    origin: Point | null; // 近程爆发起始格（单独高亮）
    blastRect: { x: number; y: number; w: number; h: number } | null;
    previewPoint: Point | null; // 判定点（悬停格）：近程/区域爆发定位
    label: string;
  } = {
    cells: new Set(),
    ringCells: new Set(),
    lineTo: null,
    trace: null,
    lineOk: false,
    from: aCenter,
    origin: null,
    blastRect: null,
    previewPoint: null,
    label: "",
  };

  if(drawAim.attack.key==="es-act-charge" || drawAim.attack.charge){
    const ac=drawAim.attack.charge?.defMods.ac;
    const bonus=drawAim.attack.charge?"替代攻击"+(ac?"，冲锋期间 AC +"+ac:""):"攻击 +1";
    out.label="冲锋 · 选择目标，逐格靠近至少两格，"+bonus;
    const target=drawCell && combatants.find(t=>t.pos && drawCell.x>=t.pos.x && drawCell.x<t.pos.x+t.size &&
      drawCell.y>=t.pos.y && drawCell.y<t.pos.y+t.size);
    if(target && target.cid!==attacker.cid){
      const route=planCharge(attacker,target,combatants,cols,rows,blocked,chasm,difficult,water,drawAim.attack);
      out.label=route?"冲锋 · "+route.path.length+" 格，耗费 "+route.cost+" 点移动力，"+bonus:"没有合法冲锋路径";
      for(const p of route?.path??[])out.cells.add(p.x+","+p.y);
    }
  } else if (pr.type === "melee") {
    out.cells = reachCells(attacker.pos, attacker.size, pr.dist, cols, rows);
    out.label = `近战范围 ${pr.dist} 格`;
  } else if (pr.type === "ranged") {
    out.ringCells = burstCells(aCenter, pr.dist, cols, rows);
    out.lineTo = drawCell;
    if (drawCell) {
      const target = combatants.find(c => c.pos && drawCell.x >= c.pos.x && drawCell.x < c.pos.x+c.size &&
        drawCell.y >= c.pos.y && drawCell.y < c.pos.y+c.size);
      const pos=target?.pos ?? drawCell, size=target?.size ?? 1;
      if(target)out.cover=coverLines(attacker.pos,attacker.size,pos,size,blocked,aimEnemies(attacker,target,combatants));
      out.trace=effectLine(attacker.pos,pos,blocked,attacker.size,size);
      out.lineOk=!!out.trace && tokenDistance(attacker.pos,attacker.size,pos,size)<=pr.dist;
    }
    out.label = out.cover && drawCell ? tokenDistance(attacker.pos,attacker.size,drawCell,1)+"格 · "+({none:"无掩护",partial:"部分掩护 −2",superior:"超级掩护 −5",total:"无效果线"})[out.cover.cover]+" · "+out.cover.blocked+"/4 受阻" : `远程射程 ${pr.dist} 格（悬停查看效果线）`;
  } else if (pr.type === "close") {
    out.previewPoint = pr.areaKind === "blast" ? null : drawCell; // 冲击只显示覆盖范围
    if (pr.areaKind === "blast") {
      if (!aim) out.ringCells=reachCells(attacker.pos,attacker.size,pr.dist,cols,rows);
      out.blastRect = drawCell ? blastSquare(attacker.pos, attacker.size, pr.dist, drawCell, cols, rows) : null;
      if (out.blastRect) out.cells=reachableCells(attacker.pos,attacker.size,cellsInRect(out.blastRect),blocked);
      out.label = `近程冲击 ${pr.dist}（悬停预览，点击放置）`;
    } else {
      // 近程爆发：以使用者整个空间为起始格（大型生物爆发更大，与结算一致）
      const origin = (aim && aimOrigin) ?? attacker.pos;
      out.origin = origin;
      out.from = origin;
      out.cells = reachableCells(attacker.pos, attacker.size,closeBurstCells(attacker.pos, attacker.size, pr.dist, cols, rows),blocked);
      out.label = `近程爆发 ${pr.dist}（以使用者空间为起始格）`;
    }
  } else if (pr.type === "area") {
    out.ringCells = burstCells(aCenter, pr.dist, cols, rows);
    out.lineTo = drawCell;
    out.lineOk = !!drawCell && tokenDistance(attacker.pos, attacker.size, drawCell, 1) <= pr.dist && !losBlocked(attacker.pos, drawCell, blocked, attacker.size);
    if (drawCell && out.lineOk) out.trace=effectLine(attacker.pos,drawCell,blocked,attacker.size);
    if (drawCell && out.lineOk) out.cells = reachableCells(drawCell,1,burstCells(drawCell, pr.areaSize ?? pr.dist, cols, rows),blocked);
    out.previewPoint = drawCell; // 判定点：悬停格整格高亮
    out.label = `区域爆发 ${pr.areaSize ?? pr.dist}（射程 ${pr.dist}，悬停预览）`;
  } else {
    const radius=auraRadius(drawAim.attack.range);
    if (!aim && radius!==null) {
      out.cells=reachableCells(attacker.pos,attacker.size,closeBurstCells(attacker.pos,attacker.size,radius,cols,rows),blocked);
    } else if (!aim && /自身|自己/.test(drawAim.attack.range)) {
      out.cells=cellsInRect({...attacker.pos,w:attacker.size,h:attacker.size});
    }
    out.label = `无法解析射程：${drawAim.attack.range}`;
  }
  return out;
}
