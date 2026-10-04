'use strict';
// Explicit read-only inventory. Raw CLI values, credentials and arbitrary text stay in RAM.
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process'),run=require('node:util').promisify(execFile);
const release=require('./round4-release-executor.cjs');
const front=require('./round4-frontend-rollout.cjs');
const GH='C:/Program Files/GitHub CLI/gh.exe';
const CLI='C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const REPO='C:/Users/Luiz/Documents/GitHub/MaWall';
const GHREPO='LuizDanielOliveira/MaWall',BRANCH='feat/loja-app-v5';
const AUTO_QUERY='query($environmentId:String!,$projectId:String!,$serviceId:String!){serviceInstanceAutoDeployStatus(environmentId:$environmentId,projectId:$projectId,serviceId:$serviceId){enabled canEnable} deploymentTriggers(environmentId:$environmentId,projectId:$projectId,serviceId:$serviceId,first:10){edges{node{id branch repository provider serviceId environmentId projectId checkSuites}} pageInfo{hasNextPage}}}';
const FLAGS=['PUBLIC_TABLE','PUBLIC_CUSTOMER_PASSWORD_LOGIN','CUSTOMER_SAVED_CARDS_ENABLED','PUBLIC_CUSTOMER_LOGIN','PUBLIC_CARD_ONLINE','PUBLIC_PIX_ONLINE'];
const sha=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value)?value:null;
const flag=value=>value==null||value===''?null:value==='true'?true:value==='false'?false:'INVALID';
const enumValue=(value,allowed)=>value==null||value===''?null:allowed.includes(value)?value:'INVALID';
function readonlyRailway(args){
 if(JSON.stringify(args)===JSON.stringify(['status','--json']))return true;
 if(release.ROSTER.some(s=>JSON.stringify(args)===JSON.stringify(['variable','list','-p',release.PROJECT,'-e',release.ENVIRONMENT,'-s',s.id,'--json'])))return true;
 if(args.length===5&&args[0]==='api'&&args[1]===AUTO_QUERY&&args[2]==='--variables'&&args[4]==='--compact'){
  let v;try{v=JSON.parse(args[3]);}catch{return false;}
  return Object.keys(v).length===3&&v.projectId===release.PROJECT&&v.environmentId===release.ENVIRONMENT&&front.TARGETS.some(s=>s.id===v.serviceId);
 }
 return false;
}
function projectFlags(values){
 const flags=Object.fromEntries(FLAGS.map(key=>[key,flag(values?.[key])]));
 const channel=enumValue(values?.CUSTOMER_OTP_CHANNEL,['sms','whatsapp','fake','noop']);
 return {flags,otpChannel:channel,otpDisabled:flags.PUBLIC_CUSTOMER_LOGIN===false,smsEffective:flags.PUBLIC_CUSTOMER_LOGIN===true&&channel==='sms',tableDesiredValueMatchesRound4:flags.PUBLIC_TABLE===true,passwordAndWalletPreserved:flags.PUBLIC_CUSTOMER_PASSWORD_LOGIN===true&&flags.CUSTOMER_SAVED_CARDS_ENABLED===true};
}
function projectPR(value){
 if(!Array.isArray(value))throw Error('PR_PROJECTION_UNAVAILABLE');
 return value.slice(0,8).map(row=>({number:Number.isSafeInteger(row.number)?row.number:null,state:enumValue(row.state,['OPEN','CLOSED','MERGED']),baseIsMain:row.baseRefName==='main',headIsExpectedBranch:row.headRefName===BRANCH,headSha:sha(row.headRefOid),url:Number.isSafeInteger(row.number)?`https://github.com/${GHREPO}/pull/${row.number}`:null}));
}
async function native(file,args){try{return (await run(file,args,{cwd:REPO,windowsHide:true,timeout:25000,maxBuffer:8*1024*1024,encoding:'utf8'})).stdout;}catch{throw Error('READONLY_CLI_UNAVAILABLE');}}
const dependencies={
 now:()=>new Date().toISOString(),
 git:args=>native('git',args),
 gh:args=>native(GH,args),
 railway:async args=>{if(!readonlyRailway(args))throw Error('READONLY_COMMAND_REQUIRED');return native(CLI,args);},
 write:value=>fs.writeFileSync(path.join(__dirname,'round4-remote-inventory-'+value.capturedAt.replace(/[:.]/g,'-')+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'}),
};
async function capture(d=dependencies){
 const result={operation:'READ_ONLY_REMOTE_INVENTORY',capturedAt:d.now(),productionMutations:0,gitMutations:0,actionsDispatched:false,secretsEmitted:false,variableWrites:false,readOnly:true,github:null,railway:null,backendFlags:[],frontendAutodeploy:null,errors:[]};
 try{
  const [head,localMain,branch,mainRaw,prRaw]=await Promise.all([
   d.git(['rev-parse','HEAD']),d.git(['rev-parse','origin/main']),d.git(['branch','--show-current']),
   d.gh(['api',`repos/${GHREPO}/git/ref/heads/main`,'--method','GET']),
   d.gh(['pr','list','--repo',GHREPO,'--head',BRANCH,'--state','all','--limit','8','--json','number,state,baseRefName,headRefName,headRefOid'])
  ]);
  const remote=JSON.parse(mainRaw);
  result.github={branchIsExpected:branch.trim()===BRANCH,workingHead:sha(head.trim()),localOriginMain:sha(localMain.trim()),remoteMain:sha(remote.object?.sha),pullRequests:projectPR(JSON.parse(prRaw))};
 }catch{result.errors.push('GITHUB_OR_LOCAL_IDENTITY_UNAVAILABLE');}
 try{
  const raw=await d.railway(['status','--json']);
  result.railway={projectId:release.PROJECT,environmentId:release.ENVIRONMENT,services:release.inventory(raw,result.github?.remoteMain??null)};
  const current=await front.inventory({...front.dependencies,cli:args=>args[0]==='status'?Promise.resolve(raw):d.railway(args)});
  result.frontendAutodeploy={checkedAt:d.now(),services:current.services.map(s=>({name:s.name,id:s.id,enabled:s.enabled,canEnable:s.canEnable,triggers:s.triggers.map(t=>({id:t.id,expectedMainSource:t.branch==='main'&&t.repository===GHREPO})),latestDeployment:s.latestDeployment})),pauseBaselineCreated:false};
 }catch{result.errors.push('RAILWAY_IDENTITY_OR_AUTODEPLOY_UNAVAILABLE');}
 for(const service of release.ROSTER.slice(0,5)){
  try{
   let values=JSON.parse(await d.railway(['variable','list','-p',release.PROJECT,'-e',release.ENVIRONMENT,'-s',service.id,'--json']));
   result.backendFlags.push({name:service.name,id:service.id,ok:true,...projectFlags(values)});values=null;
  }catch{result.backendFlags.push({name:service.name,id:service.id,ok:false,errorClass:'FLAG_READ_UNAVAILABLE'});}
 }
 result.status=result.errors.length===0&&result.backendFlags.every(s=>s.ok)?'PASS_READ_ONLY_INVENTORY':'INCOMPLETE_READ_ONLY_INVENTORY';
 result.finishedAt=d.now();d.write(result);return result;
}
module.exports={capture,projectFlags,projectPR,readonlyRailway,dependencies,FLAGS,AUTO_QUERY};
if(require.main===module){if(process.argv[2]!=='read-status'||process.argv.length!==3){console.log(JSON.stringify({status:'DRY_PLAN_NO_NETWORK',productionMutations:0,actionsDispatched:false,expected:'Explicit read-status inventory only; does not create the pause baseline'}));}
else capture().then(r=>console.log(JSON.stringify({status:r.status,capturedAt:r.capturedAt,github:r.github,services:r.railway?.services,frontendAutodeploy:r.frontendAutodeploy,backendFlags:r.backendFlags,productionMutations:0,actionsDispatched:false,errors:r.errors}))).catch(()=>{console.error('READONLY_RECEIPT_UNAVAILABLE');process.exitCode=1;});}
