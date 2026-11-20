import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as apiModule from "./api.ts";
import { createCheckoutDraft } from "./state/checkout-draft.ts";
import type { Quote } from "./api.ts";
import { act, click, input, loadComponent, mount, waitFor } from "../../web/src/lib/test-support/component-harness.mjs";

/**
 * O CUPOM ESCOLHIDO NA TELA, ESTADO POR ESTADO (02/10/2026).
 *
 * Em 01/10 o cliente novo da loja que exige conta escolhia o boas-vindas, via o
 * desconto na sacola, trocava a modalidade ou se cadastrava no checkout e
 * pagava o preco cheio sem uma palavra; a conta que ja tinha pedido via
 * "aplicado" ate o envio recusar com uma frase generica. Estes testes montam o
 * checkout e o chip da sacola de verdade (React + JSDOM) em cada estado do
 * cupom escolhido — conferindo, recusado com motivo, recusado no envio,
 * cotacao envelhecida e aplicado — e provam o que a pessoa ve e o que a tela
 * deixa (ou nao deixa) sair pela rede. O percurso inteiro, com cadastro e
 * login, mora em `scripts/check-menu-coupon-journey.mjs`.
 */

const noop = () => {};
window.matchMedia = (media: string) => ({ media, matches: false, onchange: null,
  addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: () => true });
HTMLElement.prototype.scrollIntoView = noop;
const { CheckoutScreen } = loadComponent(fileURLToPath(new URL("./screens/CheckoutScreen.tsx", import.meta.url)), {
  "../api": apiModule, "../api.ts": apiModule,
  "../state/lazy-screens": { CardPaymentForm: () => null, prefetchCardForm: noop },
});
const { CouponChip } = loadComponent(fileURLToPath(new URL("./components/CouponChip.tsx", import.meta.url)));

const CODE = "BEMVINDO10";
function quoteWith(coupon: Quote["coupon"]): Quote {
  const discountCents = coupon?.applied ? coupon.discountCents : 0;
  return {
    address: { street: "", district: "", city: "", state: "", postalCode: "" },
    coordinate: null,
    precision: { source: "CEP_CENTROID", meters: 0, preciseEnough: false },
    delivery: { withinRange: true, feeCents: 0, distanceMeters: 0, etaMinutes: null },
    coupon,
    totals: { subtotalCents: 1000, feeCents: 0, discountCents, totalCents: 1000 - discountCents },
    quoteToken: coupon?.applied ? "token-com-cupom" : "token-sem-cupom",
  } as Quote;
}
const applied = quoteWith({ applied: true, code: CODE, discountCents: 300,
  rule: { type: "PERCENT", percentOff: 30, amountOffCents: null, minSubtotalCents: 0 } });
const refusedForAccount = quoteWith({ applied: false, code: null, discountCents: 0, rule: null, reason: "FIRST_ORDER_ONLY" });
const withoutCoupon = quoteWith(null);

const base = {
  store: { name: "Filial Teste", branchLabel: "Centro", currency: "BRL", locale: "pt-BR", timezone: "America/Sao_Paulo",
    variants: { checkout: "STEPS" }, capabilities: { coupon: true }, minOrderCents: 0, maxOrderCents: 100000, maxItems: 100,
    fulfillment: { pickup: true, delivery: false }, prepMinutes: { min: 20, max: 40 }, addressLabel: "Rua da Loja, 12",
    onlinePayment: { pix: "offered", requiredAboveCents: 0, card: null },
    onDeliveryPayment: { cash: true, card: false, pix: false, voucher: false } },
  cart: { count: 1, subtotalCents: 1000, lines: [{ productId: "fixture", name: "Pedido", priceCents: 1000, quantity: 1, note: null }], stepQuantity: noop, remove: noop },
  availability: "open", fulfillment: "PICKUP", deliveryForm: null, deliveryQuote: null, couponCode: "",
  onFulfillmentChange: noop, onApplyCoupon: async () => false, onEditAddress: noop, onBack: noop, onEditLine: noop,
  onRemoveLine: noop, onForget: noop, customer: { name: "Cliente Teste", phone: "11987654321" }, rememberCustomer: false,
  onCustomerChange: noop, onRememberCustomer: noop, transactionState: "idle", onRecover: async () => {}, onSubmit: async () => {},
  // O passo de revisao (3/3), onde o cupom e o "Fazer pedido" moram no STEPS.
  checkoutStep: 2, onCheckoutStepChange: noop, draft: { ...createCheckoutDraft(), intent: "PIX_ONLINE" }, onDraftChange: noop,
};
const text = (root: Element, selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? null;

test("escolhido e sem veredito: nada de desconto, e o botao de pedir espera a cotacao que pergunta pelo cupom", async () => {
  const asked: string[] = [];
  const props = { ...base, couponCode: CODE, couponSelection: { kind: "pending", code: CODE }, couponChecking: true,
    onApplyCoupon: async (code: string) => { asked.push(code); return true; } };
  const screen = await mount(CheckoutScreen, props);
  try {
    assert.match(text(screen.element, ".shop-coupon-refusal.is-pending") ?? "", /BEMVINDO10.*Conferindo o cupom BEMVINDO10…/);
    assert.equal(screen.element.querySelector(".shop-coupon-chip"), null, "conferindo nunca vira chip de aplicado");
    assert.equal(screen.element.querySelector(".shop-co__row.is-discount"), null, "nenhum desconto antes do token");
    assert.equal(screen.element.querySelector('button[type="submit"]'), null, "nao ha como pedir com o cupom sem veredito");
    const wait = screen.element.querySelector(".shop-bar button") as HTMLButtonElement;
    assert.equal(wait.textContent, "Conferindo cupom…");
    assert.equal(wait.disabled, true);
    // Sem cotacao no ar (a rede caiu): a mesma barra confere de novo.
    await screen.render({ ...props, couponChecking: false });
    const retry = screen.element.querySelector(".shop-bar button") as HTMLButtonElement;
    assert.equal(retry.textContent, "Conferir cupom");
    await click(retry);
    assert.deepEqual(asked, [CODE]);
  } finally { await screen.unmount(); }
});

test("recusado para a conta: motivo ao lado do cupom, nunca 'aplicado', e Fazer pedido nao sai sem a pessoa tirar o cupom", async () => {
  const sent: unknown[] = [];
  let removals = 0;
  const props = { ...base, couponCode: CODE, deliveryQuote: refusedForAccount,
    couponSelection: { kind: "refused", code: CODE, reason: "FIRST_ORDER_ONLY" },
    onRemoveCoupon: async () => { removals += 1; return true; },
    onSubmit: async (form: unknown) => { sent.push(form); } };
  const screen = await mount(CheckoutScreen, props);
  try {
    const card = text(screen.element, ".shop-co__discount .shop-coupon-refusal") ?? "";
    assert.match(card, /BEMVINDO10/);
    assert.match(card, /Não aplicado/);
    // "esta conta OU este telefone": no envio, a conta por senha confere tambem o
    // telefone digitado (revisao da onda R0) — "sua conta" acusava a conta nova.
    assert.match(card, /Só no 1º pedido — esta conta ou este telefone já fez pedido aqui/);
    assert.equal(screen.element.querySelector(".shop-coupon-chip"), null);
    assert.equal(screen.element.querySelector(".shop-co__row.is-discount"), null, "o total da tela e o do token: sem desconto");
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(sent.length, 0, "o pedido nao sai pela rede antes da escolha da pessoa");
    const fix = screen.element.querySelector(".shop-coupon-refusal__fix") as HTMLButtonElement;
    // O total vem do Intl (espaco inseparavel entre "R$" e o valor).
    assert.equal(fix.textContent?.replace(/ /g, " "), "Remover cupom e fazer o pedido · R$ 10,00");
    await waitFor(() => document.activeElement === fix, "o foco vai para a saida");
    assert.match(text(screen.element, ".shop-coupon-refusal [role='alert']") ?? "", /Cupom BEMVINDO10 não aplicado\. Só no 1º pedido/);
    await click(fix);
    assert.equal(removals, 1);
    assert.equal(sent.length, 0, "espera o App confirmar que o cupom saiu");
    // O App tirou o cupom: a cotacao que recusou vale para o pedido sem ele.
    await screen.render({ ...props, couponCode: "", couponSelection: { kind: "none" } });
    await waitFor(() => sent.length === 1, "o pedido sai pelo total que o botao prometeu");
  } finally { await screen.unmount(); }
});

test("422 do envio com motivo: o pedido nao nasceu, a saida fica ao lado do cupom e o envio refeito vai sem ele", async () => {
  const sent: unknown[] = [];
  let removals = 0;
  const refusal = new apiModule.ShopError(422, "Cupom indisponivel", null, "validation", "PUBLIC_COUPON_UNAVAILABLE");
  refusal.couponReason = "PER_CUSTOMER_LIMIT";
  const props = { ...base, couponCode: CODE, deliveryQuote: applied,
    couponSelection: { kind: "applied", code: CODE },
    onRemoveCoupon: async () => { removals += 1; return true; },
    onSubmit: async (form: unknown) => { sent.push(form); if (sent.length === 1) throw refusal; } };
  const screen = await mount(CheckoutScreen, props);
  try {
    // Etapas v2: o cupom aplicado e uma linha de "Quer incluir algo?" (o chip mora na folha dela).
    assert.match(text(screen.element, ".shop-checkout-extras__row") ?? "", /BEMVINDO10/);
    assert.match(text(screen.element, ".shop-co__row.is-discount") ?? "", /R\$ 3,00/);
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(sent.length, 1);
    await waitFor(() => Boolean(screen.element.querySelector(".shop-coupon-refusal__fix")), "a saida aparece ao lado do cupom");
    assert.match(text(screen.element, ".shop-co__discount .shop-coupon-refusal") ?? "", /Você já usou este cupom o máximo de vezes/);
    assert.equal(screen.element.querySelector(".shop-coupon-chip"), null, "recusado no envio nao fica com cara de aplicado");
    assert.equal(screen.element.querySelector(".shop-co__row.is-discount"), null, "a conta da tela passa a ser a sem cupom");
    const fix = screen.element.querySelector(".shop-coupon-refusal__fix") as HTMLButtonElement;
    await waitFor(() => document.activeElement === fix, "o foco vai para a saida quando ela pode recebe-lo");
    await click(fix);
    assert.equal(removals, 1);
    // Ate a cotacao sem cupom chegar, nada sai: o token antigo carrega o cupom.
    await screen.render({ ...props, couponCode: "", couponSelection: { kind: "none" } });
    assert.equal(sent.length, 1, "o token que ainda carrega o cupom nunca e reenviado");
    await screen.render({ ...props, couponCode: "", couponSelection: { kind: "none" }, deliveryQuote: withoutCoupon });
    await waitFor(() => sent.length === 2, "o envio refeito sai com a cotacao sem cupom");
  } finally { await screen.unmount(); }
});

test("422 QUOTE_STALE: o cupom nao e tirado — a cotacao e refeita COM ele e a tela pede para conferir o total", async () => {
  const asked: string[] = [];
  const stale = new apiModule.ShopError(422, "Confira o cupom", null, "validation", "PUBLIC_COUPON_UNAVAILABLE");
  stale.couponReason = "QUOTE_STALE";
  const props = { ...base, couponCode: CODE, deliveryQuote: applied, couponSelection: { kind: "applied", code: CODE },
    onApplyCoupon: async (code: string) => { asked.push(code); return true; },
    onSubmit: async () => { throw stale; } };
  const screen = await mount(CheckoutScreen, props);
  try {
    await click(screen.element.querySelector('button[type="submit"]'));
    await waitFor(() => asked.length === 1, "o cupom e reperguntado");
    assert.deepEqual(asked, [CODE]);
    // m4 (revisao de UX da onda R0): conferido, a nota diz que conferiu — e nao
    // "conferimos" enquanto a reconferencia ainda estava no ar.
    assert.match(text(screen.element, ".shop-co__discount") ?? "", /Cupom conferido de novo\. Confira o total/);
    assert.equal(screen.element.querySelector(".shop-coupon-refusal__fix"), null, "envelhecido nao e recusado");
  } finally { await screen.unmount(); }
});

test("aplicado: chip com codigo e valor, e o pedido sai", async () => {
  const sent: unknown[] = [];
  const screen = await mount(CheckoutScreen, { ...base, couponCode: CODE, deliveryQuote: applied,
    couponSelection: { kind: "applied", code: CODE }, onSubmit: async (form: unknown) => { sent.push(form); } });
  try {
    assert.match(text(screen.element, ".shop-checkout-extras__row") ?? "", /BEMVINDO10.*−R\$ 3,00/);
    assert.equal(screen.element.querySelector(".shop-coupon-refusal"), null);
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(sent.length, 1);
  } finally { await screen.unmount(); }
});

test("sacola: o chip diz conferindo, recusado (com motivo) ou aplicado — e Remover passa pelo App", async () => {
  let removals = 0;
  const chip = { quote: null, initialCode: CODE, apply: async () => true, format: (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`,
    disabled: false, needsAddress: false, onRemove: async () => { removals += 1; return true; } };
  const screen = await mount(CouponChip, { ...chip, selection: { kind: "pending", code: CODE }, checking: true });
  try {
    assert.match(text(screen.element, ".shop-coupon-refusal.is-pending") ?? "", /Conferindo o cupom BEMVINDO10…/);
    assert.equal(screen.element.querySelector(".shop-coupon-refusal__retry"), null, "com cotacao no ar, nada de reconferir");
    await screen.render({ ...chip, selection: { kind: "pending", code: CODE }, checking: false, needsAddress: true });
    assert.match(text(screen.element, ".shop-coupon-refusal.is-pending") ?? "", /O desconto sai ao confirmar o endereço/);
    await screen.render({ ...chip, quote: refusedForAccount, selection: { kind: "refused", code: CODE, reason: "FIRST_ORDER_ONLY" } });
    assert.match(text(screen.element, ".shop-coupon-refusal") ?? "", /Não aplicado.*Só no 1º pedido/);
    assert.equal(screen.element.querySelector(".shop-coupon-chip"), null);
    await click(screen.element.querySelector(".shop-coupon-refusal__remove"));
    assert.equal(removals, 1);
    await screen.render({ ...chip, quote: applied, selection: { kind: "applied", code: CODE } });
    assert.match(text(screen.element, ".shop-coupon-chip") ?? "", /BEMVINDO10 aplicado.*Desconto de R\$ 3,00/);
    await screen.render({ ...chip, quote: null, selection: { kind: "none" } });
    assert.match(text(screen.element, ".shop-co__couponopen") ?? "", /Adicionar cupom/);
  } finally { await screen.unmount(); }
});

/*
 * REVISAO DE UX DA ONDA R0 (02/10/2026). O que a revisao mediu no navegador e
 * estes testes prendem no componente de verdade:
 *
 *   M1 — com a saida aberta, o rodape faz a MESMA coisa que ela (antes era um
 *        "Fazer pedido" que nao fazia nada), e a saida tem verbo · valor;
 *   M2 — recusado ou conferindo aparece tambem no passo "Pagar", onde o total
 *        mudou depois do login; aplicado continua so na revisao;
 *   M4 — o foco nunca cai no `body`: reconferir com sucesso leva ao "Fazer
 *        pedido" e diz; na sacola, a recusa leva ao "Remover" e a remocao e
 *        dita e leva ao "Adicionar cupom";
 *   m5 — um "Conferir cupom" so na revisao: o do rodape.
 */
test("M1: com a saida aberta, o rodape espelha a mesma acao, com o consentimento escrito no botao", async () => {
  const sent: unknown[] = [];
  let removals = 0;
  const props = { ...base, couponCode: CODE, deliveryQuote: refusedForAccount,
    couponSelection: { kind: "refused", code: CODE, reason: "FIRST_ORDER_ONLY" },
    onRemoveCoupon: async () => { removals += 1; return true; },
    onSubmit: async (form: unknown) => { sent.push(form); } };
  const screen = await mount(CheckoutScreen, props);
  try {
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(sent.length, 0);
    const fix = screen.element.querySelector(".shop-coupon-refusal__fix") as HTMLButtonElement;
    // A saida mora numa linha propria do cartao, fora da coluna do texto.
    assert.ok(fix.closest(".shop-coupon-refusal__actions"), "a saida tem a linha inteira do cartao");
    assert.equal(fix.closest(".shop-coupon-refusal__body"), null);
    assert.equal(fix.querySelector(".shop-price")?.textContent?.replace(/ /g, " "), "R$ 10,00");
    const footer = screen.element.querySelector(".shop-bar button") as HTMLButtonElement;
    assert.equal(footer.type, "button", "o rodape nao e mais um submit morto");
    assert.equal(text(footer, ".shop-checkout-cta-label"), "Fazer pedido sem o cupom");
    assert.ok(footer.textContent?.includes("10,00"), "o rodape mostra o total sem o cupom");
    assert.equal(screen.element.querySelector('button[type="submit"]'), null);
    await click(footer);
    assert.equal(removals, 1, "o rodape tira o cupom, como a saida");
    await screen.render({ ...props, couponCode: "", couponSelection: { kind: "none" } });
    await waitFor(() => sent.length === 1, "e o pedido sai pelo total que o rodape mostrou");
  } finally { await screen.unmount(); }
});

test("M2: recusado ou conferindo aparece no passo Pagar; aplicado so na revisao", async () => {
  const pay = { ...base, checkoutStep: 1, couponCode: CODE };
  const screen = await mount(CheckoutScreen, { ...pay, deliveryQuote: refusedForAccount,
    couponSelection: { kind: "refused", code: CODE, reason: "FIRST_ORDER_ONLY" } });
  try {
    const block = () => screen.element.querySelector(".shop-co__discount") as HTMLElement | null;
    assert.equal(block()?.hidden, false, "o motivo da troca de total esta na tela do passo Pagar");
    assert.match(text(screen.element, ".shop-co__discount .shop-coupon-refusal") ?? "", /Não aplicado.*Só no 1º pedido/);
    await screen.render({ ...pay, couponSelection: { kind: "pending", code: CODE }, couponChecking: false });
    assert.equal(block()?.hidden, false);
    // m5: fora da revisao o rodape e "Continuar" — o "Conferir cupom" fica no cartao.
    assert.ok(screen.element.querySelector(".shop-coupon-refusal__retry"));
    await screen.render({ ...pay, deliveryQuote: applied, couponSelection: { kind: "applied", code: CODE } });
    assert.ok(!block() || block()!.hidden === true, "aplicado continua so na revisao");
  } finally { await screen.unmount(); }
});

test("m5 + M4: na revisao ha um Conferir cupom so; conferido, a nota diz e o foco vai para Fazer pedido", async () => {
  let ready = false;
  const props = { ...base, couponCode: CODE, couponSelection: { kind: "pending", code: CODE }, couponChecking: false,
    onApplyCoupon: async () => { ready = true; return true; } };
  const screen = await mount(CheckoutScreen, props);
  try {
    assert.equal(screen.element.querySelector(".shop-coupon-refusal__retry"), null, "o cartao nao repete o botao do rodape");
    const retry = screen.element.querySelector(".shop-bar button") as HTMLButtonElement;
    assert.equal(retry.textContent, "Conferir cupom");
    await click(retry);
    assert.equal(ready, true);
    await screen.render({ ...props, deliveryQuote: applied, couponSelection: { kind: "applied", code: CODE } });
    assert.match(text(screen.element, ".shop-co__discount") ?? "", /Cupom BEMVINDO10 conferido: total/);
    const submit = screen.element.querySelector('button[type="submit"]') as HTMLButtonElement;
    await waitFor(() => document.activeElement === submit, "o foco vai para Fazer pedido, nao para o body");
  } finally { await screen.unmount(); }
});

test("M4 sacola: recusa leva o foco ao Remover; remover e dito e leva ao Adicionar cupom", async () => {
  let removals = 0;
  const chip = { quote: null, initialCode: CODE, format: (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`,
    disabled: false, needsAddress: false, onRemove: async () => { removals += 1; return true; } };
  // O App recota e devolve "nao aplicou"; a selecao vira recusada.
  const screen = await mount(CouponChip, { ...chip, selection: { kind: "none" }, apply: async () => false });
  try {
    await click(screen.element.querySelector(".shop-co__couponopen"));
    const form = screen.element.querySelector("form") as HTMLFormElement;
    (form.querySelector("input") as HTMLInputElement).value = CODE;
    await click(form.querySelector('button[type="submit"]'));
    await screen.render({ ...chip, apply: async () => false, quote: refusedForAccount,
      selection: { kind: "refused", code: CODE, reason: "FIRST_ORDER_ONLY" } });
    const remove = () => screen.element.querySelector(".shop-coupon-refusal__remove") as HTMLButtonElement | null;
    // A recotacao do App acontece DENTRO do `apply` (render aninhado): espera
    // em tempo real, e nao so em `flush`, ate o cartao reabilitar e focar.
    for (let i = 0; i < 50 && !(remove() && document.activeElement === remove()); i += 1) {
      await new Promise((done) => setTimeout(done, 10));
    }
    assert.ok(remove() && document.activeElement === remove(), "o foco vai para o Remover do cartao que nasceu");
    await click(remove());
    assert.equal(removals, 1);
    await screen.render({ ...chip, apply: async () => true, quote: null, selection: { kind: "none" } });
    assert.equal(text(screen.element, ".shop-sr[role='status']"), "Cupom removido.", "a remocao e dita");
    const add = screen.element.querySelector(".shop-co__couponopen") as HTMLButtonElement;
    await waitFor(() => document.activeElement === add, "o foco vai para Adicionar cupom");
  } finally { await screen.unmount(); }
});

test("M3 tela Cupons: conta que ja pediu nao le 'Válidos', e o codigo que a lista sabe que nao vale nao vira 'selecionado'", async () => {
  const chosen: string[] = [];
  const toasts: string[] = [];
  const welcome = { code: CODE, headline: "Presente de boas-vindas", description: null, type: "PERCENT", percentOff: 30,
    amountOffCents: null, minSubtotalCents: 0, appliesToPickup: true, appliesToDelivery: true, endsAt: null,
    isWelcome: true, firstOrderOnly: true, eligibility: "FIRST_ORDER_USED" };
  const shell = {
    store: { slug: "cantina", name: "Cantina da Esquina", branchLabel: null, currency: "BRL", locale: "pt-BR",
      timezone: "America/Sao_Paulo", capabilities: { coupon: true, couponsList: true } },
    account: { token: "conta-que-ja-pediu" }, couponCode: "", couponRefusal: null, quote: null, paymentOpen: false,
    table: null, cart: { count: 0 }, fulfillment: "PICKUP",
    setCouponCode: (code: string) => { chosen.push(code); }, toast: (_kind: string, message: string) => { toasts.push(message); },
    applyCoupon: async () => false, removeCoupon: async () => true, dismissCouponRefusal: noop, goTo: noop,
  };
  const { CouponsScreen } = loadComponent(fileURLToPath(new URL("./screens/CouponsScreen.tsx", import.meta.url)), {
    "../state/shop-shell": { useShopShell: () => shell },
    "../api-catalog": { apiCatalog: {
      coupons: async () => ({ coupons: [{ ...welcome, eligibility: undefined }] }),
      couponsForAccount: async () => ({ coupons: [welcome] }),
    } },
  });
  const screen = await mount(CouponsScreen, {});
  try {
    await waitFor(() => Boolean(screen.element.querySelector(".shop-coupons__spent")), "a lista da conta chega");
    const header = text(screen.element, ".shop-coupons__header") ?? "";
    assert.doesNotMatch(header, /Válidos/, "o cabecalho nao promete validade sobre uma lista indisponivel");
    assert.match(header, /Cantina da Esquina/);
    assert.match(screen.element.textContent ?? "", /Nenhum cupom disponível para sua conta agora\./);
    // m8: o cartao apagado nao repete "1º pedido" acima do motivo.
    assert.equal(screen.element.querySelector(".shop-coupons__spent .shop-coupons__conditions"), null);
    const field = screen.element.querySelector(".shop-coupons__entry input") as HTMLInputElement;
    await input(field, CODE);
    await click(screen.element.querySelector(".shop-coupons__entry button[type='submit']"));
    assert.deepEqual(chosen, [], "o codigo que a lista sabe que nao vale nao e escolhido");
    assert.deepEqual(toasts, [], "nenhum toast repetindo a linha de status");
    assert.match(screen.element.textContent ?? "", /Cupom BEMVINDO10 não aplicado\. Só no 1º pedido — esta conta ou este telefone já fez pedido aqui/);
    assert.equal(screen.element.querySelector(".shop-coupons__cart"), null, "nada de 'Conferir na sacola' para um cupom que nao vale");
  } finally { await screen.unmount(); }
});

/*
 * UX m10 (onda R3): a escolha do cupom vale 6 h. Vencida, a sacola diz UMA vez
 * que ela saiu, com "Aplicar de novo" — e nao some calada.
 */
test("m10 sacola: o cupom que saiu por prazo e dito uma vez, e Aplicar de novo o devolve pela cotacao", async () => {
  const { CHOSEN_COUPON_TTL_MS, writeChosenCoupon } = await import("./state/chosen-coupon.ts");
  const rows = new Map<string, string>();
  const storage = { getItem: (key: string) => rows.get(key) ?? null, setItem: (key: string, value: string) => { rows.set(key, value); }, removeItem: (key: string) => { rows.delete(key); } };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage });
  const applied: string[] = [];
  const shell = {
    store: { name: "Design", slug: "design", currency: "BRL", locale: "pt-BR", minOrderCents: 0, maxOrderCents: 100000, maxItems: 100, capabilities: { coupon: true } },
    categories: [], table: { selected: false }, fulfillment: "PICKUP", quote: withoutCoupon, couponCode: "", couponSelection: { kind: "none" },
    cart: { lines: [{ productId: "fixture", name: "Pedido", priceCents: 1000, quantity: 1, note: null }], count: 1, subtotalCents: 1000 },
    totals: { subtotalCents: 1000, discountCents: 0, feeCents: 0, totalCents: 1000 }, feeLabel: "Retirada", canOrder: true, paymentOpen: false,
    goTo: noop, inCart: () => 0, customer: { addresses: [] }, editLine: noop, removeLine: noop, supportsQuickAdd: () => false,
    applyCoupon: async (code: string) => { applied.push(code); return true; }, removeCoupon: async () => true,
  };
  const { CartScreen } = loadComponent(fileURLToPath(new URL("./screens/CartScreen.tsx", import.meta.url)), {
    "../state/shop-shell": { useShopShell: () => shell },
    "../state/catalog-footer": { useCatalogFooter: () => ({ footerRef: null, footerInFlow: false, footerHeight: 0 }) },
  });
  try {
    const chosenAt = Date.now() - CHOSEN_COUPON_TTL_MS - 60_000;
    writeChosenCoupon("design", CODE, storage, chosenAt);
    // O App, na volta da aba: a leitura veio vazia (venceu) e ele grava "".
    writeChosenCoupon("design", "", storage);
    const screen = await mount(CartScreen, { onStepQuantity: () => true });
    try {
      const notice = screen.element.querySelector("[data-coupon-state='expired']")!;
      assert.match(notice.textContent ?? "", /BEMVINDO10/);
      assert.match(notice.textContent ?? "", /Expirou/);
      assert.match(notice.textContent ?? "", /Ficou 6 h na sacola sem pedido/);
      assert.equal(rows.size, 0, "dito uma vez: o registro sai assim que o aviso nasce");
      await click(notice.querySelector(".shop-coupon-refusal__retry"));
      assert.deepEqual(applied, [CODE], "Aplicar de novo passa pela cotacao, como qualquer escolha");
      assert.equal(screen.element.querySelector("[data-coupon-state='expired']"), null);
      // O foco nao cai no body quando o aviso some (revisao de UX da R3, M1):
      // vai ao primeiro botao habilitado do cupom.
      await act(async () => { await new Promise((done) => requestAnimationFrame(() => done(null))); });
      assert.notEqual(document.activeElement, document.body);
      assert.ok(document.activeElement?.closest(".shop-cart__coupon"), "o foco foi ao cupom");
    } finally { await screen.unmount(); }
    const again = await mount(CartScreen, { onStepQuantity: () => true });
    try {
      assert.equal(again.element.querySelector("[data-coupon-state='expired']"), null, "a proxima visita a sacola nao repete o aviso");
    } finally { await again.unmount(); }
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    else delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  }
});
