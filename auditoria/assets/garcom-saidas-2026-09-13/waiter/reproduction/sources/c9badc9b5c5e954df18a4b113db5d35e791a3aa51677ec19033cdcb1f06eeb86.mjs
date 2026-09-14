import { authenticatedQualityFixtureScript } from '../../restaurant-os/scripts/check-web-browser-quality.mjs';

export const officialScript = authenticatedQualityFixtureScript();
export function fixture() {
  const match = officialScript.match(/const waiterFixtures = (.+);\n/);
  if (!match) throw Error('Official waiter fixture not found');
  const paths = JSON.parse(match[1]);
  paths['/api/settings/branch'] = JSON.parse(officialScript.match(/const fixtures = (.+);\n/)[1])['/api/settings/branch'];
  paths['/api/settings/branch'].accentColor = '#c68410';
  const now = Date.parse('2026-07-14T12:00:00.000Z');
  const iso = (minutes) => new Date(now - minutes * 60000).toISOString();
  const sessions = paths['/api/table-sessions/open'];
  for (const s of sessions) {
    for (const order of s.orders) for (const ticket of order.kitchenTickets) {
      ticket.startedAt = iso(12); ticket.readyAt = ticket.status === 'READY' ? iso(6) : null; ticket.updatedAt = iso(6);
    }
  }
  const busy = sessions.find(s => s.tableId === 'quality-waiter-table-5');
  const busyTable = paths['/api/tables'].find(t => t.id === busy.tableId);
  busyTable.status = 'WAITING_SERVICE'; busy.table.status = 'WAITING_SERVICE';
  busy.events.push({id:'qa-call',type:'table.waiter_called',createdAt:iso(4)});
  busy.bill.status = 'PAYMENT_REQUESTED';busy.bill.requestedAt=iso(7);
  busy.orders[0].items[0].notes = 'Sem amendoim e sem castanhas. Molho separado; confirmar todos os ingredientes com a cozinha.';
  busy.orders[0].items[0].product.name = 'Prato executivo de frango grelhado com arroz integral e legumes da estação';
  busy.orders[0].items[0].modifiers = [{id:'qa-mod',nameSnapshot:'Trocar batata por salada sem cebola',quantity:1,priceCents:0}];
  busy.orders[0].totalCents = busy.orders[0].items.reduce((n,i)=>n+i.totalCents,0);
  busy.bill.totalCents=busy.bill.subtotalCents=busy.orders[0].totalCents;
  for(const s of sessions){const t=paths['/api/tables'].find(t=>t.id===s.tableId);t.sessions=[s];t.currentSessionId=s.id;}
  return {version:1, now, paths, sessions, autoDirty:true};
}

export function install(data, config) {
  const NativeDate = Date;
  class FixedDate extends NativeDate { constructor(...args){super(...(args.length?args:[data.now]));} static now(){return data.now;} }
  globalThis.Date=FixedDate;
  localStorage.setItem('ros-theme',config.theme);
  sessionStorage.setItem('ros-quality-audit','realtime-off');
  sessionStorage.setItem('ros-waiter-table-filter:quality-tenant:quality-branch:quality-waiter','all');
  globalThis.__qa={config,data:structuredClone(data),requests:[],errors:[],events:[],fail:false};
  if(config.catalogFixture){const products=__qa.data.paths['/api/products'];products[0].imageUrl='data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="64" height="64"%3E%3Crect width="64" height="64" fill="%23c68410"/%3E%3C/svg%3E';products[0].name='Risoto de cogumelos com queijo curado e ervas frescas da horta';products[0].description='Produto com imagem local de teste e nome longo';products.at(-1).isAvailable=false;}
  __qa.itemPlans=[];__qa.inFlight=0;__qa.maxInFlight=0;
  if(config.palette==='amber')__qa.data.paths['/api/auth/me'].permissions.push('settings.view');
  window.addEventListener('error',e=>__qa.errors.push(String(e.error||e.message)));
  window.addEventListener('unhandledrejection',e=>__qa.errors.push(String(e.reason)));
  const fallback=window.fetch.bind(window),copy=x=>JSON.parse(JSON.stringify(x));
  const tables=()=>__qa.data.paths['/api/tables'];
  const sessions=()=>__qa.data.sessions;
  const sync=()=>{for(const s of sessions()){const t=tables().find(t=>t.id===s.tableId);if(t){t.sessions=s.status==='OPEN'?[copy({...s,table:undefined})]:[];t.currentSessionId=s.status==='OPEN'?s.id:null;s.table={...copy(t),sessions:[]};}}};
  const order=id=>sessions().flatMap(s=>s.orders??[]).find(o=>o.id===id);
  const owner=o=>sessions().find(s=>s.orders?.includes(o));
  const bill=id=>sessions().map(s=>s.bill).find(b=>b?.id===id);
  const recalc=s=>{const items=s.orders.filter(o=>o.status!=='CANCELLED').flatMap(o=>o.items.filter(i=>i.status!=='CANCELLED'));s.bill.totalCents=s.bill.subtotalCents=items.reduce((n,i)=>n+i.totalCents,0);s.bill.items=items.map(i=>({id:'bi-'+i.id,orderItemId:i.id,description:i.product.name,quantity:i.quantity,unitPriceCents:i.unitPriceCents,totalCents:i.totalCents}));};
  __qa.ready=(sessionId)=>{const s=sessions().find(s=>s.id===sessionId);for(const o of s.orders){if(o.status==='CANCELLED'||o.status==='DRAFT')continue;o.status='READY';o.updatedAt=new Date().toISOString();for(const i of o.items)i.status='READY';for(const t of o.kitchenTickets){t.status='READY';t.readyAt=o.updatedAt;t.updatedAt=o.updatedAt;}}sync();__qa.events.push({type:'ready',sessionId});};
  sync();
  window.fetch=async(input,init={})=>{
    const url=new URL(typeof input==='string'?input:input.url,location.href);
    if(url.origin!==location.origin){url.pathname=url.pathname.startsWith('/api/')?url.pathname:'/api'+url.pathname;url.host=location.host;url.protocol=location.protocol;}
    const method=String(init.method||'GET').toUpperCase(),path=url.pathname;let body={};try{body=JSON.parse(init.body||'{}');}catch{}
    const reply=(value,status=200)=>{__qa.requests.push({method,path,body,status,responseBalance:value&&typeof value.totalCents==='number'?{id:value.id,status:value.status,totalCents:value.totalCents,paidCents:value.paidCents}:undefined});sync();return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});};
    if(!path.startsWith('/api/'))return fallback(url.href,init);
    if(method==='GET'){
      if(path==='/api/tables')return __qa.fail?reply({message:'Fixture read failure'},503):reply(config.state==='empty'?[]:tables());
      if(path==='/api/table-sessions/open')return reply(sessions().filter(s=>s.status==='OPEN'));
      const sessionMatch=/^\/api\/table-sessions\/([^/]+)$/.exec(path);if(sessionMatch)return reply(sessions().find(s=>s.id===sessionMatch[1])||{},sessions().some(s=>s.id===sessionMatch[1])?200:404);
      const billSession=/^\/api\/bills\/session\/([^/]+)$/.exec(path);if(billSession)return reply(sessions().find(s=>s.id===billSession[1])?.bill||null);
      const billMatch=/^\/api\/bills\/([^/]+)$/.exec(path);if(billMatch)return reply(bill(billMatch[1])||null);
      const orderMatch=/^\/api\/orders\/([^/]+)$/.exec(path);if(orderMatch)return reply(order(orderMatch[1])||null);
      if(path==='/api/customers')return reply([]);
      if(Object.hasOwn(__qa.data.paths,path))return reply(__qa.data.paths[path]);
      const response=await fallback(url.href,init);__qa.requests.push({method,path,status:response.status,fallback:true});return response;
    }
    if(path==='/api/auth/refresh'||path==='/api/auth/logout')return fallback(url.href,init);
    if(path==='/api/table-sessions/open'&&method==='POST'){
      const t=tables().find(t=>t.id===body.tableId);if(!t||t.status!=='AVAILABLE')return reply({message:'Table unavailable'},409);
      const id='qa-session-'+t.code,s={id,tableId:t.id,tenantId:t.tenantId,branchId:t.branchId,status:'OPEN',openedAt:new Date().toISOString(),partySize:body.partySize,waiterId:'quality-waiter',waiterName:'Garçom de qualidade',orders:[],events:[],customer:null,bill:{id:'qa-bill-'+t.code,tableSessionId:id,status:'OPEN',totalCents:0,subtotalCents:0,paidCents:0,items:[],payments:[],splits:[],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}};sessions().push(s);t.status='OCCUPIED';sync();return reply(s,201);
    }
    const tableStatus=/^\/api\/tables\/([^/]+)\/status$/.exec(path);if(tableStatus){const t=tables().find(t=>t.id===tableStatus[1]);if(!t)return reply({},404);t.status=body.status;return reply(t);}
    if(path==='/api/orders'&&method==='POST'){const s=sessions().find(s=>s.id===body.tableSessionId);if(!s)return reply({},404);const id='qa-order-'+(s.orders.length+1)+'-'+s.id,o={id,tableSessionId:s.id,code:'W-'+(200+s.orders.length),status:'DRAFT',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),items:[],kitchenTickets:[],totalCents:0};s.orders.push(o);return reply(o,201);}
    const itemRoute=/^\/api\/orders\/([^/]+)\/items(?:\/([^/]+))?(?:\/(cancel))?$/.exec(path);
    if(itemRoute){
      __qa.inFlight++;__qa.maxInFlight=Math.max(__qa.maxInFlight,__qa.inFlight);__qa.events.push({type:'item-start',path,productId:body.productId,at:performance.now()});
      try{const plan=__qa.itemPlans.shift();if(plan?.delayMs)await new Promise(r=>setTimeout(r,plan.delayMs));if(plan?.fail)return reply({message:'QA: este item não foi salvo'},503);
        const o=order(itemRoute[1]);if(!o)return reply({},404);if(method==='POST'){const p=__qa.data.paths['/api/products'].find(p=>p.id===body.productId);if(!p)return reply({},404);const item={id:'qa-item-'+o.id+'-'+(o.items.length+1),orderId:o.id,productId:p.id,quantity:body.quantity??1,unitPriceCents:p.priceCents,totalCents:p.priceCents*(body.quantity??1),status:'DRAFT',notes:body.notes??null,product:p,modifiers:body.modifiers??[],createdAt:new Date().toISOString()};o.items.push(item);}else{const i=o.items.find(i=>i.id===itemRoute[2]);if(!i)return reply({},404);if(itemRoute[3])i.status='CANCELLED';else{Object.assign(i,body);i.totalCents=i.quantity*i.unitPriceCents;}}recalc(owner(o));return reply(o);
      }finally{__qa.inFlight--;__qa.events.push({type:'item-end',path,productId:body.productId,at:performance.now()});}
    }
    const send=/^\/api\/orders\/([^/]+)\/send$/.exec(path);if(send){const o=order(send[1]);if(!o)return reply({},404);o.status='SENT';o.sentAt=new Date().toISOString();for(const i of o.items)if(i.status==='DRAFT')i.status='QUEUED';o.kitchenTickets=[{id:'qa-ticket-'+o.id,status:'OPEN',createdAt:o.sentAt,orderId:o.id,kitchenStation:{id:'qa-main',name:'Cozinha principal'},items:[]}];tables().find(t=>t.id===owner(o).tableId).status='ORDER_IN_PROGRESS';return reply(o);}
    const deliver=/^\/api\/table-sessions\/([^/]+)\/tickets\/([^/]+)\/deliver$/.exec(path);if(deliver){const s=sessions().find(s=>s.id===deliver[1]),o=s?.orders.find(o=>o.kitchenTickets.some(t=>t.id===deliver[2])),ticket=o?.kitchenTickets.find(t=>t.id===deliver[2]);if(!ticket)return reply({},404);ticket.status='DELIVERED';for(const i of o.items)i.status='DELIVERED';o.status='DELIVERED';tables().find(t=>t.id===s.tableId).status='OCCUPIED';return reply(ticket);}
    const billAction=/^\/api\/bills\/([^/]+)\/(request-payment|request|close|payments)$/.exec(path);if(billAction){const b=bill(billAction[1]);if(!b)return reply({},404);const s=sessions().find(s=>s.bill===b);if(billAction[2]==='payments'){const received=Number(body.amountCents),credited=Math.min(received,b.totalCents-b.paidCents),payment={id:'qa-payment-'+b.payments.length,method:body.method,amountCents:credited,tenderedCents:received,changeCents:received-credited,status:'CONFIRMED',createdAt:new Date().toISOString()};b.paidCents+=credited;b.payments.push(payment);b.status=b.paidCents===b.totalCents?'PAID':'PARTIALLY_PAID';return reply(b);}b.status=billAction[2]==='close'?'CLOSED':'PAYMENT_REQUESTED';b.requestedAt=new Date().toISOString();tables().find(t=>t.id===s.tableId).status='WAITING_PAYMENT';return reply(b);}
    const close=/^\/api\/table-sessions\/([^/]+)\/close$/.exec(path);if(close){const s=sessions().find(s=>s.id===close[1]);if(!s)return reply({},404);if(s.bill.totalCents>s.bill.paidCents)return reply({message:'Unpaid balance'},409);s.status='CLOSED';s.closedAt=new Date().toISOString();tables().find(t=>t.id===s.tableId).status=__qa.data.autoDirty?'DIRTY':'AVAILABLE';sync();return reply(s);}
    return reply({message:'QA fixture endpoint not implemented',path},503);
  };
}
