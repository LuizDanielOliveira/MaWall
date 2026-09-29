import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { join, relative, resolve, sep } from 'node:path';
assert.equal(process.version,'v22.23.2');
const root=process.cwd(),dist=resolve(process.argv[2]),out=resolve(process.argv[3]);
assert.ok(dist.startsWith(resolve(root,'.tmp')+sep),'Use an immutable owned artifact');
assert.ok(out.startsWith(resolve(root,'docs/reviews/entregas-v4-2026-09-29/evidencias')+sep));
await mkdir(out,{recursive:true});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function snapshot(){const files=[];async function walk(folder){for(const entry of await readdir(folder,{withFileTypes:true})){const path=join(folder,entry.name);if(entry.isDirectory())await walk(path);else files.push({path:relative(root,path).split(sep).join('/'),sha256:digest(await readFile(path))});}}
  await walk(dist);
  for(const path of ['.tmp/bench-portal-journeys.mjs','scripts/capture-courier-portal.mjs','scripts/bench-delivery-dock.mjs','scripts/check-web-browser-quality.mjs','apps/menu/src/courier/fixtures/run.json'])files.push({path,sha256:digest(await readFile(path))});
  files.sort((a,b)=>a.path.localeCompare(b.path));return {sha256:digest(JSON.stringify(files)),files};}
const command={executable:process.execPath,args:['.tmp/bench-portal-journeys.mjs',`--dist=${dist}`,`--out=${out}`,'--runs=5','--latencies=0,800,3000','--journeys=task,code,method,split,instruction,return,receipt,navigation-back','--faults=true']};
const before=await snapshot(),start=Date.now();
const deadlineMs=20*60*1000;
const manifest={startedAt:new Date(start).toISOString(),supervisorPid:process.pid,node:process.version,checkoutHead:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),command,before,status:'running',deadlineMs,concurrency:'Requires coordinator-confirmed window without our builds/tests/other browser measurements. Does not stop or claim absence of user processes.'};
const log=createWriteStream(join(out,'runner.log'),{flags:'wx'});
const child=spawn(command.executable,command.args,{cwd:root,stdio:['ignore','pipe','pipe'],windowsHide:true});
manifest.runnerPid=child.pid;
child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});
await writeFile(join(out,'supervisor.json'),JSON.stringify(manifest,null,2)+'\n');
const timer=setInterval(()=>{writeFile(join(out,'heartbeat.json'),JSON.stringify({supervisorPid:process.pid,runnerPid:child.pid,at:new Date().toISOString(),elapsedMs:Date.now()-start})+'\n').catch(()=>{});},5000);
let timedOut=false,termination=null;
const deadline=setTimeout(()=>{
  if(child.exitCode!==null||child.signalCode!==null)return;
  timedOut=true;
  try {
    assert.ok(Number.isInteger(child.pid)&&child.pid>0);
    // Only the child created above and its descendant tree belong to this run.
    // No image-name matching, global browser cleanup, or user-process changes.
    execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'pipe'});
    termination={ownedPid:child.pid,status:'terminated-owned-tree'};
  } catch(e){termination={ownedPid:child.pid,status:'termination-failed',error:String(e.message)};child.kill();}
  writeFile(join(out,'timeout.json'),JSON.stringify({at:new Date().toISOString(),deadlineMs,timedOut,termination})+'\n').catch(()=>{});
},deadlineMs);
let exitCode,signal,error;
try{await new Promise((done,reject)=>{child.on('error',reject);child.on('close',(code,s)=>{exitCode=code;signal=s;done();});});}catch(e){error=String(e.stack??e);}
finally{clearInterval(timer);clearTimeout(deadline);await new Promise(done=>log.end(done));}
const after=await snapshot();
let results;
try{results=JSON.parse(await readFile(join(out,'resultados.json'),'utf8'));}catch(e){error??=String(e.message);}
const coverageComplete=results?.cells?.length===24&&results.cells.every(cell=>cell.runs.length===5&&cell.warmups.length===1)&&results?.faults?.length===6&&results?.cleanup?.length===3&&results.cleanup.every(item=>item.status==='passed');
Object.assign(manifest,{finishedAt:new Date().toISOString(),elapsedMs:Date.now()-start,exitCode,signal,error,timedOut,termination,after,coverageComplete,sourceChanged:before.sha256!==after.sha256,status:exitCode===0&&!timedOut&&!error&&coverageComplete&&before.sha256===after.sha256&&results?.formalMatrix&&results?.status==='passed-functional-measurements-recorded'?'passed':'failed',cleanup:results?.cleanup??null});
await writeFile(join(out,'supervisor.json'),JSON.stringify(manifest,null,2)+'\n');
await writeFile(join(out,'exit.json'),JSON.stringify({at:manifest.finishedAt,status:manifest.status,exitCode,timedOut,sourceChanged:manifest.sourceChanged,elapsedMs:manifest.elapsedMs})+'\n');
process.exitCode=manifest.status==='passed'?0:1;
