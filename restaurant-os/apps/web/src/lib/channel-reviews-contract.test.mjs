import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

/**
 * Contrato das AVALIACOES DE CANAL na interface (modulo Review do iFood).
 *
 * O que este arquivo prende ja custou retrabalho em contratos vizinhos:
 *  1. as DUAS rotas do backend, letra por letra — typo vira 404 silencioso
 *     atras do guard fail-closed, que responde igual para rota errada e rota
 *     proibida;
 *  2. nota ausente NUNCA vira zero estrela e media ausente NUNCA vira 0,0 —
 *     o iFood aceita comentario sem nota, e um zero inventado e uma acusacao
 *     contra a propria loja;
 *  3. o 2xx do envio prova gravacao local + enfileiramento, NAO publicacao no
 *     parceiro (o envio real e assincrono pelo diario de comandos);
 *  4. responder exige o PAR de permissoes que o backend cobra (report.view +
 *     settings.manage) — sem o par a tela nao oferece o botao, em vez de
 *     vender um clique que volta 403;
 *  5. 409 (ja respondida) e ESTADO com texto proprio, nunca "erro generico";
 *  6. toda string existe nos DOIS catalogos — chave faltando so aparece em
 *     runtime, na lingua do cliente;
 *  7. `count` nao pode ser nome de variavel de interpolacao: e palavra
 *     reservada de pluralizacao do i18next e exigiria _one/_other.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const panel = read("../components/integrations/ChannelReviewsPanel.tsx");
const center = read(
  "../components/integrations/IntegrationManagementCenter.tsx",
);
const css = read("../components/integrations/integrations.css");
const realtimeRouter = read("../realtime/realtime-query-router.ts");
const catalogues = await Promise.all(
  ["pt-BR", "en-US"].map(async (locale) => [
    locale,
    await loadCatalogWithParts(locale, ["integrations"]),
  ]),
);

function reviewText(catalogue, name, key) {
  const path = `integrations.center.reviews.${key}`;
  const value = catalogValue(catalogue, path);
  assert.equal(typeof value, "string", `${name} sem texto em ${path}`);
  assert.ok(value.trim().length > 0, `${name} com texto vazio em ${path}`);
  return value;
}

test("api.ts declares the three review routes exactly as the backend serves them", () => {
  assert.match(
    apiSource,
    /channelReviews\(token: string, query\?: ChannelReviewsQuery\)/,
  );
  assert.match(
    apiSource,
    /apiFetch<ChannelReviewsPage>\("\/channel-reviews", \{ token, query \}\)/,
  );

  assert.match(
    apiSource,
    /answerChannelReview\(token: string, id: string, text: string\)/,
  );
  assert.match(apiSource, /`\/channel-reviews\/\$\{id\}\/answer`/);
  // O corpo e { text } — o DTO do backend valida 1..1000 nesse campo.
  const answerBlock = apiSource.slice(
    apiSource.indexOf("answerChannelReview(token"),
    apiSource.indexOf("ONDA 3 — Sob Demanda"),
  );
  assert.match(answerBlock, /method: "POST", token, body: \{ text \}/);

  // Leitura AO VIVO no parceiro: GET /channel-reviews/:id/partner.
  assert.match(apiSource, /channelReviewPartner\(token: string, id: string\)/);
  assert.match(apiSource, /`\/channel-reviews\/\$\{id\}\/partner`/);
});

test("the partner's rules are visible: policy link, 5-day deadline, 10-minute edit notice, 'already answered' is final", () => {
  const reviewsUi = read("./channel-reviews-ui.ts");
  const serverAdapter = read(
    "../../../../services/api/src/integrations/adapters/ifood.adapter.ts",
  );
  // A URL da politica e UMA constante, documentada, igual a da API.
  assert.match(
    reviewsUi,
    /export const IFOOD_REVIEW_POLICY_URL =\s*"https:\/\/www\.ifood\.com\.br\/politica-de-avaliacoes";/,
  );
  assert.match(
    serverAdapter,
    /export const IFOOD_REVIEW_POLICY_URL =\s*'https:\/\/www\.ifood\.com\.br\/politica-de-avaliacoes';/,
  );
  assert.match(reviewsUi, /export const REVIEW_ANSWER_WINDOW_DAYS = 5;/);
  assert.match(
    reviewsUi,
    /export const REVIEW_ANSWER_EDIT_WINDOW_MINUTES = 10;/,
  );
  assert.match(
    serverAdapter,
    /export const IFOOD_REVIEW_ANSWER_WINDOW_DAYS = 5;/,
  );
  assert.match(
    serverAdapter,
    /export const IFOOD_REVIEW_ANSWER_EDIT_WINDOW_MINUTES = 10;/,
  );
  assert.match(panel, /href=\{IFOOD_REVIEW_POLICY_URL\}/);
  assert.match(
    panel,
    /<AnswerDeadline publishedAt=\{review\.publishedAt\} \/>/,
  );
  assert.match(panel, /reviews\.editWindow/);
  // ALREADY_ANSWERED existe no tipo, NAO e repetivel e pinta como publicada.
  assert.match(apiSource, /\| "ALREADY_ANSWERED";/);
  assert.match(
    panel,
    /if \(delivery === "SENT" \|\| delivery === "ALREADY_ANSWERED"\) return "sent";/,
  );
  assert.doesNotMatch(
    panel,
    /RETRYABLE_DELIVERY = new Set<ChannelReviewAnswerDelivery>\(\[[^\]]*ALREADY_ANSWERED/,
  );
  // O parceiro capa a pagina em 50 e o adapter recorta ANTES da rede.
  assert.match(serverAdapter, /export const IFOOD_REVIEW_PAGE_SIZE_MAX = 50;/);
  assert.match(
    serverAdapter,
    /const sizeCap = options\.partnerValidatesPageSize\s*\? IFOOD_REVIEW_PAGE_SIZE_SANITY_MAX\s*:\s*IFOOD_REVIEW_PAGE_SIZE_MAX;/,
  );
});

test("the api types keep nulls that the partner really sends", () => {
  // Nota e comentario anulaveis: o parceiro aceita nota sem texto E texto sem
  // nota. Um tipo `number` aqui faria a tela renderizar 0 sem reclamar.
  assert.match(
    apiSource,
    /export type ChannelReview = \{[\s\S]*?rating: number \| null;/,
  );
  assert.match(
    apiSource,
    /export type ChannelReview = \{[\s\S]*?comment: string \| null;/,
  );
  assert.match(
    apiSource,
    /export type ChannelReviewSummary = \{\s*average: number \| null;\s*count: number \| null;\s*\/\*\*[\s\S]*?\*\/\s*distribution: Record<string, number> \| null;\s*validCount\?: number \| null;\s*\};/,
  );
  assert.match(
    apiSource,
    /export type ChannelReviewsPage = \{\s*connections\?: \{\s*publicId: string;\s*displayName: string\s*;?\s*\}\[\];\s*items: ChannelReview\[\];\s*page: number;\s*size: number;\s*total: number;\s*summary: ChannelReviewSummary \| null;\s*mirror: ChannelReviewMirrorState;\s*\};/,
  );
  // Lista vazia e AMBIGUA: "nenhuma avaliacao esperando resposta" e "o
  // espelho nunca recebeu uma linha (403 do modulo no Portal)" produzem a
  // mesma resposta. `mirror` e o campo que desfaz o empate — sem ele a tela
  // afirmava "nada pendente com o cliente" para uma loja com avaliacoes
  // acumuladas sem resposta no app do parceiro.
  assert.match(
    apiSource,
    /export type ChannelReviewMirrorState = \{\s*ok: boolean;/,
  );
  // A resposta do POST e a que o backend REALMENTE devolve
  // (`{ok, answeredAt, answerDelivery}` em channel-reviews.service.ts). Os
  // opcionais que este contrato pedia antes (`id`, `answered`, `enqueued`)
  // nunca chegaram em nenhuma resposta — tipo tolerante para campo inexistente
  // e so uma forma educada de mentir sobre o payload.
  assert.match(
    apiSource,
    /export type ChannelReviewAnswerResult = \{\s*ok: boolean;\s*answeredAt: string;\s*answerDelivery: ChannelReviewAnswerDelivery;\s*\};/,
  );
  // E o 2xx NAO significa publicado no parceiro: a entrega comeca PENDING.
  assert.match(apiSource, /export type ChannelReviewAnswerDelivery =/);
});

test("a missing rating renders a state, never five empty stars", () => {
  // Guarda de tipo antes de desenhar qualquer estrela.
  assert.match(panel, /if \(typeof rating !== "number"\) \{/);
  assert.match(panel, /channel-review-stars is-empty/);
  assert.match(panel, /ratingMissing/);
  // E media/contagem ausentes viram texto proprio, nunca 0.
  assert.match(
    panel,
    /typeof summary\.average === "number"\s*\? summary\.average\.toFixed\(1\)/,
  );
  assert.match(panel, /averageUnknown/);
  assert.match(panel, /countUnknown/);
  // Sumario ausente inteiro tambem e estado explicado.
  assert.match(panel, /summaryUnavailable/);
  assert.match(panel, /distributionUnavailable/);
  assert.ok(
    !/rating \?\? 0/.test(panel),
    "nota ausente nao pode virar zero por coalescencia",
  );
  assert.ok(
    !/average \?\? 0/.test(panel),
    "media ausente nao pode virar zero por coalescencia",
  );
});

test("the answer flow is honest: queued != published, 409 has its own text", () => {
  // Sucesso do POST fala em FILA, nao em publicacao no iFood.
  assert.match(panel, /channel-review-queued/);
  assert.match(panel, /reviews\.queued/);
  for (const [name, catalogue] of catalogues) {
    assert.notEqual(
      reviewText(catalogue, name, "queued"),
      reviewText(catalogue, name, "delivery.SENT"),
      `${name}: enfileirada e publicada precisam de mensagens distintas`,
    );
    assert.notEqual(
      reviewText(catalogue, name, "alreadyAnswered"),
      reviewText(catalogue, name, "answerError"),
      `${name}: 409 precisa de texto proprio, nao o erro generico`,
    );
  }
  // 409 = ja respondida: ramo dedicado, nao o texto generico de erro.
  assert.match(
    panel,
    /answer\.error instanceof ApiError && answer\.error\.status === 409/,
  );
  assert.match(panel, /reviews\.alreadyAnswered/);
  assert.match(panel, /reviews\.answerError/);
  // Erro amarrado a ESTA avaliacao — nunca herdado da linha anterior.
  assert.match(panel, /answer\.variables\?\.id !== reviewId/);
  assert.match(
    panel,
    /answer\.isPending && answer\.variables\?\.id === review\.id/,
  );
});

test("answering needs the SAME permission pair the backend requires", () => {
  assert.match(panel, /const canView = can\("report\.view"\);/);
  assert.match(
    panel,
    /const canAnswer = canView && can\("settings\.manage"\);/,
  );
  // Sem o par nao ha botao — ha explicacao.
  assert.match(panel, /reviews\.answerLocked/);
  assert.match(panel, /if \(!canView\) \{\s*return null;\s*\}/);
});

/**
 * O limite e o do PARCEIRO, nao um numero escolhido aqui: 10..300, medido no
 * adapter (IFOOD_REVIEW_ANSWER_MIN/MAX_LENGTH) e cobrado igual no DTO da rota.
 * Deixar a tela aceitar 1000 faria o dono escrever a resposta inteira para
 * levar 400 no envio — o texto perdido e o erro que o contador existe para
 * evitar.
 */
test("the inline form caps at the partner's real limit and shows a live counter", () => {
  const adapter = read(
    "../../../../services/api/src/integrations/adapters/ifood.adapter.ts",
  );
  assert.match(adapter, /export const IFOOD_REVIEW_ANSWER_MIN_LENGTH = 10;/);
  assert.match(adapter, /export const IFOOD_REVIEW_ANSWER_MAX_LENGTH = 300;/);
  assert.match(panel, /const ANSWER_MIN = 10;/);
  assert.match(panel, /const ANSWER_MAX = 300;/);
  assert.match(panel, /maxLength=\{ANSWER_MAX\}/);
  assert.match(panel, /minLength=\{ANSWER_MIN\}/);
  assert.match(panel, /reviews\.counter/);
  // Texto so em branco nao pode virar resposta: o gate usa o valor APARADO.
  assert.match(
    panel,
    /const valid = trimmed\.length >= ANSWER_MIN && trimmed\.length <= ANSWER_MAX;/,
  );
  assert.match(panel, /disabled=\{!valid \|\| pending\}/);
});

test("the unanswered filter is the highlighted default", () => {
  assert.match(
    panel,
    /useState<AnsweredFilter>\("unanswered"\)/,
    "a tela abre na pergunta operacional: o que ainda espera resposta",
  );
  assert.match(panel, /is-primary/);
  const filterCss = css.slice(css.indexOf(".channel-review-filter.is-primary"));
  assert.match(filterCss.slice(0, 400), /var\(--ros-warning/);
  // O filtro vira query: `answered` booleano, ausente em "todas".
  assert.match(
    panel,
    /answered:\s*filter === "all" \? undefined : filter === "answered" \? true : false,/,
  );
});

test("`count` is never the interpolation variable (i18next reserves it)", () => {
  // Passar `count` ativaria pluralizacao e exigiria as variantes _one/_other
  // nos dois catalogos; a chave sem variante renderiza a chave crua.
  assert.match(panel, /countLabel", \{\s*total: summary\.count,\s*\}/);
  for (const [name, catalogue] of catalogues) {
    // Resolve o objeto usado pela tela, incluindo mensagens aninhadas. Buscar
    // o primeiro "reviews: {" tambem encontra workspace.tasks.reviews e acaba
    // incluindo textos de outras areas que podem usar plurais legitimamente.
    const reviews = catalogValue(catalogue, "integrations.center.reviews");
    assert.ok(reviews && typeof reviews === "object", `${name} sem reviews`);
    assert.doesNotMatch(
      JSON.stringify(reviews),
      /\{\{\s*count(?:\s*,[^}]*)?\s*\}\}/,
      `${name}: nenhuma string de avaliacoes pode interpolar {{count}}`,
    );
    assert.match(
      reviewText(catalogue, name, "countLabel"),
      /\{\{\s*total\s*\}\}/,
      `${name}: a contagem deve interpolar total sem ativar pluralizacao`,
    );
  }
});

test("the center mounts the review panel only on the reviews capability surface", () => {
  assert.match(
    center,
    /import \{ ChannelReviewsPanel \} from "\.\/ChannelReviewsPanel";/,
  );
  assert.match(
    center,
    /\{\(!hubExperience \|\| activeTab === "reviews"\) &&\s*selectedManifest\.capabilities\.has\("reviews"\) && \(\s*<ChannelReviewsPanel\s+token=\{token as string\}\s+connectionPublicId=\{selected\.publicId\}\s*\/>\s*\)\}/,
  );
});

test("the realtime router invalidates the review key on channel.review", () => {
  assert.match(realtimeRouter, /event\.startsWith\("channel\.review"\)/);
  const block = realtimeRouter.slice(
    realtimeRouter.indexOf("if (channelReviewEvent) {"),
    realtimeRouter.indexOf("if (deliveryEvent) {"),
  );
  assert.match(block, /keys\.add\("channel-reviews"\)/);
});

test("every review string exists in BOTH catalogues", () => {
  const keys = [
    "title",
    "subtitle",
    "filtersAria",
    "filter.unanswered",
    "filter.answered",
    "filter.all",
    "minRatingLabel",
    "minRatingAny",
    "minRatingOption",
    "summaryUnavailable",
    "averageUnknown",
    "countLabel",
    "countUnknown",
    "distributionUnavailable",
    "ratingAria",
    "ratingMissing",
    "anonymous",
    "noOrder",
    "noComment",
    "answerLabel",
    "answerTextMissing",
    "answerCta",
    "answerFieldLabel",
    "answerPlaceholder",
    "counter",
    "send",
    "sending",
    "queued",
    "answerError",
    "alreadyAnswered",
    "answerLocked",
    "loading",
    "loadError",
    "empty",
    "emptyUnanswered",
    "previous",
    "next",
    "pageOf",
    "delivery.ALREADY_ANSWERED",
    "policyLink",
    "rules",
    "deadline",
    "deadlineOver",
    "deadlineUnknown",
    "editWindow",
    "partnerCheck",
    "partnerChecking",
    "partnerAnswered",
    "partnerUnanswered",
    "partnerUnavailable",
    "partnerGone",
    "partnerError",
  ];
  for (const [name, catalogue] of catalogues) {
    for (const key of keys) {
      reviewText(catalogue, name, key);
    }
  }
});

test("every --ros token used by the review styles exists and flips in dark", () => {
  const tokens = read("../design-system/v2/tokens.css");
  const darkBlock = tokens.slice(tokens.indexOf('[data-theme="dark"]'));
  const start = css.indexOf(".channel-reviews {");
  const end = css.indexOf(".integration-readiness {", start);
  assert.ok(start > -1 && end > start, "secao de avaliacoes sem limite valido");
  const section = css.slice(start, end);
  const used = new Set(
    [...section.matchAll(/var\(\s*(--ros-[a-z0-9-]+)/g)].map(
      (match) => match[1],
    ),
  );
  assert.ok(used.size > 0, "a secao de avaliacoes precisa consumir tokens");
  for (const token of used) {
    assert.ok(
      tokens.includes(`${token}:`),
      `token inexistente em tokens.css: ${token}`,
    );
    // Fonte nao muda com o tema; cor precisa mudar, senao o dark quebra.
    if (token === "--ros-font-mono") continue;
    assert.ok(
      darkBlock.includes(`${token}:`),
      `token que nao flipa no dark: ${token}`,
    );
  }
});
