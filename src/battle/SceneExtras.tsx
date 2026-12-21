import { useRef,useState } from "react";
import type { MapText } from "../types";

const defaults={S:"#4a443d",T:"#318eab",L:"#996e38"};
const labels={S:"实体墙",T:"透明墙",L:"矮墙"};
export type WallPalette=Partial<typeof defaults>;
const keys=Object.keys(labels) as (keyof WallPalette)[];
export function readPalette(value:unknown):WallPalette{
  const result:WallPalette={};
  if(value && typeof value==="object") for(const key of keys){
    const color=(value as WallPalette)[key];
    if(typeof color==="string" && /^#[0-9a-f]{6}$/i.test(color))result[key]=color;
  }
  return result;
}

async function decodeImage(file:File){
  if(!["image/png","image/webp","image/jpeg"].includes(file.type)) throw Error("请选择 PNG、JPG 或 WebP 图片");
  const bitmap=await createImageBitmap(file);
  try{
    const ratio=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
    canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
    canvas.getContext("2d")!.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return {image:canvas.toDataURL("image/webp",0.9),aspect:canvas.width/canvas.height};
  }finally{bitmap.close()}
}

export default function SceneExtras({palette,change,insert,edit,cols,rows,cell}:{
  palette:WallPalette; change:(value:WallPalette)=>void; insert:(note:MapText)=>void; edit:()=>void;
  cols:number;rows:number;cell:number;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function add(file:File){
    setBusy(true);setError("");
    try{
      const {image,aspect}=await decodeImage(file);
      if(!dialog.current?.open)return;
      const width=Math.min(5*cell,cols*cell*.8,rows*cell*.8*aspect);
      insert({id:crypto.randomUUID?.()??Date.now().toString(36),image,text:"场景插图",x:cols/2,y:rows/2,width:Math.max(42,width),height:Math.max(30,width/aspect)});
      dialog.current.close();
    }catch{setError("图片读取失败，请选择 PNG、JPG 或 WebP 文件。")}
    finally{setBusy(false)}
  }
  return <>
    <button className="es-top-tool" onClick={()=>dialog.current?.showModal()}>插图与墙色</button>
    <dialog ref={dialog} className="ff-augment">
      <header><strong>地图插图</strong><button onClick={()=>dialog.current?.close()}>关闭</button></header>
      <p>插图随遭遇保存。编辑时拖动图片或四角，双击可删除。退出编辑后图片不挡棋子。</p>
      <input aria-label="插入地图图片" disabled={busy} type="file" accept="image/png,image/jpeg,image/webp"
        onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void add(file)}}/>
      <button onClick={()=>{dialog.current?.close();edit()}}>编辑插图</button>
      {error && <p role="alert">{error}</p>}
      <hr/><header><strong>墙体颜色</strong><button onClick={()=>change({})}>恢复默认</button></header>
      <div style={{display:"flex",gap:16,marginTop:12,flexWrap:"wrap"}}>
        {keys.map(k=><label key={k}>{labels[k]} <input type="color" value={palette[k]??defaults[k]}
          onChange={e=>change({...palette,[k]:e.target.value})}/></label>)}
      </div>
    </dialog>
  </>;
}
