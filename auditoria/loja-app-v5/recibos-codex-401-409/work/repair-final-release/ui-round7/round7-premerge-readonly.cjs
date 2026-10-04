'use strict';
// Pre-merge observation only. No deploy, variables, index or autodeploy mutation.
const fs=require('node:fs'),path=require('node:path');
const run=require('node:util').promisify(require('node:child_process').execFile);
const executor=require('./round7-release-executor.cjs'),strict=require('./round7-schema-postdeploy-readonly.cjs'),freeze=require('./round7-source-freeze.cjs');
const scope=require('./round7-new-source-scope.json');
const fail=(ok,code)=>{if(!ok)throw Error(code);};
async function main(){
 const report={operation:'premerge-readonly',startedAt:new Date().toISOString(),mutations:0,secretsEmitted:false};
 try{
  fail(!fs.existsSync(path.join(__dirname,'round7-frontend-autodeploy-baseline.json')),'BASELINE_ALREADY_EXISTS');
  freeze.explicitPaths(scope);
  const source=freeze.summary();fail(source.status==='FROZEN'&&source.count===scope.expectedPaths.length,'FROZEN_EXPLICIT_SOURCE_FILES_REQUIRED');
  const snapshot=freeze.validate(JSON.parse(fs.readFileSync(freeze.FILE,'utf8')));
  fail(JSON.stringify(snapshot.entries.map(row=>row.path).sort())===JSON.stringify([...scope.expectedPaths].sort()),'FROZEN_SOURCE_SCOPE_MISMATCH');
  const verified=await freeze.verifyWorking();fail(verified.count===scope.expectedPaths.length&&verified.snapshotDigest===source.snapshotDigest,'CURRENT_FREEZE_MISMATCH');report.sourceFreeze=verified;
  const git=async args=>(await run('git',args,{cwd:'C:/Users/Luiz/Documents/GitHub/MaWall',windowsHide:true,encoding:'utf8',timeout:25000,maxBuffer:1024*1024})).stdout.trim();
  const [head,localMain,remoteMain]=await Promise.all([git(['rev-parse','HEAD']),git(['rev-parse','origin/main']),git(['ls-remote','origin','refs/heads/main'])]);
  fail(head===freeze.BASE&&localMain===freeze.BASE&&remoteMain.split(/\s+/)[0]===freeze.BASE,'PREMERGE_BASE_REFS_CHANGED');
  report.sourceBase={head,localMain,remoteMain:freeze.BASE};
  report.observationStage='RAILWAY_STATUS_CLOSED_INVENTORY';
  const rows=await executor.deps.inventory(freeze.BASE);fail(rows.length===7&&rows.every(row=>row.targetSuccess),'SEVEN_STABLE_PREDECESSORS_REQUIRED');
  report.observationStage='FIVE_BACKEND_VARIABLES_SENSITIVE_FLAGS_PROJECTION';
  const flags=[];report.observedFlagServices=[];
  for(const row of rows.slice(0,5)){
   report.variableService=row.name;
   const values=await executor.deps.variables(row.id);
   executor.unchangedSensitiveFlags(values);flags.push(values);report.observedFlagServices.push(row.name);
  }
  delete report.variableService;
  const token=flags[0].METRICS_TOKEN;fail(typeof token==='string'&&token.length>0&&token.length<=4096&&!/[\r\n]/.test(token),'TOKEN_UNAVAILABLE');
  const api='https://intelligent-charm-production-277c.up.railway.app/api/health';
  report.observationStage='API_VERSION_FLEET_FRONTEND_AUTODEPLOY_READ_ONLY';
  const [version,fleet,front]=await Promise.all([strict.dependencies.get(api+'/version',token),strict.dependencies.get(api+'/fleet',token),executor.deps.front('read-status',null)]);
  fail(version.status===200&&version.body?.service==='restaurant-os-api'&&version.body.commit===freeze.BASE&&version.body.migrationHead===strict.MIGRATION&&version.body.schemaFingerprint===source.schema.schemaFingerprint,'PREDECESSOR_API_VERSION_MISMATCH');
  report.fleet=strict.projectFleet(fleet,freeze.BASE,source.schema,rows.map(row=>({...row,component:strict.ROSTER.find(want=>want.name===row.name)?.component})),new Date().toISOString());
  fail(front.status==='READ_ONLY'&&front.before.services.length===2&&front.before.services.every(row=>row.enabled===true),'ORIGINAL_AUTODEPLOY_TRUE_REQUIRED');
  report.services=rows;report.frontends=front.before.services.map(row=>({id:row.id,name:row.name,enabled:row.enabled}));
  report.preservedFlags=rows.slice(0,5).map(row=>({service:row.name,PUBLIC_TABLE:true,PUBLIC_CUSTOMER_PASSWORD_LOGIN:true,CUSTOMER_SAVED_CARDS_ENABLED:true,PUBLIC_CUSTOMER_LOGIN:false,otpSmsOrWhatsapp:false}));
  report.observationStage='ALL_READONLY_GUARDS_PASSED';
  report.status='PREMERGE_READONLY_READY';
 }catch(error){report.status='STOPPED';report.errorClass=/^[A-Z0-9_]+$/.test(error?.message??'')?error.message:'CLOSED_READONLY_FAILURE';}
 report.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(__dirname,'round7-premerge-readonly-'+report.startedAt.replace(/[:.]/g,'-')+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(report));if(report.status!=='PREMERGE_READONLY_READY')process.exitCode=1;
}
main().catch(()=>{console.error('CLOSED_PREMERGE_REPORT_FAILURE');process.exitCode=1;});
