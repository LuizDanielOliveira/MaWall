import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * O PRESENTE DE BOAS-VINDAS DIZ A REGRA QUE O SERVIDOR APLICA (SPEC §4).
 *
 * O dono testou o cupom em aparelhos sem conta e viu visitantes novos serem
 * recusados; a aba "Quem ganha" existe para que a proxima duvida seja
 * respondida pela tela. Este teste prende as duas pontas:
 *  - a regra escrita como dado em `welcome/welcome-rules.ts` (`WELCOME_RULE`)
 *    contra o CODIGO de `services/api/src/coupons/coupons.service.ts`, como
 *    mesclado em 1e567491 (R0: o IP so conta quando ja LEVOU um cupom de 1o
 *    pedido; conta na rede, telefone na filial, recusados nao contam);
 *  - os motivos de recusa contados por cupom (contrato c4) contra
 *    `coupon-rules.ts` e o tipo do cliente HTTP;
 *  - as frases que a loja mostra ao recusar, copiadas no catalogo, contra
 *    `apps/menu/src/strings-app.ts`.
 * Se o servidor mudar a regra e a tela nao, ou a loja mudar a frase e o
 * painel nao, este teste reprova antes de o dono ler uma explicacao falsa.
 */
const rules = loadComponent("components/settings/storefront/welcome/welcome-rules.ts");
const read = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const service = read("../../../../services/api/src/coupons/coupons.service.ts");
const couponRules = read("../../../../services/api/src/coupons/coupon-rules.ts");
const apiTypes = read("./api.ts");
const menuStrings = read("../../../menu/src/strings-app.ts");
const ptCatalog = read("../i18n/locales/parts/storefront-v5/clients.pt-BR.ts");
const enCatalog = read("../i18n/locales/parts/storefront-v5/clients.en-US.ts");

function body(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `nao achei ${signature}`);
  let depth = 0;
  let open = source.indexOf("{", source.indexOf(")", start));
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`corpo de ${signature} nao fecha`);
}

test("the rule written on screen is the rule coupons.service.ts applies", () => {
  const { WELCOME_RULE } = rules;
  // A janela da "mesma internet".
  const window = /const FIRST_ORDER_IP_WINDOW_MS = (\d+) \* 3_600_000;/.exec(service);
  assert.ok(window, "a janela do IP mudou de forma");
  assert.equal(Number(window[1]), WELCOME_RULE.ipWindowHours);
  // Pedidos que nunca aconteceram nao gastam o 1o pedido.
  const never = /const TICKETS_THAT_NEVER_HAPPENED = \[([\s\S]*?)\];/.exec(service);
  assert.ok(never);
  const statuses = [...never[1].matchAll(/PublicOrderTicketStatus\.(\w+)/g)].map((m) => m[1]);
  assert.deepEqual(statuses.sort(), [...WELCOME_RULE.ignoredTickets].sort());

  // Sem comentarios: o servidor explica a regra em prosa ("por isso sem
  // `branchId`"), e o que vale aqui e o codigo.
  const first = body(service, "private async isFirstOrder(").replace(/\/\/[^\n]*/g, "");
  // Conta: a rede inteira (sem branchId na contagem da conta).
  const byAccount = first.slice(first.indexOf("if (input.accountId)"), first.indexOf("if (byAccount > 0)"));
  assert.match(byAccount, /storeCustomerAccountId: input\.accountId/);
  assert.doesNotMatch(byAccount, /branchId/, "a conta passou a ser conferida so na filial");
  assert.equal(WELCOME_RULE.accountScope, "network");
  // Telefone: so nesta filial.
  const byPhone = first.slice(first.indexOf("if (input.customerPhone !== null)"), first.indexOf("if (byPhone > 0)"));
  assert.match(byPhone, /branchId: scope\.branchId/);
  assert.match(byPhone, /customerPhone: input\.customerPhone/);
  assert.equal(WELCOME_RULE.phoneScope, "branch");
  // O IP so entra SEM conta.
  assert.match(first, /if \(!input\.accountId && input\.sourceIpHash\) \{\s*if \(await this\.ipAlreadyTookFirstOrder\(scope, input\)\) return false;/);
  assert.equal(WELCOME_RULE.ipOnlyWithoutAccount, true);
  // E so quando o IP ja LEVOU um cupom de 1o pedido desta filial.
  const ip = body(service, "private async ipAlreadyTookFirstOrder(");
  assert.match(ip, /firstOrderOnly: true/);
  assert.match(ip, /couponId: \{ in: welcome\.map\(\(coupon\) => coupon\.id\) \}/);
  assert.match(ip, /status: \{ notIn: TICKETS_THAT_NEVER_HAPPENED \}/);
  assert.equal(WELCOME_RULE.ipCountsOnlyTakenFirstOrderCoupon, true);
});

test("every refusal reason counted per coupon (c4) has a reason in the server and a label on screen", () => {
  const server = /export const COUPON_REFUSAL = \{([\s\S]*?)\} as const;/.exec(couponRules);
  assert.ok(server);
  const serverReasons = [...server[1].matchAll(/^\s+(\w+): '\w+',/gm)].map((m) => m[1]);
  // Os que nunca chegam ao contador: codigo inexistente e regra malformada.
  const counted = serverReasons
    .filter((reason) => !["UNKNOWN", "MALFORMED", "NOTHING_TO_DISCOUNT"].includes(reason))
    .concat("QUOTE_STALE");
  assert.deepEqual([...rules.COUPON_REFUSAL_REASONS].sort(), counted.sort());
  const typed = /export type CouponRefusalReason =([\s\S]*?);/.exec(apiTypes);
  assert.ok(typed);
  assert.deepEqual(
    [...typed[1].matchAll(/"(\w+)"/g)].map((m) => m[1]).sort(),
    counted.sort(),
  );
  // Cada motivo cai em exatamente um grupo da aba "Por que nao ganhou".
  const grouped = Object.values(rules.REFUSAL_GROUPS).flat();
  assert.deepEqual([...grouped].sort(), counted.sort());
  for (const reason of counted) {
    assert.match(ptCatalog, new RegExp(`\\b${reason}: "`), `pt sem ${reason}`);
    assert.match(enCatalog, new RegExp(`\\b${reason}: "`), `en sem ${reason}`);
  }
  // A soma por grupo nao inventa nem perde recusa.
  const counts = rules.refusalGroupCounts({
    since: "2026-09-25T00:00:00Z",
    days: 7,
    total: 9,
    byReason: { NOT_FIRST_ORDER: 5, BELOW_MINIMUM: 2, GLOBAL_CAP: 1, EXPIRED: 1 },
  });
  assert.equal(counts.firstOrder, 5);
  assert.equal(counts.minimum, 2);
  assert.equal(counts.state, 2);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 9);
  assert.equal(rules.refusalGroupCounts(undefined), null);
});

test("the sentences the customer reads are copied from the store, word for word", () => {
  const coupon = /coupon: \{([^\n]*)\},/.exec(menuStrings);
  assert.ok(coupon, "a loja mudou a forma de ta.coupon");
  const generic = /generic: "([^"]+)"/.exec(coupon[1])[1];
  const firstOrder = /first: "([^"]+)"/.exec(coupon[1])[1];
  for (const catalog of [ptCatalog, enCatalog]) {
    assert.ok(catalog.includes(`generic:\n        "${generic}"`) || catalog.includes(`generic: "${generic}"`), "frase generica divergente");
    assert.ok(catalog.includes(`first: "${firstOrder}"`), "frase do 1o pedido divergente");
  }
});

const coupon = (patch = {}) => ({
  id: "c1",
  code: "BEMVINDO10",
  type: "PERCENT",
  percentOff: 30,
  amountOffCents: null,
  minSubtotalCents: 2000,
  isPublic: true,
  isWelcome: true,
  firstOrderOnly: true,
  headline: "30% OFF no primeiro pedido",
  description: null,
  active: true,
  startsAt: null,
  endsAt: "2026-10-31T23:59:00Z",
  maxRedemptionsPerPhone: 1,
  appliesToPickup: true,
  appliesToDelivery: true,
  status: "ACTIVE",
  usage: { redeemed: 37, cap: 200, remaining: 163 },
  ...patch,
});
const now = new Date("2026-10-02T15:00:00Z");
const base = {
  coupon: coupon(),
  platform: "on",
  acceptsPickup: true,
  acceptsDelivery: true,
  requireAccount: true,
  avgTicketCents30d: 4550,
  now,
};

test("the live check says what blocks the pop-up, and compares the minimum with the real average ticket", () => {
  const checks = rules.welcomeChecks(base);
  assert.deepEqual(checks.map((check) => check.id), ["platform", "state", "uses", "modes", "account", "minimum"]);
  assert.equal(rules.welcomeBlocked(checks), false);
  assert.deepEqual(checks.find((c) => c.id === "uses"), { id: "uses", tone: "ok", state: "left", left: 163, cap: 200, perPhone: 1 });
  assert.equal(checks.find((c) => c.id === "minimum").state, "below");
  const off = rules.welcomeChecks({ ...base, platform: "off" });
  assert.equal(rules.welcomeBlocked(off), true);
  const paused = rules.welcomeChecks({ ...base, coupon: coupon({ active: false }) });
  assert.equal(paused.find((c) => c.id === "state").state, "paused");
  const expired = rules.welcomeChecks({ ...base, coupon: coupon({ endsAt: "2026-10-01T00:00:00Z" }) });
  assert.equal(expired.find((c) => c.id === "state").state, "expired");
  const sold = rules.welcomeChecks({ ...base, coupon: coupon({ usage: { redeemed: 200, cap: 200, remaining: 0 } }) });
  assert.equal(sold.find((c) => c.id === "uses").state, "exhausted");
  const pickupOnly = rules.welcomeChecks({ ...base, coupon: coupon({ appliesToDelivery: false }), acceptsPickup: false });
  assert.equal(pickupOnly.find((c) => c.id === "modes").state, "none");
  assert.equal(rules.welcomeBlocked(pickupOnly), true);
  // Ticket medio (c3): acima, sem pedidos e API anterior sao tres coisas diferentes.
  assert.equal(rules.welcomeChecks({ ...base, avgTicketCents30d: 1500 }).find((c) => c.id === "minimum").state, "above");
  assert.equal(rules.welcomeChecks({ ...base, avgTicketCents30d: null }).find((c) => c.id === "minimum").state, "noOrders");
  assert.equal(rules.welcomeChecks({ ...base, avgTicketCents30d: undefined }).find((c) => c.id === "minimum").state, "unknown");
});

test("the reasons a new visitor may not win: the phone comes first, and the internet only exists with the real client IP", () => {
  const input = { coupon: coupon(), platform: "on", acceptsPickup: true, acceptsDelivery: true, requireAccount: true, accountsExist: true, clientIpTrusted: true, now };
  const trusted = rules.whyReasons(input);
  assert.deepEqual(trusted.map((reason) => reason.id), ["phone", "account", "internet", "minimum", "state", "platform", "mode"]);
  // Com "Exigir conta" a internet nao vale hoje.
  assert.equal(trusted.find((r) => r.id === "internet").applies, false);
  assert.equal(rules.whyReasons({ ...input, requireAccount: false }).find((r) => r.id === "internet").applies, true);
  // Sem o IP de verdade, a frase seria falsa: ela some.
  const untrusted = rules.whyReasons({ ...input, clientIpTrusted: false });
  assert.equal(untrusted.some((r) => r.id === "internet"), false);
  assert.equal(untrusted.length, 6);
  // O que vale AGORA acende.
  const paused = rules.whyReasons({ ...input, coupon: coupon({ active: false }), platform: "off" });
  assert.equal(paused.find((r) => r.id === "state").hit, true);
  assert.equal(paused.find((r) => r.id === "platform").hit, true);
  assert.equal(paused.find((r) => r.id === "phone").hit, false);
  // Sem minimo, o motivo do minimo nao vale.
  assert.equal(rules.whyReasons({ ...input, coupon: coupon({ minSubtotalCents: 0 }) }).find((r) => r.id === "minimum").applies, false);
});

test("the new-customer test has the account step only when the store requires an account", () => {
  assert.deepEqual([...rules.welcomeTestSteps(true)], ["popup", "sacola", "receber", "conta", "pagar", "enviar"]);
  assert.deepEqual([...rules.welcomeTestSteps(false)], ["popup", "sacola", "receber", "pagar", "enviar"]);
  assert.equal(rules.welcomeRuleToday(true), "account");
  assert.equal(rules.welcomeRuleToday(false), "guest");
  for (const step of rules.welcomeTestSteps(true)) assert.ok(rules.WELCOME_STEP_SCREEN[step]);
});

test("the welcome coupon of the day is the active one marked as gift; candidates are public first-order coupons", () => {
  const page = {
    data: [
      coupon({ id: "old", isWelcome: true, active: false }),
      coupon({ id: "live" }),
      coupon({ id: "promo", isWelcome: false, firstOrderOnly: false }),
      coupon({ id: "other", isWelcome: false }),
    ],
  };
  assert.equal(rules.welcomeCouponOf(page).id, "live");
  assert.deepEqual(rules.welcomeCandidates(page).map((item) => item.id), ["old", "live", "other"]);
  assert.equal(rules.welcomeCouponOf(undefined), null);
});
