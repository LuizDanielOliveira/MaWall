import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const name=process.argv[2];if(!/^central-v4-[a-z0-9-]+-dist$/.test(name??''))throw Error('Immutable dist required');
const tag=name.replace(/^central-v4-/,'').replace(/-dist$/,'');
const root='docs/reviews/entregas-v4-2026-09-29/evidencias',before='central-v4-before-dist';
const hash=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
const meta={preparedAt:new Date().toISOString(),artifact:name,indexSha256:hash('.tmp/'+name+'/index.html'),beforeIndexSha256:hash('.tmp/'+before+'/index.html'),method:'Explicit new output directories preserve all previous attempts. Primary LoAF method unchanged on both artifacts; valid frozen-main primary dock baseline is reused. Exact command matrix and cold presentation supplement use the reviewed new instruments on immutable snapshots. Smoke is separate from acceptance. Five retained samples per cell, one prior discarded warmup; unknown presentation stays unknown.'};
const job=(side,folder,harness,flags,smoke=false)=>{const dist=side==='antes'?before:name,out=`${root}/perf-${side}/windows-gpu-${tag}/${folder}`;return {receipt:out+'/job.json',index:'.tmp/'+dist+'/index.html',args:[harness,...flags,`--runs=${smoke?1:5}`,`--warmup=${smoke?0:1}`,'--seed=7','--gpu=hardware',`--dist=.tmp/${dist}`,`--out=${out}`]};};
const groups={
 stress:[job('depois','dock','.tmp/bench-delivery-dock.loaf.mjs',['--profiles=estresse','--idle-ms=10000'])],
 pico:[job('depois','dock','.tmp/bench-delivery-dock.loaf.mjs',['--profiles=pico','--idle-ms=10000'])],
 control:[job('depois','controle-sem-loaf','scripts/bench-delivery-dock.mjs',['--profiles=estresse','--idle-ms=10000'])],
 quality:[job('depois','qualidade','scripts/bench-delivery-scenarios.mjs',['--scenarios=qualidade','--idle-ms=10000'])],
 geometry:[...['antes','depois'].map(side=>job(side,'geometry-ref','.tmp/bench-delivery-dock.geometry-ref.mjs',['--profiles=pico,estresse','--idle-ms=10000']))],
 'commands-smoke':[...['antes','depois'].map(side=>job(side,'comandos-presentation-smoke','.tmp/bench-delivery-scenarios.comandos-presentations.mjs',['--scenarios=comandos','--latencies=0'],true))],
 commands:[...['antes','depois'].map(side=>job(side,'comandos-presentations','.tmp/bench-delivery-scenarios.comandos-presentations.mjs',['--scenarios=comandos','--latencies=0,800,3000']))],
 surfaces:[job('depois','superficies','.tmp/bench-central-cold-surfaces.mjs',['--scenarios=superficies,localidade','--latencies=0,800,3000'])],
 'presentations-smoke':[job('depois','presentation-smoke','.tmp/bench-central-presentations.mjs',['--scenarios=superficies,digitar','--latencies=0'],true)],
 presentations:[job('depois','presentations','.tmp/bench-central-presentations.mjs',['--scenarios=superficies,digitar','--latencies=0,800,3000'])],
};
const dir=`${root}/perf-depois/windows-gpu-${tag}`;mkdirSync(dir,{recursive:true});
const instruments=[...new Set(Object.values(groups).flatMap(jobs=>jobs.map(job=>job.args[0])))].map(path=>({path,sha256:hash(path)}));
for(const [group,jobs] of Object.entries(groups)){for(const job of jobs)job.receipt=job.receipt.replace(/job\.json$/,`job-${group}.json`);const file=`.tmp/central-${tag}-${group}-jobs.json`;writeFileSync(file,JSON.stringify({...meta,group,instruments,jobs},null,2)+'\n');copyFileSync(file,`${root}/tools/central-v4/${file.split('/').at(-1)}`);}
writeFileSync(dir+'/matrix-plan.json',JSON.stringify({...meta,instruments,groups:Object.keys(groups),primaryBaseline:'perf-antes/windows-gpu-final/dock (main ccd7, identical LoAF a413440e and one warm-up+five per profile; never merge primary percentiles with trace supplements)'},null,2)+'\n');
console.log(JSON.stringify({tag,groups:Object.keys(groups),instruments},null,2));
