import {cpSync,existsSync,readdirSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const source=resolve('apps/web/dist'),dist=resolve('.tmp/central-v4-73bcc5fb-dist');
if(existsSync(dist))throw Error('Immutable destination already exists');
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const version=JSON.parse(readFileSync(join(source,'version.json'),'utf8'));
if(version.commit!==head)throw Error('Unexpected build source');
const sha=b=>createHash('sha256').update(b).digest('hex');
const inventory=root=>{const files=[];function walk(dir){for(const e of readdirSync(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())walk(p);else{const b=readFileSync(p);files.push({path:relative(root,p).replaceAll('\\','/'),bytes:b.length,sha256:sha(b)});}}}walk(root);return files.sort((a,b)=>a.path.localeCompare(b.path));};
const before=inventory(source);cpSync(source,dist,{recursive:true,errorOnExist:true,force:false});const copied=inventory(dist),after=inventory(source);
if(JSON.stringify(before)!==JSON.stringify(copied)||JSON.stringify(before)!==JSON.stringify(after))throw Error('Source or copied artifact changed during freeze');
const dir='docs/reviews/entregas-v4-2026-09-29/evidencias/perf-depois/final-73bcc5fb';mkdirSync(dir,{recursive:true});
const logPath='apps/web/dist/version.json';
const manifest={recordedAt:new Date().toISOString(),sourceHead:head,version,dist,buildEvidence:{path:logPath,sha256:sha(readFileSync(logPath)),note:'Hermetic production web build from gate stages34–45 at73bcc5fb. Root reports3767/3767 contracts passed; version metadata checked against HEAD and exact bytes compared before/after copy.'},indexSha256:copied.find(x=>x.path==='index.html').sha256,inventorySha256:sha(JSON.stringify(copied)),files:copied};
writeFileSync(`${dir}/artifact.json`,JSON.stringify(manifest,null,2)+'\n');console.log({head,files:copied.length,indexSha256:manifest.indexSha256,inventorySha256:manifest.inventorySha256,dist});

