import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { React, click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const noop=()=>{};
window.matchMedia=()=>({matches:true,addEventListener:noop,removeEventListener:noop});
HTMLElement.prototype.scrollIntoView=noop;
const {TableCheckoutScreen}=loadComponent(fileURLToPath(new URL('./screens/TableCheckoutScreen.tsx',import.meta.url)),{'../api':apiModule,'../api.ts':apiModule});

const props={
  store:{name:'Restaurante de teste',branchLabel:'Matriz',currency:'BRL',locale:'pt-BR',addressLabel:'Rua de teste, 1',contactPhone:null,capabilities:{table:true},fulfillment:{table:true}},
  table:{state:'resolved',label:'Mesa 12',sessionOpen:true,contextRef:'table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:e60621b1-75c1-4e4a-947f-ddf7e96b9729'},
  contact:{name:'',phone:'11987654321'},rememberContact:false,accountContact:true,
  lines:[{productId:'a1a31731-d86c-4e10-bc87-b82b378ed150',name:'Pizza meio a meio',quantity:1,priceCents:3500}],subtotalCents:3500,
  quote:{totals:{totalCents:3500,discountCents:0,feeCents:0}},policy:{offered:false,mandatory:false,thresholdCents:0,cash:true},paymentIntent:'CASH_ON_DELIVERY',
  terminalCardKind:'CREDIT',cash:{needsChange:false,tendered:'',error:null},note:'',privacyAccepted:false,online:true,busy:false,canSubmit:true,blockedMessage:null,
  recovery:{state:'none'},error:null,onContact:noop,onRemember:noop,onTerminalCardKind:noop,onPayment:noop,onNeedsChange:noop,onTendered:noop,onNote:noop,
  onPrivacy:noop,onRetryTable:noop,onChangeTable:noop,onBack:noop,onSubmit:async()=>{},onRecover:async()=>{},
};

test('table checkout displays a compact informative notice and keeps the account phone read only',async()=>{
  const presentations:boolean[]=[];
  let submitted=0;
  function Journey(){
    const [presented,setPresented]=React.useState(false);
    return React.createElement(TableCheckoutScreen,{...props,privacyAccepted:presented,onPrivacy:(value:boolean)=>{presentations.push(value);setPresented(value);},onSubmit:async()=>{submitted+=1;}});
  }
  const screen=await mount(Journey);
  try{
    assert.deepEqual(presentations,[true]);
    assert.equal((screen.element.querySelector('#table-phone') as HTMLInputElement).readOnly,true);
    assert.equal((screen.element.querySelector('#table-phone') as HTMLInputElement).value,'(11) 98765-4321');
    assert.match(screen.element.querySelector('#table-contact-hint')!.textContent!,/sua conta/);
    assert.equal(screen.element.querySelector('input[type="checkbox"]'),null);
    assert.ok(screen.element.querySelector('.shop-table__privacy .shop-co__privacy-link'));
    assert.equal(screen.element.querySelector('details'),null);
    await click(screen.element.querySelector('[aria-label="Abrir aviso de privacidade"]'));
    assert.match(document.querySelector('[role="dialog"]')!.textContent!,/Restaurante de teste/);
    assert.equal(submitted,0);
    assert.deepEqual(presentations,[true]);
  }finally{await screen.unmount();}
});

test('an unavailable table cannot be submitted while the notice remains informative',async()=>{
  let submitted=0;
  const screen=await mount(TableCheckoutScreen,{...props,table:{...props.table,state:'unavailable',sessionOpen:false,contextRef:null},privacyAccepted:true,onSubmit:async()=>{submitted+=1;}});
  try{
    const action=screen.element.querySelector('button[type="submit"]') as HTMLButtonElement;
    assert.equal(action.disabled,true);
    await click(action);
    assert.equal(submitted,0);
    assert.match(screen.element.textContent!,/Conferir mesa/);
  }finally{await screen.unmount();}
});
