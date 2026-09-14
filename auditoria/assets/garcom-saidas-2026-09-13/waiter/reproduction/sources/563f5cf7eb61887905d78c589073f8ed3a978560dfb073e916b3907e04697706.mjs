export async function orderStress(cdp,{evaluate,until,click,shot},config){
  const result={kind:config.stress,stages:[]};
  const snap=async(name)=>{await shot(name);const state=await evaluate(cdp,`({text:document.querySelector('.wt-page')?.innerText,path:location.pathname,products:[...document.querySelectorAll('.wt-product')].map(e=>({name:e.innerText,disabled:e.disabled})),sendDisabled:document.querySelector('.wt-cartbar .wt-btn-primary')?.disabled??null,inlineErrors:[...document.querySelectorAll('.wt-product-error')].map(e=>e.innerText),requests:__qa.requests,events:__qa.events,maxInFlight:__qa.maxInFlight,session:__qa.data.sessions.find(s=>s.tableId==='quality-waiter-table-2'),errors:__qa.errors})`);result.stages.push({name,...state});return state;};
  try{
    await click(cdp,'.wt-open-panel .wt-btn-primary');await until(cdp,"location.pathname.endsWith('/order')&&!!document.querySelector('.wt-product')");
    if(config.stress==='recent-storage-blocked'){
      await evaluate(cdp,`(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='ros-waiter-recent-products')throw new DOMException('Storage blocked for QA','SecurityError');return original.call(this,key,value)};return true})()`);
      await click(cdp,'.wt-product:not(.is-sold-out)');await until(cdp,"!!document.querySelector('.wt-cartbar .wt-btn-primary:not(:disabled)')");const stored=await snap('01-item-saved');result.serverItemSaved=stored.session.orders[0].items.length===1;result.noFalseMutationError=!stored.text.includes('Não foi possível')&&!stored.text.includes('Storage blocked');result.complete=true;return result;
    }
    if(config.stress==='second-round'){
      await click(cdp,'.wt-product:not(.is-sold-out)');await until(cdp,"!!document.querySelector('.wt-cartbar .wt-btn-primary:not(:disabled)')");await click(cdp,'.wt-cartbar .wt-btn-primary');await until(cdp,"!!document.querySelector('.wt-order-receipt.is-sent')");await snap('01-first-sent');
      await click(cdp,'.wt-product:not(.is-sold-out)');await until(cdp,"!!document.querySelector('.wt-cartbar .wt-btn-primary:not(:disabled)')");const second=await snap('02-second-draft');await click(cdp,'.wt-cartbar .wt-btn-primary');await until(cdp,"__qa.data.sessions.find(s=>s.tableId==='quality-waiter-table-2').orders.filter(o=>o.status==='SENT').length===2");await snap('03-second-sent');result.newDraft=second.session.orders.length===2;result.complete=true;return result;
    }
    await evaluate(cdp,`__qa.itemPlans=[{delayMs:1400,fail:${config.stress==='failed-a'}},{delayMs:800}];true`);
    await click(cdp,'.wt-product:nth-child(1)');await until(cdp,"__qa.inFlight===1");const during=await snap('01-a-pending');
    result.secondProductUsable=during.products[1]?.disabled===false;
    if(result.secondProductUsable)await click(cdp,'.wt-product:nth-child(2)');else return{...result,complete:false,boundary:'Second product disabled during first request'};
    await until(cdp,"__qa.events.filter(e=>e.type==='item-start').length===2&&__qa.events.filter(e=>e.type==='item-end').length===1");const queued=await snap('02-b-pending');result.sendBlockedUntilSettled=queued.sendDisabled===null||queued.sendDisabled===true;
    await until(cdp,"__qa.events.filter(e=>e.type==='item-end').length===2");await until(cdp,"!!document.querySelector('.wt-cartbar .wt-btn-primary:not(:disabled)')");const settled=await snap('03-settled');result.serialized=settled.maxInFlight===1;result.firstFailureVisible=config.stress==='failed-a'?settled.inlineErrors.length===1:null;result.savedItems=settled.session.orders.flatMap(o=>o.items).map(i=>i.productId);result.complete=true;return result;
  }catch(error){await snap('error').catch(()=>{});return{...result,complete:false,error:String(error)};}
}

export async function paymentRefresh(cdp,{evaluate,until,click,shot}){
  const stages=[];const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const refresh=async()=>{const other=await cdp.send('Target.createTarget',{url:'about:blank',background:false});await cdp.send('Target.activateTarget',{targetId:other.targetId});await pause(90);await cdp.send('Target.closeTarget',{targetId:other.targetId});await cdp.send('Page.bringToFront');await pause(600);};
  const snap=async(name)=>{await shot(name);const s=await evaluate(cdp,`({text:document.querySelector('.wt-page').innerText,remainingText:document.querySelectorAll('.wt-payment-balance strong')[1]?.innerText,button:document.querySelector('.wt-actions-fixed .wt-btn-primary')?.innerText,heading:document.querySelector('.wt-payment-receipt strong')?.innerText,bill:__qa.data.sessions.find(s=>s.id==='quality-waiter-session-6').bill,reads:__qa.requests.filter(r=>r.path.includes('/bills/')),errors:__qa.errors})`);stages.push({name,...s});return s;};
  try{
    await until(cdp,"!!document.querySelector('.wt-money-input input')");await click(cdp,'.wt-money-input input');await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});await cdp.send('Input.insertText',{text:'10,00'});await click(cdp,'.wt-pay-methods button:first-child');await click(cdp,'.wt-actions-fixed .wt-btn-primary');await until(cdp,"!!document.querySelector('.wt-payment-success')");await snap('01-partial-receipt');
    await evaluate(cdp,`(()=>{const b=__qa.data.sessions.find(s=>s.id==='quality-waiter-session-6').bill;b.payments.push({id:'qa-remote-payment',amountCents:b.totalCents-b.paidCents,method:'CASH',status:'CONFIRMED',createdAt:new Date().toISOString()});b.paidCents=b.totalCents;b.status='PAID';return true})()`);await refresh();const paid=await snap('02-paid-elsewhere');
    await evaluate(cdp,`(()=>{const b=__qa.data.sessions.find(s=>s.id==='quality-waiter-session-6').bill;b.totalCents+=5000;b.subtotalCents+=5000;b.status='PARTIALLY_PAID';b.items.push({id:'qa-extra-bill-item',description:'Rodada extra confirmada',quantity:1,totalCents:5000,unitPriceCents:5000});return true})()`);await refresh();const pending=await snap('03-new-consumption');
    return{stages,complete:true,paidUsesCurrentBalance:paid.remainingText?.replace(/\s/g,'')==='R$0,00',newConsumptionUsesCurrentBalance:pending.remainingText?.replace(/\s/g,'')==='R$50,00'};
  }catch(error){await snap('error').catch(()=>{});return{stages,complete:false,error:String(error)};}
}
