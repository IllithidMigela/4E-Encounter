import { afterEach, describe, expect, it, vi } from "vitest";
import { checkWorkflow, compileRuleText, dryRun, extractJson, validateWorkflow } from "./compiler";
import type { Workflow } from "../types";

it("拒绝无条件、嵌套空条件和畸形分支", () => {
  for (const arg of [{}, {when:{all:[{}]}}, {when:{has:"marked"},else:1}]) {
    expect(validateWorkflow({steps:[{op:"if",then:[],...arg}]}).errors.length).toBeGreaterThan(0);
  }
});
const good = {
  name: "冰霜之爪",
  trigger: "onHit",
  steps: [
    { op: "dealDamage", target: "$target", expr: "1d8+4", type: ["cold"] },
    { op: "applyCondition", target: "$target", condition: "slowed", expires: { kind: "save" } },
  ],
};

afterEach(() => vi.unstubAllGlobals());

it("拒绝小模型返回的非法骰式、目标、时点与位移", () => {
  for (const step of [
    {op:"roll",expr:"2d0"}, {op:"dealDamage",target:"$target",expr:"未知"},
    {op:"heal",target:[],amount:5}, {op:"moveForced",target:"$target",dx:1},
    {op:"applyCondition",target:"$target",condition:"slowed",expires:{kind:"turn"}},
  ]) expect(validateWorkflow({steps:[step]}).workflow).toBeUndefined();
});

it("复合房规保留条件、时点与需要 DM 决定的推离方向", () => {
  const result = validateWorkflow({trigger:"manual",steps:[
    {op:"dealDamage",target:"$target",expr:"5",type:["cold"]},
    {op:"applyCondition",target:"$target",condition:"slowed",expires:{kind:"turn",owner:"target",phase:"end",offset:1}},
    {op:"if",when:{has:"bloodied",target:"$source"},then:[{op:"manual",raw:"选择推离方向，移动 2 格"}]},
  ]});
  expect(result.errors).toEqual([]);
  expect(result.workflow?.steps).toHaveLength(3);
});

describe("编译产物提取与校验", () => {
  it("容忍代码围栏与多余文本", () => {
    expect(extractJson("```json\n{\"a\":1}\n```")).toEqual({ a: 1 });
    expect(extractJson("结果如下：{\"a\":1} 以上")).toEqual({ a: 1 });
  });

  it("合法工作流通过校验并补齐 id", () => {
    const { workflow, errors } = validateWorkflow(good);
    expect(errors).toEqual([]);
    expect(workflow?.id).toMatch(/^ai-/);
  });

  it("拒绝未知指令：AI 不能发明新指令", () => {
    const { errors } = validateWorkflow({ steps: [{ op: "modifyCoreRule", value: 1 }] });
    expect(errors[0]).toContain("未知指令");
  });

  it("拒绝无效时点与空 steps", () => {
    expect(validateWorkflow({ steps: [] }).errors[0]).toContain("steps");
    const r = validateWorkflow({ steps: [{ op: "applyCondition", target: "$target", condition: "slowed", expires: { kind: "whenever" } }] });
    expect(r.errors[0]).toContain("时点无效");
  });

  it("校验新增修正、临时生命与持续伤害指令的字段", () => {
    const valid = validateWorkflow({
      steps: [
        { op: "setTempHp", target: "$target", amount: 8 },
        { op: "adjustDefense", target: "$target", defense: "all", value: 2, expires: { kind: "save" } },
        { op: "adjustAttack", target: "$target", value: -2, expires: { kind: "turn", owner: "source", phase: "end", offset: 1 } },
        { op: "removeOngoing", target: "$target", type: ["fire"] },
      ],
    });
    expect(valid.errors).toEqual([]);

    const invalid = validateWorkflow({
      steps: [
        { op: "setTempHp", target: "$target", amount: "8" },
        { op: "adjustDefense", target: "$target", defense: "dex", value: 2, expires: { kind: "save" } },
        { op: "adjustAttack", target: "$target", value: -2 },
        { op: "removeOngoing", target: "$target", type: "fire" },
      ],
    });
    expect(invalid.errors.join("\n")).toContain("数值 amount");
    expect(invalid.errors.join("\n")).toContain("defense 无效");
    expect(invalid.errors.join("\n")).toContain("expires 时点无效");
    expect(invalid.errors.join("\n")).toContain("type 必须是字符串数组");
  });
});

describe("沙盒干跑", () => {
  it("统计执行节点并挑出 manual 片段", () => {
    const wf: Workflow = {
      id: "t", name: "t", trigger: "onHit",
      steps: [
        { op: "dealDamage", target: "$target", expr: "1d8+4", manual: 5 },
        { op: "manual", raw: "目标直到其下回合结束前不能传送（未编译）" },
      ],
    };
    const report = dryRun(wf);
    expect(report.executed).toBe(2);
    expect(report.manual[0]).toContain("不能传送");
    expect(report.warnings).toEqual([]);
  });
});

describe("编译入口（mock 模型服务）", () => {
  it("成功：返回工作流与干跑报告", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(good) } }] }), { status: 200 })));
    const r = await compileRuleText("命中：1d8+4 寒冷伤害，目标迟缓（豁免终止）。");
    expect(r.ok).toBe(true);
    expect(r.workflow?.name).toBe("冰霜之爪");
    expect(r.report?.executed).toBe(2);
  });

  it("模型服务报错时原样带出错误信息", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "尚未配置模型" }), { status: 400 })));
    const r = await compileRuleText("任意");
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain("尚未配置模型");
  });

  it("输出非法 JSON 时不产生工作流", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "我无法理解" } }] }), { status: 200 })));
    const r = await compileRuleText("任意");
    expect(r.ok).toBe(false);
    expect(r.workflow).toBeUndefined();
  });
});

describe("工作流统一试运行",()=>{
  it("损坏缓存不执行",()=>{
    for(const data of [null,{...good,sourceText:{}},{steps:[{op:"unknown"}]}]){
      const result=checkWorkflow(data);
      expect(result.ok).toBe(false);
      expect(result.workflow).toBeUndefined();
    }
  });
  it("试运行不消耗战斗随机源，保留人工裁决",()=>{
    const spy=vi.spyOn(Math,"random").mockImplementation(()=>{throw Error("不应调用")});
    try {
      const r=checkWorkflow({...good,steps:[...good.steps,{op:"manual",raw:"DM 决定落点"}]});
      expect(r.ok).toBe(true);
      expect(r.report?.manual.join(" ")).toContain("DM 决定落点");
      expect(spy).not.toHaveBeenCalled();
    } finally {spy.mockRestore()}
  });
  it("展开成本超过上限不缓存为可执行工作流",()=>{
    const over=Array(100).fill("m1");
    const r=checkWorkflow({steps:[{op:"forEach",over,do:[{op:"forEach",over,do:[{op:"roll",expr:"1d20"}]}]}]});
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toContain("4096");
  });
  it("运行时异常不判为成功",()=>{
    const fail=vi.spyOn(globalThis,"structuredClone").mockImplementationOnce(()=>{throw Error("无法复制")});
    try{
      const r=checkWorkflow(good);
      expect(r.ok).toBe(false);
      expect(r.errors.join(" ")).toContain("无法复制");
      expect(r.workflow).toBeUndefined();
    }finally{fail.mockRestore()}
  });
});

it("拒绝执行器会忽略的条件及错误类型，包含未走到的分支", () => {
  const damage = { op:"dealDamage", target:"$target", expr:"10" };
  for (const extra of [{when:{has:"slowed"}}, {halfAfterMods:"false"}]) {
    const result = checkWorkflow({steps:[{op:"if",when:{has:"slowed"},then:[{...damage,...extra}]}]});
    expect(result.errors.join(" ")).toContain("steps[0].then[0]." + Object.keys(extra)[0]);
    expect(result.workflow).toBeUndefined();
  }
  expect(checkWorkflow({steps:[{...damage,halfAfterMods:false}]}).ok).toBe(true);
  expect(checkWorkflow({...good, oncePerTurn:true}).ok).toBe(false);
  expect(checkWorkflow({steps:[{...good.steps[1],expires:{kind:"save",owner:"source"}}]}).ok).toBe(false);
});
