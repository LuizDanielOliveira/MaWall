import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [dashboard, dashboardData, dashboardStyles, liveGraph, liveStyles] =
  await Promise.all([
    readFile(
      new URL("../components/brain/BrainDashboard.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../components/brain/brain-dashboard-data.ts", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../components/brain/sinapse-command-center.css",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../components/brain/CerebroImersivo.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../components/brain/sinapse-live.css", import.meta.url),
      "utf8",
    ),
  ]);

test("Sinapse command center prioritizes state, active work and human attention", () => {
  assert.match(dashboard, /className="syn-head"/);
  assert.match(dashboard, /Perguntar à Sinapse/);
  assert.match(dashboard, /Abrir universo/);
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

test("operational universe keeps snapshots static outside an explicit demo", () => {
  assert.match(liveGraph, /ros-sinapse-demo/);
  assert.match(liveGraph, /Demonstração/);
  assert.match(liveGraph, /visibleHubs\.slice\(0,\s*24\)/);
  assert.match(liveGraph, /Este cenário serve para demonstrar comportamento/);
  assert.match(liveGraph, /document\.addEventListener\("visibilitychange"/);
  assert.doesNotMatch(liveGraph, /Math\.random\s*\(/);
  assert.doesNotMatch(liveGraph, /requestAnimationFrame\s*\(/);
  assert.doesNotMatch(liveGraph, /@react-three|from\s+["']three|<Canvas/);
  assert.match(liveGraph, /Não há reprodução temporal fora do modo Demo/);
  // Fora do monitoramento vivo o núcleo não respira: nada de pulsos falsos.
  assert.match(
    liveStyles,
    /\.sinapse-live\.is-still[\s\S]*?animation:\s*none/,
  );
  // O pulso do ciclo só existe no modo Demo, e some com movimento reduzido.
  assert.match(liveStyles, /\.su-pulse-line/);
  assert.match(liveStyles, /@media \(prefers-reduced-motion: reduce\)/);
});

/**
 * A auditoria de navegador (scripts/check-web-browser-quality.mjs) abre o
 * universo, conta os modos, clica na demonstracao e fecha. Ela ja ficou meses
 * ancorada em rotulo e classe de estilo ("abrir grafo operacional",
 * `.slg-modebar`) — nomes de uma encarnacao que nunca existiu aqui — e por isso
 * reprovava seis vezes por tabela vazia, sem defeito de produto algum.
 *
 * Estes hooks sao o CONTRATO DE PAPEL da tela. Renomear o visual e livre;
 * remover o papel quebra a auditoria, e este teste falha em milissegundos em vez
 * de so no Chromium do CI.
 */
test("operational universe declares the role hooks the browser audit anchors on", () => {
  assert.match(dashboard, /data-sinapse-open-live/);
  assert.match(liveGraph, /data-sinapse-modes/);
  assert.match(liveGraph, /data-sinapse-demo/);
  assert.match(liveGraph, /data-sinapse-close/);
});

test("operational universe renames the experience and keeps honest orbits", () => {
  assert.match(liveGraph, /Universo operacional da Sinapse/);
  assert.match(liveGraph, /Pergunte ao universo/);
  // Núcleo, órbitas determinísticas e a lente técnica preservada.
  assert.match(liveGraph, /su-core/);
  assert.match(liveGraph, /Dependências/);
  assert.match(liveGraph, /Por que a Sinapse concluiu isso/);
});
