import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * A Visao geral com seis fontes, cada numero dizendo de qual veio
 * (varredura de 03/09/2026, 21 achados alem do das formas de pagamento).
 *
 * Auditoria de testes (item 12, fase 2, continuacao): o que a
 * `OverviewSection` faz com as fontes virou `overview-honest-sources.behavior`
 * (o componente real com o `floor-intel` real: selo por fonte, 403 sem
 * "repetir", nada vira zero sem salao, Sinapse calada sem base, alerta de
 * pagamento que abre a mesa, fila 4 de N com o caminho para o resto, botao
 * desabilitado e dito para secao fechada, repetir ocupado, historico de caixa
 * que separa falha de base em formacao). Ficam aqui a fiacao do
 * `OperationalDashboard` que alimenta essas fontes (pede o painel inteiro
 * montado), a folha e os catalogos.
 */
// Lido de novo so para o caso do numero do turno (a reserva da linha, ao fim
// do arquivo), que chegou pela integracao depois da conversao.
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

test("o dashboard entrega as seis fontes com estado, o 403 como forbidden, as secoes alcancaveis e o repetir", () => {
  for (const source of ["floor", "production", "cash", "cashHistory", "sessions", "delivery"]) {
    assert.match(
      dashboard,
      new RegExp(`${source}: overviewSourceState\\(\\{`),
      `fonte ${source} sem estado no dashboard`,
    );
  }
  assert.match(dashboard, /forbidden: isRemoteForbiddenError\(sessionsQuery\.error\)/);
  assert.match(dashboard, /forbidden: isRemoteForbiddenError\(cashHistoryQuery\.error\)/);
  assert.match(dashboard, /const reachableSections = useMemo\(/);
  assert.match(dashboard, /if \(sectionAccessDecision\(section, sectionAccessContext\)\.allowed\) \{\s*reachable\.add\(section\);/);
  assert.match(dashboard, /reachableSections=\{reachableSections\}/);
  assert.match(dashboard, /onRetry=\{\(\) => refreshOperationalData\(\)\}/);
});

test("a folha desabilita botao sem acesso e colore a falta de caixa", () => {
  assert.match(styles, /\.ros-overview-root button:disabled \{/);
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
