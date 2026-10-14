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
const origin = { STOREFRONT_ORIGIN: "https://store.example.com" };
// O mesmo modulo responde pelos tres caminhos com que a aba o importa (blocos
// antigos, casca nova, paineis): um so relogio de formatacao no teste.
const commonStubs = { "react-i18next": { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }) }, "../../ui/formatters": formatting, "../../../ui/formatters": formatting, "../../../../ui/formatters": formatting, "../../../../../ui/formatters": formatting,
  "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) }, "@fontsource-variable/hanken-grotesk": {}, "@fontsource-variable/space-grotesk": {},
  "../../lib/storefront-origin": origin, "../../../lib/storefront-origin": origin, "../../../../lib/storefront-origin": origin };
const sourceState = loadComponent("lib/storefront-v5-state.ts");
const { STOREFRONT_PANELS } = loadComponent("components/settings/storefront/areas.ts");
const config = () => ({ enabled: true, slug: "demo", retiredSlugs: [], logoUrl: null, coverUrl: null, description: null, contactPhone: null, notice: null,
  networkName: null, branchLabel: null, tagline: null, contactWhatsApp: false, theme: "light", homeVariant: "CAPA", productVariant: "PAGE", checkoutVariant: "SINGLE",
  featuredCategoryId: null, showRating: true, ratingMinReviews: 10, showDistance: false, showBranchSwitcher: true, newBadgeDays: 14, upsellProductIds: [],
  acceptsPickup: true, acceptsDelivery: true, acceptsTable: false, deliveryExtraMinutes: 15, scheduleEnabled: false, scheduleMinLeadMinutes: 30, scheduleMaxDays: 7, scheduleSlotMinutes: 30, scheduleSlotCapacity: 0,
  minOrderCents: 0, prepMinutesMin: 20, prepMinutesMax: 40, autoAccept: false, acceptsCashOnDelivery: true, acceptsCardOnDelivery: true, acceptsPixOnDelivery: true, acceptsDebitOnDelivery: true, acceptsVoucher: false, acceptsOnlineCard: false, onlinePixMode: "DISABLED", prepayAboveCents: 0, cardMaxInstallments: 1, cardMinInstallmentCents: 0,
  hourlyCap: 120, hourlyValueCapCents: 100000, maxOrderCents: 100000, maxItems: 100, maxChangeCents: 10000, changeHourlyCapCents: 100000, quoteHourlyCap: 0, autoAcceptHourlyCap: 0,
  reviewsEnabled: false, reviewWindowDays: 7, customerLoginEnabled: false, requireCustomerAccountBeforePayment: false, customerSavedCardsEnabled: false, otpHourlyCap: 6, trackingShowsItems: true, trackingShowsCourier: false, trackingShowsMap: false, trackingMapMonthlyCap: 0,
  rating: { average: null, count: 0 }, activeTableQrCount: 0, freeDeliveryAboveCents: null, imageStorageActive: false });
const publicState = { name: "Filial real", slug: "demo", accentColor: null, welcomeCoupon: null, capabilities: { coupon: true, customerLogin: false, reviews: false, loyalty: false, branches: false, couponsList: true, table: false }, fulfillment: { pickup: true, delivery: true, table: false }, banners: [], stories: [] };
const allPayments = (state) => ({ onlinePix: state, onlineCard: state, voucher: state, cashOnDelivery: state, cardOnDelivery: state, pixOnDelivery: state });

test("the 8 essentials never count an empty logo or cover, and an unread source stays unknown", () => {
  const data = config();
  const items = sourceState.storefrontEssentials({ data, hours: undefined, catalogCount: undefined, paymentStates: allPayments("active") });
  const done = Object.fromEntries(items.map((item) => [item.id, item.done]));
  assert.equal(items.length, 8);
  assert.equal(done.logo, false, "logo vazio nao e feito");
  assert.equal(done.capa, false, "capa vazia nao e feita");
  assert.equal(done.horarios, null, "horario sem leitura nao e feito nem falta");
  assert.equal(done.cardapio, null, "cardapio sem leitura (ou sem permissao) nao conta");
  assert.equal(done.pagamento, true);
  assert.equal(done.noar, true);
  // No ar, so o selo ATIVO conta como "um pagamento que o cliente ve".
  const pending = sourceState.storefrontEssentials({ data, hours: { windows: [] }, catalogCount: 3, paymentStates: allPayments("pending") });
  assert.equal(pending.find((item) => item.id === "pagamento").done, false);
  assert.equal(pending.find((item) => item.id === "horarios").done, false);
  assert.equal(pending.find((item) => item.id === "cardapio").done, true);
  // Antes de ir ao ar basta um ligado que nao espere liberacao.
  const offline = sourceState.storefrontEssentials({ data: { ...data, enabled: false }, hours: undefined, catalogCount: 0, paymentStates: { ...allPayments("off"), cashOnDelivery: "unpublished" } });
  assert.equal(offline.find((item) => item.id === "pagamento").done, true);
  assert.equal(offline.find((item) => item.id === "noar").done, false);
  assert.equal(offline.find((item) => item.id === "cardapio").done, false);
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
  for (const field of ['reviewsEnabled', 'reviewWindowDays', 'customerLoginEnabled', 'requireCustomerAccountBeforePayment', 'customerSavedCardsEnabled']) {
    assert.ok(pt.storefrontV5.hints[field]); assert.ok(en.storefrontV5.hints[field]);
  }
  // O SMS e o agendamento sairam da loja e da aba na R3 (D-R3-1, D-R3-2); na R4
  // sairam tambem os textos que so eles usavam: limite de codigos por hora,
  // os cinco campos da agenda, a previa dos horarios e as opcoes de intervalo.
  // Nenhuma tela os mostra, e nenhum pode voltar sem a tela voltar junto.
  for (const catalog of [pt, en]) {
    const v5 = catalog.storefrontV5;
    for (const field of ['otpHourlyCap', 'scheduleEnabled', 'scheduleMinLeadMinutes', 'scheduleMaxDays', 'scheduleSlotMinutes', 'scheduleSlotCapacity']) {
      assert.equal(v5.fields[field], undefined, `fields.${field}`); assert.equal(v5.hints[field], undefined, `hints.${field}`);
    }
    assert.equal(v5.slotPreview, undefined); assert.equal(v5.unlimited, undefined);
    assert.equal(v5.sections.schedule, undefined); assert.equal(v5.sectionHints.schedule, undefined);
    for (const minutes of ['15', '30', '60']) assert.equal(v5.options[minutes], undefined, `options.${minutes}`);
  }
  for (const code of ['type', 'size', 'image', 'configuration', 'permission', 'rate', 'upload', 'timeout', 'origin']) { assert.ok(pt.storefrontV5.media.errors[code]); assert.ok(en.storefrontV5.media.errors[code]); }
  // O paginador saiu junto com os textos dele.
  assert.equal(pt.storefrontV5.workspace, undefined); assert.equal(en.storefrontV5.workspace, undefined);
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
  const campaignWrites = [];
  // Os blocos antigos entram pelos paineis (`../../<Bloco>`); os que este
  // teste nao exercita viram vazios.
  const adminStubs = { "../../StorefrontClubTeaserEditor": { StorefrontClubTeaserEditor: Empty }, "../../lib/storefront-admin-api": { storefrontAdminApi: {loyalty:async()=>({enabled:false,rewards:[]}),coupons:async()=>({data:[],total:0,capabilities:{coupon:true}})} }, "../../StorefrontCampaignsBlock":{StorefrontCampaignsBlock:Empty}, "../../StorefrontLoyaltyBlock":{StorefrontLoyaltyBlock:Empty}, "../../StorefrontReviewsBlock":{StorefrontReviewsBlock:Empty}, "../../StorefrontTablesQrBlock":{StorefrontTablesQrBlock:Empty}, "../../StorefrontAccountsBlock":{StorefrontAccountsBlock:Empty} };
  if (realCampaigns) {
    delete adminStubs["../../StorefrontCampaignsBlock"];
    Object.assign(adminStubs["../../lib/storefront-admin-api"].storefrontAdminApi, { banners:async()=>[],stories:async()=>[],createBanner:async(_token,body)=>{campaignWrites.push({branch:auth.user.branchId,body});return{id:"new",...body};} });
  }
  // O Inicio (pausa) e os paineis novos importam a API e o acesso de um nivel
  // mais fundo (storefront/home, storefront/panels): o MESMO dublê responde.
  adminStubs["../../../../lib/storefront-admin-api"] = adminStubs["../../lib/storefront-admin-api"];
  // Os blocos que este teste nao exercita viram vazios, mas os ganchos e as
  // pecas que os paineis novos importam deles continuam os de verdade: o
  // teste nao precisa saber cada nome que um painel puxa do bloco.
  const blockStubs = { ...commonStubs, "../../lib/api": { api } };
  const partialBlock = (file, overrides) => ({ ...loadComponent(file, blockStubs), ...overrides });
  const { StorefrontPanel } = loadComponent("components/settings/StorefrontPanel.tsx", { ...commonStubs, ...adminStubs, "../../lib/api": { api }, "../../../../lib/api": { api }, "../../auth/use-auth": { useAuth: () => auth }, "../../../../auth/use-auth": { useAuth: () => auth }, "../../ui/components": { useToast: () => ({ success(message) { toasts.push(message); }, danger(message) { toasts.push(message); } }) }, "../../app/use-branch-settings-context": { useBranchSettingsContext: () => ({ settings: null }) }, "../../CouponsBlock": { CouponsBlock: Empty }, "../../StorefrontDefenseBlock": partialBlock("components/settings/StorefrontDefenseBlock.tsx", { StorefrontDefenseBlock: Empty }), ...(realHours ? {} : { "../../StorefrontHoursBlock": partialBlock("components/settings/StorefrontHoursBlock.tsx", { StorefrontHoursBlock: Empty, StorefrontPauseBlock: Empty }) }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: branching ? 10000 : 0 }, mutations: { retry: false, gcTime: 0 } } });
  const app = await mount(StorefrontPanel, { token: "cookie", canManage: true }, (child) => React.createElement(QueryClientProvider, { client }, strict ? React.createElement(React.StrictMode, null, child) : child));
  await waitFor(() => app.element.querySelector('.sfx-shell'));
  const slugShown = () => app.element.querySelector('.sfx-link__url strong')?.textContent;
  return { ...app, calls, hoursCalls, signals, toasts, client, campaignWrites, async changePermissions(permissions) { auth.user = { ...auth.user, permissions }; await app.render({ token:'cookie',canManage:true }); }, async changeBranch(branchId) { auth.user = { ...auth.user, branchId }; auth.authorizationIdentity += 1; await app.render({ token: 'cookie', canManage: true }); await waitFor(() => slugShown() === savedByBranch.get(branchId).slug); }, async unmount() { await app.unmount(); client.clear(); } };
}
const field = (element, key) => [...element.querySelectorAll('.sfv__field')].find((node) => node.querySelector('label')?.textContent === `storefrontV5.fields.${key}`)?.querySelector('input');
/** O interruptor unico da aba (SwitchRow): o gancho estavel e o `data-field` da linha. */
const accountSwitch = (element, key) => element.querySelector(`[data-field="${key}"] input[role="switch"]`);
/** Abre um painel pelo caminho do dono: area no trilho, cartao no quadro, aba. */
// Os dois paineis do Inicio nao sao cartoes: o QR do heroi abre "Situacao da
// loja" e a seta do cartao "Pronta para vender" abre a lista dos 8 essenciais.
const HOME_OPENERS = { situacao: '.sfx-hero__qr', pronta: '[data-tile="ready"] .sfx-tile__h button' };
async function openPanel(app, panelId, tab) {
  const area = STOREFRONT_PANELS[panelId].area;
  const nav = [...app.element.querySelectorAll('.sfx-navi')].find((node) => node.textContent.includes(`storefrontV5.areas.${area}.label`));
  await click(nav);
  const opener = HOME_OPENERS[panelId] ?? `[data-card="${panelId}"] .sfx-card__open`;
  await waitFor(() => app.element.querySelector(opener), `abre ${panelId}`);
  await click(app.element.querySelector(opener));
  await waitFor(() => app.element.querySelector('.sfx-drawer')?.dataset.panel === panelId);
  if (tab) { await click(app.element.querySelector(`#sfx-tab-${panelId}-${tab}`)); await waitFor(() => app.element.querySelector('.sfx-drawer').dataset.tab === tab); }
}
const host = (app, panelId) => app.element.querySelector(`[data-panel-host="${panelId}"]`);

test("campaign drafts reach the global phone preview without rewriting published cache and disappear on discard or identity replacement", async () => {
  const app = await panel({ realCampaigns: true });
  const add = () => [...(host(app, 'banners')?.querySelectorAll('button') ?? [])].find(e => e.textContent === 'storefrontV5.admin.add');
  const title = () => [...host(app, 'banners').querySelectorAll('label')].find(e => e.querySelector('span')?.textContent === 'storefrontV5.admin.title')?.querySelector('input');
  // A previa nova (SPEC §7) desenha o banner da Inicio do celular; o rascunho
  // aberto entra por cima do que a loja publicou, com o selo "Rascunho".
  const phoneBanner = () => app.element.querySelector('.sfv-preview .sfs-banner b')?.textContent ?? null;
  try {
    await openPanel(app, 'banners');
    await waitFor(() => add() && !add().disabled);
    await waitFor(() => app.element.querySelector('.sfv-preview[data-pv-screen]'), 'a previa abriu');
    await click(add()); await input(title(), 'Campanha só em rascunho');
    await waitFor(() => phoneBanner() === 'Campanha só em rascunho', 'o rascunho chega ao celular');
    assert.ok(app.element.querySelector('.sfv-preview .sfs-draft').textContent.includes('storefrontV5.preview.draft'));
    assert.deepEqual(app.client.getQueryData(['storefront-v5-published', 'demo']).banners, []);
    assert.equal(app.campaignWrites.length, 0);
    // "Descartar" no rodape da gaveta volta o editor ao que estava salvo (um
    // banner novo = vazio): o texto do rascunho sai do celular na hora.
    await click([...app.element.querySelectorAll('.sfx-foot button')].find(e => e.textContent === 'storefrontV5.shell.footer.discard'));
    await waitFor(() => phoneBanner() !== 'Campanha só em rascunho', 'o descarte tira o rascunho do celular');
    // Voltar a lista (o "cancelar" do editor hospedado): o banner sem salvar some.
    await click(app.element.querySelector('.sfx-drawer__back'));
    await waitFor(() => phoneBanner() === null, 'fora do editor, nada de rascunho no celular');
    await click(add()); await input(title(), 'Filial anterior');
    await waitFor(() => phoneBanner() === 'Filial anterior');
    await app.changeBranch('branch-2');
    await waitFor(() => app.element.querySelector('.sfv-preview'));
    assert.equal(app.element.querySelector('.sfv-preview').textContent.includes('Filial anterior'), false);
    assert.equal(app.campaignWrites.length, 0);
  } finally { await app.unmount(); }
});
test("real panel discards a campaign draft when branch identity changes instead of admitting it in another branch", async()=>{
  const app=await panel({branching:true,realCampaigns:true});
  const add=()=>[...(host(app,'banners')?.querySelectorAll('button')??[])].find(e=>e.textContent==='storefrontV5.admin.add');
  const title=()=>[...host(app,'banners').querySelectorAll('label')].find(e=>e.querySelector('span')?.textContent==='storefrontV5.admin.title')?.querySelector('input');
  try{
    await openPanel(app,'banners');
    await waitFor(()=>add()&&!add().disabled);await click(add());await input(title(),'Rascunho da filial A');
    await app.changeBranch('branch-2');assert.equal(host(app,'banners')?.querySelector('form') ?? null,null);assert.equal(app.campaignWrites.length,0);
    await waitFor(()=>add()&&!add().disabled);await click(add());assert.equal(title().value,'');await input(title(),'Novo na filial B');
    await act(async()=>host(app,'banners').querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
    await waitFor(()=>app.campaignWrites.length===1);assert.equal(app.campaignWrites[0].branch,'branch-2');assert.equal(app.campaignWrites[0].body.title,'Novo na filial B');
  }finally{await app.unmount();}
});
test("same-branch permission fingerprint fences campaign drafts even without a session or identity counter advance", async()=>{
  const app=await panel({realCampaigns:true});
  try {
    await openPanel(app,'banners');
    const add=()=>[...(host(app,'banners')?.querySelectorAll('button')??[])].find(e=>e.textContent==='storefrontV5.admin.add');
    await waitFor(()=>add()&&!add().disabled);
    await click(add());const title=[...host(app,'banners').querySelectorAll('label')].find(e=>e.querySelector('span')?.textContent==='storefrontV5.admin.title')?.querySelector('input');await input(title,'Permissão anterior');
    await app.changePermissions(['branch.manage','customer.manage']);await flush();assert.equal(host(app,'banners')?.querySelector('form') ?? null,null);assert.equal(app.campaignWrites.length,0);
  }finally{await app.unmount();}
});
async function blur(element) { await act(async () => element.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }))); await flush(); }

test("the rail, the board and the drawer reach every panel without writing config", async () => {
  const app = await panel();
  try {
    // Inicio e a area de partida; as cinco areas de ajuste, o Avancado e o
    // indice estao no trilho.
    assert.equal(app.element.querySelector('.sfx-navi.is-on').textContent.includes('storefrontV5.areas.inicio.label'), true);
    assert.equal(app.element.querySelectorAll('.sfx-navi').length, 8);
    for (const [panelId, def] of Object.entries(STOREFRONT_PANELS)) {
      await openPanel(app, panelId);
      const drawer = app.element.querySelector('.sfx-drawer');
      assert.equal(drawer.getAttribute('role'), 'dialog');
      assert.equal(drawer.hidden, false);
      assert.ok(drawer.querySelector('#sfx-panel-title').textContent.includes(`storefrontV5.panels.${panelId}.`), panelId);
      const tabs = [...drawer.querySelectorAll('[role="tab"]')].map((node) => node.id.replace(`sfx-tab-${panelId}-`, ''));
      // Os paineis provisorios podem ESTREITAR as abas (o que ainda nao existe
      // nao aparece), nunca inventar uma fora do registro.
      for (const tab of tabs) assert.ok(def.tabs.includes(tab), `${panelId}:${tab}`);
      for (const tab of tabs) { await click(drawer.querySelector(`#sfx-tab-${panelId}-${tab}`)); assert.equal(drawer.dataset.tab, tab); assert.equal(drawer.querySelector(`#sfx-tabpanel-${panelId}-${tab}`)?.hidden ?? false, false); }
      await click(drawer.querySelector('.sfx-drawer__close'));
      assert.equal(drawer.hasAttribute('inert'), true);
      assert.equal(drawer.getAttribute('aria-hidden'), 'true');
      await act(() => new Promise(resolve => setTimeout(resolve, 175)));
      assert.equal(app.element.querySelector('.sfx-drawer').hidden, true);
    }
    assert.equal(app.calls.length, 0, 'navigating never writes');
  } finally { await app.unmount(); }
});
test("Escape closes the drawer and the index opens with the slash key and lands on panel and tab", async () => {
  const app = await panel();
  try {
    // Um painel da casca (o Inicio): o Esc e o indice nao dependem de bloco
    // nenhum das areas.
    await openPanel(app, 'pronta');
    await act(async () => app.element.querySelector('.sfx-drawer').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await flush();
    assert.equal(app.element.querySelector('.sfx-drawer').hasAttribute('inert'), true);
    assert.equal(app.element.querySelector('.sfx-drawer').getAttribute('aria-hidden'), 'true');
    await act(() => new Promise(resolve => setTimeout(resolve, 175)));
    assert.equal(app.element.querySelector('.sfx-drawer').hidden, true);
    await act(async () => document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true })));
    await flush();
    assert.ok(app.element.querySelector('.sfx-index'), 'o indice abriu');
    // Os 88 ajustes do desenho, cada um com o valor atual; o avancado vem em italico.
    assert.ok(app.element.querySelector('.sfx-index__count').textContent.includes('storefrontV5.shell.index.count'));
    await input(app.element.querySelector('.sfx-index input[type="search"]'), 'storefrontV5.shell.index.items.consultasMapa');
    const item = [...app.element.querySelectorAll('.sfx-index__item')].find((node) => node.textContent.includes('storefrontV5.shell.index.items.consultasMapa'));
    assert.ok(item.classList.contains('is-advanced'), 'consultas de mapa e ajuste avancado');
    assert.ok(item.querySelector('mark'), 'a busca realca o trecho achado');
    assert.ok(item.textContent.includes('storefrontV5.shell.values.perHour'), 'o item mostra o valor atual');
    await click(item);
    const drawer = app.element.querySelector('.sfx-drawer');
    assert.equal(drawer.dataset.panel, 'protecao'); assert.equal(drawer.dataset.tab, 'mapa');
    assert.equal(app.element.querySelector('.sfx-index'), null);
    assert.equal(app.calls.length, 0);
  } finally { await app.unmount(); }
});
test("walking to another area with a campaign draft asks on the footer first: keeping preserves the draft, discarding never publishes", async () => {
  const app = await panel({ realCampaigns: true });
  try {
    await openPanel(app, 'banners');
    const add = () => [...host(app, 'banners').querySelectorAll('button')].find(e => e.textContent === 'storefrontV5.admin.add');
    await waitFor(() => add() && !add().disabled);
    await click(add());
    const title = [...host(app, 'banners').querySelectorAll('label')].find(e => e.querySelector('span')?.textContent === 'storefrontV5.admin.title')?.querySelector('input');
    await input(title, 'Campanha em edição');
    // SPEC §8: sair com rascunho composto pergunta NO RODAPE, nunca em modal,
    // e a gaveta continua no painel enquanto a pergunta esta aberta.
    const pedidos = () => [...app.element.querySelectorAll('.sfx-navi')].find((node) => node.textContent.includes('storefrontV5.areas.pedidos.label'));
    const footerButton = (key) => [...app.element.querySelectorAll('.sfx-foot--discard button')].find(e => e.textContent === key);
    await click(pedidos());
    await waitFor(() => app.element.querySelector('.sfx-foot--discard'), 'pergunta de descarte');
    assert.equal(app.element.querySelector('.sfx-drawer').dataset.panel, 'banners');
    await click(footerButton('storefrontV5.shell.footer.keepEditing'));
    assert.equal(app.element.querySelector('.sfx-foot--discard'), null);
    assert.equal(title.value, 'Campanha em edição');
    assert.equal(app.campaignWrites.length, 0);
    // Descartar de proposito: a area pedida abre e nada foi publicado.
    await click(pedidos());
    await waitFor(() => app.element.querySelector('.sfx-foot--discard'));
    await click(footerButton('storefrontV5.shell.footer.discardConfirm'));
    await waitFor(() => app.element.querySelector('.sfx-navi.is-on')?.textContent.includes('storefrontV5.areas.pedidos.label'), 'a area pedida abriu');
    assert.equal(app.campaignWrites.length, 0);
  } finally { await app.unmount(); }
});
// O SMS saiu da loja e da aba (decisao do dono de 02/10/2026, D-R3-1): a conta
// entra por telefone e senha, e o painel da conta nao aponta mais para um
// limite de codigos que nunca teve provedor.
test("account access stays unavailable after configuration alone and no longer points to an SMS panel", async () => {
  const app = await panel();
  try {
    await openPanel(app, 'contacliente');
    await click(accountSwitch(app.element, 'customerLoginEnabled'));
    await waitFor(() => app.calls.length === 1 && app.client.isMutating() === 0);
    assert.deepEqual(app.calls[0], { customerLoginEnabled: true });
    // Ligado no painel nao e "disponivel": a loja publicada nao abre a conta.
    const contaText = () => host(app, 'contacliente').textContent;
    assert.ok(contaText().includes('storefrontV5.panels.contacliente.status.unavailable'));
    assert.equal(contaText().includes('storefrontV5.panels.contacliente.status.available'), false);
    assert.equal(contaText().includes('storefrontV5.panels.contacliente.sms'), false);
    assert.equal(app.element.querySelector('[data-card="sms"]'), null);
  } finally { await app.unmount(); }
});

test("account requirement saves its own setting and keeps unavailable access visible instead of promising guest checkout", async () => {
  const app = await panel();
  try {
    await openPanel(app, 'contacliente');
    const sw = (key) => accountSwitch(app.element, key);
    const contaText = () => host(app, 'contacliente').textContent;
    assert.equal(sw('requireCustomerAccountBeforePayment').disabled, true);
    assert.equal(sw('customerSavedCardsEnabled').disabled, true);
    await click(sw('customerLoginEnabled'));
    await waitFor(() => app.calls.length === 1 && app.client.isMutating() === 0);
    assert.equal(sw('requireCustomerAccountBeforePayment').disabled, false);
    await click(sw('requireCustomerAccountBeforePayment'));
    await waitFor(() => app.calls.length === 2 && app.client.isMutating() === 0);
    assert.deepEqual(app.calls[1], { requireCustomerAccountBeforePayment: true });
    // A conta nunca desliga por baixo da exigencia.
    assert.equal(sw('customerLoginEnabled').disabled, true);
    // Exigida mas sem conta aberta na loja publicada: o painel diz, em vez de
    // prometer pedido como visitante (S6).
    assert.ok(contaText().includes('storefrontV5.panels.contacliente.status.requiredDown'));
    assert.ok(contaText().includes('storefrontV5.panels.contacliente.blocked.title'));
    assert.equal(contaText().includes('storefrontV5.panels.contacliente.status.unavailable'), false);
    // A exigencia caida e dita no trilho (S6), e nao so dentro do painel.
    assert.ok(app.element.querySelector('.sfx-store .sfx-status').textContent.includes('storefrontV5.shell.status.accountDown'));
    await click(sw('requireCustomerAccountBeforePayment'));
    await waitFor(() => app.calls.length === 3 && app.client.isMutating() === 0);
    assert.deepEqual(app.calls[2], { requireCustomerAccountBeforePayment: false });
    assert.equal(sw('customerLoginEnabled').disabled, false);
    await click(sw('customerSavedCardsEnabled'));
    await waitFor(() => app.calls.length === 4 && app.client.isMutating() === 0);
    assert.deepEqual(app.calls[3], { customerSavedCardsEnabled: true });
    assert.ok(contaText().includes('storefrontV5.panels.contacliente.status.unavailable'), 'configured is not an available account or provider');
  } finally { await app.unmount(); }
});
test("unpublishing or a failed lookup does not reuse cached feature availability", async () => {
  // O bloco de prontidao antigo saiu na Onda 2 (SPEC §6.4); a MESMA regra mora
  // nos sinais da casca nova (S3/S6) e no motor, que nunca repassa a leitura
  // do cache quando a consulta falhou.
  const { accountSignal, fulfillmentSignal } = loadComponent('components/settings/storefront/signals.ts', commonStubs);
  const available = { ...publicState, capabilities: { ...publicState.capabilities, customerLogin: true } };
  const data = { ...config(), customerLoginEnabled: true };
  assert.equal(accountSignal(data, available), 'available');
  assert.equal(accountSignal({ ...data, enabled: false }, available), 'unknown', 'despublicada: o cache nao vale');
  assert.equal(accountSignal(data, undefined), 'unknown', 'leitura que falhou');
  assert.equal(fulfillmentSignal('pickup', data, available), 'offered');
  assert.equal(fulfillmentSignal('pickup', { ...data, enabled: false }, available), 'unknown');
  assert.equal(fulfillmentSignal('pickup', data, undefined), 'unknown');
  // Pelo motor: depois de uma leitura boa, a consulta que falha some do
  // painel (status "nao conferido"), em vez de repetir o "disponivel" velho.
  let fail = false;
  const app = await panel({ configPatch: { customerLoginEnabled: true }, published: () => { if (fail) throw new Error('503'); return available; } });
  try {
    await openPanel(app, 'contacliente');
    const contaText = () => host(app, 'contacliente').textContent;
    await waitFor(() => contaText().includes('storefrontV5.panels.contacliente.status.available'));
    fail = true;
    await act(async () => { await app.client.refetchQueries({ queryKey: ['storefront-v5-published'] }); });
    await waitFor(() => contaText().includes('storefrontV5.panels.contacliente.status.unknown'), 'a falha nao reaproveita o cache');
  } finally { await app.unmount(); }
});
test("typing updates the phone draft; blur saves and failed saves stay visibly unsaved", async () => {
  const gate = deferred(); let fail = false; const app = await panel({ save: async () => { await gate.promise; if (fail) throw Error('400 rejected'); } });
  try {
    await openPanel(app, 'marca', 'nomes');
    await waitFor(() => app.element.querySelector('.sfv-phone__identity'));
    const text = field(app.element, 'tagline'); await input(text, 'Frase ao vivo');
    assert.ok(app.element.querySelector('.sfv-phone__identity').textContent.includes('Frase ao vivo')); assert.equal(app.calls.length, 0);
    assert.ok(app.element.querySelector('.sfx-savesum').textContent.includes('storefrontV5.shell.save.draft'));
    await blur(text); assert.equal(app.calls.length, 1); assert.deepEqual(app.calls[0], { tagline: 'Frase ao vivo' }); assert.ok(app.element.textContent.includes('storefrontV5.saving'));
    assert.ok(app.element.querySelector('.sfx-savesum').textContent.includes('storefrontV5.shell.save.saving'));
    await act(async () => gate.resolve()); await waitFor(() => app.element.textContent.includes('storefrontV5.saved'));
    // O resumo diz "Tudo salvo" com a hora — e nenhum aviso flutuante.
    assert.ok(app.element.querySelector('.sfx-savesum').textContent.includes('storefrontV5.shell.save.savedAt'));
    assert.equal(app.toasts.length, 0);
    fail = true; await input(text, 'Frase recusada'); await blur(text); await waitFor(() => app.element.querySelector('.sfv__error'));
    assert.ok(app.element.querySelector('.sfx-savesum').textContent.includes('storefrontV5.shell.save.error'));
    assert.ok(app.element.querySelector('.sfv-preview').textContent.includes('storefrontV5.preview.draft')); assert.ok(app.element.querySelector('.sfv-phone__identity').textContent.includes('Frase recusada'));
    assert.equal(field(app.element, 'networkName').disabled, true);
  } finally { await app.unmount(); }
});
test("a completed slow save never labels a newer field draft as saved", async () => {
  const gate = deferred(); const app = await panel({ save: async () => { await gate.promise; } });
  try {
    await openPanel(app, 'marca', 'nomes');
    await waitFor(() => app.element.querySelector('.sfv-preview'));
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
    await openPanel(app, 'jeito', 'capa');
    const toggle = field(app.element, 'showDistance'); await click(toggle); await click(toggle);
    assert.equal(app.calls.length, 1); await act(async () => gate.resolve()); await waitFor(() => app.client.isMutating() === 0);
    assert.deepEqual(app.calls, [{ showDistance: true }, { showDistance: false }]); assert.equal(toggle.checked, false);
  } finally { await app.unmount(); }
});

test("late saves stay in their origin branch and never acknowledge another branch draft", async () => {
  const gate = deferred(); const app = await panel({ save: async () => { await gate.promise; }, branching: true });
  try {
    await openPanel(app, 'marca', 'nomes');
    await input(field(app.element, 'tagline'), 'Frase da primeira'); await blur(field(app.element, 'tagline'));
    await app.changeBranch('branch-2'); await waitFor(() => field(app.element, 'branchLabel')?.value === 'Segunda filial');
    await input(field(app.element, 'tagline'), 'Frase da primeira');
    await act(async () => gate.resolve()); await waitFor(() => app.client.isMutating() === 0);
    assert.equal(app.client.getQueryData(['storefront-config', 'branch-2']).slug, 'branch-2');
    assert.equal(app.client.getQueryData(['storefront-config', 'branch-1']).slug, 'demo');
    assert.equal(field(app.element, 'branchLabel').value, 'Segunda filial'); assert.ok(field(app.element, 'tagline').closest('.sfv__field').textContent.includes('storefrontV5.dirty'));
    await waitFor(() => app.element.querySelector('.sfv-preview'));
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
    await openPanel(app, 'jeito', 'capa');
    await click(field(app.element, 'showDistance')); await click(field(app.element, 'showDistance')); assert.equal(app.calls.length, 1);
    await app.changeBranch('branch-2'); assert.equal(app.signals[0].aborted, true);
    await act(async () => gate.resolve()); await waitFor(() => app.client.isMutating() === 0);
    await waitFor(() => field(app.element, 'showDistance'));
    assert.equal(app.calls.length, 1, 'the old queued reversal must never send with the new branch cookie'); assert.equal(app.toasts.length, 0); assert.equal(field(app.element, 'showDistance').checked, false);
  } finally { await app.unmount(); }
});

test("real pause editor aborts on branch replacement and ignores a late completed response", async () => {
  const gate = deferred(); const app = await panel({ branching: true, realHours: true, hoursSave: async () => { await gate.promise; } });
  try {
    await openPanel(app, 'horarios', 'pausa');
    // R2 Onda 1 (B): os atalhos de pausa sao os cartoes `[data-pause-actions]`
    // da aba Pausa, e "sem pausa" e a frase propria da aba (nao mais a da
    // grade "acima", que deixou de existir na casa nova).
    await waitFor(() => app.element.querySelector('[data-pause-actions] button')); await click(app.element.querySelector('[data-pause-actions] button')); assert.equal(app.hoursCalls.length, 1);
    await app.changeBranch('branch-2'); assert.equal(app.hoursCalls[0].signal.aborted, true);
    await act(async () => gate.resolve()); await waitFor(() => app.client.isMutating() === 0);
    await waitFor(() => app.element.textContent.includes('storefrontV5.ops.horarios.notPaused'));
    assert.equal(app.client.getQueryData(['storefront-opening-hours', 'branch-2']).pause, null); assert.equal(app.toasts.length, 0); assert.ok(app.element.textContent.includes('storefrontV5.ops.horarios.notPaused'));
  } finally { await app.unmount(); }
});

test("hours write cancellation survives StrictMode effect replay", async () => {
  const app = await panel({ realHours: true, strict: true });
  try {
    await openPanel(app, 'horarios', 'pausa');
    await waitFor(() => app.element.querySelector('[data-pause-actions] button')); await click(app.element.querySelector('[data-pause-actions] button')); await waitFor(() => app.client.isMutating() === 0);
    // Sem aviso flutuante (SPEC §6.2, R2 Onda 1): a pausa aplicada aparece NO
    // quadro da pausa ("Volta as HH:MM"), e nenhum toast e disparado.
    assert.equal(app.hoursCalls.length, 1); assert.equal(app.hoursCalls[0].signal.aborted, false); assert.equal(app.toasts.length, 0);
    await waitFor(() => app.element.textContent.includes('storefrontV5.ops.horarios.backAt'));
  } finally { await app.unmount(); }
});

test("free delivery left empty is never activated by focus/blur", async () => {
  const calls = []; const { StorefrontScheduleBlock } = loadComponent('components/settings/StorefrontScheduleBlock.tsx', { ...commonStubs, '../../lib/api': { api: { storefront: { setFreeDelivery: async (...args) => { calls.push(args); } } } } });
  const app = await mount(StorefrontScheduleBlock, { data: config(), disabled: false, states: {}, onDraft() {}, onCommit: async () => true, token: 'cookie', onFreeDeliverySaved() {} });
  // R2 Onda 1 (B): o frete gratis e objeto composto (cria um cupom) e salva
  // pelo BOTAO "Salvar frete gratis", nunca no blur — nem com valor digitado.
  const save = () => [...app.element.querySelectorAll('button')].find((node) => node.textContent === 'storefrontV5.ops.tempos.freeSave');
  try { const amount = app.element.querySelector('#sfv-free-delivery'); assert.equal(amount.value, ''); await blur(amount); assert.equal(calls.length, 0); assert.equal(save().disabled, true); await input(amount, '0'); await blur(amount); assert.equal(calls.length, 0, 'blur nunca grava'); await click(save()); await waitFor(() => calls.length === 1); assert.equal(calls[0][1], 0); } finally { await app.unmount(); }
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
    // Os tres paineis de pagamento ficam montados depois de abertos.
    await openPanel(app, 'pix'); await openPanel(app, 'cartao'); await openPanel(app, 'entrega');
    const state = (method) => app.element.querySelector(`[data-payment-method="${method}"] .sfp__pub`)?.dataset.state;
    await waitFor(() => state('onlineCard') === 'active');
    assert.deepEqual(
      ['onlinePix', 'onlineCard', 'voucher', 'cashOnDelivery', 'cardOnDelivery', 'pixOnDelivery'].map(state),
      ['pending', 'active', 'pending', 'active', 'off', 'active'],
    );
    // So o pendente explica o que falta; ativo e desligado nao precisam de frase.
    assert.equal(app.element.querySelectorAll('.sfp__pub-why').length, 2);
    assert.ok(app.element.querySelector('[data-payment-method="onlinePix"] .sfp__pub-why').textContent.includes('settings.storefront.payment.pending.onlinePix'));
    // E o trilho conta as duas formas presas como problema de Pagamentos.
    const payments = [...app.element.querySelectorAll('.sfx-navi')].find((node) => node.textContent.includes('storefrontV5.areas.pagamentos.label'));
    assert.equal(payments.querySelector('.sfx-count [aria-hidden="true"]').textContent, '2');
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
    await openPanel(app, 'entrega');
    const state = (method) => app.element.querySelector(`[data-payment-method="${method}"] .sfp__pub`)?.dataset.state;
    await waitFor(() => state('voucher') === 'off' && state('cashOnDelivery') === 'active');
    const toggle = app.element.querySelector('[data-field="acceptsVoucher"] input[role="switch"]');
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

test("turning the store, pickup or delivery off asks on the card first, with the focus on keeping it", async () => {
  const app = await panel();
  try {
    await openPanel(app, 'recebe');
    const pickup = app.element.querySelector('[data-field="acceptsPickup"] input[role="switch"]');
    await click(pickup);
    assert.equal(app.calls.length, 0, 'desligar nao grava antes da resposta');
    const confirm = app.element.querySelector('[data-field="acceptsPickup"] .sfx-confirm');
    assert.ok(confirm.textContent.includes('storefrontV5.shell.confirm.pickupOff'));
    await waitFor(() => document.activeElement?.textContent === 'storefrontV5.shell.confirm.keep');
    await click(document.activeElement);
    assert.equal(app.element.querySelector('[data-field="acceptsPickup"] .sfx-confirm'), null);
    assert.equal(app.calls.length, 0);
    await click(pickup);
    await click([...app.element.querySelectorAll('[data-field="acceptsPickup"] .sfx-confirm button')].find((node) => node.textContent === 'storefrontV5.shell.confirm.turnOff'));
    await waitFor(() => app.calls.length === 1);
    assert.deepEqual(app.calls[0], { acceptsPickup: false });
    // Ligar nao pergunta.
    await waitFor(() => app.client.isMutating() === 0);
    await click(app.element.querySelector('[data-field="acceptsPickup"] input[role="switch"]'));
    await waitFor(() => app.calls.length === 2);
    assert.deepEqual(app.calls[1], { acceptsPickup: true });
  } finally { await app.unmount(); }
});

// ── O Inicio (R2, Onda 1): heroi, pausa, aviso do dia, jornada e o celular ──
test("the Home hero takes the store offline only after asking on the hero, with the focus on keeping it", async () => {
  const app = await panel();
  try {
    const toggle = () => app.element.querySelector('.sfx-hero [data-field="enabled"] input[role="switch"]');
    await waitFor(() => toggle(), 'o heroi do Inicio');
    assert.equal(toggle().checked, true);
    await click(toggle());
    assert.equal(app.calls.length, 0, 'desligar nao grava antes da resposta');
    assert.ok(app.element.querySelector('.sfx-airconfirm').textContent.includes('storefrontV5.home.confirm.question'));
    await waitFor(() => document.activeElement?.textContent === 'storefrontV5.home.confirm.keep');
    await click(document.activeElement);
    assert.equal(app.element.querySelector('.sfx-airconfirm'), null);
    assert.equal(app.calls.length, 0);
    await click(toggle());
    await click([...app.element.querySelectorAll('.sfx-airconfirm button')].find((node) => node.textContent === 'storefrontV5.home.confirm.turnOff'));
    await waitFor(() => app.calls.length === 1);
    assert.deepEqual(app.calls[0], { enabled: false });
    // Fora do ar o Inicio vira a jornada dos 8 essenciais, com o proximo passo.
    await waitFor(() => app.element.querySelector('.sfx-journey'), 'a jornada');
    assert.equal(app.element.querySelectorAll('.sfx-jrow').length, 8);
    assert.equal(app.element.querySelectorAll('.sfx-jrow.is-next').length, 1);
    assert.ok(app.element.querySelector('.sfx-jhero').textContent.includes('storefrontV5.journey.title.off'));
    assert.equal(app.toasts.length, 0, 'nenhum aviso flutuante');
  } finally { await app.unmount(); }
});

test("pausing from the Home uses the same pause command as the hours panel and never writes the config", async () => {
  const app = await panel();
  try {
    const presets = () => [...app.element.querySelectorAll('.sfx-pausebtn')];
    await waitFor(() => presets().length === 4 && !presets()[0].disabled, 'os quatro atalhos de pausa');
    await click(presets()[0]);
    await waitFor(() => app.hoursCalls.length === 1);
    assert.deepEqual(app.hoursCalls.map((call) => call.minutes), [15]);
    assert.equal(app.calls.length, 0, 'pausar nao grava a configuracao');
    assert.equal(app.toasts.length, 0, 'nenhum aviso flutuante');
  } finally { await app.unmount(); }
});

test("the notice of the day drafts while typing and saves once on blur, with its state beside the label", async () => {
  const app = await panel();
  try {
    const notice = () => app.element.querySelector('.sfx-strip__input');
    await waitFor(() => notice() && !notice().disabled, 'o aviso do dia');
    await input(notice(), 'Hoje tem moqueca');
    assert.equal(app.calls.length, 0, 'digitar nao grava');
    assert.ok(app.element.querySelector('.sfx-strip .sfx-st--dirty'), 'o estado mora no proprio campo');
    await blur(notice());
    await waitFor(() => app.calls.length === 1);
    assert.deepEqual(app.calls[0], { notice: 'Hoje tem moqueca' });
    await blur(notice());
    assert.equal(app.calls.length, 1, 'sair de novo sem mudar nao grava');
  } finally { await app.unmount(); }
});

test("on the phone the Home has the six areas, each area lists its cards with the current value, and a card opens the panel", async () => {
  const original = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query === '(max-width: 767px)', media: query, addEventListener() {}, removeEventListener() {} });
  const app = await panel();
  try {
    await waitFor(() => app.element.querySelector('.sfx-mhome'), 'o Inicio do celular');
    assert.equal(app.element.querySelector('.sfx-nav'), null, 'no celular o trilho vira o Inicio do telefone');
    assert.equal(app.element.querySelectorAll('.sfx-mtile').length, 6);
    assert.ok(app.element.querySelector('.sfx-mhome [data-field="enabled"] input[role="switch"]'));
    assert.ok(app.element.querySelector('.sfx-mhome [data-sfx-action="index"]'), 'a busca de Todas as configuracoes');
    await click(app.element.querySelector('.sfx-mtile[data-area="avancado"]'));
    await waitFor(() => app.element.querySelector('.sfx-marea'));
    const cards = [...app.element.querySelectorAll('.sfx-mcard')];
    assert.deepEqual(cards.map((card) => card.dataset.panel), ['endereco', 'protecao', 'diagnostico', 'agendados']);
    // Agendado indisponivel na loja (D-R3-2): o cartao diz isso mesmo com a
    // coluna ligada, que e o padrao do cadastro.
    assert.ok(cards[3].textContent.includes('storefrontV5.shell.values.scheduleOff'));
    assert.ok(cards[0].textContent.includes('storefrontV5.shell.values.link'), 'o cartao diz o valor atual');
    await click(cards[2]);
    await waitFor(() => app.element.querySelector('.sfx-drawer')?.dataset.panel === 'diagnostico');
    await click(app.element.querySelector('.sfx-drawer__close'));
    await waitFor(() => app.element.querySelector('.sfx-drawer').hidden);
    // Voltar leva ao Inicio do telefone.
    await click(app.element.querySelector('.sfx-mahead button'));
    await waitFor(() => app.element.querySelector('.sfx-mhome'));
    assert.equal(app.calls.length, 0, 'andar nao grava');
  } finally { await app.unmount(); window.matchMedia = original; }
});
