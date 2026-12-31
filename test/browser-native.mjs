// Isolated Chromium fixture using actual native scope bridge and validator.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {nativeSkillSummary} from '../cli.mjs';
const [core,home]=process.argv.slice(2);
if(!core||!home)throw Error('Supply existing Core and Present Home checkouts');
const {chromium}=createRequire(join(resolve(core),'package.json'))('playwright');
const {validateOperation}=await import(pathToFileURL(join(resolve(home),'scoped-bridge.mjs')));
const manifest=JSON.parse(await readFile(new URL('../plugin.json',import.meta.url),'utf8'));
const plugin={valid:true,id:'skill-manager',manifest};
for(const cmd of manifest.cli.subcommands)assert.throws(()=>validateOperation(plugin,cmd.name,[]));
assert.throws(()=>validateOperation(plugin,'home-summary',['--repo','/private']));
assert.throws(()=>validateOperation(plugin,'home-summary',['/private']));
const sources={'/home.js':await readFile(new URL('../ui/home.js',import.meta.url),'utf8'),'/bridge.js':await readFile(join(resolve(home),'ui/scoped-host.js'),'utf8'),'/skill-proofing.js':await readFile(join(resolve(home),'ui/skill-proofing.js'),'utf8')};
const browser=await chromium.launch({headless:true,...(process.env.PRESENT_QA_CHROME?{channel:'chrome'}:{})});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}}),calls=[];
 let seq=0,first=true,resolveOld;
 await page.exposeFunction('scopedRequest',async(path,init)=>{
  const body=init.body;
  if(path==='/api/present-home/scope'){seq++;return {scopeKey:String(seq),scope:{node:{id:body.scope.node||'fixture-local',name:'Fixture',local:true,online:true},workspace:{id:'global'},account:'private-fixture'}};}
  assert.equal(path,'/api/present-home/skill-summary');assert.deepEqual(Object.keys(body),['scope']);assert.equal(body.scope.workspace,'global');
  calls.push(body);const key=String(seq);if(first){first=false;await new Promise(r=>resolveOld=r);}
  const result=nativeSkillSummary({optimizer_config:{roots:[{path:'/private/fixture'}]},optimizer_report:{at:new Date().toISOString(),counts:{review:key==='1'?11:77,error:2,current:3},results:[{path:'/private/fixture'}]}},true);
  return {scopeKey:key,result};
 });
 await page.route('https://skills-fixture.test/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path in sources)return route.fulfill({contentType:'text/javascript',body:sources[path]});
  return route.fulfill({contentType:'text/html',body:`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><tr-skill-manager-proofing></tr-skill-manager-proofing><script type=module>import './home.js';import {createScopedHost} from './bridge.js';window.h=createScopedHost({pluginId:'skill-manager',selection:{node:'one'},request:window.scopedRequest,surface:{getTheme:()=>({darkMode:true})}});document.querySelector('tr-skill-manager-proofing').host=h;window.ready=true;</script>`});
 });
 await page.goto('https://skills-fixture.test/');await page.waitForFunction(()=>window.ready);assert.equal(calls.length,0);
 await page.evaluate(()=>h.resolve());await page.waitForFunction(()=>document.querySelector('tr-skill-manager-proofing').nativeBusy);
 await page.evaluate(()=>h.select({node:'two'}));
 await page.getByText('77',{exact:true}).waitFor();resolveOld();await page.waitForTimeout(50);
 assert.equal(await page.getByText('11',{exact:true}).count(),0);
 assert.equal(await page.locator('tr-skill-manager-proofing').getAttribute('data-theme'),'dark');
 await page.getByRole('button',{name:'Refresh proofing'}).click();await page.getByText('77',{exact:true}).waitFor();
 for(const width of [390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('tr-skill-manager-proofing').evaluate(e=>e.scrollWidth<=e.clientWidth+2));}
 assert.equal(await page.getByRole('button').count(),1);
 assert.ok(calls.every(c=>c.scope.workspace==='global'&&c.scope.node&&Object.keys(c).length===1));
 assert.ok(!(await page.locator('tr-skill-manager-proofing').evaluate(e=>e.shadowRoot.textContent)).includes('/private/fixture'));
 console.log(JSON.stringify({ok:true,viewports:[390,1440],actualScopedHost:true,actualValidator:true,syntheticOwnerResponses:true,staleScopeDiscarded:true,onlyRefresh:true,calls:calls.length}));
}finally{await browser.close()}
