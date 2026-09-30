const test=require('node:test');
const assert=require('node:assert/strict');
const {execute}=require('./wave5-frontend-deploy-with-metrics.cjs');
const {PROJECT,ENVIRONMENT,API_ID}=require('./wave5-frontend-rollout.cjs');
const SHA='d'.repeat(40),SECRET='METRICS-RAM-ONLY-TEST-SECRET',OTHER='UNRELATED-VARIABLE-SECRET';
function fixture(){
  const calls=[];
  const deps={
    originMain:async()=>{calls.push('git');return SHA;},
    readStatus:async()=>{calls.push('read');return {status:'READ_ONLY',before:{projectId:PROJECT,environmentId:ENVIRONMENT,services:[{enabled:false},{enabled:false}],api:{id:API_ID,status:'SUCCESS',commit:SHA}}};},
    variables:async()=>{calls.push('vars');return {METRICS_TOKEN:SECRET,DATABASE_URL:OTHER};},
    deploy:async(commit,token)=>{calls.push('deploy');assert.equal(commit,SHA);assert.equal(token,SECRET);return JSON.stringify({status:'DEPLOYMENTS_REQUESTED_NOT_YET_SUCCESS',targetCommit:SHA,mutations:2,actions:[]});},
    save:report=>{const output=JSON.stringify(report);assert.ok(!output.includes(SECRET)&&!output.includes(OTHER));},
  };
  return {deps,calls};
}
test('default dry plan performs no CLI/network/secret read',async()=>{
  const f=fixture();const result=await execute(undefined,null,f.deps);assert.equal(result.status,'DRY_PLAN_NO_NETWORK');assert.deepEqual(f.calls,[]);assert.equal(result.mutations,0);
});
test('SHA mismatch or frontend unpaused refuses before capturing secret',async()=>{
  const f=fixture();f.deps.originMain=async()=> 'a'.repeat(40);assert.equal((await execute('deploy-frontends',SHA,f.deps)).errorClass,'TARGET_NOT_EXACT_ORIGIN_MAIN');assert.ok(!f.calls.includes('vars'));
  f.deps.originMain=async()=>SHA;const original=f.deps.readStatus;f.deps.readStatus=async()=>{const proof=await original();proof.before.services[0].enabled=true;return proof;};
  assert.equal((await execute('deploy-frontends',SHA,f.deps)).errorClass,'FRONTENDS_NOT_PAUSED');assert.ok(!f.calls.includes('vars'));
});
test('API old SHA or missing token refuses deployment',async()=>{
  const f=fixture();const original=f.deps.readStatus;f.deps.readStatus=async()=>{const proof=await original();proof.before.api.commit='a'.repeat(40);return proof;};
  assert.equal((await execute('deploy-frontends',SHA,f.deps)).errorClass,'API_DEPLOYMENT_NOT_TARGET_SUCCESS');assert.ok(!f.calls.includes('vars'));
  f.deps.readStatus=original;f.deps.variables=async()=>({DATABASE_URL:OTHER});assert.equal((await execute('deploy-frontends',SHA,f.deps)).errorClass,'API_METRICS_TOKEN_ABSENT');assert.ok(!f.calls.includes('deploy'));
});
test('explicit delegation passes token only in RAM and emits no variable map',async()=>{
  const f=fixture();const result=await execute('deploy-frontends',SHA,f.deps);assert.deepEqual(f.calls,['git','read','vars','deploy']);assert.equal(result.status,'DEPLOYMENTS_REQUESTED_NOT_YET_SUCCESS');assert.equal(result.metricsTokenCapturedInRam,true);assert.equal(result.child.targetCommit,SHA);assert.ok(!JSON.stringify(result).includes(SECRET)&&!JSON.stringify(result).includes(OTHER));
});
test('accidental child secret output is entirely blocked with unknown outcome',async()=>{
  const f=fixture();f.deps.deploy=async()=>SECRET;const result=await execute('deploy-frontends',SHA,f.deps);assert.equal(result.errorClass,'SECRET_OUTPUT_BLOCKED_UNKNOWN_OUTCOME');assert.equal(result.outcome,'UNKNOWN_INSPECT_DEPLOYMENTS_BEFORE_RETRY');assert.equal(result.mutations,null);assert.equal(result.child,undefined);
});
test('secret-bearing exception does not leak message or raw logs',async()=>{
  const f=fixture();f.deps.deploy=async()=>{throw Error(SECRET);};const result=await execute('deploy-frontends',SHA,f.deps);assert.equal(result.errorClass,'CHILD_OUTPUT_UNAVAILABLE_UNKNOWN_OUTCOME');assert.equal(result.mutations,null);assert.ok(!JSON.stringify(result).includes(SECRET));
});
test('all-uppercase secret-looking errors are never forwarded as error classes',async()=>{
  const f=fixture();f.deps.deploy=async()=>{throw Error('ABCDEF0123456789');};const result=await execute('deploy-frontends',SHA,f.deps);assert.equal(result.errorClass,'CHILD_OUTPUT_UNAVAILABLE_UNKNOWN_OUTCOME');assert.ok(!JSON.stringify(result).includes('ABCDEF0123456789'));
});
