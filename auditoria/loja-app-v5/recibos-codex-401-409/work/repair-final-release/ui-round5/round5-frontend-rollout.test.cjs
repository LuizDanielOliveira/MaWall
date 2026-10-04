const test = require('node:test');
const assert = require('node:assert/strict');
const {execute,PROJECT,ENVIRONMENT,TARGETS,API_ID} = require('./round5-frontend-rollout.cjs');
const SHA = 'f'.repeat(40);
function fixture({enabled=[true,true],wrongProject=false,apiCommit=SHA,failToggle=0,omitDisabledTriggers=false}={}){
  let baseline=null,toggles=0,deploys=0;
  const states=new Map(TARGETS.map((target,index)=>[target.id,enabled[index]]));
  const metadata=()=>({id:wrongProject?'unexpected':PROJECT,environments:{edges:[{node:{id:ENVIRONMENT,name:'production',serviceInstances:{edges:[...TARGETS.map((target,index)=>({node:{serviceId:target.id,serviceName:target.name,environmentId:ENVIRONMENT,source:{repo:'LuizDanielOliveira/MaWall'},latestDeployment:{id:`00000000-0000-4000-8000-00000000000${index+1}`,status:'SUCCESS',meta:{commitHash:'a'.repeat(40)}}}})),{node:{serviceId:API_ID,serviceName:'intelligent-charm',environmentId:ENVIRONMENT,source:{repo:'LuizDanielOliveira/MaWall'},latestDeployment:{id:'00000000-0000-4000-8000-000000000009',status:'SUCCESS',meta:{commitHash:apiCommit}}}}]}}}]}});
  const deps={
    cli:async(args)=>{
      if(args[0]==='status')return JSON.stringify(metadata());
      const vars=JSON.parse(args[3]);
      if(args[1].startsWith('query'))return JSON.stringify({data:{serviceInstanceAutoDeployStatus:{enabled:states.get(vars.serviceId),canEnable:true},deploymentTriggers:{pageInfo:{hasNextPage:false},edges:omitDisabledTriggers&&!states.get(vars.serviceId)?[]:[{node:{id:'00000000-0000-4000-8000-000000000007',projectId:PROJECT,environmentId:ENVIRONMENT,serviceId:vars.serviceId,branch:'main',repository:'LuizDanielOliveira/MaWall',checkSuites:false,provider:'github'}}]}}});
      if(args[1].includes('serviceInstanceAutoDeployUpdate')){
        toggles++;
        if(toggles===failToggle)throw Error('CLI_TIMEOUT_UNKNOWN');
        states.set(vars.input.serviceId,vars.input.enabled);return JSON.stringify({data:{serviceInstanceAutoDeployUpdate:{enabled:vars.input.enabled}}});
      }
      assert.ok(args[1].includes('serviceInstanceDeployV2'));deploys++;
      return JSON.stringify({data:{serviceInstanceDeployV2:`00000000-0000-4000-8000-00000000001${deploys}`}});
    },
    originMain:async()=>SHA,
    metricsToken:()=> 'RAM-ONLY-TEST-SECRET',
    get:async(url,token)=>url.endsWith('/ready')?{status:200,body:{status:'ok'}}:{status:200,body:{service:'restaurant-os-api',commit:SHA,processRole:'api'}},
    baselineExists:()=>baseline!==null,
    writeBaseline:value=>{assert.equal(baseline,null);baseline=structuredClone(value);},
    readBaseline:()=>structuredClone(baseline),
    writeReport:report=>{assert.ok(!JSON.stringify(report).includes('RAM-ONLY-TEST-SECRET'));},
  };
  return {deps,states,getCounts:()=>({toggles,deploys})};
}
test('default read-status never mutates or writes a baseline',async()=>{
  const f=fixture();const result=await execute(undefined,null,f.deps);assert.equal(result.status,'READ_ONLY');assert.deepEqual(f.getCounts(),{toggles:0,deploys:0});assert.equal(f.deps.baselineExists(),false);
});
test('pause stores originals, readbacks false, and restore respects originally false',async()=>{
  const f=fixture({enabled:[true,false]});assert.equal((await execute('pause-frontends',null,f.deps)).status,'PAUSED_CONFIRMED');assert.deepEqual([...f.states.values()],[false,false]);
  assert.equal((await execute('restore-frontends',null,f.deps)).status,'ORIGINAL_AUTODEPLOY_RESTORED');assert.deepEqual([...f.states.values()],[true,false]);
});
test('partial pause timeout stops and readbacks actual state; never retries/auto-restores',async()=>{
  const f=fixture({failToggle:2});const result=await execute('pause-frontends',null,f.deps);assert.equal(result.status,'STOPPED');assert.equal(result.errorClass,'CLI_TIMEOUT_UNKNOWN');assert.deepEqual(f.getCounts(),{toggles:2,deploys:0});assert.deepEqual(result.after.services.map(row=>row.enabled),[false,true]);
});
test('wrong project and unsupported operation refuse before mutations',async()=>{
  const f=fixture({wrongProject:true});assert.equal((await execute('pause-frontends',null,f.deps)).errorClass,'PROJECT_MISMATCH');assert.deepEqual(f.getCounts(),{toggles:0,deploys:0});
  assert.equal((await execute('delete',null,f.deps)).errorClass,'UNKNOWN_OPERATION');
});
test('existing baseline cannot be overwritten by repeated pause',async()=>{
  const f=fixture();await execute('pause-frontends',null,f.deps);const count=f.getCounts();assert.equal((await execute('pause-frontends',null,f.deps)).errorClass,'BASELINE_ALREADY_EXISTS_DO_NOT_OVERWRITE');assert.deepEqual(f.getCounts(),count);
});
test('read-status accepts legitimate disabled/zero-trigger without a baseline',async()=>{
  const f=fixture({enabled:[false,false],omitDisabledTriggers:true});const result=await execute('read-status',null,f.deps);
  assert.equal(result.status,'READ_ONLY');assert.ok(result.before.services.every(row=>row.enabled===false&&row.triggers.length===0));assert.equal(f.deps.baselineExists(),false);
});
test('zero trigger after pause permits promotion/restore only from original verified baseline',async()=>{
  const f=fixture({omitDisabledTriggers:true});assert.equal((await execute('pause-frontends',null,f.deps)).status,'PAUSED_CONFIRMED');
  assert.equal((await execute('restore-frontends',null,f.deps)).status,'ORIGINAL_AUTODEPLOY_RESTORED');assert.deepEqual([...f.states.values()],[true,true]);
});
test('missing original trigger cannot authorize mutation from an initially disabled service',async()=>{
  const f=fixture({enabled:[false,false],omitDisabledTriggers:true});assert.equal((await execute('pause-frontends',null,f.deps)).errorClass,'ZERO_TRIGGER_REQUIRES_ORIGINAL_BASELINE');assert.deepEqual(f.getCounts(),{toggles:0,deploys:0});
});
test('paused state and verified baseline never excuse a returned foreign trigger',async()=>{
  const f=fixture();await execute('pause-frontends',null,f.deps);const original=f.deps.cli;
  f.deps.cli=async args=>{const result=await original(args);if(args[0]==='api'&&args[1].startsWith('query')){const body=JSON.parse(result);body.data.deploymentTriggers.edges[0].node.branch='other-branch';return JSON.stringify(body);}return result;};
  assert.equal((await execute('restore-frontends',null,f.deps)).errorClass,'TRIGGER_IDENTITY_MISMATCH');assert.equal(f.getCounts().deploys,0);
});

test('standalone frontend deployment cannot bypass central strict293 proof',async()=>{
 const f=fixture();const result=await execute('deploy-frontends',SHA,f.deps);
 assert.equal(result.errorClass,'CENTRAL_STRICT293_PROMOTION_REQUIRED');assert.deepEqual(f.getCounts(),{toggles:0,deploys:0});
});
test('fresh round5 baseline is marked and cannot reuse round4 originals',async()=>{
 const f=fixture();await execute('pause-frontends',null,f.deps);const baseline=f.deps.readBaseline();assert.equal(baseline.round,5);
 f.deps.readBaseline=()=>({...baseline,round:4});
 assert.equal((await execute('restore-frontends',null,f.deps)).errorClass,'BASELINE_IDENTITY_MISMATCH');
});
