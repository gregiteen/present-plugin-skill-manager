import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {nativeSkillSummary,runOperation} from '../cli.mjs';
globalThis.HTMLElement=class{};
globalThis.customElements={get:()=>undefined,define:()=>{}};
const {SkillManagerHome}=await import('../ui/home.js');
const at=new Date().toISOString();
const record={optimizer_config:{roots:[{path:'/private/root'}]},task_nodes:{optimize:'selected'},optimizer_report:{at,counts:{review:2,error:1,current:5,applied:3,other:98},results:[{path:'/secret/skill'}]},optimizer_gaps:{secret:'hidden'}};
test('native summary strips reports, roots, configuration and unselected node counts',()=>{
 assert.deepEqual(nativeSkillSummary(record,true),{coverage:'selected-node-review-counts-only',state:'observed',observedAt:at,counts:{review:2,error:1,current:5,applied:3}});
 assert.deepEqual(nativeSkillSummary(record,false),{coverage:'selected-node-review-counts-only',state:'unavailable',observedAt:null,counts:null});
 assert.equal(nativeSkillSummary({},true).state,'unconfigured');
 assert.equal(nativeSkillSummary({...record,optimizer_report:null},true).state,'not-observed');
 assert.equal(nativeSkillSummary({...record,optimizer_report:{at,counts:{review:'bad'}}},true).counts.review,null);
});
test('native CLI enforces exact arguments and physical selected node',async()=>{
 const logs=[],original=console.log;let current='different';
 const dependencies={packageRoot:'/fixture',core:[{getPlugin:()=>({valid:true})},{readPluginRecord:()=>record,patchPluginRecord:()=>{throw Error('No writes')}},{getMeshSelf:()=>({hostname:current})},{}]};
 console.log=x=>logs.push(JSON.parse(x));
 try{
  const argv=['node','present','skill-manager','home-summary','--json'];
  await runOperation(argv,dependencies);assert.equal(logs.pop().state,'unavailable');
  current='selected';await runOperation(argv,dependencies);assert.equal(logs.pop().counts.review,2);
  await assert.rejects(runOperation([...argv,'--account','private'],dependencies),/Usage/);
 }finally{console.log=original;}
});
test('native Home waits, suppresses legacy actions and stale results',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../plugin.json',import.meta.url),'utf8'));
 assert.deepEqual(manifest.native_home_reads,[]);assert.equal(manifest.ui.elements.find(e=>e.id===manifest.ui.home).props.host.required,true);
 const card=new SkillManagerHome(),calls=[];let resolve,listener,scope={status:'resolving',key:'old'};
 card.host={get scope(){return scope},onScopeChange(fn){listener=fn;return()=>{}},skillManagerSummary(){calls.push(['typed-summary']);return new Promise(r=>resolve=r)}};
 await card.readAll();assert.equal(calls.length,0);
 scope={status:'ready',key:'old'};listener();const pending=card.readAll();
 for (const action of [()=>card.runAudit(),()=>card.runOptimize(),()=>card.runRoute('private'),()=>card.runIngestion('ingest-ide-apply')])await action();
 await assert.rejects(card.readReport('audit'),/Only selected-device/);assert.equal(calls.length,1);
 scope={status:'ready',key:'new'};listener();resolve(nativeSkillSummary(record,true));await pending;assert.equal(card.nativeData,null);
 const next=card.readAll();resolve(nativeSkillSummary({...record,optimizer_report:{at,counts:{review:7}}},true));await next;assert.equal(card.nativeData.counts.review,7);
 assert.deepEqual(calls.map(x=>x[0]),['typed-summary','typed-summary']);
});
