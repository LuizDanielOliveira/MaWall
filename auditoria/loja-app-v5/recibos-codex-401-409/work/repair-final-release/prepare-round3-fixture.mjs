import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// This helper edits only the new, loopback-only fixture. It never contacts a service.
const dir = 'C:/Users/Luiz/AppData/Local/Temp/mawall-loja-ui-round3-20261001';
const read = name => readFile(path.join(dir, name), 'utf8');
let source = await read('server.mjs');
const replace = (before, after) => { if (!source.includes(before)) throw new Error('Missing fixture anchor'); source = source.replace(before, after); };
source = source.replaceAll('3086', '3087').replaceAll('[FIXTURE]', '[FIXTURELOCAL]');
replace("import { randomBytes } from 'node:crypto';", "import { randomBytes, randomUUID } from 'node:crypto';");
const start = source.indexOf('store.capabilities.addressMap = false;');
const end = source.indexOf('const pixAction=', start);
if (start < 0 || end < 0) throw new Error('Missing fixture setup');
source = source.slice(0, start) + `
const tenantRef='LOCALFIXTURETENANT00001';
const defaultPhone='11999990001'; const defaultPassword='Fixture-local-2026!';
const rewardProduct=menu.categories.flatMap(category=>category.items).find(product=>product.name==='Caldinho de peixe');
if(!rewardProduct)throw new Error('Fixture requires Caldinho from the captured menu');
store.name='[FIXTURELOCAL] Design'; store.branchLabel='[FIXTURELOCAL] Filial'; store.network.name='[FIXTURELOCAL] Rede';
store.contactPhone='[REDIGIDO:telefone]';store.contactViaWhatsApp=false;store.tenantRef=tenantRef;
store.customerSessionTenantRefs=[tenantRef];store.requireCustomerAccountBeforePayment=true;
store.capabilities={...store.capabilities,addressMap:false,customerLogin:true,customerPasswordLogin:true,customerOtpLogin:false,loyalty:true,table:false};
store.captcha={provider:'turnstile',siteKey:'LOCAL-FAKE-CAPTCHA'};
store.loyalty={name:'[FIXTURELOCAL] Clube do Mar',pointsPerReal:1,levels:[{name:'Maré',minPoints:0},{name:'Onda',minPoints:500}]};
store.variants.checkout='STEPS';
store.onlinePayment.requiredAboveCents=500000;store.onlinePayment.card.publicKey='TEST-LOCAL-FIXTURE-NO-PROVIDER';store.onlinePayment.card.environment='sandbox';
const accounts=new Map(),proofs=new Map(),sessions=new Map();
const counters={logins:0,registrations:0,refreshes:0,logouts:0,profileReads:0,orders:0,cardSaves:0};
const mobile=value=>{const raw=String(value??'').replace(/\\D/g,'');return raw.length===13&&raw.startsWith('55')?raw.slice(2):raw;};
function newAccount(phone,password,seed=false){
 const account={id:randomUUID(),phone,password,points:seed?600:0,rewardUsed:false,rewardReceipt:null,rewardCommands:new Map(),cards:seed?[{id:'LOCAL-provider-card-42',brand:'Visa',last4:'4821',expirationMonth:12,expirationYear:2030,paymentMethodId:'visa',issuerId:'1',securityCodeLength:3}]:[],cardCommands:new Map(),
 profile:{customerContextRef:'account:v1:'+randomUUID(),name:seed?'[FIXTURELOCAL] Cliente de demonstração':null,phoneMasked:'***'+phone.slice(-4),phone:'+55'+phone,marketingOptIn:false,since:new Date().toISOString(),preferredBranchSlug:null,loyalty:null,
 addresses:seed?[{id:'fixture-casa',label:'Casa [FIXTURELOCAL]',postalCode:'18070230',street:'Rua de demonstração',number:'111',complement:'',district:'Centro',city:'Sorocaba',state:'SP',reference:'',precision:'GEOCODE'}]:[],recoveryEmailVerified:seed,recoveryEmailMasked:seed?'l***@example.test':null}};
 accounts.set(phone,account);return account;
}
newAccount(defaultPhone,defaultPassword,true);
function profileOf(account){return {...account.profile,loyalty:{points:account.points,level:account.points>=500?'Onda':'Maré',nextReward:{name:rewardProduct.name,costPoints:500}}};}
const cookieName='mw_customer_refresh_'+tenantRef,csrfName='mw_customer_csrf_'+tenantRef;
const cookies=req=>Object.fromEntries(String(req.headers.cookie??'').split(';').map(value=>value.trim().split('=')));
function issueSession(res,account,previous){
 const session=previous??{id:randomBytes(32).toString('base64url'),csrf:randomBytes(32).toString('base64url'),account,tokens:new Set()};
 const token='[REDIGIDO:segredo]'+randomBytes(24).toString('base64url');proofs.set(token,session);session.tokens.add(token);sessions.set(session.id,session);
 res.setHeader('Set-Cookie',[cookieName+'='+session.id+'; Path=/api/public/v1/; HttpOnly; SameSite=Lax; Max-Age=2592000',csrfName+'='+session.csrf+'; Path=/; SameSite=Lax; Max-Age=2592000']);
 return{sessionToken:token,persistent:true,csrfToken:session.csrf,sessionExpiresAt:new Date(Date.now()+15*60000).toISOString(),account:{...profileOf(account),isNew:false},reactivated:false,recoveryEmailVerified:account.profile.recoveryEmailVerified};
}
function removeSession(res,session){if(session){for(const token of session.tokens)proofs.delete(token);sessions.delete(session.id);}res.setHeader('Set-Cookie',[cookieName+'=; Path=/api/public/v1/; HttpOnly; SameSite=Lax; Max-Age=0',csrfName+'=; Path=/; SameSite=Lax; Max-Age=0']);}
const addressQuotes=new Map(),addressCommands=new Map();
let fixtureChallenge=false,fixtureJourney='EM_PREPARO',fixtureOpen=true,fixtureLoyalty=true,fixturePayment='PENDING',fixtureWalletEnabled=true,fixtureProfileFailures=0;
` + source.slice(end);
replace("  if(p==='/fixture/scenario'", "  if(p==='/fixture/scenario'"); // Preserve the exact mutation boundary, then replace its whole line.
const scenarioStart=source.indexOf("  if(p==='/fixture/scenario'");
const scenarioEnd=source.indexOf('\n',scenarioStart);
source=source.slice(0,scenarioStart)+`  if(p==='/fixture/scenario'&&req.method==='GET'){
   if(url.searchParams.has('availability'))fixtureOpen=url.searchParams.get('availability')==='open';
   if(url.searchParams.has('loyalty'))fixtureLoyalty=url.searchParams.get('loyalty')==='on';
   if(url.searchParams.has('wallet'))fixtureWalletEnabled=url.searchParams.get('wallet')==='available';
   if(url.searchParams.has('requiredAccount'))store.requireCustomerAccountBeforePayment=url.searchParams.get('requiredAccount')!=='off';
   if(url.searchParams.has('meFailures'))fixtureProfileFailures=Math.min(10,Math.max(0,Number(url.searchParams.get('meFailures'))||0));
   if(url.searchParams.has('payment'))fixturePayment=url.searchParams.get('payment')==='paid'?'PAID':'PENDING';
   const product=url.searchParams.get('product'),checkout=url.searchParams.get('checkout'),journey=url.searchParams.get('journey');
   if(['PAGE','SHEET'].includes(product))store.variants.product=product;if(['SINGLE','STEPS'].includes(checkout))store.variants.checkout=checkout;
   if(['EM_PREPARO','PRONTO','ENTREGUE'].includes(journey))fixtureJourney=journey;
   if(url.searchParams.has('challenge'))fixtureChallenge=url.searchParams.get('challenge')==='on';
   if(url.searchParams.get('email')==='verified'){const target=accounts.get(mobile(url.searchParams.get('phone')??defaultPhone));if(target){target.profile.recoveryEmailVerified=true;target.profile.recoveryEmailMasked='l***@example.test';}}
   res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({fixture:'[FIXTURELOCAL]',payment:fixturePayment,challenge:fixtureChallenge,journey:fixtureJourney,wallet:fixtureWalletEnabled,requireCustomerAccountBeforePayment:store.requireCustomerAccountBeforePayment,loyalty:fixtureLoyalty,variants:store.variants}));return;
  }
  if(p==='/fixture/status'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({fixture:'[FIXTURELOCAL]',port:3087,dist,requireCustomerAccountBeforePayment:store.requireCustomerAccountBeforePayment,SMS:false,realPSP:false,realEmail:false,realOrders:false,customerSessionTenantRefs:[tenantRef],counters,fixtureAccounts:accounts.size,fixtureSessions:sessions.size}));return;}
`+source.slice(scenarioEnd);
replace("   let raw='';for await(const chunk of req)raw+=chunk;let body={};try{body=raw?JSON.parse(raw):{}}catch{}", "   let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>65536){json({code:'LOCAL_BODY_TOO_LARGE'},413);return;}}let body={};try{body=raw?JSON.parse(raw):{}}catch{json({code:'LOCAL_JSON_INVALID'},400);return;}");
const authStart=source.indexOf('   const accountScenario=');
const authEnd=source.indexOf("   if(req.method==='GET' && tail==='/menu')",authStart);
if(authStart<0||authEnd<0)throw new Error('Missing fixture auth routes');
source=source.slice(0,authStart)+`   const match=p.match(/^\\/api\\/public\\/v1\\/s\\/(design(?:-account)?)(.*)$/);if(!match){json({code:'LOCAL_FIXTURE_ONLY'},404);return;}
   const slug=match[1],tail=match[2],session=proofs.get(String(req.headers.authorization??'').replace(/^Bearer /,'')),account=session?.account;
   if(req.method==='GET'&&tail===''){json({...store,slug,capabilities:{...store.capabilities,loyalty:fixtureLoyalty},loyalty:fixtureLoyalty?store.loyalty:null});return;}
   if(req.method==='POST'&&['/auth/password/register','/auth/password/login'].includes(tail)){
    if(req.headers['x-customer-session-transport']!=='cookie-v1'||body.captchaToken!=='LOCAL-captcha-proof'){json({code:'LOCAL_CUSTOMER_PROOF_REQUIRED'},400);return;}
    const phone=mobile(body.phone);if(!/^[1-9]\\d9\\d{8}$/.test(phone)||typeof body.password!=='string'||body.password.length<12){json({code:'LOCAL_CREDENTIALS_INVALID'},400);return;}
    let found=accounts.get(phone);const registering=tail.endsWith('register');
    if(registering){if(found){json({code:'CUSTOMER_ACCOUNT_EXISTS'},409);return;}if(body.privacyNoticePresentedVersion!=='2026-09-02'){json({code:'LOCAL_NOTICE_REQUIRED'},400);return;}found=newAccount(phone,body.password);found.profile.marketingOptIn=body.marketingOptIn===true;counters.registrations++;}
    else if(!found||found.password!==body.password){json({code:'CUSTOMER_CREDENTIALS_INVALID'},401);return;}else counters.logins++;
    const response=issueSession(res,found);response.account.isNew=registering;json(response,registering?201:200);return;
   }
   if(req.method==='POST'&&['/auth/session/refresh','/auth/session/logout'].includes(tail)){
    const cookie=cookies(req),persistent=sessions.get(cookie[cookieName]);
    if(req.headers['x-customer-session-transport']!=='cookie-v1'||!persistent||req.headers['x-customer-csrf']!==persistent.csrf||cookie[csrfName]!==persistent.csrf){json({code:'CUSTOMER_SESSION_REQUIRED'},401);return;}
    if(tail.endsWith('logout')){counters.logouts++;removeSession(res,persistent);res.writeHead(204);res.end();return;}
    counters.refreshes++;json(issueSession(res,persistent.account,persistent));return;
   }
   if(req.method==='POST'&&tail==='/auth/password/forgot'){json({message:'[FIXTURELOCAL] Nenhum e-mail enviado',code:'MAIL_UNAVAILABLE'},503);return;}
   if(req.method==='POST'&&tail==='/auth/logout'){removeSession(res,session);counters.logouts++;res.writeHead(204);res.end();return;}
   if((tail==='/me'||tail.startsWith('/me/')||['/auth/email/add','/auth/email/resend','/auth/email/verify'].includes(tail))&&!account){json({code:'CUSTOMER_SESSION_REQUIRED'},401);return;}
   if(req.method==='GET'&&tail==='/me'){counters.profileReads++;if(fixtureProfileFailures>0){fixtureProfileFailures--;json({code:'LOCAL_PROFILE_UNAVAILABLE'},503);return;}json(profileOf(account));return;}
   if(req.method==='PUT'&&tail==='/me'){if(typeof body.name==='string')account.profile.name=body.name;if(typeof body.marketingOptIn==='boolean')account.profile.marketingOptIn=body.marketingOptIn;if(body.preferredBranchSlug)account.profile.preferredBranchSlug=body.preferredBranchSlug;json(profileOf(account));return;}
   if(req.method==='POST'&&tail==='/auth/email/add'){if(body.password!==account.password){json({code:'CUSTOMER_CREDENTIALS_INVALID'},401);return;}if(!/@example\\.(test|invalid)$/.test(String(body.email))){json({code:'LOCAL_EMAIL_ONLY_EXAMPLE_TEST'},400);return;}account.profile.recoveryEmailMasked='l***@example.test';json({accepted:true,delivery:'UNAVAILABLE'},202);return;}
   if(req.method==='POST'&&tail==='/auth/email/resend'){json({accepted:true,delivery:'UNAVAILABLE'},202);return;}
   if(req.method==='POST'&&tail==='/auth/email/verify'){account.profile.recoveryEmailVerified=true;res.writeHead(204);res.end();return;}
   const wallet=()=>({available:fixtureWalletEnabled&&account.profile.recoveryEmailVerified,...(!fixtureWalletEnabled?{reason:'DISABLED'}:!account.profile.recoveryEmailVerified?{reason:'EMAIL_VERIFICATION_REQUIRED'}:{}),cards:account.cards});
   if(req.method==='GET'&&tail==='/me/cards'){json(wallet());return;}
   if(req.method==='POST'&&tail==='/me/cards'){
    if(!wallet().available){json({code:'CUSTOMER_CARD_EMAIL_VERIFICATION_REQUIRED'},400);return;}
    const key=req.headers['idempotency-key'];if(!key||body.consent!==true||!String(body.token).startsWith('LOCAL-FAKE-CARD-TOKEN-')){json({code:'LOCAL_CARD_PROOF_REQUIRED'},400);return;}
    if(!account.cardCommands.has(key)){account.cards.push({id:'LOCAL-card-'+randomUUID(),brand:'Visa',last4:'1234',expirationMonth:12,expirationYear:2030,paymentMethodId:'visa',issuerId:'1',securityCodeLength:3});account.cardCommands.set(key,true);counters.cardSaves++;}json(wallet());return;
   }
   if(req.method==='DELETE'&&tail.startsWith('/me/cards/')){account.cards=account.cards.filter(card=>card.id!==decodeURIComponent(tail.split('/').at(-1)));res.writeHead(204);res.end();return;}
   if(req.method==='GET'&&tail==='/me/orders'){json({orders:[...fixtureOrders.entries()].filter(([,order])=>order.owner===account.id).map(([token,order])=>({trackingToken:token,branchSlug:order.slug,branchLabel:'[FIXTURELOCAL] Filial',displayCode:'LOCAL',placedAt:order.placedAt,totalCents:order.totalCents,fulfillment:order.body.fulfillment??'PICKUP',serviceMode:null,itemsText:order.items.map(item=>item.quantity+'× '+item.name).join(', '),journeyStep:fixtureJourney,rating:order.review?.rating??null,lines:order.body.items.map((line,index)=>({productId:line.productId,name:order.items[index].name,quantity:line.quantity,note:line.note??null,modifiers:line.modifiers??[]}))})).reverse()});return;}
   if(req.method==='GET'&&tail==='/me/loyalty'){json({enabled:fixtureLoyalty,name:store.loyalty.name,points:account.points,pointsPerReal:1,level:account.points>=500?'Onda':'Maré',nextReward:{name:rewardProduct.name,costPoints:500},rewards:fixtureLoyalty?[{id:'fixture-reward-caldinho',name:rewardProduct.name,emoji:'🥣',imageUrl:rewardProduct.imageUrl,costPoints:500,productId:rewardProduct.id,amountOffCents:rewardProduct.priceCents,available:true,canRedeem:account.points>=500}]:[],coupons:account.rewardUsed?[{code:'LOCAL-CLUBE',headline:'[FIXTURELOCAL] '+rewardProduct.name,productId:rewardProduct.id,amountOffCents:rewardProduct.priceCents,minSubtotalCents:0,expiresAt:account.rewardReceipt.expiresAt}]:[]});return;}
   if(req.method==='POST'&&tail==='/me/loyalty/redeem/fixture-reward-caldinho'){
    const key=req.headers['idempotency-key'];if(account.rewardCommands.has(key)){json(account.rewardCommands.get(key));return;}
    if(!key||!fixtureLoyalty||account.points<500||account.rewardUsed){json({code:'LOCAL_REWARD_UNAVAILABLE'},400);return;}
    account.points-=500;account.rewardUsed=true;account.rewardReceipt={couponCode:'LOCAL-CLUBE',expiresAt:new Date(Date.now()+86400000).toISOString(),costPoints:500,remainingPoints:account.points};account.rewardCommands.set(key,account.rewardReceipt);json(account.rewardReceipt);return;
   }
   if(tail.startsWith('/me/addresses')){const id=tail.split('/')[3];
    if(req.method==='GET'){const address=account.profile.addresses.find(value=>value.id===id);json(address??{},address?200:404);return;}
    if(req.method==='DELETE'){account.profile.addresses=account.profile.addresses.filter(value=>value.id!==id);res.writeHead(204);res.end();return;}
    if(req.method==='PUT'){const key=account.id+':'+req.headers['idempotency-key'];if(addressCommands.has(key)){json(profileOf(account));return;}const quote=addressQuotes.get(body.quoteToken);if(!quote){json({code:'QUOTE_REQUIRED'},400);return;}const address={id:id??'fixture-'+randomUUID(),label:body.label,postalCode:quote.postalCode,street:'Rua de demonstração',number:quote.number,complement:quote.complement??'',district:'Centro',city:'Sorocaba',state:'SP',reference:quote.reference??'',precision:'GEOCODE'};account.profile.addresses=account.profile.addresses.filter(value=>value.id!==address.id).concat(address);addressCommands.set(key,true);json(profileOf(account));return;}
   }
`+source.slice(authEnd);
replace("menu.categories.flatMap(c=>c.items)[0]:null; const applies=reward?body.items?.some(i=>i.productId===reward.id)","rewardProduct:null; const applies=reward?Boolean(account?.rewardUsed&&body.items?.some(i=>i.productId===reward.id))");
replace("    lastOrder=body;const items=pricedItems(body);", "    if(store.requireCustomerAccountBeforePayment&&!account){json({code:'CUSTOMER_SESSION_REQUIRED'},401);return;}\n    if(body.customerContextRef&&body.customerContextRef!==account?.profile.customerContextRef){json({code:'CUSTOMER_SESSION_REQUIRED'},401);return;}\n    lastOrder=body;const items=pricedItems(body);");
replace("const entry={body,items,totalCents:lastTotal,placedAt,paymentAction,response,review:null};", "const entry={body,items,totalCents:lastTotal,placedAt,paymentAction,response,review:null,owner:account?.id??null,slug};counters.orders++;");
// Every route and SDK endpoint is loopback. Never proxy requests to an API or PSP.
replace("LOCAL FIXTURE ONLY http://127.0.0.1:3087/pedir/design — all API mutations stay local; SMS off; fake card fields.", "[FIXTURELOCAL] http://127.0.0.1:3087/pedir/design — synthetic accounts/cookies/orders/PSP only; SMS and real mail off.");
await writeFile(path.join(dir,'server.mjs'),source);
const persisted=JSON.parse((await read('store.json')).replace(/^\uFEFF/,''));
persisted.name='[FIXTURELOCAL] Design';persisted.contactPhone='[REDIGIDO:telefone]';persisted.contactViaWhatsApp=false;
persisted.tenantRef='LOCALFIXTURETENANT00001';persisted.customerSessionTenantRefs=[persisted.tenantRef];persisted.requireCustomerAccountBeforePayment=true;
persisted.onlinePayment.card.publicKey='TEST-LOCAL-FIXTURE-NO-PROVIDER';persisted.onlinePayment.card.environment='sandbox';
await writeFile(path.join(dir,'store.json'),JSON.stringify(persisted,null,2)+'\n');
console.log('Prepared new fixture only; 3086 untouched.');
