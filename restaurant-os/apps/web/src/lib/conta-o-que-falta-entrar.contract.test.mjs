import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A CONTA RESPONDE "O QUE FALTA ENTRAR" (17/09/2026).
 *
 * O defeito que motivou a tela nova foi medido na filial do dono: o cartao
 * "Em aberto" mostrava saldo devido e a lista abaixo dele vinha VAZIA. Nao era
 * contradicao — era a janela. A lista filtrava `createdAt >= hoje` e o dinheiro
 * estava em contas abertas ha 62 dias, que a tela nunca mostrava. O operador
 * lia "ha dinheiro a receber" sem nenhuma conta de quem receber.
 *
 * Este contrato trava as promessas da correcao. Cada uma delas reprova
 * sozinha, e nenhuma delas quebra em compilacao nem aparece numa captura de
 * tela — e por isso elas precisam de um teste.
 */
import {
  BILL_BANDS,
  BILL_REASONS,
  FORGOTTEN_BILL_MINUTES,
  LATE_WAIT_MINUTES,
  buildBillQueue,
  classifyBill,
  compareQueueEntries,
  lastPaymentAt,
  paymentRequestedAt,
  waitedSince,
} from "../components/billing/bill-queue.ts";
import { describeWaited } from "./waited.ts";

const lib = dirname(fileURLToPath(import.meta.url));
const raiz = join(lib, "..", "..", "..", "..");
const ler = (...partes) => readFileSync(join(...partes), "utf8");
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const billing = join(lib, "..", "components", "billing");
const centro = semComentarios(ler(billing, "BillingCenter.tsx"));
const barra = semComentarios(ler(billing, "BillingToolbar.tsx"));
const folha = ler(billing, "billing-v2.css");
const dto = ler(
  raiz,
  "services",
  "api",
  "src",
  "bills",
  "dto",
  "bill-query.dto.ts",
);
const ptBR = ler(lib, "..", "i18n", "locales", "pt-BR.ts");
const enUS = ler(lib, "..", "i18n", "locales", "en-US.ts");

const AGORA = Date.parse("2026-09-17T20:00:00.000Z");
const minutosAtras = (minutos) =>
  new Date(AGORA - minutos * 60_000).toISOString();

const conta = (patch = {}) => ({
  id: "bill-1",
  status: "OPEN",
  totalCents: 10_000,
  paidCents: 0,
  createdAt: minutosAtras(30),
  channel: "DINE_IN",
  ...patch,
});

/* --------------------------- a regra da fila --------------------------- */

test("a ordem dos motivos e a prioridade, e trocar a ordem muda a tela", () => {
  /*
   * A lista literal existe para que a proxima pessoa que reordenar
   * `BILL_REASONS` reprove aqui e tenha de explicar por que o dinheiro do
   * cliente parado no caixa deixou de vir antes do cliente esperando pagar.
   */
  assert.deepEqual(BILL_REASONS, [
    "overpaid",
    "requested",
    "partial",
    "forgotten",
    "closing",
    "open",
    "settled",
  ]);
  assert.deepEqual(BILL_BANDS, ["now", "closing", "open", "done"]);
});

test("pago a mais vence tudo: e dinheiro do cliente parado na loja", () => {
  const paguei_demais = classifyBill(
    conta({ status: "PAID", totalCents: 10_000, paidCents: 10_500 }),
    AGORA,
  );
  assert.equal(paguei_demais.reason, "overpaid");
  assert.equal(paguei_demais.band, "now");
  assert.equal(paguei_demais.overpaidCents, 500);
  assert.equal(
    paguei_demais.remainingCents,
    0,
    "o que falta entrar nunca e negativo; o excesso tem campo proprio",
  );
});

test("cada estado vivo cai na faixa que o operador espera", () => {
  const casos = [
    [{ status: "PAYMENT_REQUESTED" }, "requested", "now"],
    [{ status: "PARTIALLY_PAID", paidCents: 4_000 }, "partial", "now"],
    [{ status: "PAID", paidCents: 10_000 }, "closing", "closing"],
    [{ status: "OPEN" }, "open", "open"],
    [{ status: "CLOSED" }, "settled", "done"],
    [{ status: "CANCELLED" }, "settled", "done"],
  ];
  for (const [patch, motivo, faixa] of casos) {
    const entrada = classifyBill(conta(patch), AGORA);
    assert.equal(entrada.reason, motivo, JSON.stringify(patch));
    assert.equal(entrada.band, faixa, JSON.stringify(patch));
  }
});

test("a conta que ninguem fechou aparece, e aparece como defeito", () => {
  /*
   * ESTE E O CASO DE 62 DIAS. Antes ele nao tinha nome nem lugar: ficava fora
   * da janela de hoje e so existia dentro do saldo.
   */
  const esquecida = classifyBill(
    conta({ createdAt: minutosAtras(FORGOTTEN_BILL_MINUTES + 1) }),
    AGORA,
  );
  assert.equal(esquecida.reason, "forgotten");
  assert.equal(esquecida.band, "now");

  const recente = classifyBill(
    conta({ createdAt: minutosAtras(FORGOTTEN_BILL_MINUTES - 1) }),
    AGORA,
  );
  assert.equal(recente.reason, "open");
  assert.equal(recente.band, "open");
});

test("a conta pedida ha doze horas e esquecida, nao pedida", () => {
  /*
   * A CAPTURA DO DONO (17/09/2026): trinta contas de balcao "Conta pedida ·
   * 4 dias" na faixa quente, roxas, como se o cliente estivesse na maquininha
   * ha quatro dias. `PAYMENT_REQUESTED` decidia antes do corte de
   * esquecimento. O corte e medido no marco do PROPRIO motivo — o ultimo
   * pedido de conta, o ultimo pagamento —, entao a conta aberta ontem cujo
   * pagamento foi pedido ha vinte minutos continua "pedida".
   */
  const pedidaHaQuatroDias = classifyBill(
    conta({
      status: "PAYMENT_REQUESTED",
      createdAt: minutosAtras(4 * 24 * 60 + 30),
      session: {
        events: [
          { type: "bill.payment_requested", createdAt: minutosAtras(4 * 24 * 60) },
        ],
      },
    }),
    AGORA,
  );
  assert.equal(pedidaHaQuatroDias.reason, "forgotten");
  assert.equal(pedidaHaQuatroDias.band, "now");
  assert.equal(
    pedidaHaQuatroDias.waitedMinutes,
    4 * 24 * 60 + 30,
    "a conta esquecida espera desde que abriu: e a idade dela que acusa",
  );

  const pedidaHaVinteMinutos = classifyBill(
    conta({
      status: "PAYMENT_REQUESTED",
      createdAt: minutosAtras(FORGOTTEN_BILL_MINUTES + 60),
      session: {
        events: [
          { type: "bill.payment_requested", createdAt: minutosAtras(20) },
        ],
      },
    }),
    AGORA,
  );
  assert.equal(
    pedidaHaVinteMinutos.reason,
    "requested",
    "aberta ha treze horas, mas o cliente pediu a conta ha vinte minutos",
  );
  assert.equal(pedidaHaVinteMinutos.waitedMinutes, 20);

  const parcialHaTrezeHoras = classifyBill(
    conta({
      status: "PARTIALLY_PAID",
      paidCents: 4_000,
      createdAt: minutosAtras(14 * 60),
      payments: [{ createdAt: minutosAtras(13 * 60) }],
    }),
    AGORA,
  );
  assert.equal(parcialHaTrezeHoras.reason, "forgotten");
  assert.equal(parcialHaTrezeHoras.band, "now");

  const parcialHaDezMinutos = classifyBill(
    conta({
      status: "PARTIALLY_PAID",
      paidCents: 4_000,
      createdAt: minutosAtras(14 * 60),
      payments: [{ createdAt: minutosAtras(10) }],
    }),
    AGORA,
  );
  assert.equal(parcialHaDezMinutos.reason, "partial");
  assert.equal(parcialHaDezMinutos.waitedMinutes, 10);

  /* Pago a mais continua vencendo tudo, mesmo esquecido ha dias. */
  const pagaDemaisHaDias = classifyBill(
    conta({
      status: "PARTIALLY_PAID",
      totalCents: 1_000,
      paidCents: 1_200,
      createdAt: minutosAtras(3 * 24 * 60),
      payments: [{ createdAt: minutosAtras(3 * 24 * 60) }],
    }),
    AGORA,
  );
  assert.equal(pagaDemaisHaDias.reason, "overpaid");

  /* A conta esquecida vem DEPOIS da pedida de verdade dentro da faixa. */
  const fila = buildBillQueue(
    [
      conta({
        id: "b-esquecida",
        status: "PAYMENT_REQUESTED",
        createdAt: minutosAtras(4 * 24 * 60),
      }),
      conta({ id: "b-pedida", status: "PAYMENT_REQUESTED" }),
    ],
    AGORA,
  );
  assert.deepEqual(
    fila.now.map((entrada) => entrada.bill.id),
    ["b-pedida", "b-esquecida"],
  );
});

/* -------------------------- o tempo de cada motivo ---------------------- */

test("o tempo e o do MOTIVO, nunca a idade da conta", () => {
  /*
   * Uma conta aberta ha tres horas cujo pagamento acabou de ser pedido espera
   * ha DOIS minutos, nao ha tres horas. O cartao antigo media sempre desde a
   * abertura e dizia "3h" para quem tinha acabado de chamar a maquininha.
   */
  const pedida = conta({
    status: "PAYMENT_REQUESTED",
    createdAt: minutosAtras(180),
    session: {
      events: [
        { type: "bill.payment_requested", createdAt: minutosAtras(120) },
        { type: "bill.resumed", createdAt: minutosAtras(60) },
        { type: "bill.payment_requested", createdAt: minutosAtras(2) },
      ],
    },
  });
  assert.equal(
    paymentRequestedAt(pedida),
    minutosAtras(2),
    "o pedido que vale e o ULTIMO: conta pode ser pedida, retomada e pedida de novo",
  );
  assert.equal(classifyBill(pedida, AGORA).waitedMinutes, 2);

  const parcial = conta({
    status: "PARTIALLY_PAID",
    paidCents: 4_000,
    createdAt: minutosAtras(200),
    payments: [
      { createdAt: minutosAtras(90) },
      { createdAt: minutosAtras(11) },
    ],
  });
  assert.equal(lastPaymentAt(parcial), minutosAtras(11));
  assert.equal(
    classifyBill(parcial, AGORA).waitedMinutes,
    11,
    "o resto ficou pendente no ultimo pagamento, nao na abertura",
  );

  assert.equal(
    waitedSince(conta(), "open"),
    conta().createdAt,
    "conta em consumo conta desde que abriu",
  );
});

test("sem evento e sem pagamento, o tempo cai para a abertura em vez de sumir", () => {
  const semRastro = conta({ status: "PAYMENT_REQUESTED" });
  assert.equal(paymentRequestedAt(semRastro), null);
  assert.equal(classifyBill(semRastro, AGORA).waitedMinutes, 30);
});

test("atraso mede a espera do motivo, e so na faixa que espera dinheiro", () => {
  const noLimite = classifyBill(
    conta({
      status: "PAYMENT_REQUESTED",
      session: {
        events: [
          {
            type: "bill.payment_requested",
            createdAt: minutosAtras(LATE_WAIT_MINUTES),
          },
        ],
      },
    }),
    AGORA,
  );
  assert.equal(noLimite.late, true);

  const consumindoHaHoras = classifyBill(
    conta({ createdAt: minutosAtras(600) }),
    AGORA,
  );
  assert.equal(
    consumindoHaHoras.late,
    false,
    "mesa jantando ha dez horas nao esta atrasada; ninguem esta esperando dinheiro",
  );
});

/* ----------------------- a linha nao foge do dedo ----------------------- */

test("duas contas iguais nao trocam de lugar a cada tique do relogio", () => {
  const a = classifyBill(conta({ id: "bill-a" }), AGORA);
  const b = classifyBill(conta({ id: "bill-b" }), AGORA);
  assert.ok(compareQueueEntries(a, b) < 0);
  assert.ok(compareQueueEntries(b, a) > 0);
  assert.equal(compareQueueEntries(a, a), 0);
});

test("a fila agrupa por faixa e ordena por gravidade dentro dela", () => {
  const fila = buildBillQueue(
    [
      conta({ id: "b-aberta" }),
      conta({ id: "b-paga", status: "PAID", paidCents: 10_000 }),
      conta({ id: "b-pedida", status: "PAYMENT_REQUESTED" }),
      conta({
        id: "b-devolver",
        status: "PAID",
        totalCents: 1_000,
        paidCents: 1_200,
      }),
      conta({ id: "b-fechada", status: "CLOSED" }),
    ],
    AGORA,
  );
  assert.deepEqual(
    fila.now.map((entrada) => entrada.bill.id),
    ["b-devolver", "b-pedida"],
  );
  assert.deepEqual(
    fila.closing.map((entrada) => entrada.bill.id),
    ["b-paga"],
  );
  assert.deepEqual(
    fila.open.map((entrada) => entrada.bill.id),
    ["b-aberta"],
  );
  assert.deepEqual(
    fila.done.map((entrada) => entrada.bill.id),
    ["b-fechada"],
  );
});

test("o tempo em palavras e o MESMO modulo da fila do salao", () => {
  /*
   * Duas copias divergiriam no dia em que uma das telas mudasse de ideia sobre
   * o corte das 24 h — e a Conta passaria a dizer "1491h" onde Mesas diz
   * "62 dias".
   */
  assert.deepEqual(describeWaited(0), { unit: "now" });
  assert.deepEqual(describeWaited(62 * 24 * 60), { unit: "days", count: 62 });
  const mesas = ler(lib, "..", "features", "operations", "table-urgency.ts");
  assert.match(
    mesas,
    /export \{ describeWaited \} from "\.\.\/\.\.\/lib\/waited\.ts"/,
    "se Mesas voltar a ter a sua propria copia, as duas telas podem divergir",
  );
});

/* --------------------------- a tela e o servidor ------------------------ */

test("a fila nao tem janela de data, e o historico tem a de FECHAMENTO", () => {
  assert.match(
    centro,
    /scope: "live",/,
    "a tela abre na fila; abrir no periodo de hoje era o defeito",
  );
  const params = centro.slice(
    centro.indexOf("const listQueryParams"),
    centro.indexOf("const listQuery ="),
  );
  assert.match(params, /scope: filters\.scope/);
  assert.match(params, /\? \{ closedFrom: periodRange\.from \}/);
  assert.doesNotMatch(
    params,
    /\bfrom:|\bto:/,
    "`from`/`to` filtram `createdAt` — foi essa janela que escondeu a conta de 62 dias",
  );
  assert.match(dto, /closedFrom\?: string;/);
  assert.match(dto, /scope\?: BillScope;/);
});

test("o recorte so oferece o estado que existe dentro dele", () => {
  assert.match(
    barra,
    /live: \["OPEN", "PAYMENT_REQUESTED", "PARTIALLY_PAID", "PAID"\]/,
  );
  assert.match(barra, /closed: \["CLOSED", "CANCELLED"\]/);
  assert.match(
    barra,
    /filters\.scope === "closed" && \(/,
    "o periodo so aparece no historico, onde ele significa `closedAt`",
  );
});

test("a conta selecionada nao muda sozinha", () => {
  /*
   * O efeito antigo trocava a selecao quando a conta escolhida saia da pagina
   * — e a lista se reconsulta a cada 5 s. Com o formulario de pagamento aberto
   * e o valor digitado, isso registrava dinheiro na conta errada.
   */
  const efeito = centro.slice(
    centro.indexOf("if (selectedBillId || detailClosed"),
    centro.indexOf("}, [detailClosed, firstInQueue, selectedBillId]);"),
  );
  assert.match(
    efeito,
    /if \(selectedBillId \|\| detailClosed \|\| !firstInQueue\) return;/,
  );
  assert.doesNotMatch(
    centro,
    /!bills\.some\(\(bill\) => bill\.id === selectedBillId\)/,
    "a troca automatica de conta selecionada nao pode voltar",
  );
  assert.doesNotMatch(centro, /setSelectedBillId\(bills\[0\]\.id\)/);
});

test("falha financeira nao apaga sozinha e chega como alerta", () => {
  assert.match(
    centro,
    /role=\{note\.tone === "failure" \? "alert" : "status"\}/,
    "`status` e educado demais para dizer que o pagamento nao entrou",
  );
  assert.match(
    centro,
    /if \(note\?\.tone !== "success"\) return;\s*const timer = window\.setTimeout/,
    "o relogio de 6 s so pode valer para o sucesso",
  );
  assert.match(
    centro,
    /tone: "failure",\s*text: getBillErrorMessage\(t, error\)/,
  );
});

/* ------------------------------ a folha nova ---------------------------- */

test("a folha da Conta respeita o piso de toque e o preenchimento legivel", () => {
  const blocos = folha.match(/min-block-size: [\d.]+rem;/g) ?? [];
  assert.ok(blocos.length >= 3, "a folha perdeu os alvos de toque");
  for (const bloco of blocos) {
    const rem = Number(bloco.match(/([\d.]+)rem/)[1]);
    assert.ok(
      rem >= 2.75,
      `${bloco} esta abaixo do piso de 44px (WCAG 2.5.8) numa tela de balcao`,
    );
  }
  /*
   * O tom que pinta a BORDA nem sempre pode pintar o FUNDO sob texto
   * invertido: ouro com branco da 2,84:1 e reprova AA. Por isso o
   * preenchimento e uma variavel separada.
   */
  assert.match(folha, /--bil-fill: var\(--ros-gold-ink\);/);
  /*
   * Sobre o TEXTO SEM COMENTARIO, de proposito. O comentario que explica um
   * defeito de contraste precisa citar o par de cores que reprovou — "#247a55
   * sobre #ddeee4 da 4,37:1" e a prova; escrever isso sem os numeros seria
   * pedir que a proxima pessoa acredite. A proibicao vale para o CODIGO.
   */
  assert.doesNotMatch(
    semComentarios(folha),
    /#[0-9a-fA-F]{3,8}\b/,
    "hex cru fora dos tokens",
  );
});

/* --------------------------- a cor que significa ------------------------ */

/*
 * O DESENHO APROVADO PELO DONO (17/09/2026): borda esquerda e estado, um tom
 * por linha que se propaga, chips com tom proprio, lista que rola por dentro.
 * Nada disto quebra em compilacao; cada promessa abaixo reprova sozinha.
 */
const cartao = semComentarios(ler(billing, "BillCard.tsx"));
const heroi = semComentarios(ler(billing, "BillingHero.tsx"));
const painel = semComentarios(ler(billing, "BillDetailPanel.tsx"));

test("o trilho e a borda esquerda da propria linha, em 0,25 rem", () => {
  const linha = folha.slice(
    folha.indexOf(".bil-row {"),
    folha.indexOf(".bil-row:hover"),
  );
  assert.match(
    linha,
    /border-inline-start: 0\.25rem solid var\(--bil-tone\);/,
    "o trilho de 3px em pseudo-elemento era o desenho antigo",
  );
  assert.doesNotMatch(folha, /\.bil-row::before/);
  assert.match(cartao, /data-reason=\{reason\}/);
  assert.match(cartao, /data-band=\{band\}/);
});

test("o tom se propaga: numero, selo, espera, valor e chamada de acao", () => {
  for (const seletor of [
    ".bil-num {",
    ".bil-pill {",
    '.bil-row[data-band="now"] .bil-money strong,',
    '.bil-wait[data-late="true"] {',
    ".bil-act.is-primary {",
    '.bil-row[data-band="now"] .bil-act.is-primary {',
  ]) {
    assert.ok(folha.includes(seletor), `a folha perdeu ${seletor}`);
  }
  const chamada = folha.slice(
    folha.indexOf('.bil-row[data-band="now"] .bil-act.is-primary {'),
  );
  assert.match(
    chamada,
    /background: var\(--bil-fill\);\s*border-color: var\(--bil-fill\);\s*color: var\(--ros-text-inverse\);/,
    "a chamada de acao da faixa quente perdeu o tom cheio",
  );
  assert.match(cartao, /className="bil-act is-primary"/);
  assert.match(cartao, /className="bil-num"/);
  assert.match(cartao, /className="bil-pill"/);
  /* O mesmo `data-reason` no painel: a mesma conta, a mesma regra. */
  assert.match(painel, /classifyBill\(bill, now\)/);
  assert.match(painel, /data-reason=\{entry\.reason\}/);
});

test("o atraso respira, e para sob movimento reduzido", () => {
  assert.match(cartao, /data-late=\{entry\.late \? "true" : undefined\}/);
  assert.match(folha, /@keyframes bil-late-breath/);
  const reduzido = folha.slice(
    folha.indexOf("@media (prefers-reduced-motion: reduce)"),
  );
  assert.match(reduzido, /\.bil-wait\[data-late="true"\][\s\S]*?animation: none;/);
  assert.match(reduzido, /::view-transition-group\(\.bil-queue-row\)/);
});

test("cada chip do topo tem o tom da linha que ele filtra", () => {
  assert.match(heroi, /data-tone=\{STATUS_TONE\[chip\.key\]\}/);
  for (const tom of ["open", "requested", "partial"]) {
    assert.ok(
      heroi.includes(`"${tom}"`),
      `o chip perdeu o tom "${tom}"`,
    );
    assert.ok(
      folha.includes(`.bil-chip[data-tone="${tom}"]`),
      `a folha perdeu o chip "${tom}"`,
    );
  }
  assert.match(folha, /\.bil-chip\[data-tone\]\[aria-pressed="true"\]/);
});

test("a lista e a SUA regiao de rolagem, e a pagina nao cresce com ela", () => {
  /*
   * A captura do dono: "contas ta infinito ali". Trinta linhas faziam a
   * pagina crescer 2.300 px e o topo sumia. A coluna rola por dentro.
   */
  const rolagem = folha.slice(
    folha.indexOf(".bil-list-scroll {"),
    folha.indexOf(".bil-pager {"),
  );
  assert.match(rolagem, /min-block-size: 0;/);
  assert.match(rolagem, /overflow-y: auto;/);
  const area = folha.slice(
    folha.indexOf(".bil-workspace {"),
    folha.indexOf(".bil-list-col {"),
  );
  assert.match(area, /100dvh - var\(--bil-workspace-top/);
  assert.match(centro, /className="bil-list-scroll"/);
  assert.match(centro, /"--bil-workspace-top"/);
  const detalhe = folha.slice(folha.indexOf(".commerce-v2 .bil-detail {"));
  assert.match(detalhe, /overflow-y: auto;/);
});

test("a faixa quente e tingida, nunca contada", () => {
  const lista = semComentarios(ler(billing, "BillsList.tsx"));
  assert.doesNotMatch(
    lista,
    /<b>\{queue\[band\]\.length\}<\/b>|<b>\{entries\.length\}<\/b>/,
    "um total por faixa seria lido como o total que existe; a faixa e da pagina",
  );
  assert.match(folha, /\.bil-band\[data-band="now"\] \.bil-band-head \{/);
});

test("a saida da conta esquecida so existe onde o servidor a tem", () => {
  /*
   * `PATCH /bills/:id/close` exige PAID; `force` so vai para a auditoria.
   * `PATCH /orders/:id/cancel` cancela a conta direta sem pagamento — e por
   * isso o painel so oferece cancelar a conta esquecida, direta, sem
   * pagamento, e exige o motivo que o DTO exige.
   */
  const servico = ler(raiz, "services", "api", "src", "bills", "bills.service.ts");
  assert.match(
    servico,
    /if \(recalculated\.status !== BillStatus\.PAID\) \{[\s\S]*?Conta ainda não está paga/,
    "se o fechamento passar a aceitar conta sem pagamento, o painel pode oferecer outra saida",
  );
  const dtoCancel = ler(
    raiz, "services", "api", "src", "orders", "dto", "cancel-order.dto.ts",
  );
  assert.match(dtoCancel, /@MinLength\(3\)/);
  assert.match(painel, /entry\.reason === "forgotten" &&\s*bill\.paidCents === 0/);
  assert.match(painel, /cancelReason\.trim\(\)\.length < 3/);
  assert.match(centro, /canCancelOrder: permissions\.includes\("order\.cancel"\)/);
  assert.match(centro, /api\.cancelOrder\(/);
  assert.doesNotMatch(
    centro,
    /force: true/,
    "`force` no fechamento nao significa 'sem receber'; nao pode virar atalho",
  );
});

/* ------------------------------ as palavras ----------------------------- */

test("os dois catalogos conhecem toda faixa, todo motivo e toda unidade", () => {
  const esperadas = [
    ...BILL_BANDS.map((band) => band),
    ...BILL_REASONS.map((reason) => reason),
  ];
  for (const [idioma, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    /*
     * Ancorado no bloco `billing:`: `center: {` existe em meia duzia de
     * namespaces deste catalogo, e procurar solto pegava o primeiro deles —
     * um recorte vazio que faria o teste passar por acidente.
     */
    const raizBilling = catalogo.indexOf("\n  billing: {");
    const inicio = catalogo.indexOf("    queue: {", raizBilling);
    const bloco = catalogo.slice(
      inicio,
      catalogo.indexOf("    center: {", inicio),
    );
    assert.ok(bloco.length > 0, `${idioma} sem o bloco billing.queue`);
    for (const chave of esperadas) {
      assert.ok(
        new RegExp(`\\b${chave}:`).test(bloco),
        `${idioma}: billing.queue perdeu "${chave}"`,
      );
    }
    for (const unidade of [
      "now",
      "minutes",
      "hours",
      "hoursMinutes",
      "days_one",
      "days_other",
    ]) {
      assert.ok(
        bloco.includes(`${unidade}:`),
        `${idioma}: billing.queue.waited perdeu "${unidade}"`,
      );
    }
    assert.ok(
      bloco.includes("toRefund:") && bloco.includes("ofTotal:"),
      `${idioma}: billing.queue perdeu o rodape do dinheiro`,
    );
  }
});

test("o rotulo do periodo fala de FECHAMENTO, porque e isso que ele filtra", () => {
  assert.match(ptBR, /periodToday: "Fechadas hoje \(dia da filial\)"/);
  assert.match(enUS, /periodToday: "Closed today \(branch day\)"/);
});
