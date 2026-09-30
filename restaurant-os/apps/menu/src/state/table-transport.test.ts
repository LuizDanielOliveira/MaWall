import assert from 'node:assert/strict';
import test from 'node:test';
import { apiOrderContext, parseTableReceipt } from '../api-order-context.ts';
import { markAttempt } from './public-order-transaction.ts';
import { prepareTableOrder, type TableContextRef } from './table-order.ts';

const ref:TableContextRef='table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:e60621b1-75c1-4e4a-947f-ddf7e96b9729';
const token='a'.repeat(43);const id='927d0d79-664d-4af2-b730-21c716f7246e';
const result={trackingToken:'t'.repeat(43),status:'PENDING_REVIEW',totalCents:3000};
const draft={customerName:'Pessoa Fixture',customerPhone:'11987654321',items:[{productId:'a1a31731-d86c-4e10-bc87-b82b378ed150',quantity:1}],paymentIntent:'CARD_ON_DELIVERY' as const,elapsedMs:4000};
test('receipt parser accepts only read presence or narrow confirmed data; no payment/provider payload',()=>{
  for(const state of ['ABSENT','IN_PROGRESS'])assert.deepEqual(parseTableReceipt({state}),{state});
  assert.deepEqual(parseTableReceipt({state:'COMPLETED',receipt:result}),{state:'COMPLETED',receipt:result});
  for(const value of [{state:'ABSENT',receipt:result},{state:'COMPLETED'},{state:'COMPLETED',receipt:{...result,payment:{chargeId:'secret'}}},{state:'COMPLETED',receipt:{...result,totalCents:0}},{state:'COMPLETED',receipt:{...result,tableToken:token}}])assert.throws(()=>parseTableReceipt(value));
});
test('resolve/placement/receipt use explicit caller headers and a transient QR, never anonymous fallback',async()=>{
  const original=globalThis.fetch;const requests:Array<{url:string;init:RequestInit}>=[];
  globalThis.fetch=(async(url,init={})=>{requests.push({url:String(url),init});return new Response(JSON.stringify(String(url).endsWith('/receipt')?{state:'COMPLETED',receipt:result}:String(url).includes('/table/')?{tableLabel:'Mesa 7',sessionOpen:true,tableContextRef:ref}:result),{status:200,headers:{'Content-Type':'application/json'}});}) as typeof fetch;
  try{
    const transaction=await prepareTableOrder(draft,ref,id);await apiOrderContext.resolveTable('branch',token);
    await assert.rejects(apiOrderContext.placeTableSnapshot('branch',transaction,{token,contextRef:ref}),/attempt-not-durable/);assert.equal(requests.length,1);
    await apiOrderContext.placeTableSnapshot('branch',markAttempt(transaction),{token,contextRef:ref});
    assert.deepEqual(await apiOrderContext.receipt('branch',transaction,{token,contextRef:ref}),{state:'COMPLETED',receipt:result});
    assert.equal(requests.length,3);
    for(const request of requests){const headers=new Headers(request.init.headers);assert.equal(headers.get('x-public-order-protocol'),'v5');assert.equal(headers.get('Authorization'),null);assert.equal(request.init.credentials,'omit');}
    assert.equal(new Headers(requests[1].init.headers).get('Idempotency-Key'),id);
    assert.equal(new Headers(requests[2].init.headers).get('Idempotency-Key'),null);
    const sent=JSON.parse(String(requests[1].init.body));assert.equal(sent.tableToken,token);assert.equal(sent.tableContextRef,ref);assert.equal(sent.clientRequestId,id);
    const receipt=JSON.parse(String(requests[2].init.body));assert.deepEqual(receipt,{orderProtocol:'v5',clientRequestId:id,tableContextRef:ref,tableToken:token});
    assert.equal(transaction.snapshot.includes(token),false);
  }finally{globalThis.fetch=original;}
});
test('unknown receipt ABSENT is an observation and HTTP refusal is returned without replay calls',async()=>{
  const original=globalThis.fetch;const requests:string[]=[];let status=200;
  globalThis.fetch=(async(url)=>{requests.push(String(url));return new Response(JSON.stringify(status===200?{state:'ABSENT'}:{message:'blocked'}),{status,headers:{'Content-Type':'application/json'}});}) as typeof fetch;
  try{
    const transaction=await prepareTableOrder(draft,ref,id);assert.deepEqual(await apiOrderContext.receipt('branch',transaction,{token,contextRef:ref}),{state:'ABSENT'});
    status=403;await assert.rejects(apiOrderContext.receipt('branch',transaction,{token,contextRef:ref}));assert.equal(requests.length,2);assert.ok(requests.every(url=>url.endsWith('/orders/receipt')));assert.equal(transaction.id,id);
  }finally{globalThis.fetch=original;}
});
