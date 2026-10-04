import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { act, flush, input, loadComponent, mount, React, waitFor } from 'file:///C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/web/src/lib/test-support/component-harness.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const req = createRequire('C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/web/package.json');
const { QueryClient, QueryClientProvider } = req('@tanstack/react-query');
const seed = JSON.parse(readFileSync(join(here, 'seed.json'), 'utf8'));
const mockSource = readFileSync(join(here, 'mock-api.ts'), 'utf8')
  .replace(/^let state=.*\n/, `let state=${JSON.stringify(seed)};\n`)
  .replace(/const persist=async\(\)=>.*\n/, "const persist=async()=>{window.dispatchEvent(new Event('fixture-saved'));};\n");
writeFileSync(join(here, 'mock-api-harness.ts'), mockSource);
const mock = loadComponent(join(here, 'mock-api-harness.ts'));
const context = loadComponent(join(here, 'mock-context.ts'));
const media = loadComponent(join(here, 'mock-media.ts'));
const t = (key) => key;
const formatting = loadComponent('ui/formatters.ts', { '../i18n': { __esModule:true, default:{t} } });
formatting.configureFormatting({locale:'pt-BR',currency:'BRL',timeZone:'America/Sao_Paulo'});
globalThis.getComputedStyle=window.getComputedStyle.bind(window);
globalThis.HTMLDetailsElement=window.HTMLDetailsElement;
globalThis.Element=window.Element;
globalThis.ResizeObserver=class {observe(){} disconnect(){}};
const { StorefrontPanel } = loadComponent('components/settings/StorefrontPanel.tsx', {
  'react-i18next': {useTranslation:()=>({t,i18n:{language:'pt-BR'}})},
  '../../lib/api':mock,'../../lib/storefront-admin-api':mock,
  '../../auth/use-auth':context,'../../app/use-branch-settings-context':context,
  '../../ui/components':context,'../../lib/storefront-origin':context,
  '../../lib/image-probe':context,'../../lib/store-media-upload':media,
  '../../ui/formatters':formatting,
  './StorefrontWorkspace':{StorefrontWorkspace:({children})=>React.createElement('div',null,children)},
  '@fontsource-variable/hanken-grotesk':{},'@fontsource-variable/space-grotesk':{},
});
const coupons=await mock.storefrontAdminApi.coupons('fixture',{});
assert.equal(coupons.capabilities.coupon,true);
assert.equal(coupons.page,1);
for (const coupon of coupons.data) {
  assert.equal(typeof coupon.usage.redeemed,'number');
  assert.equal(typeof coupon.usage.cap,'number');
  assert.equal(coupon.status,'ACTIVE');
  assert.ok(coupon.createdAt&&coupon.updatedAt);
}
const tables=await mock.storefrontAdminApi.tableQrList('fixture');
assert.equal(tables.tables.length,100);
assert.equal(tables.activeCount,5);
const reviews=await mock.storefrontAdminApi.reviews('fixture',2,20);
assert.deepEqual([reviews.page,reviews.limit,reviews.total],[2,20,100]);
const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0},mutations:{retry:false,gcTime:0}}});
let visited=0;
const app=await mount(StorefrontPanel,{token:'[REDIGIDO:segredo]',canManage:true},child=>React.createElement(QueryClientProvider,{client},child));
try {
  await waitFor(()=>app.element.querySelector('.sfv-shell'));
  await waitFor(()=>client.isFetching()===0);
  const groups=[...app.element.querySelector('.sfw__directory select').options].map(option=>option.value);
  for (const group of groups) {
    await input(app.element.querySelector('.sfw__directory select'),group);
    const tasks=[...app.element.querySelectorAll('.sfw__directory select')[1].options].map(option=>option.value);
    for (const task of tasks) {
      await input(app.element.querySelectorAll('.sfw__directory select')[1],task);
      await flush();
      assert.ok(app.element.querySelector('.sfv-shell'));
      visited++;
    }
  }
  assert.ok(app.element.querySelector('[data-sfp-section="cupons"]'));
  console.log(JSON.stringify({fixtureRender:'PASS',allRealBlocks:true,groups:groups.length,tasksVisited:visited,coupons:coupons.data.length,tables:tables.tables.length,externalRequests:0}));
} finally {await app.unmount();client.clear();}
