import { writeFile } from 'node:fs/promises';
const origin = 'https://pedir.mawall.com.br';
const target = 'faa96e7b6be95e2564a6faa5773dfeb48b75cae5';
const recordedAt = new Date().toISOString();
const result = { recordedAt, target, environment: 'Published primary storefront', privateCredentialsUsed: false, accountCreated: false, paymentCreated: false, tests: [], status: 'IN_PROGRESS' };
const request = (path, init={}) => fetch(origin+path, { redirect:'error', cache:'no-store', signal:AbortSignal.timeout(15000), ...init });
try {
  const version = await request('/version.json');
  const identity = await version.json();
  if (version.status !== 200 || identity.commit !== target || identity.service !== 'restaurant-os-menu') throw Error('TARGET_RUNTIME_REQUIRED');
  const route = '/api/public/v1/s/design/auth/session/refresh';
  const headers = { origin, 'content-type':'application/json', 'x-customer-session-transport':'cookie-v1', 'sec-fetch-site':'same-origin' };
  const cases = [
    {name:'method guard', path:route, init:{method:'GET'}, expected:[405], code:'CUSTOMER_SESSION_METHOD_NOT_ALLOWED'},
    {name:'origin guard', path:route, init:{method:'POST',headers:{...headers,origin:'https://example.com','sec-fetch-site':'cross-site'},body:'{}'}, expected:[403], code:'CUSTOMER_SESSION_ORIGIN_REFUSED'},
    {name:'transport guard', path:route, init:{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'}, expected:[400], code:'CUSTOMER_SESSION_TRANSPORT_REQUIRED'},
    {name:'financial routes excluded', path:'/api/public/v1/s/design/orders', init:{method:'POST',headers,body:'{}'}, expected:[404], code:'CUSTOMER_SESSION_ROUTE_NOT_FOUND'},
    {name:'request size guard', path:route, init:{method:'POST',headers,body:JSON.stringify({padding:'x'.repeat(17000)})}, expected:[413], code:'CUSTOMER_SESSION_BODY_TOO_LARGE'},
    {name:'anonymous refresh refused by upstream', path:route, init:{method:'POST',headers,body:'{}'}, expected:[401,403]},
  ];
  for (const c of cases) {
    const response = await request(c.path,c.init);
    const body = await response.json();
    const code = typeof body.code==='string' && /^[A-Z0-9_]+$/.test(body.code) ? body.code : null;
    const passed = c.expected.includes(response.status) && (!c.code || code===c.code) && response.headers.get('cache-control')==='no-store';
    result.tests.push({ name:c.name, status:response.status, code, noStore:response.headers.get('cache-control')==='no-store', passed });
    if (!passed) throw Error('PUBLISHED_SESSION_GUARD_FAILED');
  }
  result.status='PASS';
  result.limits=['Guard and upstream rejection proof only; no authenticated cookie issuance or real card certification.'];
} catch (e) {
  result.status='INCOMPLETE';
  result.errorClass=/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'SAFE_NETWORK_FAILURE';
}
result.finishedAt=new Date().toISOString();
await writeFile(new URL('./published-session-smoke-'+recordedAt.replace(/[:.]/g,'-')+'.json',import.meta.url),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result));
if(result.status!=='PASS') process.exitCode=1;
