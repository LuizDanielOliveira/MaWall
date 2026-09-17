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
/*
 * Um bloco de regra, do seletor ate a primeira chave que fecha. `includes`
 * do seletor sozinho nao prova nada: a regra pode existir e ter perdido a
 * declaracao que importa.
 */
const bloco = (texto, seletor) => {
  const inicio = texto.indexOf(seletor);
  assert.notEqual(inicio, -1, `a folha perdeu ${seletor}`);
  return texto.slice(inicio, texto.indexOf("}", inicio) + 1);
};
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
          {
            type: "bill.payment_requested",
            createdAt: minutosAtras(4 * 24 * 60),
          },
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

test("falha financeira chega como alerta, dura o dobro e o relogio e visivel", () => {
  /*
   * Ate 17/09/2026 a tela tinha um elemento proprio (`.bil-note`) e a falha
   * ficava ate alguem fechar. Agora os avisos sao o toast do sistema, com o
   * PAVIO (regra do Movimento Brasa): o tempo que falta esta na tela e para
   * de correr quando a mao chega ou o foco entra. A falha e `danger`, que
   * Toast.tsx anuncia como `alert`, e ganha o dobro do tempo padrao.
   */
  const toastTsx = ler(lib, "..", "ui", "components", "Toast.tsx");
  assert.match(centro, /const toast = useToast\(\);/);
  assert.match(
    centro,
    /toast\.danger\(getBillErrorMessage\(t, error\), \{\s*duration: FAILURE_TOAST_MS,\s*\}\)/,
    "a falha financeira perdeu o tom de perigo ou o tempo dobrado",
  );
  assert.match(centro, /const FAILURE_TOAST_MS = 12_000;/);
  assert.match(centro, /toast\.success\(successMessage\);/);
  assert.doesNotMatch(
    centro,
    /bil-note|setNote\(|window\.setTimeout\(\(\) => setNote/,
    "o aviso proprio da tela nao pode voltar: ele nao tinha pavio nem pausa",
  );
  assert.doesNotMatch(folha, /\.bil-note/, "regra de aviso sem markup");
  assert.match(
    toastTsx,
    /item\.severity === "danger" \|\| item\.severity === "warning"\s*\? "alert"\s*: "status"/,
    "`status` e educado demais para dizer que o pagamento nao entrou",
  );
  assert.match(toastTsx, /className="ros-toast-fuse"/);
  assert.match(
    toastTsx,
    /onMouseEnter=\{\(\) => manager\.pause\(item\.id, "hover", true\)\}/,
  );
  assert.match(
    toastTsx,
    /onFocusCapture=\{\(\) => manager\.pause\(item\.id, "focus", true\)\}/,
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
  /*
   * Cada bloco e FATIADO: exigir so que o seletor exista deixava passar uma
   * folha em que `.bil-num` voltasse a `--ros-text` e o tom parasse no trilho.
   * Trocar `var(--bil-ink)` por `var(--ros-text)` em qualquer um destes tem
   * de reprovar aqui.
   */
  for (const seletor of [".bil-num {", ".bil-pill {"]) {
    const regra = bloco(folha, seletor);
    assert.match(
      regra,
      /color: var\(--bil-ink\);/,
      `${seletor} perdeu a tinta do motivo`,
    );
    assert.match(
      regra,
      /var\(--bil-tone\) 12%/,
      `${seletor} perdeu a tinta de fundo de 12 % do tom`,
    );
  }
  assert.match(
    bloco(folha, '.bil-row[data-band="now"] .bil-money strong,'),
    /\.bil-row\[data-band="now"\] \.bil-wait \{\s*color: var\(--bil-ink\);/,
    "o valor e a espera da faixa quente perderam a tinta do motivo",
  );
  for (const seletor of [
    '.bil-wait[data-late="true"] {',
    ".bil-act.is-primary {",
    '.bil-row[data-band="now"] .bil-act.is-primary {',
  ]) {
    assert.ok(folha.includes(seletor), `a folha perdeu ${seletor}`);
  }
  assert.match(
    bloco(folha, ".bil-act.is-primary {"),
    /color: var\(--bil-ink\);/,
  );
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

test("o roxo da conta pedida tem tinta propria, porque o puro reprova no escuro", () => {
  /*
   * MEDIDO (17/09/2026), compondo superficie -> 7 % do tom -> 12 % do tom ->
   * texto, com os hex de tokens.css: `--ros-table-payment` puro sobre o selo
   * da linha tingida da 4,39:1 no escuro. 80 % do tom com 20 % de
   * `--ros-text` da 5,23:1 no escuro e 6,49:1 no claro. A mistura com o
   * TEXTO (e nao com um hex) e o que faz a tinta afastar-se da superficie
   * nos dois temas: o texto e escuro no claro e claro no escuro.
   */
  const tinta =
    /--bil-ink: color-mix\(in srgb, var\(--ros-table-payment\) 80%, var\(--ros-text\)\);/;
  assert.match(bloco(folha, '.bil-row[data-reason="requested"] {'), tinta);
  assert.match(bloco(folha, '.bil-detail[data-reason="requested"] {'), tinta);
  assert.match(
    folha,
    /4,39:1 \/ 5,40:1/,
    "a folha registra a medida SOBRE A LINHA TINGIDA, nao sobre a superficie",
  );
});

test("o atraso respira, e para sob movimento reduzido", () => {
  assert.match(cartao, /data-late=\{entry\.late \? "true" : undefined\}/);
  assert.match(folha, /@keyframes bil-late-breath/);
  /*
   * A `<li>` tambem carrega `data-late`, e o trilho respira junto com o
   * numero: mesma duracao, outra propriedade. Um atributo emitido sem
   * seletor na folha e uma promessa que a tela nao cumpre.
   */
  assert.match(cartao, /className="bil-row"[\s\S]*?data-late=\{entry\.late/);
  assert.match(folha, /@keyframes bil-late-rail/);
  assert.match(
    bloco(folha, '.bil-row[data-late="true"] {'),
    /animation: bil-late-rail 3s/,
  );
  assert.match(
    bloco(folha, '.bil-wait[data-late="true"] {'),
    /animation: bil-late-breath 3s/,
  );
  const reduzido = folha.slice(
    folha.indexOf("@media (prefers-reduced-motion: reduce)"),
  );
  assert.match(
    reduzido,
    /\.bil-row\[data-late="true"\],\s*\.bil-wait\[data-late="true"\][\s\S]*?animation: none;/,
  );
  assert.match(reduzido, /::view-transition-group\(\.bil-queue-row\)/);
});

test("o painel diz de que faixa e a conta: o cabecalho da faixa quente e tingido", () => {
  assert.match(painel, /data-band=\{entry\.band\}/);
  const cabecalho = bloco(
    folha,
    '.bil-detail[data-band="now"] .bil-detail-head {',
  );
  assert.match(cabecalho, /var\(--bil-tone\) 7%, var\(--ros-surface\)/);
  assert.match(
    cabecalho,
    /border-inline-start: 0\.25rem solid var\(--bil-tone\);/,
  );
});

test("toda superficie com brasa tem a regra que a acende, e vice-versa", () => {
  /*
   * `emberPointerDown` (ui/press-ember.ts) escreve a posicao do toque e poe
   * `is-pressed` no elemento. Sem um `.classe.is-pressed::after` na folha o
   * handler roda para nada — foi assim que a tela nasceu, com 12 handlers e
   * zero brasa. O teste le cada tag JSX com o handler, colhe as classes dela
   * e exige uma regra para pelo menos uma; e le cada regra e exige um handler.
   */
  const fontes = [
    "BillCard.tsx",
    "BillingHero.tsx",
    "BillingToolbar.tsx",
    "BillDetailPanel.tsx",
    "BillingCenter.tsx",
  ].map((nome) => [nome, semComentarios(ler(billing, nome))]);
  const GATILHO = "onPointerDown={emberPointerDown}";
  const classesComHandler = new Set();
  let handlers = 0;
  for (const [nome, fonte] of fontes) {
    let cursor = fonte.indexOf(GATILHO);
    while (cursor !== -1) {
      handlers += 1;
      /*
       * Inicio da tag: o ultimo `<` seguido de letra antes do handler. Um
       * `<` de comparacao (`length < 3`) dentro de uma expressao nao conta.
       */
      let abre = -1;
      for (const m of fonte.slice(0, cursor).matchAll(/<[A-Za-z]/g))
        abre = m.index;
      assert.notEqual(
        abre,
        -1,
        `${nome}: handler #${handlers} fora de uma tag`,
      );
      /* Fim da tag: o primeiro `>` fora de chaves e de aspas. */
      let fim = abre;
      let chaves = 0;
      let aspas = null;
      for (let i = abre + 1; i < fonte.length; i += 1) {
        const c = fonte[i];
        if (aspas) {
          if (c === aspas) aspas = null;
          continue;
        }
        if (c === '"' || c === "'" || c === "`") aspas = c;
        else if (c === "{") chaves += 1;
        else if (c === "}") chaves -= 1;
        else if (c === ">" && chaves === 0) {
          fim = i;
          break;
        }
      }
      const tag = fonte.slice(abre, fim + 1);
      assert.ok(
        tag.includes(GATILHO),
        `${nome}: nao achei a tag do handler #${handlers}`,
      );
      const className = tag.match(
        /className=(?:"([^"]*)"|\{([\s\S]*?)\}\s*(?:\n|\s[a-zA-Z]))/,
      );
      assert.ok(
        className,
        `${nome}: tag com brasa sem className: ${tag.slice(0, 60)}`,
      );
      const literais =
        className[1] !== undefined
          ? [className[1]]
          : [...className[2].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      const classes = literais.flatMap((l) => l.split(/\s+/)).filter(Boolean);
      const acesa = classes.filter((classe) =>
        new RegExp(`\\.${classe}\\.is-pressed::after`).test(folha),
      );
      assert.ok(
        acesa.length > 0,
        `${nome}: <${tag.slice(1, 40)}...> tem emberPointerDown mas nenhuma de [${classes}] tem .is-pressed::after na folha`,
      );
      for (const classe of acesa) classesComHandler.add(classe);
      cursor = fonte.indexOf(GATILHO, cursor + GATILHO.length);
    }
  }
  const esperados = fontes.reduce(
    (total, [, fonte]) => total + fonte.split(GATILHO).length - 1,
    0,
  );
  assert.equal(handlers, esperados);
  /* 12 em 17/09/2026: linha, chip, fechar, 3 primarios, cancelar, 2 da
     confirmacao, abrir mesa, e os 2 da paginacao. Menos que isso e handler
     que alguem tirou sem tirar a brasa da folha. */
  assert.ok(
    handlers >= 12,
    `a tela tinha 12 handlers de brasa; achei ${handlers}`,
  );

  /* O inverso: regra sem handler e brasa que nunca acende. */
  const regras = [...folha.matchAll(/\.([a-z0-9-]+)\.is-pressed::after/g)].map(
    (m) => m[1],
  );
  assert.ok(regras.length >= 5);
  for (const classe of regras) {
    assert.ok(
      classesComHandler.has(classe),
      `.${classe}.is-pressed::after existe na folha, mas nenhum elemento .${classe} tem emberPointerDown`,
    );
  }
  /* Acende na hora, apaga por transicao; sem movimento, sem caminho. */
  for (const classe of regras) {
    assert.match(
      bloco(folha, `.${classe}.is-pressed::after`),
      /opacity: 1;\s*transition: none;/,
    );
    const reduzido = folha.slice(
      folha.indexOf("@media (prefers-reduced-motion: reduce)"),
    );
    assert.match(
      reduzido,
      new RegExp(`\\.${classe}::after[\\s\\S]*?transition: none;`),
      `.${classe}::after esmaece mesmo com movimento reduzido`,
    );
  }
  /* Circulo cheio e desfocado, nao gradiente: a folha e superficie plana. */
  assert.match(folha, /\.bil-row-btn::after,[\s\S]*?filter: blur\(1rem\);/);
  assert.doesNotMatch(folha, /radial-gradient/);
});

test("cada chip do topo tem o tom da linha que ele filtra", () => {
  assert.match(heroi, /data-tone=\{STATUS_TONE\[chip\.key\]\}/);
  for (const tom of ["open", "requested", "partial"]) {
    assert.ok(heroi.includes(`"${tom}"`), `o chip perdeu o tom "${tom}"`);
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
  /*
   * O literal acima e so a forma que a tentacao teve da primeira vez. O
   * cabecalho da faixa inteiro, do `<h3` ao `</h3>`, nao pode conter
   * contagem alguma — `.length}` em qualquer roupa reprova.
   */
  const inicio = lista.indexOf('<h3 className="bil-band-head">');
  assert.notEqual(inicio, -1, "a lista perdeu o cabecalho de faixa");
  const cabecalho = lista.slice(inicio, lista.indexOf("</h3>", inicio));
  assert.doesNotMatch(
    cabecalho,
    /\.length\}/,
    "um total por faixa dentro do cabecalho, em qualquer forma",
  );
  assert.doesNotMatch(cabecalho, /\.length\b/);
  assert.match(folha, /\.bil-band\[data-band="now"\] \.bil-band-head \{/);
});

test("a saida da conta esquecida so existe onde o servidor a tem", () => {
  /*
   * `PATCH /bills/:id/close` exige PAID; `force` so vai para a auditoria.
   * `PATCH /orders/:id/cancel` cancela a conta direta sem pagamento — e por
   * isso o painel so oferece cancelar a conta esquecida, direta, sem
   * pagamento, e exige o motivo que o DTO exige.
   */
  const servico = ler(
    raiz,
    "services",
    "api",
    "src",
    "bills",
    "bills.service.ts",
  );
  assert.match(
    servico,
    /if \(recalculated\.status !== BillStatus\.PAID\) \{[\s\S]*?Conta ainda não está paga/,
    "se o fechamento passar a aceitar conta sem pagamento, o painel pode oferecer outra saida",
  );
  const dtoCancel = ler(
    raiz,
    "services",
    "api",
    "src",
    "orders",
    "dto",
    "cancel-order.dto.ts",
  );
  assert.match(dtoCancel, /@MinLength\(3\)/);
  assert.match(
    painel,
    /entry\.reason === "forgotten" &&\s*bill\.paidCents === 0/,
  );
  assert.match(painel, /cancelReason\.trim\(\)\.length < 3/);
  /*
   * A CHAVE E A DA ROTA. Ate 17/09/2026 a tela lia `order.cancel`, uma chave
   * que nao existe no catalogo — e o botao nascia desabilitado para todo
   * usuario real, com a dica "sem permissao". A permissao e lida do
   * CONTROLADOR: o decorador `@RequirePermissions` que precede
   * `@Patch(':id/cancel')` e a verdade, e e ele que a tela tem de usar. Se a
   * rota trocar de permissao, este teste reprova antes do botao morrer.
   */
  const controlador = ler(
    raiz,
    "services",
    "api",
    "src",
    "orders",
    "orders.controller.ts",
  );
  const rota = controlador.indexOf("@Patch(':id/cancel')");
  assert.notEqual(
    rota,
    -1,
    "a rota PATCH /orders/:id/cancel sumiu do controlador",
  );
  const decoradores = controlador.slice(
    controlador.lastIndexOf("\n  }\n", rota),
    rota,
  );
  const exigida = decoradores.match(/@RequirePermissions\('([a-z._]+)'\)/);
  assert.ok(
    exigida,
    "PATCH /orders/:id/cancel sem @RequirePermissions logo antes",
  );
  assert.equal(exigida[1], "order.item.cancel");
  const catalogo = ler(
    raiz,
    "services",
    "api",
    "src",
    "auth",
    "rbac-catalog.ts",
  );
  assert.match(catalogo, /key: 'order\.item\.cancel'/);
  assert.doesNotMatch(
    catalogo,
    /key: 'order\.cancel'/,
    "se `order.cancel` nascer no catalogo, decida qual das duas a rota exige",
  );
  const chaveNaTela = centro.match(
    /canCancelOrder: permissions\.includes\("([a-z._]+)"\)/,
  );
  assert.ok(chaveNaTela, "a tela perdeu `canCancelOrder`");
  assert.equal(
    chaveNaTela[1],
    exigida[1],
    "a tela checa uma permissao que nao e a da rota que ela chama",
  );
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

/* ------------------- as faltas do critico de completude ----------------- */

/*
 * DEZ FALTAS APONTADAS EM 17/09/2026, cada uma com arquivo:linha. Nenhuma
 * quebra em compilacao; cada promessa abaixo reprova sozinha. As regras de
 * override vivem em `billing-v2.css`, escopadas a `.bil-detail` ou a
 * `.billing-center`, porque os componentes de dentro (formulario de receber,
 * divisao, ajustes) sao compartilhados com o painel de Mesas e nao mudam.
 */
const reduzido = () =>
  folha.slice(folha.indexOf("@media (prefers-reduced-motion: reduce)"));
/* Um `@keyframes` inteiro, ate a chave que fecha o bloco externo. */
const quadros = (nome) => {
  const inicio = folha.indexOf(`@keyframes ${nome}`);
  assert.notEqual(inicio, -1, `a folha perdeu @keyframes ${nome}`);
  return folha.slice(inicio, folha.indexOf("\n}", inicio) + 2);
};

test("o formulario de receber fala a lingua da fila: 44px e o tom cheio", () => {
  assert.match(
    bloco(folha, ".commerce-v2 .bil-detail .payment-form-actions button {"),
    /min-block-size: 2\.75rem;/,
    "a folha compartilhada da 2,5 rem; o override precisa devolver o piso",
  );
  const primario = bloco(
    folha,
    ".commerce-v2 .bil-detail .payment-form-actions button.is-primary {",
  );
  assert.match(primario, /background: var\(--bil-fill\);/);
  assert.match(primario, /border-color: var\(--bil-fill\);/);
  assert.match(primario, /color: var\(--ros-text-inverse\);/);
  assert.match(
    bloco(folha, ".commerce-v2 .bil-detail .payment-form-heading,"),
    /\.payment-form-heading span \{\s*color: var\(--bil-ink\);/,
  );
  assert.doesNotMatch(
    folha,
    /\.payment-form-heading \{\s*color: var\(--ros-brand-strong\);/,
    "o cabecalho do formulario voltou para a marca",
  );
  /* Sem handler no componente compartilhado, sem brasa na folha. */
  assert.doesNotMatch(folha, /payment-form-actions[^{]*\.is-pressed/);
});

test("a barra de filtros nao cai abaixo de 44px na densidade compacta", () => {
  /* No CODIGO: o comentario da folha cita o token para explicar o defeito. */
  assert.doesNotMatch(
    semComentarios(folha),
    /--ros-control-md/,
    "o token de controle vale 2,375 rem no compacto; o piso daqui e fixo",
  );
  const busca = bloco(folha, ".billing-center .billing-search {");
  assert.match(busca, /min-block-size: 2\.75rem;/);
  assert.match(busca, /border-radius: var\(--ros-radius-pill\);/);
  assert.match(
    bloco(folha, ".billing-center .billing-search:focus-within {"),
    /box-shadow: var\(--ros-focus-ring\);/,
  );
  assert.match(
    bloco(folha, ".billing-center .billing-toolbar select {"),
    /min-block-size: 2\.75rem;/,
  );
  assert.match(
    bloco(folha, ".billing-center .billing-toolbar select:focus-visible {"),
    /box-shadow: var\(--ros-focus-ring\);/,
  );
  const atualizar = bloco(folha, ".billing-center .billing-refresh-button {");
  assert.match(atualizar, /min-inline-size: 2\.75rem;/);
  assert.match(atualizar, /min-block-size: 2\.75rem;/);
  assert.match(
    bloco(folha, ".billing-center .billing-refresh-button:focus-visible {"),
    /box-shadow: var\(--ros-focus-ring\);/,
  );
  assert.match(barra, /className="billing-search"/);
  assert.match(barra, /className="billing-refresh-button"/);
  /* O icone gira enquanto reconsulta, e a folha da Conta tem a regra. */
  assert.match(barra, /className=\{refreshing \? "is-spinning" : ""\}/);
  assert.match(
    bloco(folha, ".billing-center .is-spinning {"),
    /animation: bil-spin var\(--ros-duration-story\) linear infinite;/,
  );
  assert.match(quadros("bil-spin"), /transform: rotate\(360deg\);/);
  assert.match(
    bloco(reduzido(), ".billing-center .is-spinning,"),
    /animation: none;/,
  );
});

test("divisao e ajustes: 44px, e o quinhao selecionado no tom da conta", () => {
  assert.match(
    bloco(
      folha,
      ".commerce-v2 .bil-detail .bill-split-builder :where(input, select, button),",
    ),
    /\.bill-adjustment-form :where\(input, select, button\) \{\s*min-block-size: 2\.75rem;/,
  );
  const selecionado = bloco(
    folha,
    ".commerce-v2 .bil-detail .bill-split-options label.is-selected {",
  );
  assert.match(selecionado, /border-color: var\(--bil-tone\);/);
  assert.match(
    selecionado,
    /background: color-mix\(in srgb, var\(--bil-tone\) 12%, var\(--ros-surface\)\);/,
  );
  assert.match(selecionado, /color: var\(--bil-ink\);/);
  assert.doesNotMatch(selecionado, /--ros-brand/);
  assert.match(
    folha,
    /label\.is-selected\s+:where\(span, strong\) \{\s*color: var\(--bil-ink\);/,
    "o nome e o valor do quinhao selecionado perderam a tinta do motivo",
  );
  const divisao = semComentarios(ler(billing, "BillSplitPanel.tsx"));
  assert.match(
    divisao,
    /className=\{selectedId === split\.id \? "is-selected" : ""\}/,
  );
});

test("o cabecalho do detalhe tem UM selo: o do motivo, no tom", () => {
  assert.doesNotMatch(
    painel,
    /BillStatusPill/,
    "o selo generico duplicava o do motivo com outro vocabulario de cor",
  );
  const inicio = painel.indexOf('<div className="bil-detail-meta">');
  assert.notEqual(inicio, -1);
  const meta = painel.slice(inicio, painel.indexOf("</div>", inicio));
  assert.equal(meta.split('className="bil-pill"').length - 1, 1);
});

test("o numero grande do topo rola em vez de trocar seco", () => {
  assert.match(
    heroi,
    /import \{ RollingNumber \} from "\.\.\/\.\.\/ui\/components\/RollingNumber";/,
  );
  assert.match(
    heroi,
    /<strong>\s*<RollingNumber value=\{formatMoney\(outstanding\.owedCents\)\} \/>\s*<\/strong>/,
  );
  /* O componente respeita o movimento reduzido na folha dele. */
  const rolo = ler(lib, "..", "ui", "components", "rolling-number.css");
  assert.match(
    rolo,
    /@media \(prefers-reduced-motion: reduce\) \{\s*\.ros-roll-stack \{\s*transition: none;/,
  );
});

test("o painel de detalhe entra, e chega pronto sob movimento reduzido", () => {
  /* Sem a chave o `aside` nao remonta e a entrada correria uma vez so. */
  assert.match(
    painel,
    /<aside\s+key=\{bill\.id\}\s+className="bill-detail-panel bil-detail"/,
  );
  assert.match(
    bloco(folha, ".commerce-v2 .bil-detail {"),
    /animation: bil-detail-in var\(--ros-duration-context\) var\(--ros-ease-enter\);/,
  );
  const entrada = quadros("bil-detail-in");
  assert.match(entrada, /opacity: 0;\s*transform: translateY\(0\.5rem\);/);
  assert.doesNotMatch(entrada, /scale\(/, "escala num painel que rola salta");
  assert.match(
    bloco(reduzido(), ".commerce-v2 .bil-detail {"),
    /animation: none;/,
  );
});

test("o ponto ao vivo respira no compositor, em cor de sucesso", () => {
  assert.match(
    centro,
    /className=\{realtimeActive \? "billing-live is-active" : "billing-live"\}/,
  );
  assert.match(
    bloco(folha, ".billing-center .billing-live.is-active i {"),
    /background: var\(--ros-success\);/,
  );
  assert.match(
    bloco(folha, ".billing-center .billing-live.is-active i::after {"),
    /animation: bil-live-breathe 2\.4s var\(--ros-ease-standard\) infinite;/,
  );
  const anel = quadros("bil-live-breathe");
  assert.match(anel, /opacity: 0\.75;\s*transform: scale\(0\.6\);/);
  assert.doesNotMatch(
    anel,
    /box-shadow|background|color:/,
    "o anel anima so o que o compositor anima",
  );
  assert.doesNotMatch(semComentarios(folha), /rgba\(/, "halo em rgba cru");
  assert.match(
    bloco(reduzido(), ".billing-center .billing-live.is-active i::after,"),
    /animation: none;/,
  );
});

test("o painel vazio e a caixa tracejada da lista vazia, sem voltar por cima dela no estreito", () => {
  assert.match(painel, /className="bill-detail-panel bil-detail is-empty"/);
  const vazio = bloco(folha, ".commerce-v2 .bil-detail.is-empty {");
  assert.match(vazio, /border: 1px dashed var\(--ros-border\);/);
  assert.match(vazio, /color: var\(--ros-text-soft\);/);
  assert.match(vazio, /min-block-size: \d+rem;/);
  assert.doesNotMatch(
    vazio,
    /\bdisplay:/,
    "abaixo de 760 px a folha legada esconde o vazio por display; uma declaracao aqui, mais pesada, o traria de volta",
  );
  assert.match(
    bloco(folha, ".bil-empty {"),
    /border: 1px dashed var\(--ros-border\);/,
  );
});

test("o esqueleto da lista tem a forma do que vem: faixa muda e linhas de 3,5 rem em cascata", () => {
  const lista = semComentarios(ler(billing, "BillsList.tsx"));
  const esqueleto = lista.slice(
    lista.indexOf("if (loading) {"),
    lista.indexOf("if (bands.length === 0)"),
  );
  assert.match(esqueleto, /className="bil-band-head"/);
  assert.match(esqueleto, /className="bil-rows ros-cascade"/);
  assert.match(esqueleto, /<Skeleton height="3\.5rem"/);
  assert.doesNotMatch(
    esqueleto,
    /height=\{64\}/,
    "as barras de 64 px sem faixa",
  );
  assert.match(bloco(folha, ".bil-row-btn {"), /min-block-size: 3\.5rem;/);
});

test("os dois vazios de dentro do painel sao a mesma caixa", () => {
  assert.match(
    folha,
    /\.bil-inline-empty,\s*\.commerce-v2 \.bil-detail \.billing-inline-empty \{/,
  );
  const itens = semComentarios(ler(billing, "BillItemsList.tsx"));
  assert.match(itens, /className="billing-inline-empty"/);
  assert.match(painel, /className="bil-inline-empty"/);
});

/* ------------------ as seis faltas do segundo critico (17/09) ----------- */

test("a devolucao pelo provedor fala a lingua da fila, sem mexer no estorno", () => {
  /*
   * A cobranca e uma linha de `.bil-pay-list` com o tom do trilho; a
   * confirmacao e `.bil-confirm` vermelha (dinheiro saindo) e os botoes sao
   * `.bil-btn` com brasa. O que NAO muda: a trava por ref, o piso de tres
   * caracteres do motivo e a chamada `refundCharge` com o motivo.
   */
  const secao = painel.slice(
    painel.indexOf("function ProviderRefundSection("),
    painel.indexOf("export function BillDetailPanel("),
  );
  assert.match(secao, /<ul className="bil-pay-list">/);
  assert.match(secao, /data-method=\{tomDoTrilho\(charge\.rail\)\}/);
  assert.match(
    secao,
    /className="billing-confirmation bil-confirm bil-refund-actions"\s*data-tone="danger"/,
  );
  assert.match(secao, /className="bil-btn is-danger"/);
  assert.match(secao, /className="bil-confirm-reason"/);
  assert.doesNotMatch(
    secao,
    /ds-btn|bill-payments-list|bill-adjustment-form|className="is-primary"/,
    "o vocabulario antigo voltou para a secao de devolucao",
  );
  assert.match(secao, /if \(enviandoRef\.current \|\| !token\) return;/);
  assert.match(secao, /if \(razao\.length < 3\) return;/);
  assert.match(
    secao,
    /api\.payments\.refundCharge\(token, charge\.id, \{\s*reason: razao,\s*\}\)/,
  );
  assert.match(
    secao,
    /!canReverse \|\| enviando \|\| motivo\.trim\(\)\.length < 3/,
  );
  assert.match(
    bloco(folha, ".bil-pay-list .bil-refund-actions {"),
    /grid-column: 1 \/ -1;/,
  );
  for (const tom of ["pix", "card"]) {
    assert.ok(folha.includes(`.bil-pay-list li[data-method="${tom}"]`));
  }
});

test("estado e periodo sao chips com o tom da linha, e o servidor recebe o mesmo query", () => {
  /*
   * Os selects de estado e periodo viraram chips (`.bil-chip`, 44 px, brasa,
   * `aria-pressed`); mesa e ordenacao continuam selects porque tem dezenas e
   * sete opcoes. Os VALORES sao os mesmos: `listQueryParams` continua lendo
   * `filters.status`, `filters.period` (via `closedFrom`), `filters.tableId`
   * e `filters.sort`.
   */
  assert.equal(barra.split("<select").length - 1, 2, "mesa e ordenacao");
  assert.equal(barra.split('className="bil-chips"').length - 1, 2);
  assert.match(barra, /aria-label=\{t\("billing\.toolbar\.statusAria"\)\}/);
  assert.match(barra, /aria-label=\{t\("billing\.toolbar\.periodAria"\)\}/);
  assert.match(barra, /onClick=\{\(\) => onChange\(\{ status: "ALL" \}\)\}/);
  assert.match(barra, /onClick=\{\(\) => onChange\(\{ status \}\)\}/);
  assert.match(
    barra,
    /onClick=\{\(\) => onChange\(\{ period: period\.value \}\)\}/,
  );
  assert.match(barra, /data-tone=\{STATUS_TONE\[status\]\}/);
  assert.match(
    barra,
    /PAID: "closing",\s*CLOSED: "settled",\s*CANCELLED: "settled"/,
  );
  for (const valor of ["today", "24h", "7d"]) {
    assert.ok(barra.includes(`value: "${valor}"`), `periodo ${valor}`);
  }
  for (const tom of ["closing", "settled"]) {
    assert.ok(folha.includes(`.bil-chip[data-tone="${tom}"]`), `chip ${tom}`);
  }
  const params = centro.slice(
    centro.indexOf("const listQueryParams"),
    centro.indexOf("const listQuery ="),
  );
  for (const campo of [
    "status: filters.status",
    "tableId: filters.tableId",
    "sort: filters.sort",
    "closedFrom: periodRange.from",
  ]) {
    assert.ok(params.includes(campo), `o query perdeu ${campo}`);
  }
  assert.match(bloco(folha, ".bil-chips {"), /flex-wrap: wrap;/);
  assert.match(
    bloco(folha, ".billing-center .billing-toolbar {"),
    /flex-wrap: wrap;/,
  );
});

test("a linha do tempo tem ponto e trilho no tom, e o gatilho tem 44px", () => {
  const tempo = semComentarios(ler(billing, "BillTimeline.tsx"));
  assert.match(tempo, /className="bill-timeline bil-timeline"/);
  assert.match(tempo, /data-tone=\{entry\.tone \?\? "neutral"\}/);
  assert.doesNotMatch(
    tempo,
    /timeline-\$\{/,
    "as classes genericas da folha legada",
  );
  assert.match(
    bloco(folha, ".commerce-v2 .bil-detail .bil-timeline summary {"),
    /min-block-size: 2\.75rem;/,
  );
  assert.match(
    bloco(
      folha,
      ".commerce-v2 .bil-detail .bil-timeline summary:focus-visible {",
    ),
    /box-shadow: var\(--ros-focus-ring\);/,
  );
  const evento = bloco(
    folha,
    ".commerce-v2 .bil-detail .bil-timeline article {",
  );
  assert.match(
    evento,
    /--bil-event: var\(--bil-tone\);/,
    "o evento da conta e no tom da conta",
  );
  assert.match(evento, /border-inline-start: 0\.25rem solid/);
  assert.match(
    bloco(folha, ".commerce-v2 .bil-detail .bil-timeline article::before {"),
    /background: var\(--bil-event\);/,
  );
  for (const [tom, token] of [
    ["info", "--ros-info-strong"],
    ["warning", "--ros-warning"],
    ["success", "--ros-success"],
  ]) {
    assert.match(
      bloco(
        folha,
        `.commerce-v2 .bil-detail .bil-timeline article[data-tone="${tom}"] {`,
      ),
      new RegExp(`--bil-event: var\\(${token}\\);`),
    );
  }
});

test("o dialogo do Pix nasce no botao que o abriu, e chega pronto sem movimento", () => {
  const pix = semComentarios(ler(billing, "PixChargeButton.tsx"));
  assert.match(
    pix,
    /import \{ applyPressOrigin, readRecentPressOrigin \} from "\.\.\/\.\.\/ui\/press-origin";/,
  );
  /*
   * A cobranca vai a rede antes de o dialogo montar, e leva mais que os
   * 800 ms de validade do toque: a origem e lida no clique e chega por prop.
   */
  assert.match(
    pix,
    /pressOrigin\.current = readRecentPressOrigin\(\);/,
    "a origem do toque e lida no clique, antes da cobranca ir a rede",
  );
  assert.match(
    pix,
    /origin=\{pressOrigin\.current\}/,
    "o dialogo recebe a origem por prop",
  );
  assert.match(
    pix,
    /useLayoutEffect\(\(\) => \{\s*if \(dialogRef\.current\) applyPressOrigin\(dialogRef\.current, origin\);\s*\}, \[\]\);/,
  );
  assert.match(
    pix,
    /useDialogLifecycle\(dialogRef, onClose\);/,
    "Escape e foco de volta",
  );
  assert.match(pix, /className="doc-modal-backdrop pix-dialog-backdrop"/);
  assert.match(pix, /className="doc-modal pix-dialog"/);
  const dialogo = bloco(folha, ".pix-dialog {");
  assert.match(
    dialogo,
    /transform-origin: var\(--ros-origin-x, 50%\) var\(--ros-origin-y, 50%\);/,
  );
  assert.match(
    dialogo,
    /animation: bil-dialog-in var\(--ros-duration-spring\) var\(--ros-ease-spring\)/,
  );
  assert.match(
    bloco(folha, ".pix-dialog-backdrop {"),
    /animation: bil-backdrop-in/,
  );
  assert.match(
    quadros("bil-dialog-in"),
    /opacity: 0;\s*transform: scale\(0\.88\) translateY\(0\.5rem\);/,
  );
  assert.match(
    reduzido(),
    /\.pix-dialog-backdrop,\s*\.pix-dialog,[\s\S]*?animation: none;/,
  );
  /* A casca legada nao foi tocada: continua sem entrada nenhuma. */
  const documentos = ler(lib, "..", "documents.print.css");
  assert.doesNotMatch(documentos, /@keyframes/);
});

test("no estreito a folha do detalhe sobe na mola de gaveta", () => {
  const estreito = folha.slice(folha.indexOf("@media (max-width: 760px) {"));
  assert.match(
    estreito,
    /\.commerce-v2 \.bil-detail:not\(\.is-empty\) \{\s*animation: bil-sheet-in var\(--ros-duration-drawer\) var\(--ros-ease-drawer\)/,
  );
  const subida = quadros("bil-sheet-in");
  assert.match(subida, /opacity: 0;\s*transform: translateY\(1\.5rem\);/);
  assert.doesNotMatch(subida, /scale\(/);
  assert.match(
    reduzido(),
    /\.commerce-v2 \.bil-detail:not\(\.is-empty\),\s*\.commerce-v2 \.bil-detail \{\s*animation: none;/,
  );
});
