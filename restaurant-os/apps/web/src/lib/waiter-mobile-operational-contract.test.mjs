import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O QUE SOBROU DO CONTRATO DO GARCOM MOVEL (auditoria de testes, item 12,
 * fase 2, continuacao): so a GOVERNANCA DO GATE DE NAVEGADOR — quais rotas,
 * tamanhos e temas o gate visual percorre e como a CI o chama. Isso e
 * configuracao do proprio gate, nao comportamento do app, e fica fora do
 * escopo da conversao.
 *
 * O comportamento saiu para testes que executam o codigo:
 * `waiter-shell-offline.behavior` (navegacao Mesas/Agora, selo de socket),
 * `waiter-operational-states` (os doze estados, o demo de oito mesas, a conta
 * invalidada pelo pagamento), `waiter-priorities` (pronto antes de fechar),
 * `waiter-floor-filters.behavior` (filtros, memoria por operador, uma acao
 * por linha, categorias do Agora), `waiter-journey-detail.behavior` e
 * `waiter-workspace.behavior` (acao Agora, disclosure, trilha, finalizar sem
 * forcar DIRTY e nunca com rascunho), `waiter-checkout-journey.behavior`
 * (recibo do valor entregue, sem navegar) e `waiter-order-journey.behavior`
 * (fila x confirmacao, replay recusado).
 *
 * Normaliza CRLF -> LF na LEITURA: os regex ancoram em `\n` literal.
 */
const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

const browserGate = await read(
  "../../../../scripts/check-web-browser-quality.mjs",
);
const browserEvidence = await read(
  "../../../../scripts/lib/web-browser-quality-evidence.mjs",
);
const ciWorkflow = await read("../../../../../.github/workflows/ci.yml");

test("gate browser percorre os oito estados e os tres tamanhos mobile nos dois temas", () => {
  for (const route of [
    "/waiter/tables",
    "/waiter/orders",
    "/waiter/tables/quality-waiter-table-5",
    "/waiter/tables/quality-waiter-table-3/order",
    "/waiter/tables/quality-waiter-table-6/checkout",
  ]) {
    assert.match(browserGate, new RegExp(route.replaceAll("/", "\\/")));
  }
  for (const [width, height] of [
    [360, 800],
    [390, 844],
    [430, 932],
  ]) {
    assert.match(
      browserGate,
      new RegExp(
        `width:\\s*${width},[\\s\\S]{0,50}height:\\s*${height},[\\s\\S]{0,80}mobile:\\s*true`,
      ),
    );
  }
  assert.match(
    browserEvidence,
    /WEB_BROWSER_THEMES\s*=\s*Object\.freeze\(\["light", "dark"\]\)/,
  );
  assert.match(browserGate, /requestedTheme\s*=\s*options\.theme/);
  assert.match(browserGate, /visualBaselinePaths\[requestedTheme\]/);
  assert.match(ciWorkflow, /theme:\s*\[light, dark\]/);
  assert.match(ciWorkflow, /--theme=\$\{\{ matrix\.theme \}\}/);
  assert.match(browserGate, /const waiterScenarios\s*=\s*\[/);
  assert.match(
    browserGate,
    /scenarioCount:\s*waiterFixtures\["\/api\/tables"\]\.length/,
  );
  for (const interaction of [
    "waiter-table-operational-states",
    "waiter-orders-priority-queue",
    "waiter-table-detail-progressive-actions",
    "waiter-order-add-and-send",
    "waiter-checkout-confirmation",
  ]) {
    assert.match(browserGate, new RegExp(`name:\\s*"${interaction}"`));
  }
  assert.doesNotMatch(browserGate, /findButtonByText\("aten"/);
  assert.match(browserGate, /selectPersistedFilter\("attention"\)/);
  assert.match(browserGate, /\.wt-now-action \.wt-primary-cta/);
  assert.match(browserGate, /\.wt-order-receipt\.is-sent/);
  assert.match(browserGate, /request\?\.status != null/);
});
