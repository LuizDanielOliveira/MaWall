/** Real App submit -> issuer action -> static 3DS document. API, PSP and ACS are declared doubles. */
/*
 * GALERIA FINAL (03/10/2026): copia de `ondas/wave2-S3a-3ds-probe.mjs` (1x e 1y). Sem
 * `schedule` no fixture (agendamento removido 02/10); sem a caixa de aceite (saiu na R3,
 * #412); o cartao e confirmado na pagina propria antes do envio, como no percurso do gate;
 * a acao do banco e a folha "Confirme com seu banco" (`BankConfirmation`), nao mais a nota.
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createHttpsServer } from 'node:https';
import { spawnSync } from 'node:child_process';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, JOURNEYS, MENU_FIXTURE, QUOTE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, installProviderDouble, storeFixtureForJourney, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { launchProbeBrowser, closeProbeBrowser, reloadProbePage, captureProbeVariants, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';
const report={artifactKind:'built-dist',fixture:'Real built App and static 3DS; all API/PSP/ACS responses declared doubles. No real payment/provider writes or issuer homologation.',checks:[],status:'running'};
let copied,profile,server,acsServer,acsDirectory,browser,port,cdp,popup,control;const errors=[];
const watchdog=setTimeout(()=>{report.timeout=true;for(const client of [cdp,control])for(const request of client?.pending?.values()??[])request.reject(Error('THREEDS_PROBE_TIMEOUT'));void closeProbeBrowser(port).catch(()=>{});},60000);
const check=(condition,message)=>{if(!condition)throw Error(message);report.checks.push(message);};
const stage=(name)=>{report.stage=name;console.log('3DS stage: '+name);};
const capture=async(client,name)=>{const photographs=await captureProbeVariants(client,{name,width:390,height:844});(report.photographs??=[]).push(...photographs);(report.screenshots??=[]).push(...photographs.map(photo=>photo.screenshot));};
const cleanup=async(path,prefix)=>{const target=resolve(path),child=relative(resolve(tmpdir()),target);if(!child||child.startsWith('..')||isAbsolute(child)||!child.startsWith(prefix)||/[\\/]/.test(child))throw Error('Unsafe probe cleanup');await rm(target,{recursive:true,force:true,maxRetries:6,retryDelay:250});};
try{
  copied=await mkdtemp(join(tmpdir(),'mawall-3ds-probe-dist-'));await cp(probeDistribution(),copied,{recursive:true});
  report.htmlSha256=createHash('sha256').update(await readFile(join(copied,'index.html'))).digest('hex');
  report.receipt=await probeReceipt();
  const web=await availablePort();server=createSpaServer(copied);await new Promise(resolve=>server.listen(web,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${web}`;
  acsDirectory=await mkdtemp(join(tmpdir(),'mawall-3ds-probe-acs-'));
  const certificate=join(acsDirectory,'localhost-cert.pem'),key=join(acsDirectory,'localhost-key.pem');
  const openssl=spawnSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',certificate,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{windowsHide:true,encoding:'utf8'});
  if(openssl.status!==0)throw Error('LOCAL_ACS_CERTIFICATE_FAILED');
  const pemPublic=spawnSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe',['x509','-pubkey','-noout','-in',certificate],{windowsHide:true}).stdout;
  const derPublic=spawnSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe',['pkey','-pubin','-outform','DER'],{windowsHide:true,input:pemPublic}).stdout;
  if(!derPublic?.length)throw Error('LOCAL_ACS_SPKI_FAILED');
  const testCertificateSpki=createHash('sha256').update(derPublic).digest('base64');
  const acsRequests=[];const acsPort=await availablePort();const acsUrl=`https://127.0.0.1:${acsPort}/confirm`;
  acsServer=createHttpsServer({key:await readFile(key),cert:await readFile(certificate)},(request,response)=>{let body='';request.on('data',part=>body+=part);request.on('end',()=>{acsRequests.push({method:request.method,url:acsUrl,envelope:body==='creq=declared-3ds-envelope'});response.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'none'"});response.end('<!doctype html><title>ACS declared fixture</title><p>Confirmação de teste concluída.</p>');});});
  await new Promise(resolve=>acsServer.listen(acsPort,'127.0.0.1',resolve));
  port=await availablePort();profile=await mkdtemp(join(tmpdir(),'mawall-3ds-probe-browser-'));browser=launchProbeBrowser({debuggingPort:port,userDataDirectory:profile,testCertificateSpki});
  const version=await waitForBrowserJson({url:`http://127.0.0.1:${port}/json/version`,timeoutMs:60000,code:'THREEDS_BROWSER_READY',browser,browserOutput:captureOutput(browser)});
  control=await CdpClient.connect(version.webSocketDebuggerUrl);
  const target=await requestJson(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'});cdp=await CdpClient.connect(target.webSocketDebuggerUrl);
  await Promise.all([cdp.send('Page.enable'),cdp.send('Runtime.enable'),cdp.send('Network.enable')]);report.browserVersion=await cdp.send('Browser.getVersion');
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const journey=JOURNEYS.find(item=>item.id==='card-online');const base=storeFixtureForJourney(journey),slug=base.slug;
  const store={...base,theme:'auto',variants:{home:'CAPA',product:'PAGE',checkout:'SINGLE'}};
  // Keep the App fixture clock near the real secondary document's clock. This
  // avoids pausing window.open before its renderer exists (a CDP deadlock).
  report.fixtureEpoch=new Date().toISOString();
  await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:deterministicEnvironmentSource({epoch:report.fixtureEpoch,slug,store,menu:MENU_FIXTURE,quote:QUOTE_FIXTURE,tracking:journey.tracking,preserveStorage:true})});
  await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${function(slug,acsUrl){localStorage.clear();localStorage.setItem('shop:cart:v1:'+slug,JSON.stringify([{productId:'prod-simples',name:'Sanduiche Simples',priceCents:3200,quantity:1,note:null}]));localStorage.setItem('shop:customer:v3',JSON.stringify({version:3,name:'Cliente de prova',phone:'11987654321',remembered:true,address:null,addresses:[],expiresAt:Date.now()+86400000}));const original=fetch;globalThis.fetch=async(input,init={})=>{const url=new URL(typeof input==='string'?input:input.url,location.href);const response=await original(input,init);if(url.pathname.includes('/t/')&&response.ok){const body=await response.json();return new Response(JSON.stringify({...body,paymentStatus:sessionStorage.getItem('probe:issuer-confirmed')==='true'?'PAID':'PENDING'}),{status:response.status,headers:response.headers});}if(String(init.method).toUpperCase()==='POST'&&url.pathname.endsWith('/orders')&&response.ok){const body=await response.json();return new Response(JSON.stringify({...body,cardChallenge:{url:acsUrl,creq:'declared-3ds-envelope'}}),{status:response.status,headers:response.headers});}return response;};}.toString()})(${JSON.stringify(slug)},${JSON.stringify(acsUrl)});`});
  await installProviderDouble(cdp,{fullDevice:true,onlyDeviceProfile:false});await cdp.send('Page.navigate',{url:`${origin}/pedir/${slug}/fechar`});
  const session=createSession({cdp,viewport:{width:390,height:844,name:'3ds-mobile'},journey});await session.waitFor('.shop-co');await session.tapByText('.shop-pay__card','Cartão de crédito');await session.waitForCardForm();
  await session.typeIntoSecureField('card-secure-number','5031433215406351');await session.typeIntoSecureField('card-secure-expiry','1130');await session.typeIntoSecureField('card-secure-cvc','123');
  await session.fill('.shop-cardpay input[autocomplete="cc-name"]','CLIENTE TITULAR');await session.fill('.shop-cardpay input[inputmode="numeric"]','11144477735');await session.fill('.shop-cardpay input[type=email]','cliente@exemplo.com');
  await session.tap('.shop-cardpay__confirm');await session.waitFor('[data-screen=checkout]');await session.advanceClock(4000);await session.tap('.shop-bar button[type=submit]');await session.waitFor('.shop-bank-confirmation .shop-action');
  check(await evaluate(cdp,()=>__menuGate.calls.orders===1&&__menuGate.provider.tokenRequests===1),'one real App submit creates one declared order and one token');
  await waitForCondition(cdp,()=>__menuGate.calls.track>0&&!document.querySelector('.shop-order__paid'),null,5000,'pending before issuer confirmation');
  check(await evaluate(cdp,()=>!document.querySelector('.shop-order__paid')),'pending issuer challenge never displays an approved badge');
  await capture(cdp,'S3a-bank-action-390.png');
  stage('real issuer CTA with owned TLS loopback ACS');
  // The generic tap waits for two opener rAFs after click. The real popup
  // hides its opener, so Chromium legitimately suspends those frames.
  await evaluate(cdp,()=>document.querySelector('.shop-bank-confirmation .shop-action').scrollIntoView({block:'center'}));
  const issuerSpot=await evaluate(cdp,()=>{const button=document.querySelector('.shop-bank-confirmation .shop-action'),rect=button.getBoundingClientRect();const x=rect.left+rect.width/2,y=rect.top+rect.height/2;if(!button.contains(document.elementFromPoint(x,y)))throw Error('ISSUER_BUTTON_COVERED');button.addEventListener('click',event=>globalThis.__issuerTrustedClick=event.isTrusted,{once:true});return {x,y};});
  await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',...issuerSpot,button:'left',clickCount:1});
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',...issuerSpot,button:'left',clickCount:1});
  check(await evaluate(cdp,()=>globalThis.__issuerTrustedClick===true),'issuer action is a real trusted click on the visible App control');
  let popupTarget;
  for(let attempts=0;!popupTarget&&attempts<30;attempts++){popupTarget=(await requestJson(`http://127.0.0.1:${port}/json/list`)).find(item=>item.id!==target.id&&item.type==='page'&&item.url.startsWith(origin+'/3ds.html'));if(!popupTarget)await new Promise(resolve=>setTimeout(resolve,100));}
  if(!popupTarget)throw Error('3DS_POPUP_TIMEOUT');
  popup=await CdpClient.connect(popupTarget.webSocketDebuggerUrl);await Promise.all([popup.send('Page.enable'),popup.send('Runtime.enable'),popup.send('Network.enable')]);
  await popup.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  stage('issuer document attached after native window open');
  await waitForCondition(popup,()=>Boolean(document.querySelector('form[target=desafio]')),null,10000,'static issuer form');
  check(await evaluate(popup,()=>location.pathname==='/3ds.html'&&location.hash===''&&!document.querySelector('#aviso').textContent),'3DS document consumes opaque fragment key and accepts own issuer record');
  check(await evaluate(cdp,()=>!Object.keys(localStorage).some(key=>key.startsWith('mawall.3ds.'))),'issuer envelope is consumed once from temporary browser record');
  for(let attempts=0;!acsRequests.length&&attempts<100;attempts++)await new Promise(resolve=>setTimeout(resolve,100));
  report.acsRequests=acsRequests;
  check(acsRequests.length===1&&acsRequests[0].method==='POST'&&acsRequests[0].envelope,'native issuer form posts declared creq only to owned TLS loopback ACS double');
  await capture(popup,'S3a-bank-issuer-double-390.png');
  await reloadProbePage(popup,{waitFor:async()=>{}},'#aviso');check(await evaluate(popup,()=>!document.querySelector('form')&&document.querySelector('#aviso').textContent.includes('Nao foi possivel')),'F5 cannot replay already consumed issuer challenge');
  check(await evaluate(cdp,()=>__menuGate.calls.orders===1&&__menuGate.provider.tokenRequests===1),'issuer navigation and replay rejection do not create another order or token');
  // Only the declared server response advances after the real native ACS POST above.
  // This test-only key represents that server fixture across F5, not an App financial record.
  await evaluate(cdp,()=>sessionStorage.setItem('probe:issuer-confirmed','true'));
  await cdp.send('Page.bringToFront');await reloadProbePage(cdp,session,'[data-screen=tracking]');
  check(await evaluate(cdp,()=>/pago|aprovado/i.test(document.querySelector('.shop-order__paid')?.textContent??'')),'F5 renders approval only from declared authoritative paid tracking');
  await capture(cdp,'S3a-card-approved-390.png');report.status='passed';
}catch(error){report.status='failed';report.error=String(error);process.exitCode=1;}finally{
  clearTimeout(watchdog);
  popup?.close();cdp?.close();control?.close();if(browser){await closeProbeBrowser(port).catch(()=>{});await stopPreview(browser).catch(()=>{});}if(server)await new Promise(resolve=>server.close(resolve));if(acsServer)await new Promise(resolve=>acsServer.close(resolve));if(profile)await cleanup(profile,'mawall-3ds-probe-browser-').catch(error=>errors.push(String(error)));if(copied)await cleanup(copied,'mawall-3ds-probe-dist-').catch(error=>errors.push(String(error)));if(acsDirectory)await cleanup(acsDirectory,'mawall-3ds-probe-acs-').catch(error=>errors.push(String(error)));
}
report.cleanupErrors=errors;await writeFile(new URL('./galeria-3ds.json',import.meta.url),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
