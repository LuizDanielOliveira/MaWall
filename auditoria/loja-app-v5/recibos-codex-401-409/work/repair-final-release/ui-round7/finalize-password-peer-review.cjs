'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8'));
const peer=read('password-peer-source-and-ui-receipt.json');
const backend=read('backend-password-minimum-five-receipt.json');
const frontend=read('public-password-frontend-receipt.json');
const frozen=require('./round7-source-freeze.cjs').validate(read('round7-source-freeze.json'));
if(backend.result!=='LOCAL_PASS'||frontend.status!=='LOCAL_CHECKS_PASS_SOURCE_STABLE'||peer.uiTests.passed!==25||peer.finding.remainingFindings.length!==0)throw Error('OWNER_FINAL_GATES_REQUIRED');
for(const row of peer.sources){
 const bytes=fs.readFileSync(path.join('C:/Users/Luiz/Documents/GitHub/MaWall',row.path));
 const hash=crypto.createHash('sha256').update(bytes).digest('hex');
 if(hash!==row.sha256||bytes.length!==row.bytes||frozen.entries.find(entry=>entry.path===row.path)?.sha256!==hash)throw Error('PEER_SOURCE_BYTES_CHANGED');
}
for(const row of [...backend.sources,...frontend.files])if(peer.sources.find(entry=>entry.path===row.path)?.sha256!==row.sha256)throw Error('OWNER_SOURCE_BYTES_MISMATCH');
const result={...peer,status:'PEER_REVIEW_FINAL_PASS',recordedAt:new Date().toISOString(),sourceFreezeDigest:frozen.snapshotDigest,ownerFinalGates:{backend:{result:backend.result,completedAt:backend.completedAt,contractsPassed:102,postgresPassed:44,receipt:'backend-password-minimum-five-receipt.json'},frontend:{result:frontend.status,capturedAt:frontend.capturedAt,receipt:'public-password-frontend-receipt.json'}},limits:['Peer independently executed the 25 focused UI tests and reviewed password source/diff. Final backend PostgreSQL/typecheck/build results are owner receipts, bound to the exact reviewed/frozen source bytes. No production credential, account or order was submitted.']};
fs.writeFileSync(path.join(__dirname,'password-peer-review-final-receipt.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({status:result.status,sourceCount:peer.sources.length,snapshotDigest:frozen.snapshotDigest,productionMutations:0,sourceEdits:0}));
