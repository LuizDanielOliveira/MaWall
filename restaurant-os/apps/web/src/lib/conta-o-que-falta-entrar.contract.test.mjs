import assert from "node:assert/strict";
import { readFileSync } from "../../../../scripts/lib/read-contract-source.mjs";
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
const ler = (...partes) =>
  readFileSync(join(...partes), "utf8").replace(/\r\n/g, "\n");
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
// This route sees core plus its own part, not unrelated route catalogs.
const billingCatalog = (locale) => [
  ler(lib, "..", "i18n", "locales", `${locale}.ts`),
  ler(lib, "..", "i18n", "locales", "parts", `${locale}.billing.ts`),
].join("\n");
const ptBR = billingCatalog("pt-BR");
const enUS = billingCatalog("en-US");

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
  /*
   * Os chips moram no livro (BillingHero.tsx), na linha da busca. Na fila
   * ("a receber") nao existe conta fechada, e no historico nao existe conta
   * aberta; o periodo so aparece no historico, onde ele significa `closedAt`.
   */
  assert.match(
    heroi,
    /live: \["OPEN", "PAYMENT_REQUESTED", "PARTIALLY_PAID", "PAID"\]/,
  );
  assert.match(heroi, /closed: \["CLOSED", "CANCELLED"\]/);
  assert.match(
    heroi,
    /filters\.scope === "closed" && \(/,
    "o periodo so aparece no historico, onde ele significa `closedAt`",
  );
  /*
   * O recorte em si e um CHIP na linha dos chips ("Historico", ligado =
   * historico, desligado = fila), na mesma lingua dos filtros de estado; o
   * rodape do livro e so a paginacao, como o mockup.
   */
  assert.match(heroi, /onChange\(\{ scope: "live", status: "ALL" \}\)/);
  assert.match(heroi, /onChange\(\{ scope: "closed", status: "ALL" \}\)/);
  assert.match(
    heroi,
    /data-scope="closed"\s*aria-pressed=\{filters\.scope === "closed"\}/,
  );
  assert.doesNotMatch(barra, /scope/, "o rodape nao recorta mais nada");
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
   * O tom que pinta a COLUNA nem sempre pode pintar o FUNDO sob texto
   * invertido, e nunca pode ser um color-mix (o portao do navegador le so
   * rgb()). Por isso o preenchimento e uma variavel separada, sempre um
   * token SOLIDO: a parcial e ambar (`--ros-warning`, 5,6:1 com branco no
   * claro), e a tinta do texto sobre a tinta de 14 % e a forte.
   */
  const parcial = bloco(folha, '.bil-row[data-reason="partial"] {');
  assert.match(parcial, /--bil-fill: var\(--ros-warning\);/);
  assert.match(parcial, /--bil-ink: var\(--ros-warning-strong\);/);
  assert.doesNotMatch(
    semComentarios(folha),
    /--bil-fill: color-mix/,
    "fundo cheio em color-mix mede 1,00:1 no portao",
  );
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
  /* E nem rgba: uma sombra ou um halo "so desta vez" nasce fora dos temas. */
  assert.doesNotMatch(
    semComentarios(folha),
    /rgba\(/,
    "cor crua fora dos tokens",
  );
});

/* --------------------------- a cor que significa ------------------------ */

/*
 * O DESENHO APROVADO PELO DONO (17/09/2026, "a tela nova"): coluna esquerda
 * de 4 px e estado, um tom por conta que se propaga ao selo, ao valor que
 * falta, a barra e ao botao "Receber"; chips com tom proprio; a fila rola
 * por dentro. Nada disto quebra em compilacao; cada promessa abaixo reprova
 * sozinha.
 */
const cartao = semComentarios(ler(billing, "BillCard.tsx"));
const heroi = semComentarios(ler(billing, "BillingHero.tsx"));
const painel = semComentarios(ler(billing, "BillDetailPanel.tsx"));
const selo = semComentarios(ler(billing, "bill-badge.ts"));

test("a coluna de estado e a borda esquerda do proprio tiquete, em 0,25 rem", () => {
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
  /*
   * ANEL = MARCA (selecao), COLUNA = ESTADO. O vermelho da marca nao e
   * estado: so o anel de 2 px do tiquete escolhido, sobre a superficie
   * elevada e com a sombra — e o atributo que o liga sai do TSX. Apagar o
   * `box-shadow` deixava a folha em 46/46.
   */
  const escolhido = bloco(folha, '.bil-row[data-selected="true"] {');
  assert.match(escolhido, /0 0 0 2px var\(--ros-brand\)/, "o anel da marca");
  assert.match(escolhido, /background: var\(--ros-surface-raised\);/);
  assert.match(escolhido, /var\(--ros-shadow-md\)/);
  assert.match(cartao, /data-selected=\{selected \? "true" : undefined\}/);
  /*
   * O anel vive FORA do tiquete e a fila recorta o que sai dela: a regiao de
   * rolagem devolve 2 px de folga por margem negativa, para que o tiquete
   * meca os 540 px do livro e o anel nao seja cortado.
   */
  const rolagem = bloco(folha, ".bil-list-scroll {");
  assert.match(rolagem, /margin-inline: -0\.125rem;/);
  assert.match(rolagem, /padding: 0\.125rem 0\.125rem 0\.5rem;/);
  assert.doesNotMatch(
    rolagem,
    /scrollbar-gutter: stable/,
    "a calha reservada roubava 10 px do tiquete mesmo sem rolagem",
  );
  /*
   * Atributo emitido sem seletor na folha e promessa que a tela nao cumpre:
   * a faixa vive no fio da fila (BillsList, `data-band` da secao), nao no
   * tiquete.
   */
  assert.doesNotMatch(cartao, /data-band=/);
  const lista = semComentarios(ler(billing, "BillsList.tsx"));
  assert.match(lista, /data-band=\{group\.id\}/);
});

test("o tom se propaga: selo, valor que falta, barra e o botao Receber", () => {
  /*
   * Cada bloco e FATIADO: exigir so que o seletor exista deixava passar uma
   * folha em que o selo voltasse a `--ros-text` e o tom parasse na coluna.
   * Trocar `var(--bil-ink)` por `var(--ros-text)` em qualquer um destes tem
   * de reprovar aqui.
   */
  const pill = bloco(folha, ".bil-pill {");
  assert.match(pill, /color: var\(--bil-ink\);/, ".bil-pill perdeu a tinta");
  assert.match(
    pill,
    /var\(--bil-tone\) 14%/,
    ".bil-pill perdeu a tinta de fundo de 14 % do tom",
  );
  assert.match(bloco(folha, ".bil-pill i {"), /background: var\(--bil-tone\);/);
  assert.match(
    bloco(folha, ".bil-money strong {"),
    /color: var\(--bil-ink\);/,
    "o valor que falta perdeu a tinta do motivo",
  );
  assert.match(
    bloco(folha, ".bil-progress-track i {"),
    /background: var\(--bil-fill\);/,
  );
  assert.match(
    folha.slice(folha.indexOf(".bil-btn.is-primary,")),
    /border-color: var\(--bil-fill\);\s*background: var\(--bil-fill\);\s*color: var\(--ros-text-inverse\);/,
    "o botao Receber perdeu o tom cheio",
  );
  assert.match(cartao, /className="bil-pill"/);
  assert.match(cartao, /className="bil-num"/);
  assert.match(cartao, /className="bil-money"/);
  /* O codigo e identidade apagada em mono, nao mais uma caixa tingida. */
  assert.match(bloco(folha, ".bil-num {"), /color: var\(--ros-text-muted\);/);
  /* O mesmo `data-reason` no recibo: a mesma conta, a mesma regra. */
  assert.match(painel, /classifyBill\(bill, now\)/);
  assert.match(painel, /data-reason=\{entry\.reason\}/);
  assert.match(painel, /className="bil-btn is-primary bil-primary"/);
});

test("o roxo da conta pedida tem tinta propria, porque o puro reprova no escuro", () => {
  /*
   * MEDIDO (17/09/2026), compondo superficie -> 14 % do tom -> texto, com os
   * hex de tokens.css: `--ros-table-payment` puro sobre o selo da 4,39:1 no
   * escuro. 80 % do tom com 20 % de `--ros-text` da 5,2:1 no escuro e 6,5:1
   * no claro. A mistura com o TEXTO (e nao com um hex) e o que faz a tinta
   * afastar-se da superficie nos dois temas.
   */
  const tinta =
    /--bil-ink: color-mix\(in srgb, var\(--ros-table-payment\) 80%, var\(--ros-text\)\);/;
  assert.match(bloco(folha, '.bil-row[data-reason="requested"] {'), tinta);
  assert.match(bloco(folha, '.bil-detail[data-reason="requested"] {'), tinta);
  assert.match(bloco(folha, '.bil-chip[data-tone="requested"] {'), tinta);
  assert.match(
    folha,
    /4,39:1 \/ 5,40:1/,
    "a folha registra a medida SOBRE A LINHA TINGIDA, nao sobre a superficie",
  );
});

test("a esquecida respira na coluna, o atraso respira no tempo, e tudo para sob movimento reduzido", () => {
  /*
   * A ESQUECIDA E DEFEITO (e pago a mais tambem): a coluna de 4 px vai do
   * tom cheio ao tom diluido em 2,4 s. O ATRASO (a espera do motivo passa
   * dos 25 min, `LATE_WAIT_MINUTES`) respira no proprio pedaco de tempo do
   * selo, que carrega `data-late` — no tiquete e no recibo, pelo mesmo
   * `describeBillBadge`.
   */
  assert.match(folha, /@keyframes bil-breathe/);
  /*
   * TRES RESPIRACOES E PARA (rodada 3 do Mac Intel, 04/10/2026): o pulso
   * infinito mantinha o compositor desenhando com a tela parada (no MacBook
   * Intel do dono, GPU a 93-95%). A coluna continua no tom do defeito; a
   * respiracao recomeca quando o tiquete volta a ser defeito.
   */
  assert.match(
    bloco(folha, '.bil-row[data-reason="forgotten"],'),
    /animation: bil-breathe 2\.4s var\(--ros-ease-standard\) 3;/,
  );
  /*
   * NA FILA, O DEFEITO CASCATEIA E RESPIRA — numa lista, as duas. Medido na
   * sonda do dist: com uma regra so de `animation`, a esquecida chegava seca
   * (a respiracao apagava a cascata) e o pago a mais que era o PRIMEIRO da
   * fila herdava `animation-name: ros-cascade-lead` do lead (0,3,0) sobre a
   * duracao e o `infinite` da respiracao (0,2,0): quicava para sempre e a
   * coluna nao respirava. A regra do defeito na fila tem a mesma
   * especificidade da do lead, por isso vem DEPOIS dela; o lead de defeito
   * tem a sua propria, com os dois nomes.
   */
  const defeitoNaFila = bloco(
    folha,
    '.bil-queue .bil-row[data-reason="forgotten"],',
  );
  assert.match(
    defeitoNaFila,
    /animation:\s*ros-cascade-in var\(--ros-duration-spring\) var\(--ros-ease-spring\) both,\s*bil-breathe 2\.4s var\(--ros-ease-standard\) 3;/,
  );
  assert.match(
    defeitoNaFila,
    /animation-delay:\s*calc\(var\(--ros-stagger, 60ms\) \* var\(--ros-cascade-i, 0\)\),\s*0s;/,
  );
  assert.ok(
    folha.indexOf('.bil-queue .bil-row[data-reason="forgotten"],') >
      folha.indexOf('.bil-queue .bil-row[data-cascade="lead"] {'),
    "mesma especificidade: a regra do defeito na fila precisa vir depois da do lead",
  );
  assert.match(
    bloco(
      folha,
      '.bil-queue .bil-row[data-cascade="lead"][data-reason="forgotten"],',
    ),
    /\.bil-queue \.bil-row\[data-cascade="lead"\]\[data-reason="overpaid"\] \{\s*animation-name: ros-cascade-lead, bil-breathe;/,
  );
  /* As duas formas pesam mais que `.bil-queue .bil-row`: o reduzido lista-as. */
  assert.match(
    reduzido(),
    /\.bil-queue \.bil-row\[data-reason="forgotten"\],\s*\.bil-queue \.bil-row\[data-reason="overpaid"\],\s*\.bil-queue \.bil-row\[data-cascade="lead"\]\[data-reason="forgotten"\],\s*\.bil-queue \.bil-row\[data-cascade="lead"\]\[data-reason="overpaid"\],[\s\S]*?animation: none;/,
  );
  assert.match(
    quadros("bil-breathe"),
    /border-inline-start-color: color-mix\(\s*in srgb,\s*var\(--bil-tone\) 40%,\s*transparent\s*\);/,
  );
  const tempo =
    /data-late=\{\s*detail === badge\.waited && entry\.late \? "true" : undefined\s*\}/;
  assert.match(cartao, tempo);
  assert.match(painel, tempo);
  assert.match(folha, /@keyframes bil-late-breath/);
  assert.match(
    bloco(folha, '.bil-wait[data-late="true"] {'),
    /animation: bil-late-breath 3s/,
  );
  /* Atributo sem seletor nao existe: o `<li>` ja nao carrega `data-late`. */
  assert.doesNotMatch(
    cartao,
    /className="bil-row"[\s\S]*?data-late=\{entry\.late \? "true" : undefined\}/,
  );
  assert.match(
    reduzido(),
    /\.bil-row\[data-reason="forgotten"\],\s*\.bil-row\[data-reason="overpaid"\],\s*\.bil-wait\[data-late="true"\][\s\S]*?animation: none;/,
  );
  assert.match(reduzido(), /::view-transition-group\(\.bil-queue-row\)/);
  /*
   * A BARRA "JA ENTROU / FALTA" ANDA quando um pagamento entra (a largura
   * transita) e PARA sob movimento reduzido — o BRIEF pede as duas coisas.
   */
  assert.match(
    bloco(folha, ".bil-progress-track i {"),
    /transition: inline-size var\(--ros-duration-context\)/,
  );
  assert.match(reduzido(), /\.bil-progress-track i \{\s*transition: none;/);
  /*
   * A CASCATA DOS TIQUETES E DESTA FOLHA E DESLIGA AQUI. ui/components.css
   * escreve o bloco reduzido de `.ros-cascade > *` ANTES da regra normal —
   * mesma especificidade, a ultima vence — entao confiar nele deixava os
   * tiquetes cascateando com a preferencia ligada. A tranca e a da Conta:
   * a regra dos tiquetes e a do esqueleto zeram no bloco reduzido daqui.
   */
  assert.match(
    bloco(folha, ".bil-queue .bil-row {"),
    /animation: ros-cascade-in var\(--ros-duration-spring\)/,
  );
  assert.match(
    reduzido(),
    /\.bil-queue \.bil-row,\s*\.bil-rows\.ros-cascade > \*,[\s\S]*?animation: none;/,
  );
  /*
   * O primeiro tiquete tem regra propria de `animation-name` (pousa), mais
   * especifica que `.bil-queue .bil-row`: sem ele no bloco reduzido, so ele
   * continuava animando. Medido na sonda do dist com a preferencia ligada.
   */
  assert.match(
    reduzido(),
    /\.bil-queue \.bil-row\[data-cascade="lead"\],\s*\.bil-queue \.bil-row,/,
  );
});

test("o recibo carrega a coluna de estado da conta: 4 px no tom, superficie elevada, sombra", () => {
  const recibo = bloco(folha, ".bil-rc {");
  assert.match(
    recibo,
    /border-inline-start: 0\.25rem solid var\(--bil-tone\);/,
  );
  assert.match(recibo, /background: var\(--ros-surface-raised\);/);
  assert.match(recibo, /box-shadow: var\(--ros-shadow-md\);/);
  assert.match(recibo, /border-radius: 0\.875rem;/, "raio de 14 px");
  assert.match(painel, /className="bil-detail bil-rc"/);
  /* O recibo vazio nao tem conta, logo nao tem coluna. */
  assert.match(
    bloco(folha, ".bil-rc.is-empty {"),
    /border-inline-start-color: transparent;/,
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
  /* 26 em 17/09/2026 (a tela nova): tiquete, chips, as setas e o atualizar
     do rodape, o recorte, a fita, e no recibo fechar, os 4 primarios, as
     pilulas, o mini de ajuste, a folha e as confirmacoes. Menos que 20 e
     handler que alguem tirou sem tirar a brasa da folha. */
  assert.ok(
    handlers >= 20,
    `a tela tinha 26 handlers de brasa; achei ${handlers}`,
  );

  /* O inverso: regra sem handler e brasa que nunca acende. */
  const regras = [...folha.matchAll(/\.([a-z0-9-]+)\.is-pressed::after/g)].map(
    (m) => m[1],
  );
  assert.ok(regras.length >= 7);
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
    assert.match(
      reduzido(),
      new RegExp(`\\.${classe}::after[\\s\\S]*?transition: none;`),
      `.${classe}::after esmaece mesmo com movimento reduzido`,
    );
  }
  /* Circulo cheio e desfocado, nao gradiente: a folha e superficie plana. */
  assert.match(folha, /\.bil-row-btn::after,[\s\S]*?filter: blur\(1rem\);/);
  assert.doesNotMatch(folha, /radial-gradient/);
});

test("cada chip tem o tom da linha que ele filtra, e a contagem e do servidor", () => {
  assert.match(heroi, /data-tone=\{STATUS_TONE\[status\]\}/);
  for (const tom of ["open", "requested", "partial", "closing", "settled"]) {
    assert.ok(heroi.includes(`"${tom}"`), `o chip perdeu o tom "${tom}"`);
    assert.ok(
      folha.includes(`.bil-chip[data-tone="${tom}"]`),
      `a folha perdeu o chip "${tom}"`,
    );
  }
  assert.match(folha, /\.bil-chip\[data-tone\]\[aria-pressed="true"\]/);
  /*
   * A contagem vem de `BillsOutstanding.counts`, e so ela: o chip sem campo
   * no endpoint (PAID) sai sem numero, e "esquecida" — que nao e filtro do
   * servidor — nao vira chip. Contar a pagina seria dizer "e isso que existe".
   */
  assert.match(heroi, /counts\[field\]/);
  assert.match(heroi, /count !== undefined && <b>\{count\}<\/b>/);
  assert.doesNotMatch(heroi, /forgotten|\.length/);
  assert.match(bloco(folha, ".bil-chip b {"), /color: var\(--bil-ink\);/);
});

test("a fila e a SUA regiao de rolagem, e a pagina nao cresce com ela", () => {
  /*
   * A captura do dono: "contas ta infinito ali". Trinta tiquetes faziam a
   * pagina crescer 2.300 px e o topo sumia. A fila rola por dentro do livro;
   * o corpo do recibo rola por dentro do recibo; o palco mede o que sobra.
   */
  const rolagem = folha.slice(
    folha.indexOf(".bil-list-scroll {"),
    folha.indexOf(".bil-queue {"),
  );
  assert.match(rolagem, /min-block-size: 0;/);
  assert.match(rolagem, /overflow-y: auto;/);
  const palco = folha.slice(
    folha.indexOf(".bil-stage {"),
    folha.indexOf(".bil-book {"),
  );
  assert.match(palco, /100dvh - var\(--bil-workspace-top/);
  assert.match(
    palco,
    /grid-template-columns: 33\.75rem minmax\(0, 1fr\);/,
    "540 px de livro",
  );
  assert.match(centro, /className="bil-list-scroll"/);
  assert.match(centro, /"--bil-workspace-top"/);
  assert.match(centro, /querySelector<HTMLElement>\("\.bil-stage"\)/);
  assert.match(bloco(folha, ".bil-rc-body {"), /overflow-y: auto;/);
  assert.match(bloco(folha, ".bil-rc {"), /overflow: hidden;/);
  /* Palco largo: o livro cresce para 600 px. */
  assert.match(
    folha.slice(folha.indexOf("@media (min-width: 110rem)")),
    /grid-template-columns: 37\.5rem minmax\(0, 1fr\);/,
  );
});

test("o fio agrupa a pagina, nunca a conta", () => {
  const lista = semComentarios(ler(billing, "BillsList.tsx"));
  assert.doesNotMatch(
    lista,
    /<b>\{queue\[band\]\.length\}<\/b>|<b>\{entries\.length\}<\/b>/,
    "um total por fio seria lido como o total que existe; o fio e da pagina",
  );
  /*
   * O literal acima e so a forma que a tentacao teve da primeira vez. O
   * cabecalho do fio inteiro, do `<h3` ao `</h3>`, nao pode conter contagem
   * alguma — `.length}` em qualquer roupa reprova.
   */
  const inicio = lista.indexOf('<h3 className="bil-band-head">');
  assert.notEqual(inicio, -1, "a lista perdeu o cabecalho de fio");
  const cabecalho = lista.slice(inicio, lista.indexOf("</h3>", inicio));
  assert.doesNotMatch(
    cabecalho,
    /\.length\}/,
    "um total por fio dentro do cabecalho, em qualquer forma",
  );
  assert.doesNotMatch(cabecalho, /\.length\b/);
  /* O fio e um eyebrow e uma linha de 1 px; nunca tingido, nunca contado. */
  assert.match(bloco(folha, ".bil-band-head i {"), /block-size: 1px;/);
  assert.doesNotMatch(folha, /\.bil-band\[data-band="now"\]/);
  /* Tres fios: Agora (dinheiro esperando e paga a fechar), Depois, Feitas. */
  assert.match(lista, /bands: \["now", "closing"\]/);
  assert.match(lista, /bands: \["open"\]/);
  assert.match(lista, /bands: \["done"\]/);
  /*
   * MAS SO O FIO DO RECORTE E DESENHADO VAZIO. O servidor recorta por estado
   * (`statusesForScope`): "a receber" nunca traz conta fechada, entao um
   * "Feitas" vazio ali prometeria algo que aquele recorte nunca cumpre; e o
   * historico nunca traz conta viva. Um fio de outro recorte so aparece se
   * a pagina trouxer algo nele — nada e escondido.
   */
  const servicoDeContas = ler(
    raiz,
    "services",
    "api",
    "src",
    "bills",
    "bills.service.ts",
  );
  assert.match(servicoDeContas, /FINISHED_STATUSES = \[/);
  assert.match(lista, /\{ id: "now", scope: "live", bands/);
  assert.match(lista, /\{ id: "later", scope: "live", bands/);
  assert.match(lista, /\{ id: "done", scope: "closed", bands/);
  assert.match(
    lista,
    /if \(group\.scope !== scope && entries\.length === 0\) return null;/,
  );
  assert.match(centro, /scope=\{filters\.scope\}/);
  /* O fio vazio tem forma: tracejado forte, icone e frase curta. */
  assert.match(lista, /t\(`billing\.book\.empty\.\$\{group\.id\}`\)/);
  assert.match(
    bloco(folha, ".bil-empty {"),
    /border: 1px dashed var\(--ros-border-strong\);/,
  );
  assert.match(
    ptBR,
    /done: "Nada fechado ainda — a primeira conta recebida do turno aparece aqui\.",/,
  );
});

test("a saida da conta esquecida so existe onde o servidor a tem", () => {
  /*
   * `PATCH /bills/:id/close` exige PAID; `force` so vai para a auditoria.
   * `PATCH /orders/:id/cancel` cancela a conta direta sem pagamento — e por
   * isso o recibo so oferece cancelar a conta esquecida, direta, sem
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
  /* No rodape, como pilula de perigo — e a confirmacao sobe na folha. */
  assert.match(
    painel,
    /cancelOrderAvailable && \(\s*<button[\s\S]*?className="bil-btn is-danger"/,
  );
  assert.match(painel, /openConfirmation\("cancel-order"\)/);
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
    /* O detalhe do selo: "falta R$", "N pessoas" — com plural. */
    for (const chave of ["stillDue:", "people_one:", "people_other:"]) {
      assert.ok(
        bloco.includes(chave),
        `${idioma}: billing.queue perdeu ${chave}`,
      );
    }
    /* O livro: fios, vazios e a paginacao real. */
    const livro = catalogo.slice(
      catalogo.indexOf("    book: {", raizBilling),
      inicio,
    );
    for (const chave of [
      "now:",
      "later:",
      "done:",
      "range:",
      "liveBills_one:",
    ]) {
      assert.ok(
        livro.includes(chave),
        `${idioma}: billing.book perdeu ${chave}`,
      );
    }
  }
});

test("o rotulo do periodo fala de FECHAMENTO, porque e isso que ele filtra", () => {
  assert.match(ptBR, /periodToday: "Fechadas hoje \(dia da filial\)"/);
  assert.match(enUS, /periodToday: "Closed today \(branch day\)"/);
  /* Os chips do historico ficam num grupo que diz "periodo de fechamento". */
  assert.match(heroi, /aria-label=\{t\("billing\.toolbar\.periodAria"\)\}/);
  assert.match(ptBR, /periodAria: "Período de fechamento"/);
});

/* ------------------- as faltas do critico de completude ----------------- */

/*
 * As regras de override vivem em `billing-v2.css`, escopadas a `.bil-sheet`
 * (a folha que sobe de dentro do rodape do recibo), porque os componentes de
 * dentro (formulario de receber, divisao, ajustes) sao compartilhados com a
 * Vender e nao mudam.
 */
const reduzido = () =>
  folha.slice(folha.indexOf("@media (prefers-reduced-motion: reduce)"));
/* Um `@keyframes` inteiro, ate a chave que fecha o bloco externo. */
const quadros = (nome) => {
  const inicio = folha.indexOf(`@keyframes ${nome}`);
  assert.notEqual(inicio, -1, `a folha perdeu @keyframes ${nome}`);
  return folha.slice(inicio, folha.indexOf("\n}", inicio) + 2);
};

test("o formulario de receber fala a lingua do recibo: 44px e o tom cheio", () => {
  assert.match(
    bloco(folha, ".commerce-v2 .bil-sheet .payment-form-actions button {"),
    /min-block-size: 2\.75rem;/,
    "a folha compartilhada da 2,5 rem; o override precisa devolver o piso",
  );
  const primario = bloco(
    folha,
    ".commerce-v2 .bil-sheet .payment-form-actions button.is-primary {",
  );
  assert.match(primario, /background: var\(--bil-fill\);/);
  assert.match(primario, /border-color: var\(--bil-fill\);/);
  assert.match(primario, /color: var\(--ros-text-inverse\);/);
  assert.match(
    bloco(folha, ".commerce-v2 .bil-sheet .payment-form-heading,"),
    /\.payment-form-heading span \{\s*color: var\(--bil-ink\);/,
  );
  assert.doesNotMatch(
    folha,
    /\.payment-form-heading \{\s*color: var\(--ros-brand-strong\);/,
    "o cabecalho do formulario voltou para a marca",
  );
  /* Sem handler no componente compartilhado, sem brasa na folha. */
  assert.doesNotMatch(folha, /payment-form-actions[^{]*\.is-pressed/);
  /* Os campos: 44 px e o corpo, nao a letra de 9 px da folha legada. */
  assert.match(
    bloco(
      folha,
      ".commerce-v2 .bil-sheet .register-payment-form :is(select, input, textarea) {",
    ),
    /min-block-size: 2\.75rem;/,
  );
});

test("o livro nao cai abaixo de 44px na densidade compacta", () => {
  /* No CODIGO: o comentario da folha cita o token para explicar o defeito. */
  assert.doesNotMatch(
    semComentarios(folha),
    /--ros-control-md/,
    "o token de controle vale 2,375 rem no compacto; o piso daqui e fixo",
  );
  const busca = bloco(folha, ".bil-search {");
  assert.match(busca, /min-block-size: 2\.75rem;/);
  assert.match(busca, /border-radius: var\(--ros-radius-pill\);/);
  assert.match(
    bloco(folha, ".bil-search:focus-within {"),
    /box-shadow: var\(--ros-focus-ring\);/,
  );
  assert.match(bloco(folha, ".bil-select {"), /min-block-size: 2\.75rem;/);
  assert.match(
    bloco(folha, ".bil-select:focus-visible,"),
    /box-shadow: var\(--ros-focus-ring\);/,
  );
  const icone = bloco(folha, ".bil-icon-btn {");
  assert.match(icone, /inline-size: 2\.75rem;/);
  assert.match(icone, /block-size: 2\.75rem;/);
  /* O recorte e um chip (44 px como todo chip); o "mais filtros" e uma pilula de 44 px. */
  assert.match(bloco(folha, ".bil-chip {"), /min-block-size: 2\.75rem;/);
  const maisFiltros = bloco(folha, ".bil-tools-btn {");
  assert.match(maisFiltros, /inline-size: 2\.75rem;/);
  assert.match(maisFiltros, /block-size: 2\.75rem;/);
  assert.match(heroi, /className="bil-search"/);
  assert.match(barra, /className="bil-icon-btn"/);
  assert.match(
    heroi,
    /className="bil-chip"\s*data-tone="settled"\s*data-scope="closed"/,
  );
  assert.match(heroi, /className="bil-tools-btn"/);
  assert.match(heroi, /className="bil-select"/);
  /* O icone gira enquanto reconsulta, e a folha da Conta tem a regra. */
  assert.match(heroi, /className=\{refreshing \? "is-spinning" : ""\}/);
  assert.match(
    bloco(folha, ".billing-center .is-spinning {"),
    /animation: bil-spin var\(--ros-duration-story\) linear infinite;/,
  );
  assert.match(quadros("bil-spin"), /transform: rotate\(360deg\);/);
  assert.match(
    bloco(reduzido(), ".billing-center .is-spinning,"),
    /animation: none;/,
  );
  /* A fita mede 32 px; a acao mede 44 px no dedo, sangrando 6 px para cada
     lado, e recorta a propria brasa (senao o disco de 8rem pinta por cima
     da fita e da barra do app a cada toque). */
  assert.match(bloco(folha, ".bil-ribbon {"), /block-size: 2rem;/);
  const acaoDaFita = bloco(folha, ".bil-ribbon-act {");
  assert.match(acaoDaFita, /block-size: 2\.75rem;/);
  assert.match(acaoDaFita, /margin-block: -0\.375rem;/);
  assert.match(acaoDaFita, /overflow: hidden;/);
  assert.doesNotMatch(folha, /\.bil-ribbon-act::before \{/);
});

test("divisao e ajustes: 44px, e o quinhao selecionado no tom da conta", () => {
  assert.match(
    bloco(
      folha,
      ".commerce-v2 .bil-sheet .bill-split-builder :where(input, select, button),",
    ),
    /\.bill-adjustment-form :where\(input, select, button\) \{\s*min-block-size: 2\.75rem;/,
  );
  const selecionado = bloco(
    folha,
    ".commerce-v2 .bil-sheet .bill-split-options label.is-selected {",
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
  /* Os mesmos componentes, so reposicionados: dentro da folha do recibo. */
  assert.match(
    painel,
    /\(sheet === "receive" \|\| sheet === "split"\) && \(\s*<BillSplitPanel/,
  );
  assert.match(
    painel,
    /sheet === "adjust" && \(\s*<>\s*\{!canAdjust && \(\s*<p className="bil-rc-hint">\s*\{t\("billing\.detail\.noPermission"\)\}\s*<\/p>\s*\)\}\s*<BillAdjustmentsPanel/,
  );
  /*
   * A linha do tempo dos eventos mora NA FOLHA DE AJUSTES, nao na coluna de
   * Pagamentos/Ajustes do recibo, que o mockup desenha so com pagamentos e
   * ajustes. E ELA E AUDITORIA: quem so recebe (sem desconto nem estorno) a
   * lia sem permissao nenhuma antes da tela nova, entao as duas portas da
   * folha ("Desconto", "+ Ajuste") abrem para todo perfil — os formularios
   * de dentro e que travam por `canDiscount`/`canReverse`, como sempre.
   */
  const folhaDeAjustes = painel.slice(
    painel.indexOf('sheet === "adjust" && ('),
    painel.indexOf('sheet === "confirm" && confirmation && ('),
  );
  /* A auditoria vem logo depois do painel de ajustes, sem porta de
     permissao: `{canAdjust && <BillTimeline/>}` reprova aqui. */
  assert.match(
    folhaDeAjustes,
    /\/>\s*(?:\{\s*(?:\/\*[\s\S]*?\*\/)?\s*\})?\s*<BillTimeline bill=\{bill\} \/>/,
  );
  assert.equal(painel.split("<BillTimeline bill={bill} />").length - 1, 1);
  assert.doesNotMatch(
    folhaDeAjustes,
    /can(?:Adjust|ApplyDiscount|ReversePayment)[^\n]*<BillTimeline/,
    "a auditoria (BillTimeline) ficou atras de uma permissao de escrita",
  );
  assert.doesNotMatch(painel, /disabled=\{!canAdjust/);
  /* As duas portas da folha de ajustes abrem para todo perfil (so o
     `busyAction` as tranca); os campos e travados pelo proprio painel. */
  assert.equal(
    (
      painel.match(
        /disabled=\{Boolean\(busyAction\)\}\s*aria-expanded=\{sheet === "adjust"\}/g,
      ) ?? []
    ).length,
    2,
  );
  assert.equal(
    painel.split('aria-expanded={sheet === "adjust"}').length - 1,
    2,
  );
  assert.match(
    folhaDeAjustes,
    /canDiscount=\{permissions\.canApplyDiscount\}\s*canReverse=\{permissions\.canReversePayment\}/,
  );
  assert.match(painel, /sheet === "receive" && \(\s*<>\s*<RegisterPaymentForm/);
  assert.match(painel, /<PixChargeButton/);
});

test("o cabecalho do recibo tem UM selo: o do motivo, no tom, e so o que existe", () => {
  assert.doesNotMatch(
    painel,
    /BillStatusPill/,
    "o selo generico duplicava o do motivo com outro vocabulario de cor",
  );
  const inicio = painel.indexOf('<header className="bil-rc-head">');
  assert.notEqual(inicio, -1);
  const cabecalho = painel.slice(inicio, painel.indexOf("</header>", inicio));
  assert.equal(cabecalho.split('className="bil-pill"').length - 1, 1);
  /*
   * "mesa · aberta 19h42 · 4 pessoas · #codigo": as pessoas so quando o
   * servidor manda `session.partySize`; nada de turno nem operador, que a
   * lista de contas nao traz.
   */
  assert.match(painel, /const covers = bill\.session\?\.partySize \?\? 0;/);
  assert.match(
    painel,
    /if \(covers > 0\) meta\.push\(t\("billing\.queue\.people", \{ count: covers \}\)\);/,
  );
  assert.doesNotMatch(painel, /waiterName|turno|shift/);
  assert.match(selo, /bill\.session\?\.partySize/);
  assert.doesNotMatch(selo, /Date\.now\(\)/, "o relogio entra por parametro");
});

test("o numero grande do livro rola em vez de trocar seco", () => {
  assert.match(
    heroi,
    /import \{ RollingNumber \} from "\.\.\/\.\.\/ui\/components\/RollingNumber";/,
  );
  assert.match(
    heroi,
    /<strong className="bil-due">\s*<RollingNumber value=\{formatMoney\(outstanding\.owedCents\)\} \/>\s*<\/strong>/,
  );
  /* Display de 56 px; o "R$" cai para 26 px, apagado. */
  assert.match(bloco(folha, ".bil-due {"), /font-size: 3\.5rem;/);
  assert.match(
    bloco(folha, ".bil-due .ros-roll-word:not(:last-child) {"),
    /font-size: 1\.625rem;/,
  );
  /* O componente respeita o movimento reduzido na folha dele. */
  const rolo = ler(lib, "..", "ui", "components", "rolling-number.css");
  assert.match(
    rolo,
    /@media \(prefers-reduced-motion: reduce\) \{\s*\.ros-roll-stack \{\s*transition: none;/,
  );
});

test("o recibo nasce do tiquete tocado, e chega pronto sob movimento reduzido", () => {
  /* Sem a chave o `aside` nao remonta e a entrada correria uma vez so. */
  assert.match(
    painel,
    /<aside\s+key=\{bill\.id\}\s+ref=\{rootRef\}\s+className="bil-detail bil-rc"/,
  );
  const recibo = bloco(folha, ".bil-rc {");
  assert.match(
    recibo,
    /animation: bil-rc-in var\(--ros-duration-spring\) var\(--ros-ease-spring\) both;/,
  );
  assert.match(
    recibo,
    /transform-origin: var\(--ros-origin-x, 50%\) var\(--ros-origin-y, 50%\);/,
  );
  const entrada = quadros("bil-rc-in");
  assert.match(entrada, /opacity: 0;\s*transform: scale\(0\.94\);/);
  /* Escala e permitida porque o recibo NAO rola: quem rola e o corpo. */
  assert.match(recibo, /overflow: hidden;/);
  assert.match(bloco(folha, ".bil-rc-body {"), /overflow-y: auto;/);
  assert.match(reduzido(), /\.bil-rc \{\s*animation: none;/);
  /*
   * A ORIGEM E LIDA NO TOQUE, pelo centro: a consulta do detalhe leva mais
   * que os 800 ms de validade do toque, entao o recibo a recebe por prop.
   */
  assert.match(centro, /selectOriginRef\.current = readRecentPressOrigin\(\);/);
  assert.match(centro, /origin=\{selectOriginRef\.current\}/);
  assert.match(
    painel,
    /if \(rootRef\.current\) applyPressOrigin\(rootRef\.current, origin\);/,
  );
});

test("o ponto ao vivo e da casca do app, e a tela nao o duplica", () => {
  /*
   * A barra superior do shell ja diz "ao vivo" (LiveShiftChip) e carrega os
   * selos de rede, eventos e dados (ShellSignalStrip). A tela antiga repetia
   * o ponto num cabecalho proprio; a nova nao tem cabecalho — o titulo e da
   * barra, e a fita do caixa encosta nela.
   */
  const shell = ler(lib, "..", "components", "layout", "AppShell.tsx");
  assert.match(shell, /<LiveShiftChip/);
  assert.match(shell, /<ShellSignalStrip/);
  assert.doesNotMatch(
    centro,
    /billing-live|billing-center-header|liveOn|liveOff/,
  );
  assert.doesNotMatch(folha, /billing-live|billing-center-header/);
  /* `realtimeActive` continua mandando na cadencia, nao num ponto. */
  assert.match(centro, /refetchInterval: realtimeActive \? 30_000 : 5_000,/);
});

test("o recibo vazio e 'Escolha uma conta', a marca em baixo-relevo e os atalhos — nunca uma caixa", () => {
  assert.match(painel, /className="bil-detail bil-rc is-empty"/);
  const vazio = bloco(folha, ".bil-rc.is-empty {");
  assert.doesNotMatch(vazio, /dashed/, "o vazio nao e uma caixa tracejada");
  assert.match(vazio, /place-items: center;/);
  assert.match(painel, /t\("billing\.detail\.choose"\)/);
  assert.doesNotMatch(ptBR, /Nenhuma conta selecionada/);
  /* O "M" da marca: SVG inline (nao texto, nao imagem), a 6 %. */
  assert.match(
    painel,
    /<svg className="bil-rc-mark" viewBox="0 0 100 100" aria-hidden="true">/,
  );
  assert.match(bloco(folha, ".bil-rc-mark {"), /opacity: 0\.06;/);
  /* As tres mais urgentes da PAGINA, na ordem da fila, como tiquetes de 56 px. */
  assert.match(
    centro,
    /BILL_BANDS\.flatMap\(\(band\) => queue\[band\]\)\.slice\(0, 3\)/,
  );
  assert.match(
    painel,
    /urgent\.map\(\(entry\) => \(\s*<BillCard[\s\S]*?compact/,
  );
  assert.match(
    bloco(folha, ".bil-row.is-compact .bil-row-btn {"),
    /min-block-size: 3\.5rem;/,
  );
  /*
   * No estreito o vazio some por display — a folha e desta tela, entao
   * ninguem o traz de volta por cima da fila.
   */
  const estreito = folha.slice(folha.indexOf("@media (max-width: 760px) {"));
  assert.match(estreito, /\.bil-rc\.is-empty \{\s*display: none;/);
  assert.match(
    bloco(folha, ".bil-empty {"),
    /border: 1px dashed var\(--ros-border-strong\);/,
  );
});

test("a primeira pagina entra no quadro em que chega, sem esperar o efeito", () => {
  /*
   * O efeito que guarda a pagina em `queueSource` e passivo e pode cair
   * depois de uma pintura. Na primeira chegada isso pintava o palco com a
   * fila vazia: o recibo vazio sem os atalhos, centralizado, crescia de 128
   * para 361 px no quadro seguinte e subia 116 px (0,017 de CLS em algumas
   * cargas). A fila e a lista leem `shownSource`, que e a pagina da
   * consulta enquanto `queueSource` ainda e `QUEUE_NOT_YET` — nunca a de
   * espera (`placeholderData`).
   */
  assert.match(
    centro,
    /const shownSource =\s*queueSource === QUEUE_NOT_YET && bills && !billsArePlaceholder\s*\?\s*bills\s*:\s*queueSource;/,
  );
  assert.match(centro, /buildBillQueue\(shownSource, now\)/);
  assert.match(
    centro,
    /loading=\{listQuery\.isLoading \|\| shownSource === QUEUE_NOT_YET\}/,
  );
  assert.doesNotMatch(
    centro,
    /buildBillQueue\(queueSource|queueSource === QUEUE_NOT_YET\}/,
    "a fila voltou a esperar o efeito para mostrar a primeira pagina",
  );
});

test("o esqueleto da fila tem a forma do que vem: fio mudo e tiquetes de 4,5 rem em cascata", () => {
  const lista = semComentarios(ler(billing, "BillsList.tsx"));
  const esqueleto = lista.slice(
    lista.indexOf("if (loading) {"),
    lista.indexOf('return (\n    <div className="bil-queue" ref={streamRef}>'),
  );
  assert.match(esqueleto, /className="bil-band-head"/);
  assert.match(esqueleto, /className="bil-rows ros-cascade"/);
  assert.match(esqueleto, /<Skeleton height="4\.5rem"/);
  assert.doesNotMatch(
    esqueleto,
    /height=\{64\}/,
    "as barras de 64 px sem faixa",
  );
  assert.match(bloco(folha, ".bil-row-btn {"), /min-block-size: 4\.5rem;/);
  /* A cascata do tiquete e de 60 ms, e o mesmo passo vale para o esqueleto. */
  assert.match(lista, /"--ros-stagger": "60ms"/);
  /*
   * E E UMA SO PELA FILA INTEIRA: o indice e GLOBAL da pagina (com teto no
   * oitavo, como `ros-cascade`), nao o indice dentro do fio — senao o
   * primeiro de "Depois" pousaria junto com o primeiro de "Agora".
   */
  assert.match(
    lista,
    /cascadeIndex=\{Math\.min\(cascadeIndex\+\+, CASCADE_CAP\)\}/,
  );
  assert.match(cartao, /"--ros-cascade-i": cascadeIndex/);
  assert.match(
    cartao,
    /data-cascade=\{cascadeIndex === 0 \? "lead" : undefined\}/,
  );
  assert.match(
    bloco(folha, ".bil-queue .bil-row {"),
    /animation-delay: calc\(var\(--ros-stagger, 60ms\) \* var\(--ros-cascade-i, 0\)\);/,
  );
  assert.match(
    bloco(folha, '.bil-queue .bil-row[data-cascade="lead"] {'),
    /animation-name: ros-cascade-lead;/,
  );
  /* A lista real nao carrega mais a cascata por fio de ui/components.css. */
  const fila = lista.slice(
    lista.indexOf('return (\n    <div className="bil-queue" ref={streamRef}'),
  );
  assert.doesNotMatch(fila, /ros-cascade"/);
});

test("os vazios de dentro do recibo sao a mesma linha tracejada", () => {
  assert.match(
    bloco(folha, ".bil-inline-empty {"),
    /border: 1px dashed var\(--ros-border-strong\);/,
  );
  const itens = semComentarios(ler(billing, "BillItemsList.tsx"));
  assert.match(itens, /className="bil-inline-empty"/);
  assert.match(painel, /className="bil-inline-empty"/);
  /* Classe da folha legada nao volta: ela dava letra de 10 px e piso de 50. */
  assert.doesNotMatch(itens, /billing-inline-empty|bill-items-list/);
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
    painel.indexOf("function BrandMark("),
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
   * Os chips vivem no livro (`.bil-chip`, 44 px, brasa, `aria-pressed`);
   * mesa e ordenacao continuam selects, na linha dobrada sob os chips que o
   * botao "mais filtros" abre, porque tem dezenas e sete opcoes. Os VALORES
   * sao os mesmos: `listQueryParams` continua lendo `filters.status`,
   * `filters.period` (via `closedFrom`), `filters.tableId` e `filters.sort`.
   */
  assert.equal(heroi.split("<select").length - 1, 2, "mesa e ordenacao");
  assert.match(heroi, /aria-expanded=\{toolsOpen\}/);
  assert.match(heroi, /aria-controls=\{toolsId\}/);
  assert.equal(
    barra.split("<select").length - 1,
    0,
    "o rodape e so a paginacao",
  );
  /* Tres grupos de chips: periodo (so no historico), estado e recorte. */
  assert.equal(heroi.split('className="bil-chip-group"').length - 1, 3);
  assert.match(heroi, /aria-label=\{t\("billing\.scope\.aria"\)\}/);
  assert.match(heroi, /aria-label=\{t\("billing\.toolbar\.statusAria"\)\}/);
  assert.match(heroi, /aria-label=\{t\("billing\.toolbar\.periodAria"\)\}/);
  assert.match(
    heroi,
    /onChange\(\{\s*status: filters\.status === status \? "ALL" : status,?\s*\}\)/,
    "tocar o chip ligado volta para todos os estados",
  );
  assert.match(
    heroi,
    /onClick=\{\(\) => onChange\(\{ period: period\.value \}\)\}/,
  );
  assert.match(heroi, /data-tone=\{STATUS_TONE\[status\]\}/);
  assert.match(
    heroi,
    /PAID: "closing",\s*CLOSED: "settled",\s*CANCELLED: "settled"/,
  );
  for (const valor of ["today", "24h", "7d"]) {
    assert.ok(heroi.includes(`value: "${valor}"`), `periodo ${valor}`);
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
  /* A linha dos chips rola de lado quando nao cabe, em vez de quebrar. */
  assert.match(bloco(folha, ".bil-filters {"), /overflow-x: auto;/);
  /* A paginacao e a do servidor: "1–7 de 7", de page, limit e total. */
  assert.match(barra, /t\("billing\.book\.range", \{ from, to, total \}\)/);
  assert.match(centro, /pageSize=\{PAGE_SIZE\}/);
  assert.match(centro, /limit: PAGE_SIZE,/);
});

test("a linha do tempo tem ponto e trilho no tom, e o gatilho tem 44px", () => {
  const tempo = semComentarios(ler(billing, "BillTimeline.tsx"));
  assert.match(tempo, /className="bil-timeline"/);
  assert.match(tempo, /data-tone=\{entry\.tone \?\? "neutral"\}/);
  assert.doesNotMatch(
    tempo,
    /timeline-\$\{|bill-timeline/,
    "as classes genericas da folha legada",
  );
  assert.match(
    bloco(folha, ".bil-timeline summary {"),
    /min-block-size: 2\.75rem;/,
  );
  assert.match(
    bloco(folha, ".bil-timeline summary:focus-visible {"),
    /box-shadow: var\(--ros-focus-ring\);/,
  );
  const evento = bloco(folha, ".bil-timeline article {");
  assert.match(
    evento,
    /--bil-event: var\(--bil-tone\);/,
    "o evento da conta e no tom da conta",
  );
  assert.match(evento, /border-inline-start: 0\.25rem solid/);
  assert.match(
    bloco(folha, ".bil-timeline article::before {"),
    /background: var\(--bil-event\);/,
  );
  for (const [tom, token] of [
    ["info", "--ros-info-strong"],
    ["warning", "--ros-warning"],
    ["success", "--ros-success"],
  ]) {
    assert.match(
      bloco(folha, `.bil-timeline article[data-tone="${tom}"] {`),
      new RegExp(`--bil-event: var\\(${token}\\);`),
    );
  }
  /*
   * OS PAGAMENTOS SAO A OUTRA LINHA DO TEMPO: fio de 1 px, ponto de 9 px no
   * tom do metodo (dinheiro sucesso, pix informacao, cartao pagamento), e o
   * estornado riscado com o ponto vazado.
   */
  assert.match(painel, /<ol className="bil-tl">/);
  assert.match(painel, /data-method=\{METHOD_TONE\[payment\.method\]\}/);
  assert.match(bloco(folha, ".bil-tl::before {"), /inline-size: 1px;/);
  const ponto = bloco(folha, ".bil-pay::before {");
  assert.match(ponto, /inline-size: 0\.5625rem;/);
  assert.match(ponto, /background: var\(--bil-pay\);/);
  for (const [metodo, token] of [
    ["cash", "--ros-success"],
    ["pix", "--ros-info"],
    ["card", "--ros-table-payment"],
  ]) {
    assert.match(
      bloco(folha, `.bil-pay[data-method="${metodo}"] {`),
      new RegExp(`--bil-pay: var\\(${token}\\);`),
    );
  }
  assert.match(
    bloco(folha, '.bil-pay[data-void="true"] .bil-pay-m,'),
    /text-decoration: line-through;/,
  );
  assert.match(
    bloco(folha, ".bil-pay-meta em {"),
    /color: var\(--ros-danger-strong\);/,
  );
  assert.match(
    painel,
    /t\("billing\.payments\.reversedAt", \{\s*time: formatBillTime\(lastReversal\.createdAt\),\s*\}\)/,
  );
  /*
   * "20h05", "estornado 20h20", "aberta 19h42": em portugues a hora da
   * Conta troca o ":" do Intl por "h" — so o separador, so em portugues.
   */
  const utilitaria = semComentarios(ler(billing, "billing.utils.ts"));
  assert.match(
    utilitaria,
    /return formatsInPortuguese\(\) \? time\.replace\(["']:["'], ["']h["']\) : time;/,
  );
  assert.match(
    utilitaria,
    /getActiveFormatting\(\)\.locale\.toLowerCase\(\)\.startsWith\(["']pt["']\)/,
  );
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

test("a folha de receber sobe de DENTRO do rodape; no estreito o recibo inteiro sobe na mola de gaveta", () => {
  /*
   * A folha ocupa as tres linhas do recibo acima do rodape, por cima, e
   * entra na mola de gaveta a partir de baixo. O rodape fica onde esta e a
   * acao primaria diz `aria-expanded`. Nunca empilha embaixo.
   */
  const sheet = bloco(folha, ".bil-sheet {");
  assert.match(sheet, /grid-row: 1 \/ 4;/);
  assert.match(
    sheet,
    /animation: bil-sheet-up var\(--ros-duration-drawer\) var\(--ros-ease-drawer\)/,
  );
  assert.match(quadros("bil-sheet-up"), /transform: translateY\(100%\);/);
  assert.match(
    painel,
    /setSheet\(\(current\) =>\s*\(?current === "receive" \? null : "receive"\)?,?\s*\)/,
    "o botao Receber abre e fecha a folha",
  );
  assert.match(painel, /aria-expanded=\{sheet === "receive"\}/);
  /*
   * Escape fecha a folha — mas NAO de dentro de um campo: fechar desmonta o
   * formulario e joga fora valor, observacao e rateio digitados, e o Escape
   * que fecha um <select> nativo nao pode custar isso. O que outro dialogo
   * ja consumiu (`defaultPrevented`) tambem nao e nosso.
   */
  assert.match(
    painel,
    /if \(event\.key !== "Escape" \|\| event\.defaultPrevented\) return;/,
  );
  assert.match(
    painel,
    /target instanceof HTMLInputElement \|\|\s*target instanceof HTMLSelectElement \|\|\s*target instanceof HTMLTextAreaElement/,
  );
  assert.match(
    painel,
    /sheetRef\.current\?\.focus\(\{ preventScroll: true \}\);/,
  );
  assert.match(reduzido(), /\.bil-sheet,[\s\S]*?animation: none;/);

  const estreito = folha.slice(folha.indexOf("@media (max-width: 760px) {"));
  assert.match(
    estreito,
    /\.bil-rc:not\(\.is-empty\) \{[\s\S]*?position: fixed;[\s\S]*?animation: bil-sheet-in var\(--ros-duration-drawer\) var\(--ros-ease-drawer\)/,
  );
  const subida = quadros("bil-sheet-in");
  assert.match(subida, /opacity: 0;\s*transform: translateY\(1\.5rem\);/);
  assert.doesNotMatch(subida, /scale\(/);
  /* `.bil-rc:not(.is-empty)` (0,2,0) e quem anima no estreito; so `.bil-rc`
     (0,1,0) no bloco reduzido perderia por especificidade. */
  assert.match(
    reduzido(),
    /\.bil-sheet,\s*\.bil-rc:not\(\.is-empty\),\s*\.bil-rc \{\s*animation: none;/,
  );
  /* Seletor sem regra que o anime e promessa vazia: `.bil-detail` so carrega o tom. */
  assert.doesNotMatch(reduzido(), /\.commerce-v2 \.bil-detail/);
});

/* ------------------------- a tela nova (17/09/2026) --------------------- */

test("o caixa fechado e uma fita de 32 px sob a barra, com a acao para o caixa", () => {
  /* A mesma condicao de sempre: a consulta do caixa corrente respondeu null. */
  assert.match(
    centro,
    /currentCashQuery\.dataUpdatedAt > 0 &&\s*currentCashQuery\.data === null && \(\s*<div className="bil-ribbon" role="status">/,
  );
  assert.match(centro, /t\("billing\.ribbon\.cashClosed"\)/);
  assert.match(centro, /onClick=\{onOpenCash\}/);
  assert.doesNotMatch(centro, /billing-cash-warning|ShieldAlert|Landmark/);
  const fita = bloco(folha, ".bil-ribbon {");
  assert.match(fita, /block-size: 2rem;/);
  assert.match(fita, /var\(--ros-warning\) 10%/);
  assert.match(
    fita,
    /margin: calc\(-1 \* var\(--ros-shell-content-pad, 1\.5rem\)\)/,
    "de borda a borda",
  );
  /* A acao leva ao Caixa, onde a gaveta e aberta — nada inventado. */
  const painelOperacional = ler(lib, "..", "pages", "OperationalDashboard.tsx");
  assert.match(
    painelOperacional,
    /onOpenCash=\{\(\) => setActiveSection\("cash"\)\}/,
  );
  assert.match(
    ptBR,
    /cashClosed:\s*"Caixa fechado — os pagamentos entram, mas não na conferência de gaveta",/,
  );
  assert.match(ptBR, /openCash: "Abrir caixa →"/);
});

test("o rodape do recibo e fixo: a acao do fluxo no tom, o resto em pilulas que existem", () => {
  /*
   * O QUE FAZ O RODAPE SER FIXO: a grade do recibo tem quatro linhas e so a
   * terceira (o corpo) encolhe — `minmax(0, 1fr)` — enquanto o rodape mora
   * na quarta. Com `auto` na terceira o corpo cresceria, o `overflow: hidden`
   * do recibo recortaria o rodape para fora da vista e nada aqui reprovaria.
   */
  assert.match(
    bloco(folha, ".bil-rc {"),
    /grid-template-rows: auto auto minmax\(0, 1fr\) auto;/,
  );
  assert.match(bloco(folha, ".bil-rc-body {"), /grid-row: 3;/);
  assert.match(bloco(folha, ".bil-rc-body {"), /overflow-y: auto;/);
  const rodape = bloco(folha, ".bil-rc-foot {");
  assert.match(rodape, /grid-row: 4;/);
  /* O rodape e a mascara: a folha (z 2) nasce por tras dele (z 3). */
  assert.match(rodape, /isolation: isolate;\s*z-index: 3;/);
  assert.match(rodape, /border-block-start: 1px solid var\(--ros-border\);/);
  const primario = bloco(folha, ".bil-rc-actions .bil-primary {");
  assert.match(primario, /min-block-size: 3\.5rem;/);
  assert.match(primario, /border-radius: 0\.75rem;/);
  assert.match(primario, /font-family: var\(--ros-font-display\);/);
  const pilula = bloco(folha, ".bil-btn,");
  assert.match(pilula, /min-block-size: 2\.75rem;/);
  assert.match(pilula, /border: 1px solid var\(--ros-border-strong\);/);
  assert.match(pilula, /border-radius: var\(--ros-radius-pill\);/);
  /*
   * Um primario por acao do fluxo, os quatro que `getBillWorkflowState` da,
   * mais "Revisar recebimentos" (17/10/2026), que toma o lugar de "Receber"
   * enquanto ha recebimento do garcom esperando o caixa: os dois nunca
   * aparecem juntos.
   */
  assert.equal(
    painel.split('className="bil-btn is-primary bil-primary"').length - 1,
    5,
  );
  assert.match(
    painel,
    /primaryAction === "register-payment" && !pendingReceipts && \(/,
  );
  for (const acao of [
    "request-payment",
    "register-payment",
    "close-bill",
    "close-session",
  ]) {
    assert.match(painel, new RegExp(`primaryAction === "${acao}" && \\(`));
  }
  /* Imprimir e o PrintButton de sempre (pre-conta e conta final); nada novo. */
  assert.match(painel, /api\.documents\.preBill\(token, bill\.id\)/);
  assert.match(painel, /api\.documents\.finalBill\(token, bill\.id\)/);
  assert.match(painel, /api\.documents\.paymentReceipt\(token, payment\.id\)/);
  assert.doesNotMatch(painel, /"Imprimir"/);
  /* Abrir a mesa, dividir e o desconto (a folha de ajustes) sao pilulas. */
  assert.match(painel, /onClick=\{\(\) => onOpenTable\(tableId\)\}/);
  assert.match(painel, /t\("billing\.detail\.split"\)/);
  assert.match(painel, /t\("billing\.detail\.discountAction"\)/);
  /* O tiquete e de 72 px e nao tem palavra de acao: o rodape do recibo fala. */
  assert.doesNotMatch(cartao, /bil-act|REASON_ACTION/);
  assert.doesNotMatch(folha, /\.bil-act\b/);
});

test("o mockup pede dados que o servidor nao da, e eles ficam de fora", () => {
  /*
   * "turno 18h00 · Ana", "6 itens · Rafael", "cortesia" por item, "Ana" no
   * pagamento: a lista de contas nao traz turno, operador nem cortesia por
   * item (`Bill`, `BillItem`, `ExternalPaymentRecord` em api.ts). O que
   * existe e o que se mostra: o id curto de quem registrou, a quantidade de
   * itens, o item cancelado apagado.
   */
  const itens = semComentarios(ler(billing, "BillItemsList.tsx"));
  assert.match(itens, /item\.orderItem\?\.status === "CANCELLED"/);
  assert.doesNotMatch(itens, /courtesy|cortesia/i);
  assert.match(painel, /id: shortBillId\(payment\.createdBy\)/);
  assert.match(painel, /count: getBillItemsCount\(bill\)/);
  assert.doesNotMatch(barra, /shift|turno|operator/i);
  /* O saldo e o do servidor; o livro nao soma a pagina. */
  assert.doesNotMatch(heroi, /remainingCents|\.reduce\(/);
});
