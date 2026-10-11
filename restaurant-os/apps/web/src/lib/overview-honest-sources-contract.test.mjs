import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * A Visao geral com seis fontes, cada numero dizendo de qual veio
 * (varredura de 03/09/2026, 21 achados alem do das formas de pagamento).
 *
 * Le o componente, o dashboard que o alimenta, a folha e os catalogos: se
 * alguem voltar a mostrar zero onde a fonte falhou, a recomendar com
 * "Confianca: Alta" sem salao, a mandar o alerta de pagamento para o caixa
 * sem a mesa, ou a deixar um botao que nao faz nada, reprova pelo nome.
 */
const overview = readFileSync(
  new URL("../features/overview/OverviewSection.tsx", import.meta.url),
  "utf8",
);
const dashboard = readFileSync(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);
const styles = readFileSync(
  new URL("../features/overview/overview-v2.css", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");
const ptBR = readFileSync(
  new URL("../i18n/locales/pt-BR.ts", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");
const enUS = readFileSync(
  new URL("../i18n/locales/en-US.ts", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");

function between(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `${start} nao encontrado`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `${end} nao encontrado depois de ${start}`);
  return source.slice(from, to);
}

test("seis fontes com estado, inclusive sessoes e historico de caixa, e 403 e forbidden", () => {
  for (const source of ["floor", "production", "cash", "cashHistory", "sessions", "delivery"]) {
    assert.match(
      dashboard,
      new RegExp(`${source}: overviewSourceState\\(\\{`),
      `fonte ${source} sem estado no dashboard`,
    );
    assert.match(overview, new RegExp(`${source}: OverviewSourceState;`));
    assert.match(
      overview,
      new RegExp(`<OverviewSourceBadge label=\\{t\\("overview\\.sources\\.${source}"\\)\\} state=\\{sourceStates\\.${source}\\} />`),
      `badge de ${source}`,
    );
  }
  assert.match(dashboard, /forbidden: isRemoteForbiddenError\(sessionsQuery\.error\)/);
  assert.match(dashboard, /forbidden: isRemoteForbiddenError\(cashHistoryQuery\.error\)/);
  // Sem botao de repetir num veredito de permissao.
  const factCard = between(overview, "function OverviewFactCard(", "function OverviewDecisionQueue(");
  assert.match(factCard, /\{isError \? \(\s*<button/);
  assert.match(factCard, /: !isLoading && !isUnavailable && !isForbidden \? \(/);
});

test("o heroi, o fluxo e o painel Agora dizem o estado do salao em vez de zero", () => {
  assert.match(overview, /const floorKnown = sourceStates\.floor === "ready";/);
  assert.match(overview, /const stateTone: OverviewTone = !floorKnown\s*\? "neutral"/);
  assert.match(overview, /t\(`overview\.header\.noFloorTitle\.\$\{sourceStates\.floor\}`\)/);
  assert.match(overview, /\{floorKnown \? `\$\{pulse\.occupancyPct\}%` : "—"\}/);
  assert.match(overview, /<strong>\{known \? stage\.value : "—"\}<\/strong>/);
  assert.match(overview, /status: worstOverviewState\(sourceStates\.sessions, sourceStates\.floor\)/);
  const now = between(overview, "function OverviewNowPanel(", "function OverviewShiftPanel(");
  assert.match(now, /sourceStates\.floor === "ready" \? \(/);
  assert.match(now, /<StatValue t=\{t\} state=\{sourceStates\.sessions\} value=\{operationalHealth\.openSessions\} \/>/);
  // Numeros do caixa so com o caixa pronto: nada de cache ao lado de "Indisponivel".
  assert.match(overview, /const closedBills = cashKnown\s*\? \(cashSummary\?\.totals\.closedBillsCount \?\? null\)\s*: null;/);
  assert.match(overview, /\(\) => \(floorKnown \? buildAlerts\(tables\) : \[\]\)/);
});

test("sem salao confirmado a Sinapse nao recomenda, e o pior estado vence no cartao de decisoes", () => {
  const recommendation = between(overview, "function buildOverviewRecommendation(", "function OverviewSourceBadge(");
  assert.match(recommendation, /if \(floorState !== "ready"\) \{/);
  assert.match(recommendation, /confidence: t\("overview\.recommendation\.confidenceNone"\)/);
  assert.match(recommendation, /evidence: \[\],/);
  assert.match(overview, /status: worstOverviewState\(sourceStates\.floor, sourceStates\.delivery\)/);
  assert.doesNotMatch(overview, /function mergeOverviewStates/);
});

test("o alerta de pagamento foca a mesa; o total das decisoes e o caminho para o resto existem", () => {
  const decisions = between(overview, "function buildOverviewDecisions(", "function overviewSeverityWeight(");
  assert.match(decisions, /if \(alert\.tableId\) \{\s*onFocusTable\(alert\.tableId\);\s*return;\s*\}/);
  assert.match(decisions, /return \{ decisions: sorted\.slice\(0, 4\), total: sorted\.length \};/);
  assert.match(overview, /t\("overview\.decisions\.shownOf", \{ shown: decisions\.length, total \}\)/);
  assert.match(overview, /t\("overview\.decisions\.seeRemaining", \{ count: remaining \}\)/);
  assert.match(overview, /onGoToAlerts=\{onGoToAlerts\}/);
  assert.match(overview, /<dt>\{t\("overview\.shiftPanel\.assigned"\)\}<\/dt><dd>\{deliveryOverview\.stats\.assigned\}<\/dd>/);
  // A legenda de ocupacao usa a mesma base do percentual.
  assert.match(overview, /const tablesInUse = pulse\.occupied \+ pulse\.service \+ pulse\.payment;/);
  assert.match(overview, /used: tablesInUse,/);
});

test("botao para secao que o perfil nao abre fica desabilitado e dito; repetir tem retorno visual", () => {
  assert.match(dashboard, /const reachableSections = useMemo\(/);
  assert.match(dashboard, /if \(sectionAccessDecision\(section, sectionAccessContext\)\.allowed\) \{\s*reachable\.add\(section\);/);
  assert.match(dashboard, /reachableSections=\{reachableSections\}/);
  assert.match(dashboard, /onRetry=\{\(\) => refreshOperationalData\(\)\}/);
  assert.match(overview, /function navGuard\(t: TFunction, reachable: boolean\)/);
  assert.match(overview, /disabled: true, title: t\("overview\.common\.noAccess"\)/);
  assert.ok((overview.match(/\{\.\.\.navGuard\(t, /g) ?? []).length >= 10, "navGuard em todos os botoes de navegacao");
  assert.match(overview, /const \[retrying, setRetrying\] = useState\(false\);/);
  assert.match(overview, /disabled=\{retrying\}\s*aria-busy=\{retrying\}/);
  assert.match(styles, /\.ros-overview-root button:disabled \{/);
});

test("o historico de caixa distingue falha de base em formacao; a diferenca tem cor pelo sinal", () => {
  const trend = between(overview, "function OverviewTrendPanel(", "const alertIcon");
  assert.match(trend, /const historyKnown = cashHistoryState === "ready";/);
  assert.match(trend, /\{historyKnown \? \(/);
  assert.match(trend, /t\(`overview\.trend\.history\.\$\{cashHistoryState\}`\)/);
  assert.match(trend, /<strong className=\{differenceTone\}>/);
  assert.match(styles, /\.ros-overview-trend-primary > strong\.is-critical/);
});

test("alvos de 44px, valor de dinheiro que quebra, fluxo em duas colunas a 980px, fila sem rolamento no celular", () => {
  const base = between(styles, ".ros-overview-button,\n.ros-overview-inline-action,", "}");
  assert.match(base, /min-height: 44px/);
  assert.match(between(styles, ".ros-overview-inline-action {", "}"), /min-height: 44px/);
  assert.match(between(styles, ".ros-overview-evidence summary {", "}"), /min-height: 44px/);
  assert.match(styles, /\.ros-overview-inline-state button \{[^}]*min-height: 44px/);
  const value = between(styles, ".ros-overview-fact-value {", "}");
  assert.doesNotMatch(value, /text-overflow: ellipsis|white-space: nowrap/);
  assert.match(value, /overflow-wrap: anywhere/);
  const flowText = between(styles, ".ros-overview-flow li > div > span,", "}");
  assert.doesNotMatch(flowText, /white-space: nowrap/);
  assert.match(flowText, /-webkit-line-clamp: 2/);
  const at980 = between(styles, "@media (max-width: 980px) {", "@media (max-width: 720px)");
  assert.match(at980, /\.ros-overview-flow ol \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  const at720 = between(styles, "@media (max-width: 720px) {", "@media (max-width: 430px)");
  assert.match(at720, /\.ros-overview-decision-list \{ max-height: none; overflow-y: visible; \}/);
});

test("as chaves novas existem nos dois catalogos, e o rotulo de acesso e invariavel", () => {
  for (const key of [
    "noAccess",
    "retrying",
    "noFloorState",
    "noFloorTitle",
    "cashHistory: ",
    "sessions: ",
    "forbidden: ",
    "forbiddenDetail",
    "shownOf",
    "seeRemaining_one",
    "seeRemaining_other",
    "noBasisTitle",
    "noBasis: ",
    "confidenceNone",
    "noBasisSource",
    "assigned: ",
    "history: ",
  ]) {
    const pattern = new RegExp(`^\\s+${key.trim().replace(":", ":")}`, "m");
    assert.match(ptBR, pattern, `pt-BR sem ${key}`);
    assert.match(enUS, pattern, `en-US sem ${key}`);
  }
  assert.match(ptBR, /restricted: "Acesso restrito",\n\s+forbidden: "Sem acesso",/);
  assert.match(ptBR, /unavailable: "Acesso restrito",\n\s+\},\n\s+\},\n\s+errorBanner/);
  assert.doesNotMatch(ptBR, /unavailable: "Restrita"/);
  assert.doesNotMatch(ptBR, /restricted: "Restrito"/);
  assert.doesNotMatch(ptBR, /Score determinístico/);
  assert.doesNotMatch(ptBR, /A interface mantém dados vivos/);
});

test("o numero do turno nasce num no proprio, com a linha ja reservada", () => {
  /*
   * Medido em 11/10/2026 em /app/overview (1280 x 640): o `<dd>` de
   * "atualizando" era o MESMO no do numero, so com outra classe. Com
   * movimento reduzido o `transition-duration: 0.01ms !important` do shell
   * transformava a troca em transicao de `font-size`: o numero pintava no
   * tamanho do estado e crescia no quadro seguinte, os sinais ganhavam 9 px e
   * a abertura centralizada descia 4,5 px (0,0023 de CLS em toda carga).
   */
  const statValue = between(
    overview,
    "function StatValue(",
    "function overviewCashStateLabel(",
  );
  assert.match(statValue, /<dd key="value">\{value\}<\/dd>/);
  assert.match(statValue, /<dd key="state" className="is-state">/);
  assert.match(
    styles,
    /\.ros-overview-shift-signals dd \{[^}]*font-size: 1\.3rem;[^}]*line-height: 1\.05;/,
    "a reserva abaixo e a linha do numero: se a regra mudar, a reserva muda junto",
  );
  /* A sobra fica acima do texto: "atualizando" nao sai de perto do rotulo. */
  assert.match(
    styles,
    /\.ros-overview-shift-signals dd\.is-state \{ display: flex; flex-direction: column; justify-content: flex-end; min-block-size: calc\(1\.3rem \* 1\.05\); \}/,
  );
});
