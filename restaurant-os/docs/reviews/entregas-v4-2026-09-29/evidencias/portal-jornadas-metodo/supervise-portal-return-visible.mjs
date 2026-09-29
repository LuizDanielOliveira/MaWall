import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {spawn,execFileSync} from 'node:child_process';
import {join,relative,resolve,sep} from 'node:path';
assert.equal(process.version,'v22.23.2');
const root=process.cwd(),dist=resolve(process.argv[2]),out=resolve(process.argv[3]);
const traceOut=resolve(process.argv[4]);
assert.ok(dist.startsWith(resolve(root,'.tmp')+sep));
assert.ok(out.startsWith(resolve(root,'docs/reviews/entregas-v4-2026-09-29/evidencias')+sep));
assert.ok(traceOut.startsWith(resolve(root,'.tmp')+sep));
await mkdir(out,{recursive:true});
const hash=value=>createHash('sha256').update(value).digest('hex');
async function snapshot(){const files=[];async function walk(folder){for(const entry of await readdir(folder,{withFileTypes:true})){const path=join(folder,entry.name);if(entry.isDirectory())await walk(path);else files.push({path:relative(root,path).split(sep).join('/'),sha256:hash(await readFile(path))});}}await walk(dist);
  for(const path of ['.tmp/bench-portal-return-visible.mjs','.tmp/portal-gesture-interaction-trace.mjs','.tmp/supervise-portal-return-visible.mjs','scripts/capture-courier-portal.mjs','scripts/bench-delivery-dock.mjs','scripts/check-web-browser-quality.mjs','apps/menu/src/courier/fixtures/run.json'])files.push({path,sha256:hash(await readFile(path))});
  files.sort((a,b)=>a.path.localeCompare(b.path));return{sha256:hash(JSON.stringify(files)),files};}
const before=await snapshot(),started=Date.now(),deadlineMs=5*60*1000;
const command={executable:process.execPath,args:['.tmp/bench-portal-return-visible.mjs',`--dist=${dist}`,`--out=${out}`,`--trace-out=${traceOut}`,'--runs=5','--latencies=0,800,3000','--journeys=return']};
const log=createWriteStream(join(out,'runner.log'),{flags:'wx'});
const child=spawn(command.executable,command.args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});
const manifest={startedAt:new Date(started).toISOString(),supervisorPid:process.pid,runnerPid:child.pid,node:process.version,checkoutHead:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),command,before,status:'running',deadlineMs,concurrency:'Coordinator-confirmed exclusive team measurement window; no claim about user processes.'};
await writeFile(join(out,'supervisor.json'),JSON.stringify(manifest,null,2)+'\n');
const heartbeat=setInterval(()=>writeFile(join(out,'heartbeat.json'),JSON.stringify({at:new Date().toISOString(),supervisorPid:process.pid,runnerPid:child.pid,elapsedMs:Date.now()-started})+'\n').catch(()=>{}),5000);
let timedOut=false,termination=null,exitCode,signal,error;
const deadline=setTimeout(()=>{if(child.exitCode!==null||child.signalCode!==null)return;timedOut=true;
  try{assert.ok(Number.isInteger(child.pid)&&child.pid>0);execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'pipe'});termination={ownedPid:child.pid,status:'terminated-owned-tree'};}
  catch(e){termination={ownedPid:child.pid,status:'termination-failed',error:String(e.message)};child.kill();}
},deadlineMs);
try{await new Promise((done,reject)=>{child.on('error',reject);child.on('close',(code,s)=>{exitCode=code;signal=s;done();});});}catch(e){error=String(e.stack??e);}finally{clearInterval(heartbeat);clearTimeout(deadline);await new Promise(done=>log.end(done));}
const after=await snapshot();let result;
try{result=JSON.parse(await readFile(join(out,'resultados.json'),'utf8'));}catch(e){error??=String(e.message);}
const complete=result?.formalMatrix&&result.cells.length===3&&result.cells.every(cell=>cell.runs.length===5&&cell.warmups.length===1)&&result.cleanup.length===3&&result.cleanup.every(item=>item.status==='passed');
const status=exitCode===0&&!timedOut&&!error&&before.sha256===after.sha256&&complete&&result.status==='passed-functional-measurements-recorded'&&result.traceCoverage.allGesturesMeasured&&result.traceCoverage.retained===15&&result.traceCoverage.feedbackDomComplete===15&&result.traceCoverage.feedbackPaintComplete===15?'passed':'failed';
Object.assign(manifest,{status,finishedAt:new Date().toISOString(),elapsedMs:Date.now()-started,exitCode,signal,error,timedOut,termination,after,sourceChanged:before.sha256!==after.sha256,coverageComplete:complete,traceCoverage:result?.traceCoverage,cleanup:result?.cleanup});
await writeFile(join(out,'supervisor.json'),JSON.stringify(manifest,null,2)+'\n');
await writeFile(join(out,'exit.json'),JSON.stringify({status,at:manifest.finishedAt,exitCode,timedOut,elapsedMs:manifest.elapsedMs})+'\n');
process.exitCode=status==='passed'?0:1;
