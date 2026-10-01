import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {React,act,click,loadComponent,mount} from '../../web/src/lib/test-support/component-harness.mjs';
const {BankConfirmation,bankConfirmationAvailable}=loadComponent(fileURLToPath(new URL('./components/BankConfirmation.tsx',import.meta.url)));
test('bank challenge exists only while pending and queries never approve a payment',async()=>{
  for(const status of ['PAID','EXPIRED','REFUNDED','REFUND_PENDING','FAILED'])assert.equal(bankConfirmationAvailable(status,false),false);
  assert.equal(bankConfirmationAvailable('PENDING',true),false);assert.equal(bankConfirmationAvailable(null,false),true);
  let opened=0,queries=0;const props={paymentStatus:'PENDING',failed:false,online:true,checking:false,onOpenBank:()=>opened++,onRefresh:async()=>{queries++;}};
  const screen=await mount(BankConfirmation,props);
  try{
    assert.ok(screen.element.querySelector('[role="dialog"]'));
    const button=(text:string)=>[...screen.element.querySelectorAll('button')].find(node=>node.textContent===text);
    await click(button('Abrir confirmação do banco'));assert.equal(opened,1);
    await click(button('Já confirmei no banco'));assert.equal(queries,1);assert.match(screen.element.textContent,/ainda não chegou/);assert.doesNotMatch(screen.element.textContent,/Pagamento aprovado/);
    await screen.render({...props,paymentStatus:'PAID'});assert.equal(screen.element.querySelector('[role="dialog"]'),null);assert.equal(screen.element.textContent,'');
  }finally{await screen.unmount();}
});
const {PaymentApproved}=loadComponent(fileURLToPath(new URL('./components/PaymentApproved.tsx',import.meta.url)),{'../state/motion':{prefersReducedMotion:()=>false}});
test('approved animation advances once, supports pause for reading and clears its timer',async()=>{
  const oldSet=window.setTimeout,oldClear=window.clearTimeout;let callback;let cleared=0;let advances=0;
  window.setTimeout=(handler,delay)=>{assert.equal(delay,3000);callback=handler;return 72;};window.clearTimeout=()=>{cleared++;};
  const props={view:{store:{name:'Fixture',currency:'BRL',locale:'pt-BR'},totalCents:1000,step:'PREPARING',token:'fixture'},onContinue:()=>advances++};
  try{
    const screen=await mount(PaymentApproved,props);
    assert.equal(document.activeElement,screen.element.querySelector('#payment-approved-title'));
    assert.equal(screen.element.querySelectorAll('main').length,0,'overlay does not introduce a second page landmark');
    assert.equal(screen.element.querySelector('.shop-payment-approved__confetti'), null, 'bank-style approval has no confetti');
    assert.equal(screen.element.querySelector('.shop-payment-approved__seal path')?.getAttribute('pathLength'), '1');
    await act(async()=>{callback();});assert.equal(advances,1);
    await click(screen.element.querySelector('button'));assert.equal(advances,1);
    await screen.unmount();assert.equal(cleared,1);
    const paused=await mount(PaymentApproved,props);await act(async()=>{paused.element.querySelector('button').focus();callback();});assert.equal(advances,1);
    await click(paused.element.querySelector('button'));assert.equal(advances,2);await paused.unmount();
  }finally{window.setTimeout=oldSet;window.clearTimeout=oldClear;}
});

test('approval keyboard stays in the overlay and Escape only opens tracking',async()=>{
  let advances=0;
  const screen=await mount(PaymentApproved,{view:{store:{name:'Fixture',currency:'BRL',locale:'pt-BR'},totalCents:3200,onlineMethod:'PIX'},onContinue:()=>advances++});
  try{
    const dialog=screen.element.querySelector('[role="dialog"]');
    await act(async()=>dialog.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true})));
    assert.equal(document.activeElement,screen.element.querySelector('button'));
    assert.match(screen.element.querySelector('#payment-approved-receipt').textContent,/32,00.*Pix/);
    await act(async()=>dialog.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));
    assert.equal(advances,1);
  }finally{await screen.unmount();}
});
