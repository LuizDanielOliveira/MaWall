import assert from 'node:assert/strict';
import test from 'node:test';
import { ShopError } from '../api.ts';
import { canonicalJson, markAttempt, markUnknown, readOrderTransaction, verifyOrderTransaction, writeOrderTransaction } from './public-order-transaction.ts';
import { parseResolvedTable, prepareTableOrder, tableBodyInFlight, tableFailureDisposition, tableIntentsFor, tableSnapshotOf, type TableContextRef, type TableOrderDraft } from './table-order.ts';

const ref: TableContextRef = 'table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:e60621b1-75c1-4e4a-947f-ddf7e96b9729';
const other: TableContextRef = 'table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:aabdf64f-b5d4-4cb3-803f-b9d87df9a24d';
const id='927d0d79-664d-4af2-b730-21c716f7246e';
const draft: TableOrderDraft = { customerName:'Pessoa Fixture',customerPhone:'11987654321',items:[{productId:'a1a31731-d86c-4e10-bc87-b82b378ed150',quantity:1}],paymentIntent:'CASH_ON_DELIVERY',elapsedMs:4000 };
function memory(){const data=new Map<string,string>();return{data,getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value);},removeItem:(key:string)=>{data.delete(key);}};}

test('opt-in resolution requires the exact nonsecret context and coherent session state',()=>{
  assert.deepEqual(parseResolvedTable({tableLabel:'Mesa 7',sessionOpen:true,tableContextRef:ref}),{tableLabel:'Mesa 7',sessionOpen:true,tableContextRef:ref});
  assert.deepEqual(parseResolvedTable({tableLabel:'Mesa 7',sessionOpen:false,tableContextRef:null}),{tableLabel:'Mesa 7',sessionOpen:false,tableContextRef:null});
  for(const value of [{tableLabel:'Mesa 7',sessionOpen:true},{tableLabel:'Mesa 7',sessionOpen:true,tableContextRef:null},{tableLabel:'Mesa 7',sessionOpen:false,tableContextRef:ref},{tableLabel:'',sessionOpen:true,tableContextRef:ref},{tableLabel:'Mesa 7',sessionOpen:true,tableContextRef:ref,token:'secret'}])assert.throws(()=>parseResolvedTable(value));
});
test('TABLE filters the shared payment policy, including mandatory prepay and outage',()=>{
  const policy={offered:true,mandatory:false,thresholdCents:0,card:{offered:true,provider:'mercadopago' as const,publicKey:'fixture',maxInstallments:1,minInstallmentCents:0},voucher:true};
  assert.deepEqual(tableIntentsFor(policy),['CASH_ON_DELIVERY','CARD_ON_DELIVERY','VOUCHER_ON_DELIVERY','PIX_ON_DELIVERY']);
  assert.deepEqual(tableIntentsFor({...policy,mandatory:true}),[]);
  assert.deepEqual(tableIntentsFor({...policy,unavailable:true}),[]);
  assert.deepEqual(tableIntentsFor({...policy,cash:false,cardOnDelivery:false,pixOnDelivery:false}),['VOUCHER_ON_DELIVERY']);
});
test('TABLE persists in the original active journal and never stores the structural QR/card extras',async()=>{
  const transaction=await prepareTableOrder({...draft,tableToken:'a'.repeat(43),card:{token:'secret'}} as TableOrderDraft,ref,id,1000000);
  assert.equal(await verifyOrderTransaction(transaction),true);assert.equal(tableSnapshotOf(transaction.snapshot,id)?.tableContextRef,ref);
  assert.equal(transaction.snapshot.includes('tableToken'),false);assert.equal(transaction.snapshot.includes('secret'),false);
  const storage=memory();assert.equal(writeOrderTransaction('branch',markUnknown(markAttempt(transaction)),storage),true);
  const reread=readOrderTransaction('branch',storage,1000100);assert.equal(reread?.id,id);assert.equal(await verifyOrderTransaction(reread!),true);
  assert.deepEqual([...storage.data.keys()],['shop:public-order:v3:branch']);
});
test('TABLE carries the displayed privacy notice without inventing affirmative consent',async()=>{
  const transaction=await prepareTableOrder({...draft,privacyNoticeVersion:null,privacyNoticePresentedVersion:'2026-10-01'},ref,id);
  const snapshot=tableSnapshotOf(transaction.snapshot,id)!;
  assert.equal(snapshot.privacyNoticeVersion,null);
  assert.equal(snapshot.privacyNoticePresentedVersion,'2026-10-01');
  const sent=JSON.parse(tableBodyInFlight(transaction,'a'.repeat(43),ref));
  assert.equal(sent.privacyNoticePresentedVersion,'2026-10-01');
  assert.equal(sent.privacyNoticeVersion,null);
  for(const value of [null,12,'yes','2026/10/01'])assert.throws(()=>tableSnapshotOf(JSON.stringify({...snapshot,privacyNoticePresentedVersion:value}),id));
  const legacy=await prepareTableOrder({...draft,privacyNoticeVersion:'2026-09-29'},ref,id);
  assert.equal(tableSnapshotOf(legacy.snapshot,id)?.privacyNoticeVersion,'2026-09-29');
});
test('QR is appended only in-flight and leaves canonical content/hash/identity unchanged',async()=>{
  const transaction=await prepareTableOrder(draft,ref,id);const token='a'.repeat(43);
  const sent=JSON.parse(tableBodyInFlight(transaction,token,ref)) as Record<string,unknown>;assert.equal(sent.tableToken,token);delete sent.tableToken;
  assert.equal(canonicalJson(sent),transaction.snapshot);assert.equal(transaction.id,id);assert.equal(await verifyOrderTransaction(transaction),true);
  assert.throws(()=>tableBodyInFlight(transaction,token,other));assert.throws(()=>tableBodyInFlight(transaction,'short',ref));
  for(const patch of [{tableToken:token},{card:{token}},{scheduledFor:'2026-10-01T12:00:00Z'},{quoteToken:'discount'},{paymentIntent:'PIX_ONLINE'},{customerContextRef:'account'}])assert.throws(()=>tableSnapshotOf(JSON.stringify({...JSON.parse(transaction.snapshot),...patch}),id));
  assert.equal(tableSnapshotOf(JSON.stringify({fulfillment:'PICKUP',clientRequestId:id})),null);
});
test('unknown/previously attempted never becomes a definitive refusal, including explicit later denial',async()=>{
  const transaction=await prepareTableOrder(draft,ref,id);const attempted=markAttempt(transaction),unknown=markUnknown(attempted);
  const refusal=new ShopError(409,'Mesa fechada',null,'conflict','PUBLIC_TABLE_CLOSED');
  assert.equal(tableFailureDisposition(transaction,refusal),'rejected');
  for(const prior of [attempted,unknown])for(const error of [refusal,new ShopError(403,'blocked',null,'permission','http_403'),new ShopError(429,'limited',null,'rate','http_429'),new ShopError(503,'blocked',null,'unavailable','RATE_LIMIT_DEPENDENCY_UNAVAILABLE'),new Error('disconnect')])assert.equal(tableFailureDisposition(prior,error),'unknown');
  for(const status of [400,403,429,500,503])assert.equal(tableFailureDisposition(transaction,new ShopError(status,'failure')), 'unknown');
});
