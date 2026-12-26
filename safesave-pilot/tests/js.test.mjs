import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {save} from "../examples/safesave.mjs";
const dir=mkdtempSync(join(tmpdir(),"safesave-"));
process.env.SAFESAVE_STATE_DIR=dir;
process.env.SAFESAVE_MODE="demo";
process.env.SAFESAVE_BUCKET="safesave-demo";
test("JS save via shared Python policy",async()=> {
  const r=await save("report.md","hello",{approved:true});
  assert.equal(r.mode,"demo"); assert.equal(r.bytes,5);
});
test("JS requires explicit approval",async()=> {
  await assert.rejects(save("report.md","hello"),/approval/);
});
test("JS blocks traversal",async()=> {
  await assert.rejects(save("../report.md","hello",{approved:true}),/filename/);
});
test("JS rejects oversized payload",async()=> {
  await assert.rejects(save("a.txt",Buffer.alloc(25*1024*1024+1),{approved:true}),/size/);
});
test.after(()=>rmSync(dir,{recursive:true,force:true}));
