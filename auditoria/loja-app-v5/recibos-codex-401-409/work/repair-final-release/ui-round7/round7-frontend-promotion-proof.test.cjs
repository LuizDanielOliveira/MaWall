'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {project}=require('./round7-frontend-promotion-proof.cjs');
const target='a'.repeat(40),digest='d'.repeat(64);
const storeId='11111111-1111-4111-8111-111111111111',webId='22222222-2222-4222-8222-222222222222';
const fronts=[{name:'storefront',id:'store-id'},{name:'MaWall',id:'web-id'}];
const frozen={snapshotDigest:digest,schema:{migrationCount:293}};
function fixtures(){
 const attempt={name:'store-timeout.json',report:{operation:'deploy-frontends',target,mutations:1,secretsEmitted:false,sourceFreeze:frozen,status:'WRITE_OUTCOME_REQUIRES_OBSERVATION',startedAt:'2026-10-01T10:00:00.000Z',finishedAt:'2026-10-01T10:00:25.000Z',services:[{id:'store-id',deploymentId:'prior'}],actions:[{kind:'DEPLOY_EXACT_COMMIT',service:'storefront',commit:target,attemptedAt:'2026-10-01T10:00:01.000Z'}]}};
 const observation={name:'store-observed.json',report:{operation:'read-status',target,mutations:0,secretsEmitted:false,sourceFreeze:frozen,status:'NOT_CONVERGED',finishedAt:'2026-10-01T10:00:40.000Z',services:[{id:'store-id',name:'storefront',deploymentId:storeId,commit:target,status:'BUILDING',createdAt:'2026-10-01T10:00:10.000Z'}]}};
 const ack={name:'web-ack.json',report:{operation:'deploy-frontends',target,mutations:1,secretsEmitted:false,sourceFreeze:frozen,status:'FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED',startedAt:'2026-10-01T10:01:00.000Z',finishedAt:'2026-10-01T10:01:20.000Z',actions:[{kind:'TARGET_PRESENT_NO_REDEPLOY',service:'storefront',status:'BUILDING'},{kind:'DEPLOY_EXACT_COMMIT',service:'MaWall',commit:target,attemptedAt:'2026-10-01T10:01:01.000Z',deploymentId:webId}]}};
 const verified={services:[{id:'store-id',commit:target,status:'SUCCESS',deploymentId:storeId},{id:'web-id',commit:target,status:'SUCCESS',deploymentId:webId}]};
 return {attempt,observation,ack,verified};
}
test('one timed-out exact attempt can be bound by its target deployment readback alongside one acknowledged web promotion',()=>{
 const f=fixtures(),proof=project([f.attempt,f.observation,f.ack],target,digest,fronts,f.verified);
 assert.equal(proof.mutations,2);assert.equal(proof.frontends[0].confirmation,'OBSERVED_AFTER_TIMEOUT');assert.equal(proof.frontends[1].confirmation,'ACKNOWLEDGED');
 assert.deepEqual(proof.evidence,['store-timeout.json','store-observed.json','web-ack.json']);
});
test('unknown writes require exact deployment, target, frozen receipt and creation inside the attempt window',()=>{
 for(const change of [
  f=>f.observation.report.services[0].deploymentId=webId,
  f=>f.observation.report.services[0].commit='b'.repeat(40),
  f=>f.observation.report.services[0].createdAt='2026-10-01T10:00:26.000Z',
  f=>f.observation.report.finishedAt='2026-10-01T10:00:20.000Z',
  f=>f.observation.report.sourceFreeze={...frozen,snapshotDigest:'e'.repeat(64)},
  f=>f.observation.report.mutations=1
 ]){const f=fixtures();change(f);assert.throws(()=>project([f.attempt,f.observation,f.ack],target,digest,fronts,f.verified));}
 const f=fixtures();assert.throws(()=>project([f.attempt,f.ack],target,digest,fronts,f.verified));
});
test('duplicated or missing attempts and acknowledged IDs differing from current verified runtime are rejected',()=>{
 const f=fixtures();assert.throws(()=>project([f.attempt,f.observation,f.ack,f.attempt],target,digest,fronts,f.verified));
 assert.throws(()=>project([f.attempt,f.observation],target,digest,fronts,f.verified));
 f.ack.report.actions[1].deploymentId=storeId;assert.throws(()=>project([f.attempt,f.observation,f.ack],target,digest,fronts,f.verified));
});
test('two ordinary acknowledged promotions still require exactly one request for each frontend',()=>{
 const f=fixtures();f.attempt.report.status='FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED';f.attempt.report.actions[0].deploymentId=storeId;
 const proof=project([f.attempt,f.ack],target,digest,fronts,f.verified);assert.ok(proof.frontends.every(row=>row.confirmation==='ACKNOWLEDGED'));
 f.ack.report.actions[1].service='storefront';assert.throws(()=>project([f.attempt,f.ack],target,digest,fronts,f.verified));
});
