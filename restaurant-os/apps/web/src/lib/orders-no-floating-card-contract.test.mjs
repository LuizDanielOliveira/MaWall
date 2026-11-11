import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  findRecorded,
  filterRecorded,
  resetRecordedElements,
} from "./testing/jsx-recorder.mjs";
import { initPtBrI18n, registerTsxHooks, staticMarkup } from "./testing/mount-tsx.mjs";

/**
 * NENHUM CARTAO FLUTUANTE NA TELA DE OPERACAO.
 *
 * O dono reprovou a pilha de cartoes por escrito — "nao pode poluir a tela
 * assim" — e a Central ainda tinha um: `.orders-message`, `position: fixed` no
 * canto, alimentado por dez chamadas (aceite, recusa, cancelamento no parceiro,
 * cancelamento local, criacao, interruptor de impressao) e apagado por um
 * `setTimeout` de 6 s.
 *
 * O problema nao e so visual. Recusa e cancelamento sao decisoes com dinheiro
 * atras: um aviso que se apaga sozinho deixa o operador sem saber se o comando
 * saiu. Entao:
 *
 *  - SUCESSO nao fala. O pedido MUDA: troca de grupo, ganha o selo do
 *    cancelamento, entra com o selo NOVO. Isso fica na tela.
 *  - ERRO vira ESTADO VISIVEL no proprio pedido: uma faixa dentro da barra de
 *    acao daquele pedido, que so sai quando o operador age ou a dispensa.
 *  - ENQUANTO VAI, quem conta e o botao ("Aceitando…", "Recusando…").
 *
 * Este contrato renderiza o painel e CHAMA os handlers gravados; nao procura o
 * nome de nenhuma variavel no texto-fonte.
 */
registerTsxHooks({
  recordJsx: true,
  // `lib/api.ts` puxa `lib/config.ts`, que le `import.meta.env` do Vite. Fora
  // do bundler ele nao existe — e o painel so precisa do OBJETO: as consultas
  // entram desligadas nesta montagem.
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const { OrderDetailPanel } = await import(
  "../components/orders/OrderDetailPanel.tsx"
);
const { createElement } = await import("react");
const { QueryClient, QueryClientProvider } = await import(
  "@tanstack/react-query"
);
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const i18n = await initPtBrI18n();

const ORDERS_DIR = fileURLToPath(new URL("../components/orders/", import.meta.url));
const SRC = fileURLToPath(new URL("../", import.meta.url));

/*
 * Pedido da LOJA ONLINE esperando decisao. Ele tambem tem aceite e recusa, e
 * nao dispara a consulta de logistica do parceiro (que so existe para o
 * iFood): sem uma resposta dela, a autoridade dos comandos de canal fica
 * desconhecida numa montagem estatica e a barra de decisao nem seria montada.
 */
const pedido = {
  id: "o-1",
  code: "1042",
  origin: "PUBLIC_LINK",
  channel: "DELIVERY",
  status: "DRAFT",
  createdAt: "2026-09-12T12:00:00.000Z",
  updatedAt: "2026-09-12T12:00:00.000Z",
  items: [],
  totalCents: 4200,
  delivery: null,
  channelLink: null,
  payments: [],
};

async function painel(extra = {}) {
  resetRecordedElements();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, enabled: false } },
  });
  const markup = await staticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(OrderDetailPanel, {
        token: "t",
        order: pedido,
        loading: false,
        canCancel: true,
        cancelling: false,
        canReview: true,
        canSignalReady: true,
        canConfirmDelivery: true,
        canDispatch: true,
        remoteAuthorityKnown: true,
        reviewing: false,
        onAccept: async () => true,
        onReject: async () => true,
        onCancel: async () => true,
        onCancelChannel: async () => true,
        onOpenTable: () => {},
        onGoToKitchen: () => {},
        onGoToBar: () => {},
        onGoToBilling: () => {},
        onClose: () => {},
        ...extra,
      }),
    ),
  );
  return markup;
}

/** Todo arquivo de codigo e de folha sob `src/`. */
function arquivos(dir, filtro, achados = []) {
  for (const entrada of readdirSync(dir)) {
    const caminho = join(dir, entrada);
    if (statSync(caminho).isDirectory()) arquivos(caminho, filtro, achados);
    else if (filtro.test(caminho)) achados.push(caminho);
  }
  return achados;
}

test("o cartao flutuante da Central nao existe mais — nem no codigo, nem na folha", () => {
  /*
   * Nao basta parar de renderiza-lo: enquanto a classe existir em algum lugar,
   * a proxima rodada a encontra pronta e volta a usa-la. A pergunta e sobre o
   * PRODUTO, e por isso a varredura e do `src/` inteiro (codigo e CSS), e nao
   * um regex numa linha.
   */
  const culpados = [];
  for (const arquivo of arquivos(SRC, /\.(?:tsx?|jsx?|css)$/)) {
    if (arquivo.endsWith(".test.mjs")) continue;
    // Comentario nao e produto: o que se procura e a classe VIVA. Sem esta
    // limpeza o proprio registro de por que o cartao saiu reprovaria o commit.
    const fonte = readFileSync(arquivo, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^[ \t]*\/\/.*$/gm, "");
    if (/\borders-message\b/.test(fonte)) culpados.push(arquivo.slice(SRC.length));
  }
  assert.deepEqual(culpados, [], `cartao flutuante vivo em: ${culpados.join(", ")}`);
});

test("a folha da Central nao cria nenhum aviso solto por cima da tela", () => {
  const css = readFileSync(join(ORDERS_DIR, "orders-v3.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  for (const regra of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const seletor = regra[1].trim().replace(/\s+/g, " ");
    if (!/position:\s*fixed/.test(regra[2])) continue;
    assert.fail(`a folha voltou a soltar algo por cima da tela: ${seletor}`);
  }
});

test("nada na Central apaga feedback por relogio", () => {
  /*
   * O `setTimeout` de 6 s era o coracao do defeito: ele fazia a unica noticia
   * de que a recusa NAO saiu desaparecer sozinha. Feedback de operacao sai
   * porque o operador agiu, nunca porque o tempo passou.
   */
  const center = readFileSync(join(ORDERS_DIR, "OrdersCenter.tsx"), "utf8");
  assert.doesNotMatch(
    center,
    /setTimeout\(/,
    "voltou a existir relogio apagando estado na Central",
  );
});

test("o erro da acao e uma FAIXA nas linhas de retorno do alto da acao", async () => {
  const markup = await painel({ actionError: "O iFood recusou o cancelamento." });

  const faixa = findRecorded(
    (props) => props.className === "order-detail-action-error",
  );
  assert.ok(faixa, "o erro nao virou estado visivel no pedido");
  assert.equal(
    faixa.props.role,
    "alert",
    "erro que exige decisao tem de interromper, nao comentar",
  );
  assert.ok(
    markup.includes("O iFood recusou o cancelamento."),
    "o texto do erro nao chega a tela",
  );

  // Ela mora nas LINHAS DE RETORNO, no alto da coluna da acao, que e a parte
  // que fica sempre a vista (Onda 1, 11/11/2026: a barra de comando desceu
  // para o pe da coluna como atalhos quietos; o erro subiu com o estado).
  const linhas = findRecorded(
    (props) => props.className === "order-action-lines",
  );
  assert.ok(linhas, "as linhas de retorno da acao sumiram");
  const dentro = []
    .concat(linhas.props.children ?? [])
    .flat(4)
    .some((filho) => filho && filho.props?.className === "order-detail-action-error");
  assert.ok(dentro, "a faixa do erro esta solta, fora das linhas que ficam a vista");
});

test("quem tira a faixa e o operador — e ela some quando nao ha erro", async () => {
  const dispensas = [];
  await painel({
    actionError: "Falhou.",
    onDismissActionError: () => dispensas.push(true),
  });
  const botao = findRecorded(
    (props) => props.className === "order-detail-action-error-dismiss",
  );
  assert.ok(botao, "a faixa nao tem como sair da tela");
  assert.equal(botao.props.type, "button");
  botao.props.onClick();
  assert.deepEqual(dispensas, [true], "o dispensar nao esta ligado a nada");

  // Sem erro, nenhuma faixa: ela e estado, nao decoracao permanente.
  await painel();
  assert.equal(
    filterRecorded((props) => props.className === "order-detail-action-error")
      .length,
    0,
  );
});

test("enquanto o comando vai, quem conta e o BOTAO", async () => {
  const parado = await painel();
  assert.ok(
    parado.includes(i18n.t("orders.review.accept")),
    "o botao de aceitar sumiu",
  );
  assert.ok(!parado.includes(i18n.t("orders.review.accepting")));

  const indo = await painel({ reviewing: true });
  assert.ok(
    indo.includes(i18n.t("orders.review.accepting")),
    "o botao nao diz que o comando esta indo: era o cartao flutuante que dizia",
  );
});
