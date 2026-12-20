import { describe, expect, it } from "vitest";
import { effectLine, firstWallHit, reachableCells, coverLines } from "./effectLine";
import { losBlocked, coverOf, forcedMoveReach, interveningEnemies } from "../engine";
import { makeMap, hasLineOfEffect, hasLineOfSight } from "../core/map";
import { areaCells } from "./manualAreas";
import { recheckAttack } from "./recheckAttack";
import type { Combatant } from "../types";

const a={x:0,y:0}, b={x:2,y:1};
describe("效果线和掩护",()=>{
  it("中心受阻时找到其它连线，交换起终点判定一致",()=>{
    const walls=new Set(["1,1"]);
    expect(firstWallHit({x:.5,y:.5},{x:2.5,y:1.5},walls)).not.toBeNull();
    for(const [from,to] of [[a,b],[b,a]]) {
      const line=effectLine(from,to,walls)!;
      expect(firstWallHit(line.start,line.end,walls)).toBeNull();
      expect(losBlocked(from,to,walls)).toBe(false);
    }
    expect(recheckAttack("远程10",{pos:a,size:1},{pos:b,size:1},walls)).toBeUndefined();
  });
  it("四角全阻但仍有窄缝时为超级掩护",()=>{
    const walls=new Set(["3,1","4,3"]), end={x:9,y:5};
    expect(coverOf(a,1,end,1,walls)).toEqual({cover:"superior",blocked:4});
    const line=effectLine(a,end,walls)!;
    expect(firstWallHit(line.start,line.end,walls)).toBeNull();
  });
  it("完整屏障阻断所有连线，大型生物可利用其它占格",()=>{
    const walls=new Set(["V1,0","V1,1"]);
    expect(coverOf(a,1,b,1,walls).cover).toBe("total");
    // 贴起点时最陡的线也只能擦到端点；移到目标侧后，大型棋子下排露出。
    expect(losBlocked(a,b,walls,1,2)).toBe(true);
    const nearTarget=new Set(["V2,0","V2,1"]);
    expect(losBlocked(a,b,nearTarget)).toBe(true);
    expect(losBlocked(a,b,nearTarget,1,2)).toBe(false);
    expect(losBlocked(b,a,nearTarget,2,1)).toBe(false);
  });
  it("最佳角不劣于指定角，沿墙边的掩护线不计阻挡",()=>{
    const walls=new Set(["1,0"]);
    const best=coverLines(a,1,b,1,walls);
    expect(best.blocked).toBe(0);
    expect(coverLines(a,1,b,1,walls,undefined,0).blocked).toBeGreaterThan(0);
  });
  it("透明墙阻挡效果线，雾只影响视线，矮墙只提供部分掩护",()=>{
    const map=makeMap(6,6), end={x:2,y:0};
    map.obstacles=new Set(["1,0","T1,0"]);
    expect(hasLineOfEffect(map,a,end)).toBe(false);
    expect(hasLineOfSight(map,a,end)).toBe(true);
    map.obstacles=new Set(["L1,0"]);
    map.sightBlocking.add("1,0");
    expect(hasLineOfEffect(map,a,end)).toBe(true);
    expect(hasLineOfSight(map,a,end)).toBe(false);
    expect(coverOf(a,1,end,1,map.obstacles).cover).toBe("partial");
  });
  it("远程仅计中间敌人，盟友不计，生物不截断效果线",()=>{
    const actor={cid:"a",kind:"pc",pos:a,size:1} as Combatant;
    const target={cid:"b",kind:"monster",pos:{x:3,y:0},size:1} as Combatant;
    const all=[actor,target,{...actor,cid:"ally",pos:{x:1,y:0}},{...target,cid:"enemy",pos:{x:2,y:0}}];
    const enemies=interveningEnemies(actor,target,all);
    expect([...enemies]).toEqual(["2,0"]);
    expect(coverOf(a,1,target.pos!,1,new Set(),enemies).cover).toBe("partial");
    expect(coverOf(a,1,target.pos!,1,new Set()).cover).toBe("none");
  });
  it("区域逐格过滤；强制移动不能将目标推到来源无法连通的格子",()=>{
    const walls=new Set(["1,0"]);
    expect([...reachableCells(a,1,new Set(["1,0","2,0","2,1"]),walls)]).toEqual(["2,1"]);
    expect(areaCells({mode:"burst",radius:3,size:1,timing:"none"},a,6,6,walls).has("2,0")).toBe(false);
    expect(forcedMoveReach(b,1,{dx:0,dy:-1},1,6,6,()=>false,walls,{pos:a,size:1})).toBe(0);
  });
});
