import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Normaliza CRLF -> LF na LEITURA.
 *
 * Este contrato casa estrutura com regex, e varias delas ancoram em `\n`
 * literal (`/\n\s*\}\n\s*haptic\("success"\)/`). O repositorio guarda LF, mas
 * `core.autocrlf` entrega CRLF na arvore de trabalho em Windows — entao as
 * mesmas assercoes passavam no CI Linux e reprovavam na maquina de quem
 * escreve o codigo. Um contrato que so vale em um sistema operacional ensina a
 * ignorar contrato.
 */
const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

const shell = await read("../waiter/WaiterShell.tsx");
const waiterData = await read("../waiter/waiter-data.ts");
const tables = await read("../waiter/routes/WaiterTables.tsx");
const detail = await read("../waiter/routes/WaiterTableDetail.tsx");
const priorities = await read("../waiter/routes/WaiterOrders.tsx");
const order = await read("../waiter/routes/WaiterOrder.tsx");
const checkout = await read("../waiter/routes/WaiterCheckout.tsx");
const demo = await read("../waiter/waiter-demo-data.ts");
const realtimeRouter = await read("../realtime/realtime-query-router.ts");
const browserGate = await read(
  "../../../../scripts/check-web-browser-quality.mjs",
);
const browserEvidence = await read(
  "../../../../scripts/lib/web-browser-quality-evidence.mjs",
);
const ciWorkflow = await read("../../../../../.github/workflows/ci.yml");

function section(source, start, end) {
  const startIndex = source.search(start);
  assert.notEqual(startIndex, -1, `inicio de contrato ausente: ${start}`);
  const remainder = source.slice(startIndex);
  const endMatch = remainder.match(end);
  assert.ok(endMatch, `fim de contrato ausente: ${end}`);
  return remainder.slice(0, endMatch.index);
}

function occurrences(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

test("shell mobile expoe exatamente Mesas e Agora e usa o realtime real", () => {
  const bottomNavigation = section(
    shell,
    /<nav className="wt-bottomnav"/,
    /<\/nav>/,
  );
  const destinations = [
    ...bottomNavigation.matchAll(/<(?:NavLink|WaiterTab)\s+to="([^"]+)"/g),
  ].map((match) => match[1]);

  assert.deepEqual(
    destinations,
    ["/tables", "/orders"],
    "a navegacao inferior precisa ter somente Mesas e Agora",
  );
  assert.match(
    shell,
    /import\s*\{\s*useRealtime\s*\}\s*from\s*"\.\.\/realtime\/use-realtime"/,
    "o status do shell deve vir do RealtimeProvider",
  );
  assert.match(shell, /useRealtime\(\)/);
  assert.match(
    shell,
    /realtime\.(?:connected|status)/,
    "o estado visual de conexao precisa considerar o socket, nao apenas navigator.onLine",
  );
});

test("resolveWaiterTable declara e resolve pelo menos onze estados operacionais", () => {
  assert.match(
    waiterData,
    /export function resolveWaiterTable\s*\(/,
    "a decisao operacional deve permanecer centralizada",
  );
  const declaration = waiterData.match(
    /export const WAITER_TABLE_STATES\s*=\s*\[([\s\S]*?)\]\s*as const/,
  );
  assert.ok(declaration, "WAITER_TABLE_STATES deve ser uma tupla auditavel");

  const states = [...declaration[1].matchAll(/["']([a-z][a-z0-9-]*)["']/g)].map(
    (match) => match[1],
  );
  assert.ok(
    states.length >= 11 && states.length <= 12,
    `esperados 11 ou 12 estados operacionais, encontrados ${states.length}`,
  );
  assert.equal(
    new Set(states).size,
    states.length,
    "estados operacionais nao podem se repetir",
  );

  for (const state of states) {
    assert.ok(
      occurrences(
        waiterData,
        new RegExp(`["']${state.replaceAll("-", "\\-")}["']`, "g"),
      ) >= 2,
      `o estado ${state} esta declarado, mas nao e produzido pelo resolver`,
    );
  }

  for (const semantic of [
    /dirty/,
    /available|free/,
    /occupied|no-order/,
    /draft/,
    /production|prepar/,
    /ready/,
    /consum/,
    /payment/,
    /partial/,
    /paid/,
    /blocked/,
    /attention|service|call/,
  ]) {
    assert.ok(
      states.some((state) => semantic.test(state)),
      `estado semantico ausente: ${semantic}`,
    );
  }
});

test("ticket pronto vence fechamento e eventos financeiros atualizam a conta singular", () => {
  const readyRule = waiterData.indexOf("if (readyOrders.length > 0)");
  const paidRule = waiterData.indexOf('bill.status === "PAID"');
  assert.ok(readyRule >= 0 && paidRule >= 0);
  assert.ok(
    readyRule < paidRule,
    "entrega deve aparecer antes de finalizar uma mesa ja paga",
  );
  assert.match(
    realtimeRouter,
    /const billKeys\s*=\s*\[\s*"bill",\s*"bills"/,
    "eventos de pagamento precisam invalidar [bill, session, id]",
  );
});

test("demo operacional tem oito mesas e cobre os estados criticos", () => {
  const rows = section(
    demo,
    /const rows:\s*DemoTableInput\[\]\s*=\s*\[/,
    /\n\s*\];/,
  );
  const codes = [...rows.matchAll(/code:\s*"(\d{2})"/g)].map(
    (match) => match[1],
  );

  assert.deepEqual(codes, ["01", "02", "03", "04", "05", "06", "07", "08"]);
  assert.equal(occurrences(rows, /status:\s*"DIRTY"/g), 1);
  assert.equal(occurrences(rows, /status:\s*"AVAILABLE"/g), 1);
  assert.ok(occurrences(rows, /status:\s*"OCCUPIED"/g) >= 1);
  assert.ok(occurrences(rows, /status:\s*"ORDER_IN_PROGRESS"/g) >= 2);
  assert.ok(occurrences(rows, /status:\s*"WAITING_PAYMENT"/g) >= 2);
  assert.ok(occurrences(rows, /status:\s*"WAITING_SERVICE"/g) >= 1);
  assert.match(rows, /status:\s*"PAYMENT_REQUESTED"/);
  assert.match(rows, /status:\s*"PARTIALLY_PAID"/);
  assert.match(rows, /ticketStatus:\s*"READY"/);
});

test("lista de mesas preserva quatro filtros e uma unica acao por linha", () => {
  const filters = section(tables, /const FILTERS[^=]*=\s*\[/, /\n\];/);
  const ids = [...filters.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map(
    (match) => match[1],
  );

  assert.deepEqual(ids, ["mine", "attention", "all", "free"]);
  assert.match(
    tables,
    /const\s+\w*FILTER\w*_PREFIX\s*=\s*"ros-waiter-table-filter"/i,
  );
  assert.match(
    tables,
    /user\?\.tenantId[\s\S]*user\?\.branchId[\s\S]*user\?\.id/,
    "a preferencia de filtro precisa ser isolada por operador e filial",
  );
  assert.match(tables, /(?:window\.)?sessionStorage\.getItem\(storageKey\)/i);
  assert.match(
    tables,
    /(?:window\.)?sessionStorage\.setItem\(storageKey,\s*filter\)/i,
  );
  assert.match(tables, /resolveWaiterTable\(table/);
  assert.equal(
    occurrences(tables, /className="wt-table-row-action"/g),
    1,
    "cada linha deve renderizar uma unica CTA derivada do resolver",
  );
});

test("detalhe tem uma acao Agora, secundarias em disclosure e seis etapas", () => {
  const nowAction = section(
    detail,
    /<section className="wt-now-action"/,
    /<\/section>/,
  );
  assert.match(detail, /waiterOperationalTable\(/);
  assert.match(detail, /resolveWaiterTable\(operationalTable \?\? table/);
  assert.equal(
    occurrences(detail, /className="wt-now-action"/g),
    1,
    "a tela de detalhe deve declarar uma unica CTA operacional",
  );
  assert.equal(
    occurrences(nowAction, /className="wt-btn wt-btn-primary wt-primary-cta"/g),
    1,
    "a superficie Agora deve conter um unico botao primario",
  );
  assert.match(nowAction, /onClick=\{runPrimaryAction\}/);
  assert.match(nowAction, /!resolved\.primaryAction\.allowed/);
  assert.match(
    detail,
    /<details className="wt-secondary-actions">/,
    "acoes de excecao devem ficar em disclosure progressivo",
  );
  assert.doesNotMatch(
    detail,
    /wt-action-grid wt-main-actions/,
    "o mosaico concorrente de acoes nao pode voltar",
  );

  const timeline = section(
    detail,
    /function SessionTimeline\s*\(/,
    /\nfunction eventTime\s*\(/,
  );
  const stages = [
    "timelineArrival",
    "timelineOrder",
    "timelineProduction",
    "timelineBill",
    "timelinePayment",
    "timelineExit",
  ];
  for (const stage of stages) {
    assert.match(timeline, new RegExp(`waiter\\.detail\\.${stage}`));
  }
  assert.equal(
    occurrences(timeline, /\blabel:\s*t\("waiter\.detail\.timeline/g),
    6,
    "a trilha operacional precisa ter exatamente seis etapas",
  );
});

test("fila Agora preserva categorias e uma acao derivada por prioridade", () => {
  const categories = section(
    priorities,
    /const CATEGORY_FILTERS[^=]*=\s*\[/,
    /\n\];/,
  );
  const ids = [...categories.matchAll(/\bid:\s*"([^"]+)"/g)].map(
    (match) => match[1],
  );

  assert.deepEqual(ids, [
    "all",
    "ready",
    "call",
    "payment",
    "cleaning",
    "production",
    "incident",
  ]);
  assert.equal(
    occurrences(priorities, /className="wt-priority-action"/g),
    1,
    "cada prioridade deve renderizar uma unica acao operacional",
  );
  assert.match(priorities, /disabled=\{!priority\.action\.allowed\}/);
  assert.match(priorities, /onClick=\{onOpen\}/);
});

test("pagamento completo permanece na tela e destaca o valor recebido", () => {
  const success = section(checkout, /onSuccess:\s*async\s*\(/, /\n\s*onError:/);
  assert.doesNotMatch(
    success,
    /navigate\(/,
    "pagamento concluido nao pode navegar antes de o garcom ler o recibo",
  );
  assert.match(success, /receivedCents:\s*payment\.amountCents/);
  const receipt = section(
    checkout,
    /<section\s+className="wt-payment-receipt"/,
    /<\/section>/,
  );
  assert.match(
    receipt,
    /<strong>\{money\(receipt\.receivedCents\)\}<\/strong>/,
    "o numero principal do recibo deve ser o valor recebido",
  );
  assert.doesNotMatch(
    receipt,
    /receipt\.remainingCents/,
    "saldo restante nao pode ocupar o lugar visual de valor recebido",
  );
});

test("encerrar mesa delega o status final ao backend", () => {
  const finish = section(
    detail,
    /const finishTable\s*=\s*useMutation\(\{/,
    /\n\s*const deliverReady\s*=\s*useMutation/,
  );
  assert.match(finish, /api\.closeTableSession\(/);
  assert.doesNotMatch(
    finish,
    /api\.updateTableStatus\(/,
    "o frontend nao deve forcar DIRTY depois do fechamento atomico da sessao",
  );
  assert.doesNotMatch(finish, /["']DIRTY["']/);
});

test("mesa com rascunho precisa resolver o pedido antes de encerrar", () => {
  assert.match(detail, /const canFinish =[\s\S]*?!draftOrder/);
  const finish = section(
    detail,
    /const finishTable\s*=\s*useMutation\(\{/,
    /\n\s*const deliverReady\s*=\s*useMutation/,
  );
  assert.match(
    finish,
    /if \(draftOrder\) throw new WaiterRefusal\(t\("waiter\.detail\.hintDraft"\)\)/,
  );
});

test("envio em fila e confirmacao do servidor tem desfechos distintos", () => {
  const send = section(
    order,
    /const sendOrder\s*=\s*useMutation\(\{/,
    /\n\s*const cancelOrder/,
  );
  assert.match(send, /onSuccess:\s*\(result\)\s*=>/);
  const queued = send.match(
    /if\s*\(result\.queued\)\s*\{([\s\S]*?)\n\s*\}\n\s*haptic\("success"\)/,
  );
  assert.ok(queued, "envio precisa tratar explicitamente result.queued");
  assert.match(
    queued[1],
    /set(?:Notice|SendState|DeliveryState)|haptic\("queued"\)/,
    "a fila deve gerar feedback proprio",
  );
  assert.match(
    queued[1],
    /\breturn\b/,
    "o caminho queued nao pode cair no fluxo de confirmacao",
  );
  assert.match(queued[1], /queued:\s*true/);
  assert.match(
    send.slice(queued.index + queued[0].length),
    /queued:\s*false/,
    "a confirmacao do servidor precisa gerar um recibo diferente da fila",
  );

  // O recibo fala de UMA rodada. Enquanto a barra dependia so de `!sendReceipt`,
  // a segunda rodada da mesma mesa nao tinha como ser enviada: o item entrava no
  // rascunho novo e o botao nao existia mais.
  assert.match(
    order,
    /sendReceipt\.orderId !== draftOrderId/,
    "a barra de envio precisa reabrir quando o rascunho passa a ser outro",
  );
});

test("replay offline do envio so vira sucesso depois da leitura canonica", () => {
  assert.match(order, /orderId:\s*string;[\s\S]*queued:\s*boolean/);
  assert.match(
    order,
    /entry\.spec\.path\s*===\s*`\/orders\/\$\{sendReceipt\.orderId\}\/send`/,
  );
  const reconciliation = section(
    order,
    /\/\/ A remocao da fila pode significar aplicacao ou rejeicao\./,
    /\n\s*const mutationError/,
  );
  assert.match(reconciliation, /refetchDetail\(\)/);
  assert.match(reconciliation, /replayedOrder\.status === "DRAFT"/);
  assert.match(reconciliation, /replayedOrder\.status === "CANCELLED"/);
  assert.match(reconciliation, /sendReplayRejected/);
  assert.match(reconciliation, /queued:\s*false/);
});

test("gate browser percorre os oito estados e os tres tamanhos mobile nos dois temas", () => {
  for (const route of [
    "/waiter/tables",
    "/waiter/orders",
    "/waiter/tables/quality-waiter-table-5",
    "/waiter/tables/quality-waiter-table-3/order",
    "/waiter/tables/quality-waiter-table-6/checkout",
  ]) {
    assert.match(browserGate, new RegExp(route.replaceAll("/", "\\/")));
  }
  for (const [width, height] of [
    [360, 800],
    [390, 844],
    [430, 932],
  ]) {
    assert.match(
      browserGate,
      new RegExp(
        `width:\\s*${width},[\\s\\S]{0,50}height:\\s*${height},[\\s\\S]{0,80}mobile:\\s*true`,
      ),
    );
  }
  assert.match(
    browserEvidence,
    /WEB_BROWSER_THEMES\s*=\s*Object\.freeze\(\["light", "dark"\]\)/,
  );
  assert.match(browserGate, /requestedTheme\s*=\s*options\.theme/);
  assert.match(browserGate, /visualBaselinePaths\[requestedTheme\]/);
  assert.match(ciWorkflow, /theme:\s*\[light, dark\]/);
  assert.match(ciWorkflow, /--theme=\$\{\{ matrix\.theme \}\}/);
  assert.match(browserGate, /const waiterScenarios\s*=\s*\[/);
  assert.match(
    browserGate,
    /scenarioCount:\s*waiterFixtures\["\/api\/tables"\]\.length/,
  );
  for (const interaction of [
    "waiter-table-operational-states",
    "waiter-orders-priority-queue",
    "waiter-table-detail-progressive-actions",
    "waiter-order-add-and-send",
    "waiter-checkout-confirmation",
  ]) {
    assert.match(browserGate, new RegExp(`name:\\s*"${interaction}"`));
  }
  assert.doesNotMatch(browserGate, /findButtonByText\("aten"/);
  assert.match(browserGate, /selectPersistedFilter\("attention"\)/);
  assert.match(browserGate, /\.wt-now-action \.wt-primary-cta/);
  assert.match(browserGate, /\.wt-order-receipt\.is-sent/);
  assert.match(browserGate, /request\?\.status != null/);
});
