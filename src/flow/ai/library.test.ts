import {it, expect} from "vitest";
import {decodeLibrary} from "./library";

const entry={id:"a",name:"护盾",workflow:{id:"a",steps:[{op:"manual",raw:"核对范围"}]}};
it("未使用过缓存与正常缓存可以写入",()=>{
  expect(decodeLibrary(null)).toEqual({entries:[],readonly:false});
  expect(decodeLibrary(JSON.stringify([entry]))).toEqual({entries:[entry],readonly:false});
});
it.each(["{","null","{}",'[null]',"42"])("缓存损坏时只读 %s",raw=>{
  expect(decodeLibrary(raw)).toEqual({entries:[],readonly:true});
});
it("混合缓存只取可识别条目，不以部分数据覆盖原文",()=>{
  const raw=JSON.stringify([null,entry,entry,{...entry,id:"wrong"},{...entry,name:{}}]);
  expect(decodeLibrary(raw)).toEqual({entries:[entry],readonly:true});
});
