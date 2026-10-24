import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ptBRReports from "../i18n/locales/parts/pt-BR.reports.ts";
import enUSReports from "../i18n/locales/parts/en-US.reports.ts";
import { DASHBOARD_REPORT_IDS } from "./dashboard-route.js";

/**
 * ROTA QUE EXISTE NÃO É ENTREGA — a prova é o CHAMADOR.
 *
 * Em 28/08/2026 três entregas grandes foram medidas e nenhuma era alcançável:
 * existiam como rota no servidor, com spec verde, e nenhuma tela as chamava. O
 * extrato do gateway era uma delas — `feeCents`, `netCents` e `settlementDate`
 * gravados por cobrança desde que a conciliação existe, lidos por ninguém — e a
 * listagem de dinheiro preso (`GET /payments/charges`) era outra: o operador só
 * a via se abrisse o log do job de varredura.
 *
 * Este contrato afirma ALCANCE, não formato. Ele não pergunta se o número está
 * certo; pergunta se existe um caminho, a partir de uma tela que o restaurante
 * abre, até cada um desses dados. As duas perguntas são diferentes e só a
 * segunda estava sendo feita.
 */

const raizWeb = fileURLToPath(new URL("..", import.meta.url));
const raizServidor = fileURLToPath(
  new URL("../../../../services/api/src", import.meta.url),
);

const leia = (caminho) => readFileSync(caminho, "utf8").replace(/\r\n/g, "\n");

const cliente = leia(`${raizWeb}lib/api.ts`);
const link = leia(`${raizWeb}lib/stuck-charge-link.ts`);
const centro = leia(`${raizWeb}components/reports/ReportsCenter.tsx`);
const painel = leia(`${raizWeb}components/reports/GatewayPanel.tsx`);
const alertas = leia(`${raizWeb}components/alerts/AlertsCenter.tsx`);
const caixa = leia(`${raizWeb}components/cash/CashCenter.tsx`);
const acesso = leia(`${raizWeb}lib/section-access.js`);
const controlador = leia(`${raizServidor}/payments/payments.controller.ts`);
const consulta = leia(`${raizServidor}/payments/payment-attention.query.ts`);
const cobrancas = leia(`${raizServidor}/payments/payment-charges.service.ts`);
const relatorios = leia(`${raizServidor}/reports/reports.service.ts`);

// Every server attention class must reach the operator with localized actions.
const AS_CLASSES = [
  "SETTLE_BLOCKED",
  "AMOUNT_UNVERIFIED",
  "REFUND_IN_FLIGHT",
  "REFUND_DEAD_LETTER",
  "DISPUTE",
  "TERMINAL_REVIEW",
  "TERMINAL_LATE_PAYMENT",
];

/* -------------------------------------------------- 1. o extrato tem tela */

test("os tres campos do extrato saem do banco e chegam a uma tela", () => {
  // O servidor os agrega...
  for (const campo of ["feeCents", "netCents", "settlementDate"]) {
    assert.match(
      relatorios,
      new RegExp(`${campo}: true`),
      `o relatorio parou de ler "${campo}" do banco`,
    );
  }

  // ...o tipo do cliente os declara...
  assert.match(
    cliente,
    /export type GatewayStatement = \{/,
    "o tipo do extrato sumiu do cliente: a tela nao teria como ler o bloco",
  );

  // ...e ALGUMA tela os desenha. Sem esta ultima linha, as duas anteriores
  // descrevem exatamente o defeito de 28/08: dado pronto, ninguem lendo.
  for (const campo of ["feeCents", "netCents", "settlementDate"]) {
    assert.ok(
      painel.includes(campo),
      `"${campo}" continua sem nenhuma tela que o leia`,
    );
  }
});

test("o extrato do gateway e montado pelo centro de relatorios", () => {
  assert.match(
    centro,
    /import \{ GatewayPanel, GatewayStatementSection \} from "\.\/GatewayPanel"/,
    "o painel do gateway existe e ninguem o importa",
  );
  assert.match(
    centro,
    /<GatewayPanel\s+d=\{data as ReportData\["gateway"\]\}\s+token=\{token\}\s*\/>/,
    "a aba do gateway nao monta o painel: o componente viraria codigo morto",
  );
  // O fechamento do mes e impresso, e o extrato faz parte dele.
  assert.match(
    centro,
    /<GatewayStatementSection gateway=\{d\.payments\.gateway\} \/>/,
    "o relatorio completo (o que se imprime) perdeu o bloco do gateway",
  );
});

test("a aba do gateway tem URL propria, que e o que o alerta consegue abrir", () => {
  assert.ok(
    DASHBOARD_REPORT_IDS.includes("gateway"),
    "sem id de rota, /app/reports/gateway nao resolve e o link do alerta cai fora",
  );
  assert.match(
    centro,
    /\{ id: "gateway", labelKey: "reports\.tabs\.gateway"/,
    "a aba sumiu da barra: a tela existiria sem porta de entrada",
  );
  assert.match(
    link,
    /dashboardReportPath\("gateway"\)/,
    "o link do alerta monta o caminho a mao: um rename de rota passaria batido",
  );
});

/* ------------------------------------------- 2. o dinheiro preso tem tela */

test("a rota de dinheiro preso tem cliente E chamador", () => {
  assert.match(
    cliente,
    /chargesNeedingAttention\(\s*\n?\s*token: string,/,
    "o cliente da listagem de dinheiro preso sumiu",
  );
  assert.match(
    cliente,
    /apiFetch<ChargeAttentionPage>\("\/payments\/charges", \{/,
    "o cliente deixou de apontar para GET /payments/charges",
  );
  /*
   * O GREP QUE PROVA A ENTREGA. Um metodo de cliente sem chamador e
   * exatamente o estado que esta onda veio corrigir: compila, tem tipo, tem
   * spec — e o restaurante nao alcanca.
   */
  assert.match(
    painel,
    /api\.payments\.chargesNeedingAttention\(/,
    "ninguem chama a listagem de dinheiro preso: a rota volta a ser so log",
  );
});

test("quem tem a chave da rota alcanca a fila, mesmo sem ler relatorios", () => {
  /*
   * AS DUAS CHAVES NAO SAO A MESMA, e essa e a razao de existirem duas portas.
   * A rota pede `bill.payment.register`; a secao de relatorios pede
   * `report.view`. Um operador de caixa com a primeira e sem a segunda tem
   * permissao para LER a fila e nenhuma tela onde faze-lo — o mesmo formato de
   * defeito que esta onda veio corrigir, uma camada acima.
   */
  assert.match(
    controlador,
    /@RequirePermissions\('bill\.payment\.register'\)\n\s*@Get\('charges'\)/,
    "a rota mudou de chave: as duas portas foram desenhadas sobre esta",
  );
  assert.match(
    acesso,
    /reports: section\(\{\s*\n\s*id: "reports",\s*\n\s*allOf: \["report\.view"\]/,
    "a secao de relatorios mudou de chave; reavalie por que ha duas portas",
  );

  // A SEGUNDA PORTA: o MESMO componente montado no Caixa, em modo silencioso.
  assert.match(
    caixa,
    /import \{ StuckChargesSection \} from "\.\.\/reports\/GatewayPanel"/,
    "o Caixa perdeu a fila de dinheiro preso: quem destrava a cobranca deixa de ve-la",
  );
  assert.match(
    caixa,
    /<StuckChargesSection token=\{token\} quiet \/>/,
    "a fila sumiu do corpo do Caixa: o import ficaria como enfeite",
  );
  // Uma leitura, dois lugares. Duas implementacoes do mesmo dinheiro divergem
  // no primeiro conserto — e a divergencia seria sobre quanto o cliente pagou.
  assert.ok(
    !caixa.includes("chargesNeedingAttention"),
    "o Caixa passou a chamar a rota por conta propria: e a mesma leitura, tem de ser o mesmo componente",
  );
});

test("as classes de dinheiro preso sao as MESMAS nos dois lados", () => {
  const doServidor =
    /export const ATTENTION_KINDS = \[([\s\S]*?)\] as const;/.exec(
      consulta,
    )?.[1];
  assert.ok(doServidor, "ATTENTION_KINDS sumiu do servidor");
  const doCliente =
    /export const CHARGE_ATTENTION_KINDS = \[([\s\S]*?)\] as const;/.exec(
      cliente,
    )?.[1];
  assert.ok(doCliente, "CHARGE_ATTENTION_KINDS sumiu do cliente");

  const nomes = (fonte) =>
    [...fonte.matchAll(/'([A-Z_]+)'|"([A-Z_]+)"/g)]
      .map((achado) => achado[1] ?? achado[2])
      .sort();

  assert.deepEqual(
    nomes(doCliente),
    nomes(doServidor),
    "cliente e servidor discordam sobre as classes: um filtro invalido responde 400, e a tela mostraria erro de rede para quem so clicou num alerta",
  );
  assert.deepEqual(nomes(doServidor), [...AS_CLASSES].sort());
});

test("cada classe diz o que houve, por que e o que fazer — nos dois idiomas", () => {
  for (const [idioma, catalogo] of [
    ["pt-BR", ptBRReports],
    ["en-US", enUSReports],
  ]) {
    const preso = catalogo.reports.stuck;
    for (const classe of AS_CLASSES) {
      for (const parte of ["kind", "why", "action"]) {
        assert.equal(
          typeof preso[parte][classe],
          "string",
          `${idioma}: falta reports.stuck.${parte}.${classe} — a linha sairia com a chave crua`,
        );
      }
    }
  }
  // E a tela usa as tres, nao so o rotulo: dizer "ha dinheiro preso" sem dizer
  // o que fazer devolve o operador ao estado de esperar o cliente ligar.
  for (const parte of ["kind", "why", "action"]) {
    assert.ok(
      painel.includes(`reports.stuck.${parte}.`),
      `a tela nao mostra "${parte}": falta metade da resposta`,
    );
  }
});

test("o resumo por classe aparece com o aviso de que as contagens nao somam", () => {
  assert.match(
    consulta,
    /summary: \{ byKind \}/,
    "o resumo por classe sumiu do servidor",
  );
  assert.ok(
    painel.includes("summary.byKind"),
    "a bussola da tela (o resumo por classe) nao e lida por ninguem",
  );
  assert.ok(
    painel.includes("reports.stuck.summaryHint"),
    "sem o aviso, alguem soma as quatro contagens e vai procurar a diferenca que nao existe",
  );
});

/* --------------------------------------- 3. nulo e honesto, zero e mentira */

test("nulo do provedor nao vira zero em nenhuma celula de dinheiro", () => {
  /*
   * `feeCents: null` significa "o provedor ainda nao informou"; `0` afirmaria
   * "nao houve taxa". A diferenca e entre uma pendencia e uma mentira com
   * aparencia de precisao — e o unico lugar onde ela pode ser cometida e aqui,
   * na formatacao.
   */
  for (const campo of ["feeCents", "netCents", "settlementDate"]) {
    assert.match(
      painel,
      new RegExp(`cobranca\\.${campo} === null`),
      `a celula de "${campo}" nao distingue nulo de zero`,
    );
  }
  assert.ok(
    painel.includes("reports.gateway.notInformed"),
    "nao ha rotulo para o valor nao informado: a celula nula sairia vazia, indistinguivel de zero",
  );
  // A linha agregada por metodo cai na mesma armadilha por outro caminho: o
  // servidor soma so o informado, entao um metodo SEM NENHUMA taxa informada
  // chega com feeCents 0 — imprimir esse zero afirmaria "metodo sem taxa".
  assert.match(
    painel,
    /const semNenhuma = linha\.unreportedCount >= linha\.count;/,
    "a linha por metodo voltou a imprimir o zero somado de nenhum informado",
  );
});

/* ------------------------------------- 4. do alerta para a linha, de fato */

test("o alerta de dinheiro preso abre a linha, e nao a propria central", () => {
  // O servidor grava a classe no metadata, com a MESMA chave da listagem.
  assert.match(
    cobrancas,
    /type: PAYMENT_CHARGE_STUCK,/,
    "o alerta de dinheiro preso sumiu do servidor",
  );
  assert.match(
    cobrancas,
    /metadata: \{\s*\n\s*attention: classe,/,
    "o alerta parou de carregar a classe: nada mais liga o aviso a linha",
  );

  // A central le esse metadata e monta o endereco...
  assert.match(
    alertas,
    /stuckKindOfAlert\(alert\.metadata\)/,
    "a central de alertas nao le mais metadata.attention",
  );
  assert.match(
    alertas,
    /stuckChargeHref\(stuckKind, alert\.entityId\)/,
    "o link perdeu o id da cobranca: abriria a lista inteira",
  );
  // ...e o usa como acao PRINCIPAL. Sem isto, o botao do topo continua
  // chamando o alvo padrao do modulo SYSTEM, que e a propria central — o
  // operador clicaria para voltar exatamente para onde ja esta.
  assert.match(
    alertas,
    /<a\s+className="atw-ctx-primary"\s+href=\{stuckHref\}/,
    "a acao principal do alerta nao aponta para a cobranca presa",
  );

  // E a tela do outro lado le os dois parametros do endereco.
  assert.ok(
    painel.includes("stuckKindFromSearch") &&
      painel.includes("stuckChargeIdFromSearch"),
    "a tela ignora o que o alerta escreveu na URL: o clique cairia na lista sem filtro",
  );
  assert.match(
    painel,
    /scrollIntoView/,
    "a linha apontada pelo alerta nao e trazida para a vista",
  );
});

/* ----------------------------------------------- 5. quanto voltou, na tela */

test("o estorno, o bruto e o liquido aparecem com nome na tela de pagamentos", async (t) => {
  assert.match(
    relatorios,
    /reversedCents: reversals\.totalCents,/,
    "o servidor parou de expor quanto voltou",
  );
  assert.match(
    cliente,
    /reversedCents: number;\n\s*reversedCount: number;/,
    "o tipo do cliente nao declara a linha de devolucoes",
  );
  const { mountReportsCenter } =
    await import("./testing/reports-center-harness.mjs");
  const app = await mountReportsCenter(t, {
    path: "/app/reports/payments",
    methods: {
      reportPayments: async () => ({
        totalCents: 8000,
        grossCents: 10000,
        reversedCents: 2000,
        reversedCount: 1,
        methods: [
          { method: "CASH", count: 2, amountCents: 8000, reversedCents: 2000 },
        ],
      }),
    },
  });
  await app.settle(() => app.container.querySelector(".rep-table"));
  const normalize = (text) => text.replace(/\s+/g, " ").trim();
  const metrics = [...app.container.querySelectorAll(".rep-metric")].map(
    (item) => normalize(item.textContent),
  );
  for (const [label, value] of [
    ["grossReceipts", "R$ 100,00"],
    ["refunds", "R$ 20,00"],
    ["netReceipts", "R$ 80,00"],
  ]) {
    assert.ok(
      metrics.some(
        (item) =>
          item.includes("reports.explorer." + label) && item.includes(value),
      ),
      `${label} precisa estar visivel e identificado`,
    );
  }
  const table = app.container.querySelector(".rep-table");
  const headers = [...table.querySelectorAll("th")].map((item) =>
    normalize(item.textContent),
  );
  for (const key of ["gross", "reversed", "net"])
    assert.ok(headers.includes("reports.columns." + key), key);
  const cells = [...table.querySelectorAll("tbody tr:first-child td")].map(
    (item) => normalize(item.textContent),
  );
  assert.deepEqual(
    cells.slice(2),
    ["R$ 100,00", "-R$ 20,00", "R$ 80,00"],
    "a mesma linha apresenta bruto, devolucao e liquido, sem depender de tooltip",
  );
});

test("nenhuma linha de metodo sai com a chave crua do enum", () => {
  /*
   * O relatorio de pagamentos varre TODO o enum de metodos do servidor. Um
   * metodo novo no razao aparece na tabela no mesmo dia — e, sem entrada no
   * mapa de rotulos, aparece como "CARD_TERMINAL_CREDIT".
   */
  const doServidor = new Set(
    [...relatorios.matchAll(/PaymentMethod\.([A-Z_]+)/g)].map(
      (achado) => achado[1],
    ),
  );
  const noMapa = new Set(
    [...centro.matchAll(/^\s{2}([A-Z_]+): "reports\.methods\./gm)].map(
      (achado) => achado[1],
    ),
  );
  assert.ok(noMapa.size >= 10, "a varredura do mapa de rotulos quebrou");
  for (const metodo of doServidor) {
    assert.ok(
      noMapa.has(metodo),
      `"${metodo}" chega ao relatorio e nao tem rotulo: a tabela imprime a chave crua`,
    );
  }
});
