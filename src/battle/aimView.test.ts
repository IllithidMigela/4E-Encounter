import { expect,it } from "vitest";
import type { AttackOption, Combatant } from "../types";
import { buildAimView } from "./aimView";

const actor={cid:"actor",pos:{x:5,y:5},size:1} as Combatant;
const input={
  aim:null,hoverCell:{x:4,y:4},aimOrigin:null,combatants:[actor],cols:12,rows:12,
  obstacles:new Set<string>(),chasm:new Set<string>(),difficult:new Set<string>(),water:new Set<string>(),
};
const power=(range:string)=>({attackerId:actor.cid,attack:{key:"test",range} as AttackOption});
const preview=(range:string)=>buildAimView({...input,hoverAim:power(range)})!;

it("触及和爆发预览与正式瞄准使用同一批格子",()=>{
  for(const range of ["近战2","近程爆发2"]){
    const p=preview(range);
    expect(p.cells).toEqual(buildAimView({...input,aim:power(range)})!.cells);
    expect(p.cells.size).toBe(24);
    expect(p.cells.has("5,5")).toBe(false);
  }
});
it("未选方向和落点时仅显示可达范围，不采用上一次光标格",()=>{
  for(const range of ["近程冲击3","区域3爆发1","远程3"]){
    const p=preview(range);
    expect(p.ringCells.has("8,5")).toBe(true);
    expect(p.cells.size).toBe(0);
    expect(p.lineTo).toBeNull();
  }
});
it("离开清除预览，正式瞄准优先，未上图不显示",()=>{
  expect(buildAimView(input)).toBeNull();
  expect(buildAimView({...input,hoverAim:power("远程10"),aim:power("近战1")})!.cells.size).toBe(8);
  expect(buildAimView({...input,combatants:[],hoverAim:power("近战1")})).toBeNull();
  expect(preview("自身").cells).toEqual(new Set(["5,5"]));
  expect(preview("灵气1").cells.size).toBe(8);
});
