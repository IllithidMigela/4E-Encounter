import type {Workflow} from "../types";
export interface CompiledEntry {
  id: string;
  name: string;
  sourceText: string;
  workflow: Workflow;
  savedAt: number;
}

export function decodeLibrary(raw:string|null) {
  const entries:CompiledEntry[]=[];
  const ids=new Set<string>();
  let readonly=false;
  try {
    const parsed:unknown=JSON.parse(raw??"[]");
    if(!Array.isArray(parsed))return {entries,readonly:true};
    for(const e of parsed){
      if(!e || typeof e.id!=="string" || !e.id.trim() || ids.has(e.id) ||
        typeof e.name!=="string" || !e.workflow || typeof e.workflow!=="object" ||
        !Array.isArray(e.workflow.steps) || e.workflow.id!==e.id){
        readonly=true;
        continue;
      }
      ids.add(e.id);
      entries.push(e);
    }
  }catch{readonly=true}
  return {entries,readonly};
}
