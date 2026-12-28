import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {rootEnrollment} from '../cli.mjs';
test('incremental root enrollment preserves full prior config, including missing roots',t=>{
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'skill-root-')));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const config={node:'fixture',autoApply:false,maxTokens:4000,roots:[{path:path.join(dir,'missing'),scope:'global'}],decision:{endpoint:'fixture-private'},ingestion:{fixture:true},gap:{fixture:true}};
 const root=path.join(dir,'skills');fs.mkdirSync(root);
 const plan=rootEnrollment(config,{path:root,scope:'global'});
 assert.equal(plan.changed,true);assert.deepEqual(plan.config,{...config,roots:[...config.roots,{path:root,scope:'global'}]});
 assert.equal(config.roots.length,1);assert.equal(rootEnrollment(plan.config,{path:root,scope:'global'}).changed,false);
 assert.notEqual(rootEnrollment({...config,maxTokens:2000},{path:root,scope:'global'}).revision,plan.revision);
 assert.throws(()=>rootEnrollment(plan.config,{path:root,scope:'repository',repoRoot:dir}),/different authorized scope/);
 assert.throws(()=>rootEnrollment(config,{path:'relative',scope:'global'}),/absolute/);
 const forbidden=path.join(dir,'.git');fs.mkdirSync(forbidden);assert.throws(()=>rootEnrollment(config,{path:forbidden,scope:'global'}),/Unauthorized/);
});
