'use strict';
const fs=require('node:fs'),path=require('node:path');
const reader=require('../../wave5-watchdog-state-readonly.cjs');
const SHA=/^[a-f0-9]{40}$/;
const roster=target=>Object.fromEntries(['restaurant-os-api','restaurant-os-web','restaurant-os-menu'].map(s=>[s,target]));
function approvedRetag(target,since,reports){
 const found=reports.filter(r=>r.operation==='retag-watchdog'&&r.target===target&&r.status==='WHOLE_RELEASE_RETAGGED_PROBES_PENDING'&&r.retagStartedAt===since);
 if(found.length!==1)throw Error('VERIFIED_RETAGS_REQUIRE_UNIQUE_RECEIPT');
 const proof=found[0];
 if(proof.mutations!==1||proof.services?.length!==7||!proof.services.every(s=>s.commit===target&&s.status==='SUCCESS'&&s.targetSuccess===true)||proof.fleet?.members?.length<5||!proof.fleet.members.every(s=>s.commit===target))throw Error('WHOLE_SEVEN_RETAG_PROOF_REQUIRED');
 const expectedLine=`release=${target},restaurant-os-api=${target},restaurant-os-web=${target},restaurant-os-menu=${target}`;
 if(proof.roster!==expectedLine)throw Error('WHOLE_RELEASE_ROSTER_REQUIRED');
 return proof;
}
const deps={
 reports:()=>fs.readdirSync(__dirname).filter(name=>/^round3-executor-retag-watchdog-[0-9TZ.-]+\.json$/.test(name)).map(name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8'))),
 read:(argv,options)=>reader.execute(argv,options),
 save:r=>fs.writeFileSync(path.join(__dirname,'round3-watchdog-readonly-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json'),JSON.stringify(r,null,2)+'\n',{flag:'wx'}),
};
async function execute(argv=[],d=deps){let result;try{const mode=argv[0]??'dry-plan';if(mode==='dry-plan'&&argv.length<=1){result={status:'DRY_PLAN_NO_NETWORK',mutations:0,expected:'Unique whole-seven retag receipt, current release KV roster and four post-retag healthy probe states'};return result;}if(mode!=='read-status'||argv.length!==3||!SHA.test(argv[1]))throw Error('INVALID_ARGS');const proof=approvedRetag(argv[1],argv[2],d.reports());result=await d.read(argv,{buildRoster:()=>roster(argv[1])});result.wholeSevenDeploymentBasis=proof.rosterBasis;result.watchdogVersionId=proof.watchdogVersionId;return result;}catch(e){result={status:'STOPPED',mutations:0,errorClass:/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'READONLY_STATE_UNAVAILABLE'};return result;}finally{d.save(result);}}
module.exports={execute,approvedRetag,roster};
if(require.main===module)execute(process.argv.slice(2)).then(r=>{console.log(JSON.stringify(r));if(!['DRY_PLAN_NO_NETWORK','PASS_CURRENT_RELEASE_PROBES_OBSERVED'].includes(r.status))process.exitCode=1;}).catch(()=>{console.error('READONLY_REPORT_WRITE_FAILED');process.exitCode=1;});
