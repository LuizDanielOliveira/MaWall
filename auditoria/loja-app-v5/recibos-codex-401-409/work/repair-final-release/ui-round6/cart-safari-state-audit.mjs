import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {React,loadComponent,mount,click} from 'file:///C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/web/src/lib/test-support/component-harness.mjs';
const repo='C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const src=join(repo,'apps/menu/src');
const evidence=dirname(fileURLToPath(import.meta.url));
const base='7078515e6621347068eb719ffef06ce1af563a75';
const head='93a5a9d9cc9546ce701c4a2286290c59fffc3968';
const extracted=join(evidence,'cart-safari-baseline');mkdirSync(extracted,{recursive:true});
const readBase=(path)=>execFileSync('git',['show',`${base}:restaurant-os/apps/menu/src/${path}`],{cwd:repo,encoding:'utf8'});
const baseCartScreen=join(extracted,'CartScreen.tsx');writeFileSync(baseCartScreen,readBase('screens/CartScreen.tsx'));
const baseCartLines=join(extracted,'CartLines.tsx');writeFileSync(baseCartLines,readBase('components/CartLines.tsx'));
const {decodeCartEnvelope,cartSubtotalCents,useCart}=loadComponent(join(src,'state/cart.ts'),{'../telemetry.ts':{reachedFunnelRung(){}}});
const {failedChunkRetryUrl}=loadComponent(join(src,'state/lazy-recovery.ts'));
const {buildClientErrorDiagnostic}=loadComponent(join(src,'client-error-telemetry.ts'));
window.matchMedia=media=>({media,matches:true,addEventListener(){},removeEventListener(){}});
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:window.localStorage});
let shell;
const shellStub={'../state/shop-shell':{useShopShell:()=>shell}};
const real=(path)=>loadComponent(join(src,path),shellStub);
const baseLines=loadComponent(baseCartLines,{
 '../state/catalog-draft':real('state/catalog-draft.ts'),'../state/menu-view':real('state/menu-view.ts'),
 '../state/product-media':real('state/product-media.ts'),'../strings-catalog':real('strings-catalog.ts'),'./OrderPanel':real('components/OrderPanel.tsx'),
});
const baseScreen=loadComponent(baseCartScreen,{...shellStub,
 '../components/CartLines':baseLines,'../components/CouponChip':real('components/CouponChip.tsx'),
 '../components/DeliveryProgressBar':real('components/DeliveryProgressBar.tsx'),'../components/Icon':real('components/Icon.tsx'),
 '../components/PriceTicker':real('components/PriceTicker.tsx'),'../components/Sheet':real('components/Sheet.tsx'),
 '../format':real('format.ts'),'../state/catalog-draft':real('state/catalog-draft.ts'),'../state/menu-view':real('state/menu-view.ts'),
 '../state/product-media':real('state/product-media.ts'),'../state/catalog-footer':real('state/catalog-footer.ts'),
 '../strings-catalog':real('strings-catalog.ts'),'../strings-app':real('strings-app.ts'),
}).CartScreen;
const currentScreen=loadComponent(join(src,'screens/CartScreen.tsx'),shellStub).CartScreen;
const baseLine={productId:'fish',name:'Peixe grelhado',priceCents:1200,quantity:1,note:null};
const inputs=[
 ['legacy raw array',[baseLine]],
 ['legacy absent optional fields',[{productId:'fish',name:'Peixe grelhado',priceCents:1200,quantity:1}]],
 ['current envelope',{lines:[baseLine],savedAt:100,expiresAt:Date.now()+60000}],
 ['expired envelope',{lines:[baseLine],savedAt:100,expiresAt:101}],
 ['null input',null],['missing expiry',{lines:[baseLine]}],
 ['wrong lines type',{lines:{a:baseLine},expiresAt:Date.now()+60000}],
 ['malformed modifiers',[{...baseLine,modifiers:null},{...baseLine,modifiers:[null]}]],
 ['invalid money and qty',[{...baseLine,priceCents:'1200'},{...baseLine,quantity:0},{...baseLine,priceCents:-1}]],
 ['half selections',[{...baseLine,productId:'dueto',modifiers:[{modifierId:'fish-half',quantity:1},{modifierId:'shrimp-half',quantity:1}],modifierSummary:'Peixe + camarão',note:'Sem alho'}]],
];
const halves={id:'halves',name:'Sabores',builderRole:'HALVES',pricingMode:'MAX_OF_SELECTED',required:true,minSelected:1,maxSelected:2,options:[{id:'fish-half',name:'Peixe',priceCents:0,available:true},{id:'shrimp-half',name:'Camarão',priceCents:0,available:true}]};
const categories=[{id:'food',name:'Pratos',items:[{id:'fish',name:'Peixe grelhado',priceCents:1200,available:true,modifierGroups:[],popularity:1,imageUrl:null},{id:'dueto',name:'Dueto',priceCents:1200,available:true,builderKind:'HALF_AND_HALF',modifierGroups:[halves],popularity:2,imageUrl:null}]}];
const results=[];
for(const [version,Screen] of [['707',baseScreen],['93',currentScreen]]){
 for(const [name,raw] of inputs){
  for(const [mode,account] of [['PICKUP',null],['DELIVERY',{name:'Synthetic',phone:'[REDIGIDO:telefone]'}],['TABLE',null]]){
   const slug=`audit-${version}-${inputs.findIndex(entry=>entry[0]===name)}-${mode}`;
   window.localStorage.setItem(`shop:cart:v1:${slug}`,JSON.stringify(raw));
   function Probe(){const cart=useCart(slug);shell={store:{slug,name:'Design',currency:'BRL',locale:'pt-BR',minOrderCents:0,maxOrderCents:100000,maxItems:100,capabilities:{coupon:true,loyalty:true,customerLogin:true},loyalty:{name:'Clube'},delivery:{freeAboveCents:6000},upsellProductIds:['fish','dueto']},categories,table:{selected:mode==='TABLE',label:'Mesa1'},cart,undo:null,canOrder:true,canScheduleWhenClosed:false,paymentOpen:false,reducedMotion:true,fulfillment:mode==='DELIVERY'?'DELIVERY':'PICKUP',feeLabel:mode==='TABLE'?'Mesa':'Entrega',totals:{subtotalCents:cart.subtotalCents,discountCents:0,feeCents:0,totalCents:cart.subtotalCents},account,pointsPreview:account?12:null,quote:null,couponCode:'',customer:{addresses:[]},inCart:id=>cart.lines.filter(line=>line.productId===id).reduce((sum,line)=>sum+line.quantity,0),goTo(){},editLine(){},removeLine:index=>cart.removeAt(index),enterCheckout(){},applyCoupon:async()=>false};return React.createElement(Screen,{onStepQuantity(){return true;},onUndo(){}});}
   const app=await mount(Probe);
   assert.ok(app.element.querySelector('main'));
   assert.equal(shell.cart.subtotalCents,cartSubtotalCents(decodeCartEnvelope(raw,Date.now())));
   results.push({version,case:name,mode,count:shell.cart.count,render:'PASS'});
   await app.unmount();window.localStorage.removeItem(`shop:cart:v1:${slug}`);
  }
 }
}
const safariError=new TypeError('Importing a module script failed.');
const chromeError=new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/CartScreen-AbCd123.js');
assert.equal(failedChunkRetryUrl(safariError,'CartScreen','https://example.test',1),null);
assert.equal(failedChunkRetryUrl(chromeError,'CartScreen','https://example.test',1),'https://example.test/assets/CartScreen-AbCd123.js?mawall_retry=1');
assert.equal(buildClientErrorDiagnostic({surface:'public-cart',error:safariError,pathname:'/pedir/design/sacola',releaseSha:base}).fingerprint,'7d60181f');
const report={status:'LOCAL_STATE_MATRIX_PASS_WITH_SAFARI_RETRY_GAP',baseSha:base,headSha:head,totalCases:results.length,results,lazyRetry:{safariMessage:safariError.message,safariRetryURL:null,chromeRetryURL:'https://example.test/assets/CartScreen-AbCd123.js?mawall_retry=1',fingerprint:'7d60181f'},limits:['Real CartScreen/CartLines/useCart/localStorage/footer hook in JSDOM; no actual Safari engine','Seeded public store/menu/account state is synthetic; no customer storage captured','Fingerprint identifies TypeError, not its message, so module-load cause remains a candidate until network evidence'],sourceEdits:false,productionMutations:false};
writeFileSync(join(evidence,'cart-safari-state-matrix.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({status:report.status,totalCases:report.totalCases,lazyRetry:report.lazyRetry}));
