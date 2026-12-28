import type {AttackResolution} from "../AttackDialog";
import {isDead} from "../engine";
import type {RollEvent} from "../rollHistory";
import type {RollBranch} from "../rollBranches";
import type {Combatant,LogEntry} from "../types";
import {cancelStep,completeStep,currentStep,MAX_STEP_DEPTH,pushStep,snapshotData,startAction,type Action} from "./actionStack";
import type {PowerCharge,PowerRecord} from "./declaration";
import {attackOptions,rollIdentity,strike,type DiceInput,type ExtraScene} from "./extraStrike";
import type {DamageReceipt} from "./quickDamage";
import {applyResponses,attackResponses,resolveTurnResponse,responseName,reviewResponse,type ResponseEvent} from "./turnResponse";
import {segmentRule,segmentViolation} from "./segmentTargets";
import {stopMatch,type MoveStop} from "./movingAttack";

export type ExtraRoot={record:PowerRecord; stop?:MoveStop; events:ResponseEvent[]; parent?:AttackResolution};
export type ExtraChoice = "decline" | "review" | {target:string; input?:DiceInput};
type Answer={step:string; choice:ExtraChoice; rolls:RollEvent[][]};
type Decision={
  holder:string; key:string; title:string; source:string; targets:{id:string;name:string}[];
  reason?:string; inputDice:boolean; basis?:string;
};
type Result={events:ResponseEvent[]} | {target:string; attacks:{hit:boolean;damage:number}[]} | {finished:true};
export type ExtraAction=Action<ExtraRoot & {answers:Answer[]},Decision,PowerCharge,Result>;
export type ExtraLog=Pick<LogEntry,"text"|"tone"|"actorId"|"power"|"targetIds"|"dice">;
export type ExtraBatch={
  action:ExtraAction; changes:Combatant[]; logs:ExtraLog[]; receipts:DamageReceipt[]; events:ResponseEvent[];
};

export function hasExtra(events:ResponseEvent[],units:Combatant[]){
  const field=new Map(units.map(c=>[c.cid,c]));
  return events.some(e=>attackResponses(e,field,"probe").length>0);
}

export function extraPrompt(action:ExtraAction) {
  return action.steps.length ? currentStep(action).pending : null;
}

function replayDice(branches:RollBranch[],parent:AttackResolution|undefined,key:string) {
  const origin=parent?.dice?.[0];
  if (!origin?.branch || origin.choice!=="correct") return;
  const [branch,node]=origin.branch.split("/");
  const steps=branches.find(b=>b.id===branch)?.nodes[Number(node)]?.steps;
  return steps?.find(s=>s.dice?.[0]?.reactionKey===key)?.dice;
}

/**
 * 写集在父行动的已付、已扣血状态上重建。等候期间不提交子攻击，保存的是栈、答案和原骰。
 * 恢复或回答时先用已确认的答案重走到同一暂停点，核对父子编号和选项。重走绝不掷新骰。
 */
function run(root:ExtraRoot,scene:ExtraScene,answers:Answer[],resume?:{choice?:ExtraChoice;branches:RollBranch[]}) {
  const {record,events,parent,stop}=root;
  const {adjustments:_draft,...settled}=parent??{};
  const input=snapshotData<ExtraAction["input"]>({record,events,stop,parent:parent?settled as AttackResolution:undefined,answers:[]});
  let action=startAction<ExtraAction["input"],Decision,PowerCharge,Result>({
    id:record.id,rootKind:stop?"move":"attack",actor:record.actor,targets:[...record.targets],
    rule:{id:record.key,revision:JSON.stringify(stop??parent?.attack??record.key)},inputVersion:record.moment.version,
    paid:snapshotData(record.charges),reserved:[],eligible:[],diceRefs:parent?.dice?.map(d=>d.id)??[],input,
  });
  if (!stop) action=completeStep(pushStep(action,"damage","damage"),"damage",{status:"success",value:{events:input.events}});
  const field=new Map(scene.units.map(c=>[c.cid,c]));
  const logs:ExtraLog[]=[],receipts:DamageReceipt[]=[],emitted:ResponseEvent[]=[];
  let serial=0,choice=resume?.choice;
  function readDecision(step:string,automatic?:string) {
    const known=answers[action.input.answers.length];
    if (known && known.step!==step) throw Error("额外攻击步骤不匹配");
    const decision=known?.choice??(resume && automatic ? {target:automatic} : choice);
    if (!decision) return;
    if (!known && !automatic) choice=undefined;
    const answer:Answer={step,choice:snapshotData(decision),rolls:[]};
    action.input.answers.push(answer);
    return {known,decision,answer};
  }
  const moving=stop && stopMatch(record,field.get(record.actor)!,stop);
  const chosen:string[]=[];
  function visit(batch:(ResponseEvent|{type:"moveStop";cid:string})[]):boolean {
    for (const [index,event] of batch.entries()) {
      const occurrence=JSON.stringify([record.id,currentStep(action).id,index]);
      const offers=()=>event.type==="moveStop"?[moving!]:attackResponses(event,field,occurrence);
      const options=offers();
      for (const option of options) {
        const {holderId,power}=option;
        // 同一事件的前项可能已经用掉额度、消灭目标或改变条件。
        const hit=offers().find(h=>h.holderId===holderId && h.power===power);
        if (!hit) continue;
        const holder=field.get(holderId)!, actor=field.get(event.cid)!;
        const entry=stop?.journey.entries?.length;
        const step=(entry?"entry-"+entry+"-":"")+"extra-"+(++serial);
        const source="source" in event && event.source ? field.get(event.source) : undefined;
        const participants=[...new Set([holder,actor,...(source?[source]:[])])];
        const hidden=participants.some(c=>c.rosterHidden);
        const atStop="stop" in hit;
        const offer="reason" in hit ? {reason:hit.reason} : attackOptions(hit,field,scene,record.moment.active)
          ?? (atStop?{reason:"没有合法目标或引用攻击可用次数不足"}:undefined);
        if (!offer) {
          action=completeStep(pushStep(action,step,"extraAttack"),step,{status:"noOptions"});
          continue;
        }
        const repeated=action.steps.some(s=>s.pending?.holder===holderId && s.pending.key===power.key);
        const blocked=repeated?"同一攻击递归触发":action.steps.length>=MAX_STEP_DEPTH-1?"已达嵌套上限":
          "reason" in offer?offer.reason:undefined;
        const distinct=atStop && power.movingAttack?.segmentCounts;
        const targets=blocked?[]:(offer.targets??[]).filter(t=>!distinct ||
          !segmentViolation(segmentRule(power),[...chosen,t.cid],id=>field.get(id)));
        if (distinct && chosen.length && !targets.length) continue;
        const reason=blocked??(offer.prelude?"请先裁决原文的前置动作，本步只结算攻击":undefined);
        const mask=hidden || targets.some(t=>t.rosterHidden);
        const prompt:Decision=snapshotData({
          holder:holderId,key:power.key,
          title:mask?"【隐藏特性】":holder.name+"【"+power.name+"】"+
            (distinct?"第 "+(chosen.length+1)+" / "+(stop?.journey.segments??1)+" 段":"")+
            (offer.ref?" → "+offer.ref.name:""),
          source:mask?"请 DM 核对隐藏条目":power.effectText+(offer.prelude?" "+offer.ref?.effectText:""),
          targets:targets.map(t=>({id:t.cid,name:responseName(t)})),
          reason,inputDice:!!scene.inputDice,...(atStop?{basis:hit.basis}:{}),
        });
        action.eligible.push({actor:holderId,key:power.key});
        action=pushStep(action,step,atStop?"moveAttack":"extraAttack",prompt);
        const ask=atStop || !!reason || targets.length!==1 || scene.manual || scene.inputDice || (offer.ref?.attack!=null &&
          "rule" in hit && hit.rule.action==="immediate");
        const answerAtStep=readDecision(step,ask?undefined:targets[0].cid);
        if (!answerAtStep) return false;
        const {known,decision,answer}=answerAtStep;
        if (decision==="decline") {
          if (atStop) logs.push({text:(entry?"放弃进入空间攻击":"放弃停点攻击")+" · "+hit.basis,tone:"normal"});
          action=cancelStep(action,step);
          continue;
        }
        if (decision==="review") {
          if (!blocked) throw Error("本步骤需要选择目标");
          const note=reviewResponse(holder,actor,power,blocked);
          logs.push({text:hidden?"【隐藏特性】额外攻击待 DM 裁决":note.text,tone:"warn"});
          action=completeStep(action,step,{status:"failed",reason:blocked});
          continue;
        }
        const target=targets.find(c=>c.cid===decision.target);
        if (!target || blocked || !offer.ref || !offer.cost || "reason" in hit) throw Error("额外攻击目标无效");
        if (atStop) chosen.push(target.cid);
        const {ref,cost}=offer;
        const dice=decision.input;
        if (dice && (!Number.isSafeInteger(dice.d20) || dice.d20<1 || dice.d20>20 ||
            (dice.damage!=null && (!Number.isSafeInteger(dice.damage)||dice.damage<0)))) throw Error("手填骰值无效");
        const masked=hidden || !!target.rosterHidden;
        let occurrenceCount=1;
        if (!atStop) {
          const triggered=resolveTurnResponse(hit,field,hit.attack);
          if (!triggered) throw Error("额外攻击资格已失效");
          for (const c of triggered.writes) field.set(c.cid,c);
          const history=field.get(holderId)!.turnResponseHistory![power.key];
          history.participants=[...new Set([...participants.map(c=>c.cid),target.cid])];
          history.hidden=masked;
          occurrenceCount=history.count;
        }
        const owner=field.get(holderId)!;
        field.set(holderId,{...owner,powerUses:cost.uses,actionBudget:cost.budget});
        action.paid.push(...cost.charges);
        const attacks:{hit:boolean;damage:number}[]=[];
        const children:ResponseEvent[]=[],reviews:string[]=[];
        for (let i=0;i<(hit.attack.maxAttacks??1);i++) {
          if (isDead(field.get(target.cid)!)) break;
          const key=rollIdentity(record,hit,target.cid,step,i);
          const saved=known?known.rolls[i]:!dice && resume?replayDice(resume.branches,parent,key):undefined;
          if (known && !saved) throw Error("额外攻击骰值缺失");
          const r=strike(scene,field,record,hit,ref,target.cid,step,i,saved,dice);
          answer.rolls.push(snapshotData(r.rolls));
          action.diceRefs.push(...r.rolls.map(e=>e.id));
          receipts.push(...r.receipts);
          attacks.push({hit:r.hit,damage:r.damage});
          if (r.reviews.length) {
            const detail=masked || scene.units.some(c=>c.rosterHidden) ? "【隐藏特性】" :
              r.reviews.map(review=>review.text).join("；");
            reviews.push(detail+" · 受伤响应待 DM 裁决，仅结算本次攻击，未写入附加响应");
          }
          const count="第 "+occurrenceCount+" 次"+(hit.attack.maxAttacks?" · 第 "+(i+1)+" 击":"");
          const label=masked?"【隐藏特性】":holder.name+"【"+power.name+"】→ "+target.name+"【"+ref.name+"】";
          logs.push({text:label+(atStop?(entry?" 进入空间攻击 · ":" 停点攻击 · ")+hit.basis:" 额外攻击"+count)+" · "+r.text+(masked?"":"。原文「"+power.effectText+"」"),
            tone:r.hit?"hit":"miss",...(masked?{}:{actorId:holderId,power:ref.name,targetIds:[target.cid],dice:r.rolls})});
          for (const e of r.events) {
            emitted.push(e);
            children.push(e);
            const board=scene.facts?.auras===false ? undefined : {cols:scene.cols,rows:scene.rows,blocked:scene.walls};
            if (!scene.manual) for (const note of applyResponses(e,field,undefined,true,board)) {
              if (note.review) reviews.push(masked?"【隐藏特性】受击响应待 DM 裁决":note.text);
              else logs.push({text:masked?"【隐藏特性】受击响应":note.text,tone:"normal"});
            }
            else if (e.type==="firstBloodied") field.set(e.cid,{...field.get(e.cid)!,bloodiedThisEncounter:true});
          }
        }
        // 子攻击可能再命中带有未绑定条件的卡。先保存已经掷过的骰值，再逐条停下，不替 DM 接受。
        for (const [i,text] of reviews.entries()) {
          const id=step+"-review-"+i;
          action=pushStep(action,id,"review",{holder:holderId,key:power.key,title:"额外攻击后的响应",
            source:text,targets:[],reason:"须核对附加响应",inputDice:false});
          const next=readDecision(id);
          if (!next) return false;
          if (next.decision==="review") {
            logs.push({text,tone:"warn"});
            action=completeStep(action,id,{status:"failed",reason:"待 DM 裁决"});
          } else if (next.decision==="decline") action=cancelStep(action,id);
          else throw Error("额外响应需要裁决");
        }
        if (!visit(children)) return false;
        action=completeStep(action,step,{status:"success",value:{target:target.cid,attacks}});
      }
    }
    return true;
  }
  let finished=visit(moving?[moving.event]:input.events);
  if (moving && finished && chosen.length===1 && stop?.journey.segments===2)
    finished=visit([moving.event]);
  if (choice || answers.length>action.input.answers.length) throw Error("额外攻击回答已过期");
  if (finished) action=completeStep(action,action.id,{status:"success",value:{finished:true}});
  return {action,changes:scene.units.flatMap(c=>field.get(c.cid)===c?[]:[field.get(c.cid)!]),logs,receipts,events:emitted};
}

export function startExtra(root:ExtraRoot,scene:ExtraScene,branches:RollBranch[]=[]):ExtraBatch {
  return run(root,scene,[],{branches});
}

export function restoreExtra(action:ExtraAction,scene:ExtraScene) {
  const replay=run(action.input,scene,action.input.answers);
  if (!extraPrompt(action) || JSON.stringify(replay.action)!==JSON.stringify(action)) throw Error("额外攻击暂停点不一致");
  return replay;
}

export function answerExtra(action:ExtraAction,scene:ExtraScene,choice:ExtraChoice,branches:RollBranch[]=[]):ExtraBatch {
  restoreExtra(action,scene);
  return run(action.input,scene,action.input.answers,{choice,branches});
}
