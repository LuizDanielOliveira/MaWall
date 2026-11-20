import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { sealCaptchaIntoBody } from './state/turnstile.ts';
import { React, act, click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

type Options = { callback: (token:string)=>void; 'expired-callback':()=>void; 'error-callback':()=>void; action:string; 'response-field':boolean };
let options:Options[]=[];let removed:string[]=[];
const { CaptchaDialog } = loadComponent(fileURLToPath(new URL('./components/CaptchaDialog.tsx',import.meta.url)), {
  '../state/turnstile':{loadTurnstile:async()=>({render:(_host:unknown,input:Options)=>{options.push(input);return `id-${options.length}`;},remove:(id:string)=>removed.push(id)})},
});
// O que a verificacao preparada antes do toque devolve ao envio (state/captcha-warm.ts); `null` = nada preparado.
let prepared: string | Promise<string | null> | null = null;
const passChildren = ({ children }: { children: unknown }) => children;
const { useCheckoutCaptcha } = loadComponent(fileURLToPath(new URL('./state/checkout-captcha.tsx',import.meta.url)), {
  './lazy-recovery': { recoverableLazy: () => CaptchaDialog },
  '../components/PublicErrorBoundary': { PublicErrorBoundary: passChildren },
  '../components/Sheet': { Sheet: passChildren },
  './captcha-taker': { takePreparedCaptcha: () => prepared },
});

test('CAPTCHA proof is transient and preserves every original canonical byte',()=>{
  const snapshot='{ "clientRequestId": "original", "items": [{"quantity":1}], "elapsedMs": 123 }';
  assert.equal(sealCaptchaIntoBody(snapshot,null),snapshot);
  const first=sealCaptchaIntoBody(snapshot,'proof-first');
  const second=sealCaptchaIntoBody(snapshot,'proof-next');
  assert.equal(first.slice(first.indexOf(',')+1),snapshot.slice(1));
  assert.equal(second.slice(second.indexOf(',')+1),snapshot.slice(1));
  assert.equal(JSON.parse(first).captchaToken,'proof-first');
  assert.equal(JSON.parse(second).clientRequestId,'original');
  assert.throws(()=>sealCaptchaIntoBody(snapshot,'x'.repeat(2049)));
});

test('expired/error widget is retried explicitly; only the current instance returns a proof',async()=>{
  options=[];removed=[];const proofs:string[]=[];let cancelled=0;
  const screen=await mount(CaptchaDialog,{descriptor:{provider:'turnstile',siteKey:'public-key'},onProof:(token:string)=>proofs.push(token),onCancel:()=>cancelled++});
  try{
    assert.equal(options.length,1);assert.equal(options[0].action,'checkout');assert.equal(options[0]['response-field'],false);
    await act(async()=>options[0]['expired-callback']());
    assert.equal(proofs.length,0);assert.match(screen.element.textContent??'',/Tentar novamente/);
    await click([...screen.element.querySelectorAll('button')].find(button=>button.textContent==='Tentar novamente'));
    assert.deepEqual(removed,['id-1']);assert.equal(options.length,2);
    await act(async()=>options[0].callback('stale'));
    assert.equal(proofs.length,0);
    await act(async()=>options[1].callback('fresh'));
    await act(async()=>options[1].callback('duplicate'));
    assert.deepEqual(proofs,['fresh']);assert.equal(cancelled,0);
  }finally{await screen.unmount();}
  assert.deepEqual(removed,['id-1','id-2']);
});

test('a provider without a renderer cannot silently authorize a command',async()=>{
  options=[];let cancelled=0;let accepted=0;
  const screen=await mount(CaptchaDialog,{descriptor:{provider:'recaptcha',siteKey:'public-key'},onProof:()=>accepted++,onCancel:()=>cancelled++});
  try{assert.equal(options.length,0);assert.match(screen.element.textContent??'',/ainda não está disponível/);await click(screen.element.querySelector('button'));assert.equal(cancelled,1);assert.equal(accepted,0);}finally{await screen.unmount();}
});

test('cancelling then requesting in one render batch isolates proof callbacks and unmount rejects pending',async()=>{
  options=[];removed=[];
  let hook: { request: (descriptor: object | null) => Promise<string|null>; cancel:()=>void; pending:boolean; dialog:unknown };
  function Host() { hook=useCheckoutCaptcha();return hook.dialog; }
  const screen=await mount(Host,{});
  let firstResult: unknown,secondResult: unknown,unmountedResult: unknown;
  try{
    assert.equal(await hook!.request(null),null);assert.equal(options.length,0);
    await act(async()=>{hook!.request({provider:'turnstile',siteKey:'same-public-key'}).then(value=>firstResult=value,error=>firstResult=error.message);});
    assert.equal(options.length,1);
    await assert.rejects(hook!.request({provider:'turnstile',siteKey:'same-public-key'}),/captcha_cancelled/);
    await act(async()=>{
      hook!.cancel();
      hook!.request({provider:'turnstile',siteKey:'same-public-key'}).then(value=>secondResult=value,error=>secondResult=error.message);
    });
    assert.equal(firstResult,'captcha_cancelled');assert.equal(options.length,2);assert.deepEqual(removed,['id-1']);
    await act(async()=>options[0].callback('cancelled-proof'));
    assert.equal(secondResult,undefined);assert.equal(hook!.pending,true);
    await act(async()=>options[1].callback('current-proof'));
    assert.equal(secondResult,'current-proof');assert.equal(hook!.pending,false);
    await act(async()=>options[1].callback('duplicate-proof'));
    assert.equal(secondResult,'current-proof');
    await act(async()=>{hook!.request({provider:'turnstile',siteKey:'same-public-key'}).catch(error=>unmountedResult=error.message);});
  }finally{await screen.unmount();}
  assert.equal(unmountedResult,'captcha_cancelled');assert.deepEqual(removed,['id-1','id-2','id-3']);
});

test('a prova preparada antes do toque dispensa a folha; se ela nao vier, a folha abre como antes', async () => {
  options = []; removed = [];
  let hook: { request: (descriptor: object | null) => Promise<string | null>; pending: boolean; dialog: unknown };
  function Host() { hook = useCheckoutCaptcha(); return hook.dialog; }
  const screen = await mount(Host, {});
  const store = { provider: 'turnstile', siteKey: 'same-public-key' };
  try {
    // pronta: sai na hora, sem folha e sem widget
    prepared = 'prova-pronta';
    assert.equal(await hook!.request(store), 'prova-pronta');
    assert.equal(hook!.pending, false); assert.equal(options.length, 0);
    // a caminho: o envio espera; enquanto espera, um segundo envio e recusado; chegou, segue sem folha
    let arrive: (value: string | null) => void = () => {};
    prepared = new Promise((resolve) => { arrive = resolve; });
    let waited: unknown;
    await act(async () => { hook!.request(store).then((value) => { waited = value; }, (error) => { waited = error.message; }); });
    assert.equal(hook!.pending, false, 'esperando a prova, nenhuma folha na tela'); assert.equal(options.length, 0);
    await assert.rejects(hook!.request(store), /captcha_cancelled/);
    await act(async () => { arrive('prova-que-chegou'); });
    assert.equal(waited, 'prova-que-chegou'); assert.equal(options.length, 0);
    // nao veio (o Cloudflare pediu um toque, falhou, demorou): a folha abre e a prova vem dela
    prepared = Promise.resolve(null);
    let fromSheet: unknown;
    await act(async () => { hook!.request(store).then((value) => { fromSheet = value; }); });
    await act(async () => {});
    assert.equal(hook!.pending, true); assert.equal(options.length, 1);
    await act(async () => options[0].callback('prova-da-folha'));
    assert.equal(fromSheet, 'prova-da-folha'); assert.equal(hook!.pending, false);
  } finally { prepared = null; await screen.unmount(); }
});
