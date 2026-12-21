import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect,it } from "vitest";
import EntryCard from "../4ebuild/sheet/EntryCard";
import type { Entry } from "../4ebuild/data/types";
import { responseCard } from "./ResponsePreview";

it.each([
  ["power","痛苦共情 Sympathetic Agony","power-card"],
  ["equipment","指挥头环 Command Circlet","item-card"],
])("响应预览使用完整 %s 卡片",(category,id,cls)=>{
  const data=JSON.parse(readFileSync(new URL("../../public/data/categories/"+category+".json",import.meta.url),"utf8")) as Entry[];
  const key=category==="equipment"?"item:"+id:id;
  const book=new Map([[key,data.find(e=>e.id===id)!]]);
  const entry=responseCard(book,"pcp-"+key+(category==="equipment"?":0":""));
  expect(entry?.id).toBe(id);
  const html=renderToStaticMarkup(<EntryCard entry={entry!}/>);
  expect(html).toContain(cls);
  expect(html).toContain(id.split(" ")[0]);
  expect(html).toContain("触发");
});
