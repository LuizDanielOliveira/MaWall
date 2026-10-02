import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { act, click, deferred, flush, input, loadComponent, mount, waitFor, React } from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key) => key;
const translation = { __esModule: true, default: { t } };
const formatting = loadComponent("ui/formatters.ts", { "../i18n": translation });
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const commonStubs = { "react-i18next": { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }) }, "../../ui/formatters": formatting,
  "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) }, "@fontsource-variable/hanken-grotesk": {}, "@fontsource-variable/space-grotesk": {} };
const sourceState = loadComponent("lib/storefront-v5-state.ts");
const config = () => ({ enabled: true, slug: "demo", retiredSlugs: [], logoUrl: null, coverUrl: null, description: null, contactPhone: null, notice: null,
  networkName: null, branchLabel: null, tagline: null, contactWhatsApp: false, theme: "light", homeVariant: "CAPA", productVariant: "PAGE", checkoutVariant: "SINGLE",
  featuredCategoryId: null, showRating: true, ratingMinReviews: 10, showDistance: false, showBranchSwitcher: true, newBadgeDays: 14, upsellProductIds: [],
  acceptsPickup: true, acceptsDelivery: true, acceptsTable: false, deliveryExtraMinutes: 15, scheduleEnabled: false, scheduleMinLeadMinutes: 30, scheduleMaxDays: 7, scheduleSlotMinutes: 30, scheduleSlotCapacity: 0,
  minOrderCents: 0, prepMinutesMin: 20, prepMinutesMax: 40, autoAccept: false, acceptsCashOnDelivery: true, acceptsCardOnDelivery: true, acceptsPixOnDelivery: true, acceptsDebitOnDelivery: true, acceptsVoucher: false, acceptsOnlineCard: false, onlinePixMode: "DISABLED", prepayAboveCents: 0, cardMaxInstallments: 1, cardMinInstallmentCents: 0,
  hourlyCap: 120, hourlyValueCapCents: 100000, maxOrderCents: 100000, maxItems: 100, maxChangeCents: 10000, changeHourlyCapCents: 100000, quoteHourlyCap: 0, autoAcceptHourlyCap: 0,
  reviewsEnabled: false, reviewWindowDays: 7, customerLoginEnabled: false, requireCustomerAccountBeforePayment: false, customerSavedCardsEnabled: false, otpHourlyCap: 6, trackingShowsItems: true, trackingShowsCourier: false, trackingShowsMap: false, trackingMapMonthlyCap: 0,
  rating: { average: null, count: 0 }, activeTableQrCount: 0, freeDeliveryAboveCents: null, imageStorageActive: false });
const publicState = { name: "Filial real", slug: "demo", accentColor: null, welcomeCoupon: null, capabilities: { coupon: true, customerLogin: false, reviews: false, loyalty: false, branches: false, couponsList: true, table: false }, fulfillment: { pickup: true, delivery: true, table: false }, banners: [], stories: [] };

test("checklist treats missing reads as unknown and separates configured table from inactive QR", () => {
  const data = config(); data.acceptsTable = true;
  const items = sourceState.storefrontChecklist(data, undefined, undefined);
  assert.equal(items.find((item) => item.id === "hours").configured, null);
  assert.equal(items.find((item) => item.id === "welcome").configured, null);
  assert.equal(items.find((item) => item.id === "table").configured, false);
  assert.equal(items.find((item) => item.id === "payment").configured, true);
  data.activeTableQrCount = 1; assert.equal(sourceState.storefrontChecklist(data, { windows: [] }, publicState).find((item) => item.id === "table").configured, true);
  Object.assign(data, { acceptsCashOnDelivery: false, acceptsCardOnDelivery: false, acceptsPixOnDelivery: false, acceptsVoucher: false, acceptsOnlineCard: false, acceptsDebitOnDelivery: true });
  assert.equal(sourceState.storefrontChecklist(data, undefined, undefined).find((item) => item.id === "payment").configured, true);
});
test("network permission strips only networkName and a slow save preserves the newer draft", () => {
  const patch = { networkName: "Rede", tagline: "Nova frase" };
  assert.deepEqual(sourceState.writableStorefrontPatch(patch, false), { tagline: "Nova frase" }); assert.deepEqual(patch, { networkName: "Rede", tagline: "Nova frase" });
  assert.deepEqual(sourceState.acknowledgeStorefrontDraft({ tagline: "Mais nova", branchLabel: "Centro" }, { tagline: "Anterior", branchLabel: "Centro" }), { tagline: "Mais nova" });
});
test("both lazy catalogs have identical keys and every upload error has a readable translation", () => {
  const pt = loadComponent('i18n/locales/parts/pt-BR.storefrontV5.ts').default; const en = loadComponent('i18n/locales/parts/en-US.storefrontV5.ts').default;
  function keys(value, prefix = '') { return Object.entries(value).flatMap(([key, item]) => typeof item === 'object' ? keys(item, prefix + key + '.') : [prefix + key]).sort(); }
  assert.deepEqual(keys(pt), keys(en));
  for (const field of ['reviewsEnabled', 'reviewWindowDays', 'customerLoginEnabled', 'requireCustomerAccountBeforePayment', 'customerSavedCardsEnabled', 'otpHourlyCap']) {
    assert.ok(pt.storefrontV5.hints[field]); assert.ok(en.storefrontV5.hints[field]);
  }
  for (const code of ['type', 'size', 'image', 'configuration', 'permission', 'rate', 'upload', 'timeout', 'origin']) { assert.ok(pt.storefrontV5.media.errors[code]); assert.ok(en.storefrontV5.media.errors[code]); }
  // Todo assunto do seletor tem rotulo no catalogo: o "Banner do Clube" era um
  // texto cru no componente e virou `setup.tasks.clube-banner` como os outros.
  const { STOREFRONT_SETUP_STEPS } = loadComponent('lib/storefront-setup.ts');
  for (const task of STOREFRONT_SETUP_STEPS.flatMap((step) => step.tasks)) { assert.ok(pt.storefrontV5.setup.tasks[task], task); assert.ok(en.storefrontV5.setup.tasks[task], task); }
});
test("public availability lookup omits operator credentials and wires cancellation into the HTTP contract", async () => {
  const calls = []; const transport = loadComponent('lib/http-contract.ts');
  const { api } = loadComponent('lib/api.ts', { './config': { config: { apiUrl: 'https://api.example.com/api' } }, '../i18n': translation, './http-contract': { ...transport, fetchJson: async (...args) => { calls.push(args); return publicState; } } });
  const controller = new AbortController(); await api.storefront.publishedState('branch/name', controller.signal);
  assert.equal(calls.length, 1); assert.equal(calls[0][0], 'https://api.example.com/api/public/v1/s/branch%2Fname');
  assert.equal(calls[0][1].credentials, 'omit'); assert.deepEqual(calls[0][1].headers, { Accept: 'application/json' });
  assert.equal(calls[0][2].signal, controller.signal); assert.equal(calls[0][2].timeoutMs, 20000);
});

async function panel({ save, permissions = ["branch.manage"], branching = false, realHours = false, hoursSave, strict = false, realCampaigns = false, configPatch = {}, published = publicState } = {}) {
  const savedByBranch = new Map([['branch-1', { ...config(), ...configPatch }], ['branch-2', { ...config(), slug: 'branch-2', branchLabel: 'Segunda filial' }]]); const calls = []; const signals = []; const toasts = [];
  const auth = { user: { id: "operator", tenantId: "tenant", branchId: "branch-1", roles: ["owner"], permissions }, sessionVersion: 1, authorizationIdentity: 1 };
  const hoursCalls = []; const hoursByBranch = new Map(['branch-1', 'branch-2'].map((id) => [id, { windows: (branching || realHours) && id === 'branch-1' ? [{ weekday: 0, opensAt: '10:00', closesAt: '20:00' }] : [], exceptions: [], pause: null, timezone: 'America/Sao_Paulo' }]));
  const api = { branchesCurrent: async () => ({ name: "Filial real" }), products: async () => [], categories: async () => [], storefront: {
    config: async () => savedByBranch.get(auth.user.branchId), openingHours: async () => hoursByBranch.get(auth.user.branchId), publishedState: async () => (typeof published === 'function' ? published() : published),
    update: async (_token, patch, signal) => { const origin = auth.user.branchId; calls.push(patch); signals.push(signal); if (save) await save(patch); const saved = { ...savedByBranch.get(origin), ...patch }; savedByBranch.set(origin, saved); return saved; }, claimSlug: async () => savedByBranch.get(auth.user.branchId),
    pause: async (_token, minutes, reason, signal) => { const origin = auth.user.branchId; hoursCalls.push({ origin, minutes, signal }); if (hoursSave) await hoursSave(); const snapshot = { ...hoursByBranch.get(origin), pause: minutes ? { until: '2026-10-01T12:00:00Z', reason: reason ?? null } : null }; hoursByBranch.set(origin, snapshot); return snapshot; },
  } };
  const Empty = () => null;
  const Workspace = ({ children }) => React.createElement('div', { className: 'workspace-test' }, children);
  const campaignWrites = [];
  const adminStubs = { "./StorefrontClubTeaserEditor": { StorefrontClubTeaserEditor: Empty }, "./StorefrontWorkspace": { StorefrontWorkspace: Workspace }, "../../lib/storefront-admin-api": { storefrontAdminApi: {loyalty:async()=>({enabled:false,rewards:[]}),coupons:async()=>({data:[]})} }, "./StorefrontCampaignsBlock":{StorefrontCampaignsBlock:Empty}, "./StorefrontLoyaltyBlock":{StorefrontLoyaltyBlock:Empty}, "./StorefrontReviewsBlock":{StorefrontReviewsBlock:Empty}, "./StorefrontTablesQrBlock":{StorefrontTablesQrBlock:Empty}, "./StorefrontAccountsBlock":{StorefrontAccountsBlock:Empty} };
  if (realCampaigns) {
    delete adminStubs["./StorefrontCampaignsBlock"];
    Object.assign(adminStubs["../../lib/storefront-admin-api"].storefrontAdminApi, { banners:async()=>[],stories:async()=>[],createBanner:async(_token,body)=>{campaignWrites.push({branch:auth.user.branchId,body});return{id:"new",...body};} });
  }
  const { StorefrontPanel } = loadComponent("components/settings/StorefrontPanel.tsx", { ...commonStubs, ...adminStubs, "../../lib/api": { api }, "../../auth/use-auth": { useAuth: () => auth }, "../../ui/components": { useToast: () => ({ success(message) { toasts.push(message); }, danger(message) { toasts.push(message); } }) }, "../../lib/storefront-origin": { STOREFRONT_ORIGIN: "https://store.example.com" }, "../../app/use-branch-settings-context": { useBranchSettingsContext: () => ({ settings: null }) }, "./CouponsBlock": { CouponsBlock: Empty }, "./StorefrontDefenseBlock": { StorefrontDefenseBlock: Empty }, ...(realHours ? {} : { "./StorefrontHoursBlock": { StorefrontHoursBlock: Empty, StorefrontPauseBlock: Empty } }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: branching ? 10000 : 0 }, mutations: { retry: false, gcTime: 0 } } });
  const app = await mount(StorefrontPanel, { token: "cookie", canManage: true }, (child) => React.createElement(QueryClientProvider, { client }, strict ? React.createElement(React.StrictMode, null, child) : child));
  await waitFor(() => app.element.querySelector('.sfv-shell'));
  return { ...app, calls, hoursCalls, signals, toasts, client, campaignWrites, async changePermissions(permissions) { auth.user = { ...auth.user, permissions }; await app.render({ token:'cookie',canManage:true }); }, async changeBranch(branchId) { auth.user = { ...auth.user, branchId }; auth.authorizationIdentity += 1; await app.render({ token: 'cookie', canManage: true }); await waitFor(() => field(app.element, 'branchLabel')?.value === savedByBranch.get(branchId).branchLabel); }, async unmount() { await app.unmount(); client.clear(); } };
}
const field = (element, key) => [...element.querySelectorAll('.sfv__field')].find((node) => node.querySelector('label')?.textContent === `storefrontV5.fields.${key}`)?.querySelector('input');

test("campaign drafts reach the global phone preview without rewriting published cache and disappear on cancel or identity replacement", async () => {
  const app = await panel({ realCampaigns: true });
  const add = () => [...app.element.querySelectorAll('[data-sfp-section="vitrine"] button')].find(e => e.textContent === 'storefrontV5.admin.add');
  const title = () => [...app.element.querySelectorAll('[data-sfp-section="vitrine"] label')].find(e => e.querySelector('span')?.textContent === 'storefrontV5.admin.title')?.querySelector('input');
  try {
    await waitFor(() => add() && !add().disabled);
    await click([...app.element.querySelectorAll('.sfv-preview__tools button')].find(e => e.textContent === 'storefrontV5.options.PROMO'));
    await click(add()); await input(title(), 'Campanha só em rascunho');
    assert.equal(app.element.querySelector('.sfv-phone__promo strong').textContent, 'Campanha só em rascunho');
    assert.ok(app.element.querySelector('.sfv-preview').textContent.includes('storefrontV5.preview.draft'));
    assert.deepEqual(app.client.getQueryData(['storefront-v5-published', 'demo']).banners, []);
    assert.equal(app.campaignWrites.length, 0);
    await click([...app.element.querySelectorAll('[data-sfp-section="vitrine"] form button')].find(e => e.textContent === 'storefrontV5.admin.cancel'));
    assert.equal(app.element.querySelector('.sfv-phone__promo strong').textContent, 'storefrontV5.preview.noBanner');
    await click(add()); await input(title(), 'Filial anterior');
    await app.changeBranch('branch-2');
    assert.equal(app.element.querySelector('.sfv-preview').textContent.includes('Filial anterior'), false);
    assert.equal(app.campaignWrites.length, 0);
  } finally { await app.unmount(); }
});
test("real panel discards a campaign draft when branch identity changes instead of admitting it in another branch", async()=>{
  const app=await panel({branching:true,realCampaigns:true});
  const add=()=>[...app.element.querySelectorAll('[data-sfp-section="vitrine"] button')].find(e=>e.textContent==='storefrontV5.admin.add');
  const title=()=>[...app.element.querySelectorAll('[data-sfp-section="vitrine"] label')].find(e=>e.querySelector('span')?.textContent==='storefrontV5.admin.title')?.querySelector('input');
  try{
    await waitFor(()=>add()&&!add().disabled);await click(add());await input(title(),'Rascunho da filial A');
    await app.changeBranch('branch-2');assert.equal(app.element.querySelector('[data-sfp-section="vitrine"] form'),null);assert.equal(app.campaignWrites.length,0);
    await waitFor(()=>add()&&!add().disabled);await click(add());assert.equal(title().value,'');await input(title(),'Novo na filial B');
    await act(async()=>app.element.querySelector('[data-sfp-section="vitrine"] form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
    await waitFor(()=>app.campaignWrites.length===1);assert.equal(app.campaignWrites[0].branch,'branch-2');assert.equal(app.campaignWrites[0].body.title,'Novo na filial B');
  }finally{await app.unmount();}
});
test("same-branch permission fingerprint fences campaign drafts even without a session or identity counter advance", async()=>{
  const app=await panel({realCampaigns:true});
  try {
    const add=[...app.element.querySelectorAll('[data-sfp-section="vitrine"] button')].find(e=>e.textContent==='storefrontV5.admin.add');
    await click(add);const title=[...app.element.querySelectorAll('[data-sfp-section="vitrine"] label')].find(e=>e.querySelector('span')?.textContent==='storefrontV5.admin.title')?.querySelector('input');await input(title,'Permissão anterior');
    await app.changePermissions(['branch.manage','customer.manage']);assert.equal(app.element.querySelector('[data-sfp-section="vitrine"] form'),null);assert.equal(app.campaignWrites.length,0);
  }finally{await app.unmount();}
});
async function blur(element) { await act(async () => element.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }))); await flush(); }

test("topic selectors and checklist preserve all setup tasks and preview without writing config", async () => {
  const app = await panel(); const previous = HTMLElement.prototype.scrollIntoView; HTMLElement.prototype.scrollIntoView = () => {};
  try {
    assert.equal(app.element.querySelector('.sfw__directory select').getAttribute('aria-label'), 'storefrontV5.setup.topicLabel');
    assert.equal(app.element.querySelectorAll('.sfw__directory select')[1].getAttribute('aria-label'), 'storefrontV5.setup.taskLabel');
    assert.equal(app.element.querySelector('.sfw__directory select').options.length, 5);
    await input(app.element.querySelector('.sfw__directory select'), 'display');
    assert.equal(app.element.querySelector('.sfv-shell').dataset.sfpActive, 'vitrine');
    await input(app.element.querySelectorAll('.sfw__directory select')[1], 'banners');
    assert.equal(app.element.querySelector('.sfv-shell').dataset.sfpTask, 'banners');
    await input(app.element.querySelector('.sfw__directory select'), 'share');
    await click(app.element.querySelector('.sfv-checklist__items button'));
    assert.equal(app.element.querySelector('.sfv-shell').dataset.sfpActive, 'visao');
    assert.equal(app.element.querySelector('.sfw__directory select').value, 'store');
    const toggle = app.element.querySelector('.sfw__preview-button'); await click(toggle); assert.equal(app.element.querySelector('.sfw-shell').dataset.sfwPreview, 'true');
    await input(app.element.querySelectorAll('.sfw__directory select')[1], 'aparencia');
    assert.equal(app.element.querySelector('.sfw-shell').dataset.sfwPreview, 'false');
    assert.equal(app.calls.length, 0);
  } finally { await app.unmount(); HTMLElement.prototype.scrollIntoView = previous; }
});
test("required setup progress keeps unknown catalog reads pending and leaves SMS and loyalty optional", async () => {
  const { StorefrontChecklist } = loadComponent('components/settings/StorefrontChecklist.tsx', commonStubs);
  const app = await mount(StorefrontChecklist, { data: config(), onJump: () => {} });
  try {
    const progress = app.element.querySelector('progress');
    assert.equal(progress.max, 4);
    assert.equal(progress.value, 3);
    const optional = app.element.querySelector('details');
    assert.equal(optional.open, false);
    assert.ok(optional.textContent.includes('storefrontV5.checklist.items.login'));
    assert.ok(optional.textContent.includes('storefrontV5.checklist.items.loyalty'));
    await app.render({ data: config(), configured: { catalog: true }, onJump: () => {} });
    assert.equal(progress.max, 4);
    assert.equal(progress.value, 4);
  } finally { await app.unmount(); }
});
test("switching setup steps preserves a campaign draft without publishing it", async () => {
  const app = await panel({ realCampaigns: true });
  const previous = HTMLElement.prototype.scrollIntoView; HTMLElement.prototype.scrollIntoView = () => {};
  try {
    await input(app.element.querySelector('.sfw__directory select'), 'display');
    await input(app.element.querySelectorAll('.sfw__directory select')[1], 'banners');
    const block = app.element.querySelector('.sfv__content > [data-sfp-task="banners"]');
    await click([...block.querySelectorAll('button')].find(e => e.textContent === 'storefrontV5.admin.add'));
    const title = [...block.querySelectorAll('label')].find(e => e.querySelector('span')?.textContent === 'storefrontV5.admin.title')?.querySelector('input');
    await input(title, 'Campanha em edição');
    await input(app.element.querySelector('.sfw__directory select'), 'service');
    await input(app.element.querySelector('.sfw__directory select'), 'display');
    await input(app.element.querySelectorAll('.sfw__directory select')[1], 'banners');
    assert.equal(title.value, 'Campanha em edição');
    assert.equal(app.campaignWrites.length, 0);
  } finally { await app.unmount(); HTMLElement.prototype.scrollIntoView = previous; }
});
test("SMS setup remains unavailable after configuration alone and rejects a limit outside the server range", async () => {
  const app = await panel();
  try {
    await click(field(app.element, 'customerLoginEnabled'));
    await waitFor(() => app.calls.length === 1 && app.client.isMutating() === 0);
    assert.deepEqual(app.calls[0], { customerLoginEnabled: true });
    assert.ok(app.element.textContent.includes('storefrontV5.setup.accountsUnavailable'));
    assert.equal(app.element.textContent.includes('storefrontV5.setup.accountsAvailable'), false);
    const limit = field(app.element, 'otpHourlyCap');
    await input(limit, '501'); await blur(limit);
    assert.equal(app.calls.length, 1);
    assert.equal(limit.getAttribute('aria-invalid'), 'true');
    await input(limit, '10'); await blur(limit);
    await waitFor(() => app.calls.length === 2);
    assert.deepEqual(app.calls[1], { otpHourlyCap: 10 });
  } finally { await app.unmount(); }
});

test("account requirement saves its own setting and keeps unavailable access visible instead of promising guest checkout", async () => {
  const app = await panel();
  try {
    assert.equal(field(app.element, 'requireCustomerAccountBeforePayment').disabled, true);
    assert.equal(field(app.element, 'customerSavedCardsEnabled').disabled, true);
    await click(field(app.element, 'customerLoginEnabled'));
    await waitFor(() => app.calls.length === 1 && app.client.isMutating() === 0);
    assert.equal(field(app.element, 'requireCustomerAccountBeforePayment').disabled, false);
    await click(field(app.element, 'requireCustomerAccountBeforePayment'));
    await waitFor(() => app.calls.length === 2 && app.client.isMutating() === 0);
    assert.deepEqual(app.calls[1], { requireCustomerAccountBeforePayment: true });
    assert.equal(field(app.element, 'customerLoginEnabled').disabled, true);
    assert.ok(app.element.textContent.includes('storefrontV5.setup.accountsRequiredUnavailable'));
    assert.equal(app.element.textContent.includes('storefrontV5.setup.accountsUnavailable'), false);
    await click(field(app.element, 'requireCustomerAccountBeforePayment'));
    await waitFor(() => app.calls.length === 3 && app.client.isMutating() === 0);
    assert.deepEqual(app.calls[2], { requireCustomerAccountBeforePayment: false });
    assert.equal(field(app.element, 'customerLoginEnabled').disabled, false);
    await click(field(app.element, 'customerSavedCardsEnabled'));
    await waitFor(() => app.calls.length === 4 && app.client.isMutating() === 0);
    assert.deepEqual(app.calls[3], { customerSavedCardsEnabled: true });
    assert.ok(app.element.textContent.includes('storefrontV5.setup.accountsUnavailable'), 'configured is not an available account or provider');
  } finally { await app.unmount(); }
});
test("unpublishing or a failed lookup does not reuse cached feature availability", async () => {
  const { StorefrontReadinessBlock } = loadComponent('components/settings/StorefrontReadinessBlock.tsx', commonStubs);
  const available = { ...publicState, capabilities: { ...publicState.capabilities, customerLogin: true } };
  const props = { data: config(), published: available, failed: false, pending: false, onRetry: () => {} };
  const app = await mount(StorefrontReadinessBlock, props);
  try {
    const login = () => app.element.querySelector('tbody tr');
    assert.ok(login().textContent.includes('storefrontV5.readiness.available'));
    await app.render({ ...props, data: { ...props.data, enabled: false } });
    assert.ok(login().textContent.includes('storefrontV5.readiness.unknown'));
    await app.render({ ...props, failed: true });
    assert.ok(login().textContent.includes('storefrontV5.readiness.unknown'));
  } finally { await app.unmount(); }
});
test("typing updates the phone draft; blur saves and failed saves stay visibly unsaved", async () => {
  const gate = deferred(); let fail = false; const app = await panel({ save: async () => { await gate.promise; if (fail) throw Error('400 rejected'); } });
  try {
    const text = field(app.element, 'tagline'); await input(text, 'Frase ao vivo');
    assert.ok(app.element.querySelector('.sfv-phone__identity').textContent.includes('Frase ao vivo')); assert.equal(app.calls.length, 0);
    await blur(text); assert.equal(app.calls.length, 1); assert.deepEqual(app.calls[0], { tagline: 'Frase ao vivo' }); assert.ok(app.element.textContent.includes('storefrontV5.saving'));
    await act(async () => gate.resolve()); await waitFor(() => app.element.textContent.includes('storefrontV5.saved'));
    fail = true; await input(text, 'Frase recusada'); await blur(text); await waitFor(() => app.element.querySelector('.sfv__error'));
    assert.ok(app.element.querySelector('.sfv-preview').textContent.includes('storefrontV5.preview.draft')); assert.ok(app.element.querySelector('.sfv-phone__identity').textContent.includes('Frase recusada'));
    assert.equal(field(app.element, 'networkName').disabled, true);
  } finally { await app.unmount(); }
});
test("a completed slow save never labels a newer field draft as saved", async () => {
  const gate = deferred(); const app = await panel({ save: async () => { await gate.promise; } });
  try {
    const text = field(app.element, 'tagline'); await input(text, 'Primeira frase'); await blur(text);
    await input(text, 'Frase posterior'); await act(async () => gate.resolve());
    await waitFor(() => app.client.isMutating() === 0);
    const container = text.closest('.sfv__field'); assert.ok(container.textContent.includes('storefrontV5.dirty')); assert.equal(container.querySelector('.sfv__saved'), null);
    assert.equal(text.value, 'Frase posterior'); assert.ok(app.element.querySelector('.sfv-preview').textContent.includes('storefrontV5.preview.draft'));
  } finally { await app.unmount(); }
});

test("turning a toggle back off while its first save is pending persists the final choice", async () => {
  const gate = deferred(); const app = await panel({ save: async () => { await gate.promise; } });
  try {
    const toggle = field(app.element, 'showDistance'); await click(toggle); await click(toggle);
    assert.equal(app.calls.length, 1); await act(async () => gate.resolve()); await waitFor(() => app.client.isMutating() === 0);
    assert.deepEqual(app.calls, [{ showDistance: true }, { showDistance: false }]); assert.equal(toggle.checked, false);
  } finally { await app.unmount(); }
});

test("late saves stay in their origin branch and never acknowledge another branch draft", async () => {
  const gate = deferred(); const app = await panel({ save: async () => { await gate.promise; }, branching: true });
  try {
    await input(field(app.element, 'tagline'), 'Frase da primeira'); await blur(field(app.element, 'tagline'));
    await app.changeBranch('branch-2'); await input(field(app.element, 'tagline'), 'Frase da primeira');
    await act(async () => gate.resolve()); await waitFor(() => app.client.isMutating() === 0);
    assert.equal(app.client.getQueryData(['storefront-config', 'branch-2']).slug, 'branch-2');
    assert.equal(app.client.getQueryData(['storefront-config', 'branch-1']).slug, 'demo');
    assert.equal(field(app.element, 'branchLabel').value, 'Segunda filial'); assert.ok(field(app.element, 'tagline').closest('.sfv__field').textContent.includes('storefrontV5.dirty'));
    assert.ok(app.element.querySelector('.sfv-preview').textContent.includes('storefrontV5.preview.draft')); assert.equal(app.toasts.length, 0);
  } finally { await app.unmount(); }
});

test("hours checklist reads the new branch instead of the previous branch cache", async () => {
  const app = await panel({ branching: true });
  try {
    await app.changeBranch('branch-2'); await flush();
    const hours = app.client.getQueryData(['storefront-opening-hours', 'branch-2']); assert.ok(hours, 'opening hours are cached per branch'); assert.equal(hours.windows.length, 0);
  } finally { await app.unmount(); }
});

test("branch change aborts the in-flight write and drops queued writes before their HTTP request", async () => {
  const gate = deferred(); const app = await panel({ save: async () => { await gate.promise; }, branching: true });
  try {
    await click(field(app.element, 'showDistance')); await click(field(app.element, 'showDistance')); assert.equal(app.calls.length, 1);
    await app.changeBranch('branch-2'); assert.equal(app.signals[0].aborted, true);
    await act(async () => gate.resolve()); await waitFor(() => app.client.isMutating() === 0);
    assert.equal(app.calls.length, 1, 'the old queued reversal must never send with the new branch cookie'); assert.equal(app.toasts.length, 0); assert.equal(field(app.element, 'showDistance').checked, false);
  } finally { await app.unmount(); }
});

test("real pause editor aborts on branch replacement and ignores a late completed response", async () => {
  const gate = deferred(); const app = await panel({ branching: true, realHours: true, hoursSave: async () => { await gate.promise; } });
  try {
    await waitFor(() => app.element.querySelector('.sfp__pause-actions button')); await click(app.element.querySelector('.sfp__pause-actions button')); assert.equal(app.hoursCalls.length, 1);
    await app.changeBranch('branch-2'); assert.equal(app.hoursCalls[0].signal.aborted, true);
    await act(async () => gate.resolve()); await waitFor(() => app.client.isMutating() === 0);
    assert.equal(app.client.getQueryData(['storefront-opening-hours', 'branch-2']).pause, null); assert.equal(app.toasts.length, 0); assert.ok(app.element.textContent.includes('settings.storefront.pause.statusActive'));
  } finally { await app.unmount(); }
});

test("hours write cancellation survives StrictMode effect replay", async () => {
  const app = await panel({ realHours: true, strict: true });
  try {
    await waitFor(() => app.element.querySelector('.sfp__pause-actions button')); await click(app.element.querySelector('.sfp__pause-actions button')); await waitFor(() => app.client.isMutating() === 0);
    assert.equal(app.hoursCalls.length, 1); assert.equal(app.hoursCalls[0].signal.aborted, false); assert.equal(app.toasts.length, 1);
  } finally { await app.unmount(); }
});

test("free delivery left empty is never activated by focus/blur", async () => {
  const calls = []; const { StorefrontScheduleBlock } = loadComponent('components/settings/StorefrontScheduleBlock.tsx', { ...commonStubs, '../../lib/api': { api: { storefront: { setFreeDelivery: async (...args) => { calls.push(args); } } } } });
  const app = await mount(StorefrontScheduleBlock, { data: config(), disabled: false, states: {}, onDraft() {}, onCommit: async () => true, token: 'cookie', onFreeDeliverySaved() {} });
  try { const amount = app.element.querySelector('#sfv-free-delivery'); assert.equal(amount.value, ''); await blur(amount); assert.equal(calls.length, 0); await input(amount, '0'); await blur(amount); assert.equal(calls[0][1], 0); } finally { await app.unmount(); }
});
test("media removal works without storage; draft URL commits even when preview already reflects it", async () => {
  const { StoreMediaField } = loadComponent('ui/components/StoreMediaField.tsx', commonStubs); const calls = [];
  const props = { kind: 'STORE_LOGO', value: 'https://media.example.com/old.webp', label: 'Logo', storageConfigured: false, onChange: async (url) => { calls.push(url); return true; } };
  const app = await mount(StoreMediaField, props);
  try {
    assert.equal(app.element.querySelector('.sfv__drop').disabled, true); assert.ok(app.element.textContent.includes('storefrontV5.media.unavailable'));
    await click([...app.element.querySelectorAll('button')].find((node) => node.textContent.includes('storefrontV5.media.remove'))); await click([...app.element.querySelectorAll('button')].find((node) => node.textContent.includes('storefrontV5.media.removeConfirm'))); assert.deepEqual(calls, [null]);
    await app.render({ ...props, storageConfigured: true, value: 'https://media.example.com/new.webp' }); const url = app.element.querySelector('input[type="url"]'); await input(url, 'https://media.example.com/typed.webp'); await app.render({ ...props, storageConfigured: true, value: 'https://media.example.com/typed.webp' }); await blur(url); assert.equal(calls.at(-1), 'https://media.example.com/typed.webp');
  } finally { await app.unmount(); }
});

test("payment badges read the published store, so the owner sees active, off and awaiting release apart", async () => {
  // A filial liga Pix, cartao e vale; a loja publicada so oferece o cartao.
  // Era exatamente a tela que dizia "sempre disponiveis" e "so quando liberado".
  const app = await panel({
    configPatch: { onlinePixMode: 'OFFERED', acceptsOnlineCard: true, acceptsVoucher: true, acceptsCardOnDelivery: false },
    published: { ...publicState, onlinePayment: { pix: 'disabled', card: { mode: 'offered' } }, onDeliveryPayment: { cash: true, card: false, pix: true, voucher: false } },
  });
  try {
    const state = (method) => app.element.querySelector(`[data-payment-method="${method}"] .sfp__pub`)?.dataset.state;
    await waitFor(() => state('onlineCard') === 'active');
    assert.deepEqual(
      ['onlinePix', 'onlineCard', 'voucher', 'cashOnDelivery', 'cardOnDelivery', 'pixOnDelivery'].map(state),
      ['pending', 'active', 'pending', 'active', 'off', 'active'],
    );
    // So o pendente explica o que falta; ativo e desligado nao precisam de frase.
    assert.equal(app.element.querySelectorAll('.sfp__pub-why').length, 2);
    assert.ok(app.element.querySelector('[data-payment-method="onlinePix"] .sfp__pub-why').textContent.includes('settings.storefront.payment.pending.onlinePix'));
    assert.equal(app.calls.length, 0, 'reading the published state never writes config');
  } finally { await app.unmount(); }
});

test("a payment save never shows the pre-save reading as a release wall, and a routine re-read never blinks the badge", async () => {
  // O dono liga o vale; a liberacao global esta fechada, entao a loja vai
  // continuar sem vale. Enquanto a releitura pos-gravacao nao chega, a leitura
  // velha nao pode acusar "aguardando liberacao"; quando chega, acusa. E uma
  // releitura de rotina (foco da janela) nao troca o selo nem por um instante.
  let gate = null; let reads = 0;
  const live = { ...publicState, onlinePayment: { pix: 'disabled', card: null }, onDeliveryPayment: { cash: true, card: true, pix: true, voucher: false } };
  const app = await panel({ published: async () => { reads += 1; if (gate) await gate.promise; return live; } });
  try {
    const state = (method) => app.element.querySelector(`[data-payment-method="${method}"] .sfp__pub`)?.dataset.state;
    await waitFor(() => state('voucher') === 'off' && state('cashOnDelivery') === 'active');
    const toggle = [...app.element.querySelectorAll('.sfp__toggle')].find((node) => node.querySelector('.sfp__label')?.textContent === 'settings.storefront.payment.voucher.label')?.querySelector('input');
    gate = deferred();
    const before = reads;
    await click(toggle);
    await waitFor(() => app.calls.some((patch) => patch.acceptsVoucher === true) && reads > before);
    await flush(); await flush();
    assert.equal(state('voucher'), 'unverified', 'the reading from before the save cannot accuse a wall');
    assert.equal(app.element.querySelector('[data-payment-method="voucher"] .sfp__pub-why'), null);
    gate.resolve(); gate = null;
    await waitFor(() => state('voucher') === 'pending');
    gate = deferred();
    const routine = reads;
    let refetch;
    await act(async () => { refetch = app.client.refetchQueries({ queryKey: ['storefront-v5-published'] }); });
    await waitFor(() => reads > routine);
    // A tela ja pintou o 'buscando' antes da afirmacao: sem isto a checagem
    // rodaria antes do render e passaria ate com o selo piscando.
    await waitFor(() => app.client.getQueryState(['storefront-v5-published', 'demo'])?.fetchStatus === 'fetching');
    await flush(); await flush();
    assert.equal(state('voucher'), 'pending', 'a routine re-read keeps the badge still');
    assert.ok(app.element.querySelector('[data-payment-method="voucher"] .sfp__pub-why'));
    gate.resolve(); gate = null;
    await act(async () => { await refetch; });
    assert.equal(state('voucher'), 'pending');
  } finally { gate?.resolve(); await app.unmount(); }
});
