import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
const stage=process.argv[2],finalDist=process.argv[3];
if(!['estresse','controle','dock','comandos','qualidade','superficies','geometry'].includes(stage)||!/^central-v4-[a-z0-9-]+-dist$/.test(finalDist??''))throw Error('Explicit stage and immutable final dist required');
const evidence='docs/reviews/entregas-v4-2026-09-29/evidencias';
const hash=data=>createHash('sha256').update(data).digest('hex');
const harness=['scripts/bench-delivery-dock.mjs','scripts/bench-delivery-scenarios.mjs','scripts/check-web-browser-quality.mjs','apps/web/src/lib/testing/delivery-fixtures.mjs','apps/web/src/lib/testing/geometry-refs.mjs','.tmp/bench-central-cold-surfaces.mjs','.tmp/bench-delivery-dock.geometry-ref.mjs','.tmp/bench-delivery-dock.loaf.mjs'].map(path=>({path,sha256:hash(readFileSync(path))}));
function inventory(directory){const files=[];function visit(dir){for(const e of readdirSync(dir,{withFileTypes:true})){const path=resolve(dir,e.name);if(e.isDirectory())visit(path);else {const bytes=readFileSync(path);files.push({path:relative(directory,path).replaceAll('\\','/'),bytes:bytes.length,sha256:hash(bytes)});}}}visit(directory);return files.sort((a,b)=>a.path.localeCompare(b.path));}
const invoke=(args,file)=>new Promise((accept,reject)=>{const start=new Date().toISOString();let output='';const child=spawn(process.execPath,args,{stdio:['ignore','pipe','pipe'],windowsHide:true});for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output+=chunk;process.stdout.write(chunk)});child.on('error',reject);child.on('close',code=>{writeFileSync(file,JSON.stringify({startedAt:start,endedAt:new Date().toISOString(),args,exitCode:code})+'\n'+output);code===0?accept():reject(Error('Benchmark failed: '+file));});});
const jobs=stage==='estresse'||stage==='controle'?[['depois','estresse']]:stage==='dock'?[['antes','pico,estresse'],['depois','pico']]:['comandos','geometry'].includes(stage)?[['antes'],['depois']]:[['depois']];
for(const [side,profiles]of jobs){
 const name=side==='antes'?'central-v4-before-dist':finalDist;const dist=resolve('.tmp',name),out=`${evidence}/perf-${side}/windows-gpu-final`;mkdirSync(out,{recursive:true});
 const files=inventory(dist);const manifest=JSON.stringify({recordedAt:new Date().toISOString(),stage,headAtInvocation:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dist,version:JSON.parse(readFileSync(resolve(dist,'version.json'),'utf8')),indexSha256:files.find(f=>f.path==='index.html').sha256,inventorySha256:hash(JSON.stringify(files)),harness,files,method:'Windows hardware GPU requested; actual renderer must be checked in each report. Exclusive window, no tests/builds/soaks or concurrent traces; normal host processes remain. Primary dock uses bounded256 LoAF observation on both artifacts; controle is a separate unobserved stress cell. Other stages use their explicitly hashed harness. Primary legacy transport and geometry-ref supplement are separate.'},null,2)+'\n';writeFileSync(`${out}/artifact.json`,manifest);writeFileSync(`${out}/${stage}-artifact.json`,manifest);
 let args,cell;
 if(['estresse','controle','dock'].includes(stage)){args=[stage==='controle'?'scripts/bench-delivery-dock.mjs':'.tmp/bench-delivery-dock.loaf.mjs',`--profiles=${profiles}`,'--idle-ms=10000'];cell=`dock-${profiles.replaceAll(',','-')}`;}
 if(stage==='comandos'){args=['scripts/bench-delivery-scenarios.mjs','--scenarios=comandos','--latencies=0,800,3000'];cell='comandos';}
 if(stage==='qualidade'){args=['scripts/bench-delivery-scenarios.mjs','--scenarios=qualidade','--idle-ms=10000'];cell='qualidade';}
 if(stage==='superficies'){args=['.tmp/bench-central-cold-surfaces.mjs','--scenarios=superficies,localidade','--latencies=0,800,3000'];cell='superficies';}
 if(stage==='geometry'){args=['.tmp/bench-delivery-dock.geometry-ref.mjs','--profiles=pico,estresse','--idle-ms=10000'];cell='geometry-ref';}
 const target=`${out}/${stage==='controle'?'controle-sem-loaf':['dock','estresse'].includes(stage)?'dock':cell}`;mkdirSync(target,{recursive:true});
 await invoke([...args,'--runs=5','--warmup=1','--seed=7','--gpu=hardware',`--dist=.tmp/${name}`,`--out=${target}`],`${out}/${stage}-${cell}.log`);
 if(JSON.stringify(files)!==JSON.stringify(inventory(dist)))throw Error('Immutable artifact changed during measurement');
}
