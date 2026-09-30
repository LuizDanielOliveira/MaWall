import assert from 'node:assert/strict';
import test from 'node:test';
import { canRetryTableOrder, inspectTableReceipt, resolveTableContext, tableCandidateMatches, tableReceiptProof } from './table-lifecycle.ts';
import { prepareTableOrder, type TableContextRef } from './table-order.ts';
import { markAttempt,markUnknown } from './public-order-transaction.ts';

const ref:TableContextRef='table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:e60621b1-75c1-4e4a-947f-ddf7e96b9729';
const other:TableContextRef='table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:aabdf64f-b5d4-4cb3-803f-b9d87df9a24d';
const token='a'.repeat(43);const id='927d0d79-664d-4af2-b730-21c716f7246e';
const draft={customerName:'Pessoa Fixture',customerPhone:'11987654321',items:[{productId:'a1a31731-d86c-4e10-bc87-b82b378ed150',quantity:1}],paymentIntent:'CARD_ON_DELIVERY' as const,elapsedMs:4000};
test('candidate QR is swappable only for the same open persisted session and never authorizes a second intent',async()=>{
  const transaction=markUnknown(markAttempt(await prepareTableOrder(draft,ref,id)));
  const same={tableLabel:'Mesa 7',sessionOpen:true,tableContextRef:ref};const moved={...same,tableContextRef:other};const closed={...same,sessionOpen:false,tableContextRef:null};
  assert.equal(tableCandidateMatches(transaction,same),true);assert.equal(tableCandidateMatches(transaction,moved),false);assert.equal(tableCandidateMatches(transaction,closed),false);
  assert.deepEqual(tableReceiptProof(transaction,token),{token,contextRef:ref});assert.equal(tableReceiptProof(transaction,null),null);
  assert.equal(canRetryTableOrder(transaction,same,token,null),true);assert.equal(canRetryTableOrder(transaction,same,token,{state:'ABSENT'}),true);
  for(const presence of [{state:'IN_PROGRESS'} as const,{state:'COMPLETED',receipt:{trackingToken:'t'.repeat(43),status:'PENDING_REVIEW',totalCents:1000}} as const])assert.equal(canRetryTableOrder(transaction,same,token,presence),false);
  assert.equal(canRetryTableOrder(transaction,moved,token,{state:'ABSENT'}),false);assert.equal(canRetryTableOrder(transaction,same,null,{state:'ABSENT'}),false);
});
test('closed/rotated original QR receipt does not depend on a successful table resolve and creates nothing',async()=>{
  const original=globalThis.fetch;const requests:string[]=[];
  globalThis.fetch=(async(url)=>{requests.push(String(url));return new Response(JSON.stringify({state:'COMPLETED',receipt:{trackingToken:'t'.repeat(43),status:'PENDING_REVIEW',totalCents:1000}}),{headers:{'Content-Type':'application/json'}});}) as typeof fetch;
  try{const transaction=await prepareTableOrder(draft,ref,id);assert.equal((await inspectTableReceipt('branch',transaction,token)).state,'COMPLETED');assert.equal(requests.length,1);assert.ok(requests[0].endsWith('/orders/receipt'));}finally{globalThis.fetch=original;}
});
test('abortable preflight compares the resolved scope without mutating snapshots or storage',async()=>{
  const original=globalThis.fetch;let resolveRef:TableContextRef=ref;
  globalThis.fetch=(async()=>new Response(JSON.stringify({tableLabel:'Mesa 7',sessionOpen:true,tableContextRef:resolveRef}),{headers:{'Content-Type':'application/json'}})) as typeof fetch;
  try{assert.deepEqual((await resolveTableContext('branch',token,ref)).proof,{token,contextRef:ref});resolveRef=other;assert.equal((await resolveTableContext('branch',token,ref)).proof,null);}finally{globalThis.fetch=original;}
});
