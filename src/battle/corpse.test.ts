import { expect, it } from "vitest";
import { affectedIn, isDead, rushShift } from "../engine";
import type { Combatant } from "../types";

const unit = (cid:string, x:number, hp:number) =>
  ({ cid, kind:"monster", pos:{x,y:0}, size:1, hp, bloodied:10, speed:6, conditions:[] } as unknown as Combatant);

it("同格尸体不进入范围目标，濒死角色和复活者仍在场", () => {
  const dead = unit("dead",1,0);
  const pc:Combatant = {...unit("pc",1,0),kind:"pc"};
  const cells = new Set(["1,0"]);
  expect(affectedIn([dead,pc],cells)).toEqual([pc]);
  expect(isDead({...pc,hp:-10})).toBe(true);
  dead.hp = 1;
  expect(affectedIn([dead,pc],cells)).toEqual([dead,pc]);
});

it("冲撞跟进可停在尸体格，活体仍会阻挡", () => {
  const actor=unit("a",0,10), victim=unit("b",1,10), other=unit("c",1,0);
  const step=()=>rushShift(actor,victim,{x:2,y:0},[actor,victim,other],3,1,new Set(),new Set());
  expect(step()).toEqual({x:1,y:0});
  other.hp=1;
  expect(step()).toBeUndefined();
});
