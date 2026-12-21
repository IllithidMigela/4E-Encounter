import { expect,it } from "vitest";
import { cardFields,applyCard,applyGroupCard } from "./monsterCardEdit";
import { parseCreature } from "./monsterParse";

const sourceText = `<div class=creature>
<div class="bold font-size-h4 bg-title"><span>测试</span><span>12级 蛮战</span></div>
<div><span>''生命值'' 140；''重伤'' 70</span><span>''先攻'' +11</span></div>
<div><span>''AC'' 24，''强韧'' 25，''反射'' 24，''意志'' 23</span></div>
<div class="bold font-size-h4 bg-category">标准动作</div>
<div class="bold bg-power">{{$:/dnd/images/meleebasic}}爪击✦遭遇</div>
<div class="description">攻击：近战 1（一个生物）+17 vs. AC<br>命中：2d8 + 6伤害。</div>
<div class="bold bg-power">双重攻击✦随意</div>
<div class="description">效果：对一个目标进行两次爪击攻击。</div></div>`;
const c=parseCreature({id:"test",name:"测试",tags:[],category:"creature",sourceText})!;
const fields=cardFields(c);
it("改名保留原键、图标与引用次数",()=>{
  const patch=applyCard(c,fields,fields.map(f=>f.value==="爪击"?"利爪":f.value));
  expect(patch.attacks[0]).toMatchObject({key:c.attacks[0].key,name:"利爪",freq:"遭遇"});
  expect(patch.attacks[1].multiRefs).toEqual([{name:"利爪",count:2}]);
  expect(patch.rawText).toContain("meleebasic}}利爪✦遭遇");
});
it("批量改属性保留已损生命且不改原卡",()=>{
  const patch=applyCard({...c,hp:77},fields,fields.map(f=>f.label==="生命值"?"180":f.label==="AC"?"29":f.value));
  expect(patch).toMatchObject({hp:77,maxHp:180,ac:29});
  expect(c.ac).toBe(24);
  expect(()=>applyCard(c,fields,fields.map(f=>f.label==="威能名称"?"":f.value))).toThrow();
});

it("批量改名和调整生命上限保留各自伤势、防御及威能键",()=>{
  const other={...c,hp:34,ac:29,attacks:c.attacks.map(a=>({...a,key:"other-"+a.key}))};
  const values=fields.map(f=>f.label==="生命值"?"180":f.label==="怪物名称"?"斧骑士":f.value);
  const [first,second]=applyGroupCard({...c,hp:c.maxHp},[{...c,hp:c.maxHp},other],values);
  expect(first).toMatchObject({name:"斧骑士",maxHp:180,hp:180});
  expect({...other,...second}).toMatchObject({name:"斧骑士",maxHp:180,hp:34,ac:29});
  expect(second.attacks?.[0].key).toBe(other.attacks[0].key);
});
it("同名怪物威能不匹配时不套用错误的字段",()=>{
  expect(()=>applyGroupCard(c,[c,{...c,rawText:sourceText.replace("爪击","斧击")}],fields.map(f=>f.value))).toThrow("威能名称不同");
});
