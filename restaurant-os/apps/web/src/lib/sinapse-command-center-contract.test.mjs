import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/*
 * O "universo operacional" foi removido em 10/08/2026 (era vista, nao decisao),
 * e com ele sairam as asserticoes sobre orbitas, modos e demonstracao. O que
 * ficou deste contrato e o que continua existindo: o painel de comando e, no
 * lugar do universo, a GAVETA DE CONVERSA que agora convive com ele.
 */
const [dashboard, dashboardData, dashboardStyles, center] = await Promise.all([
  readFile(
    new URL("../components/brain/BrainDashboard.tsx", import.meta.url),
    "utf8",
  ),
  readFile(
    new URL("../components/brain/brain-dashboard-data.ts", import.meta.url),
    "utf8",
  ),
  readFile(
    new URL("../components/brain/sinapse-command-center.css", import.meta.url),
    "utf8",
  ),
  readFile(
    new URL("../components/brain/BrainCenter.tsx", import.meta.url),
    "utf8",
  ),
]);

test("Sinapse command center prioritizes state, active work and human attention", () => {
  assert.match(dashboard, /className="syn-head"/);
  assert.match(dashboard, /Perguntar à Sinapse/);
  // "Abrir universo" saiu com o universo; o par do botao agora e o rotulo de
  // fechar, que so existe porque ele virou alternancia.
  assert.match(dashboard, /Fechar conversa/);
  assert.match(dashboard, /className="syn-editorial"/);
  assert.match(dashboard, /\.filter\(\(indicator\) => indicator\.value > 0\)/);
  assert.match(
    dashboard,
    /const displayedAgents = showAllAgents \? agents : activeAgents/,
  );
  assert.match(dashboard, /Atenção humana/);
  assert.match(dashboard, /Impacto ainda não quantificado pelo contrato atual/);
  assert.match(dashboardData, /shiftState:\s*"open"\s*\|\s*"closed"\s*\|\s*"unknown"/);
});

test("Sinapse exposes six operational areas and an honest audit vocabulary", () => {
  for (const tab of [
    "now",
    "forecast",
    "memory",
    "autonomy",
    "health",
    "audit",
  ]) {
    assert.match(dashboard, new RegExp(`"${tab}"`));
  }

  for (const phase of [
    "observed",
    "inferred",
    "proposed",
    "waiting",
    "executed",
    "result",
    "memory",
    "failed",
    "expired",
  ]) {
    assert.match(dashboard, new RegExp(`"${phase}"`));
  }

  assert.match(dashboard, /sem raciocínio interno bruto/i);
  assert.match(dashboard, /não expõe raciocínio interno bruto/i);
  assert.match(dashboard, /Associações observadas não são apresentadas como causalidade/);
  assert.match(dashboard, /\.filter\(\(event\) => validTime\(event\.at\) > 0\)/);
});

test("Sinapse themes every surface and remains responsive without white loading panels", () => {
  assert.match(dashboardStyles, /\.syn-center\s*\{/);
  assert.match(dashboardStyles, /\[data-theme="dark"\]\s+\.syn-center/);
  assert.match(dashboardStyles, /--syn-observed:/);
  assert.match(dashboardStyles, /--syn-inferred:/);
  assert.match(dashboardStyles, /--syn-proposed:/);
  assert.match(dashboardStyles, /--syn-waiting:/);
  assert.match(dashboardStyles, /--syn-executed:/);
  assert.match(dashboardStyles, /--syn-result:/);
  assert.match(dashboardStyles, /@media \(max-width: 920px\)/);
  assert.match(dashboardStyles, /@media \(max-width: 680px\)/);
  assert.match(dashboardStyles, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(
    dashboardStyles,
    /background(?:-color)?:\s*(?:white|#fff(?:fff)?)(?:;|\s)/i,
  );
});

/**
 * A CONVERSA CONVIVE COM O PAINEL — nao o substitui.
 *
 * O chat era uma tela cheia que desmontava o painel. Como a pergunta quase
 * sempre e sobre o que esta na tela, perguntar apagava justamente o contexto da
 * pergunta. Este contrato existe para que a volta ao modelo antigo nao passe
 * despercebida: se alguem transformar a gaveta em `return <BrainChat/>` de
 * novo, o painel some da arvore e isto reprova.
 */
test("a conversa da Sinapse e uma gaveta ao lado do painel, nao uma tela que o engole", () => {
  // O painel e a gaveta coexistem no mesmo retorno.
  assert.match(center, /<BrainDashboard/);
  assert.match(center, /syn-chat-dock/);
  assert.match(center, /\{chatOpen && \(/);

  // Nenhum retorno antecipado que troque o painel pelo chat.
  assert.doesNotMatch(
    center,
    /if \(chatOpen\) \{\s*return/,
    "o chat voltou a substituir o painel inteiro — ele deve abrir como gaveta",
  );

  // O botao ALTERNA e conta o estado; um botao que so abre deixa o usuario
  // clicando sem efeito visivel, porque o alvo continua ali do lado.
  assert.match(dashboard, /data-sinapse-toggle-chat/);
  assert.match(dashboard, /aria-expanded=\{chatOpen\}/);
});

/**
 * O universo saiu de vez. Este teste e a rede que impede a volta pela porta dos
 * fundos: um import esquecido, um botao reintroduzido por copia de um trecho
 * antigo, uma referencia sobrevivente ao chunk removido.
 */
test("o universo operacional nao volta por referencia esquecida", () => {
  for (const [rotulo, fonte] of [
    ["BrainCenter.tsx", center],
    ["BrainDashboard.tsx", dashboard],
  ]) {
    // Mira import, uso e atributo — nao a palavra solta, porque o comentario
    // que registra a remocao cita os nomes de proposito.
    assert.doesNotMatch(
      fonte,
      /from "\.\/CerebroImersivo"|import\("\.\/CerebroImersivo"\)|<CerebroImersivo|useImmersiveUniverse\(|data-sinapse-open-live/,
      `${rotulo} ainda usa o universo removido`,
    );
  }
});
