import assert from 'node:assert/strict';import test from 'node:test';
import { adoptTableTabCandidate,captureTableTabProof,liveTableTabToken,liveTableReceiptToken,tableOptionOffered,TABLE_PROOF_TTL_MS } from './table-tab-proof.ts';
import { tableStorageKey } from './table-context.ts';
function memory(){const data=new Map<string,string>();return{data,getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value);},removeItem:(key:string)=>{data.delete(key);}};}
const history={state:null,replaceState:(_s:unknown,_u:string,url?:string|URL|null)=>{history.url=String(url)},url:''};
const location={pathname:'/pedir/branch',search:'?source=fixture',hash:''};const old='a'.repeat(43),next='b'.repeat(43);
test('unknown TABLE preserves the original QR and expiry while cleaning a newly scanned candidate',()=>{
  const storage=memory();const first=captureTableTabProof('branch',{...location,hash:'#mesa='+old},history,storage,false,1000);const bytes=storage.getItem(tableStorageKey('branch'));
  const captured=captureTableTabProof('branch',{...location,hash:'#mesa='+next},history,storage,true,2000);
  assert.equal(captured.token,old);assert.equal(captured.candidateToken,next);assert.equal(captured.expiresAt,first.expiresAt);assert.equal(storage.getItem(tableStorageKey('branch')),bytes);assert.equal(history.url,'/pedir/branch?source=fixture');
  const reread=captureTableTabProof('branch',{...location,hash:'#mesa='+old},history,storage,true,3000);assert.equal(reread.candidateToken,null);assert.equal(reread.expiresAt,first.expiresAt);assert.equal(storage.getItem(tableStorageKey('branch')),bytes);
});
test('only explicit adoption writes a fresh matching candidate; expiry never survives four hours in memory/private mode',()=>{
  const storage=memory();const proof=adoptTableTabCandidate('branch',next,location,history,storage,1000);assert.equal(proof.token,next);assert.equal(proof.expiresAt,1000+TABLE_PROOF_TTL_MS);
  assert.equal(liveTableTabToken(proof,1001),next);assert.equal(liveTableTabToken(proof,proof.expiresAt!),null);
  const privateStorage={getItem:()=>null,setItem:()=>{throw Error('blocked')},removeItem:()=>{}};
  const privateProof=captureTableTabProof('branch',{...location,hash:'#mesa='+old},history,privateStorage,false,1000);assert.equal(liveTableTabToken(privateProof,1001),old);assert.equal(liveTableTabToken(privateProof,1000+TABLE_PROOF_TTL_MS),null);
});
test('expired/malformed/other-branch capsules never regain authority from a read or a malformed scan',()=>{
  const storage=memory();storage.setItem(tableStorageKey('branch'),JSON.stringify({storeSlug:'another',token:old,expiresAt:5000}));
  const proof=captureTableTabProof('branch',{...location,hash:'#mesa=bad'},history,storage,true,1000);assert.equal(proof.token,null);assert.equal(proof.candidateToken,null);assert.equal(storage.getItem(tableStorageKey('branch')),null);assert.equal(history.url,'/pedir/branch?source=fixture');
});
test('re-scanned original QR with an expired capsule is receipt-only, ephemeral and expires after four hours',()=>{
  const storage=memory();storage.setItem(tableStorageKey('branch'),JSON.stringify({storeSlug:'branch',token:old,expiresAt:999}));
  const proof=captureTableTabProof('branch',{...location,hash:'#mesa='+old},history,storage,true,1000);
  assert.equal(liveTableTabToken(proof,1001),null);assert.equal(liveTableReceiptToken(proof,1001),old);assert.equal(storage.getItem(tableStorageKey('branch')),null);
  assert.equal(liveTableReceiptToken(proof,1000+TABLE_PROOF_TTL_MS),null);assert.equal(history.url,'/pedir/branch?source=fixture');
});
test('m28: "Na mesa" is offered only with a live QR token or an already selected table',()=>{
  const store={capabilities:{table:true},fulfillment:{table:true}};
  assert.equal(tableOptionOffered(store,null,false),false);
  assert.equal(tableOptionOffered(store,'t'.repeat(43),false),true);
  assert.equal(tableOptionOffered(store,null,true),true);
  // Token vivo nao liga o que a filial desligou.
  assert.equal(tableOptionOffered({capabilities:{table:false},fulfillment:{table:true}},'t'.repeat(43),true),false);
  assert.equal(tableOptionOffered({capabilities:{table:true},fulfillment:{table:false}},'t'.repeat(43),true),false);
  assert.equal(tableOptionOffered(null,'t'.repeat(43),true),false);
  // O token VENCIDO nao conta: e o mesmo `liveTableTabToken` que o App le.
  const proof={token:'t'.repeat(43),expiresAt:1000};
  assert.equal(tableOptionOffered(store,liveTableTabToken(proof,999),false),true);
  assert.equal(tableOptionOffered(store,liveTableTabToken(proof,1000),false),false);
});
