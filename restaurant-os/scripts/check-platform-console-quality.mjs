/**
 * CATRACA DE CONFORMIDADE DO CONSOLE DA PLATAFORMA.
 *
 * POR QUE ELA EXISTE. O console do super-admin foi desenhado em 25/06/2026 e
 * ficou 65 dias sem ninguem olhar para o PRODUTO — todo commit no meio disso
 * foi encanamento. Nenhuma catraca do repositorio media o envelhecimento: a
 * tela podia continuar com `window.prompt`, com cor crua fora dos tokens e sem
 * um unico componente do Design System, e todos os portoes ficavam verdes. Nao
 * havia defeito para nenhum deles apontar — havia AUSENCIA, e ausencia nao
 * dispara alarme.
 *
 * O QUE ELA MEDE. Quatro numeros por arquivo, todos com catraca: so podem
 * MELHORAR. E o mesmo contrato de `lint-budget.mjs` — "baixe o teto na mesma
 * mudanca que remove a divida; nunca suba para o CI passar".
 *
 *   1. `legacyDialogs`   — `window.prompt`/`window.confirm`/`window.alert`
 *                          CHAMADOS (mencao em comentario nao conta).
 *   2. `literalColors`   — hex, rgb(), hsl() escritos a mao, fora da paleta
 *                          declarada. Comentario nao conta.
 *   3. `missingPrimitives` — componentes do Design System que a tela deveria
 *                          usar e nao usa.
 *   4. `ariaAttributes`  — piso, nao teto: a acessibilidade so pode subir.
 *
 * A PALETA DECLARADA. O Universo 3D e uma cena escura propria: converter os
 * valores dela para tokens semanticos seria mentir sobre o que eles sao, e o
 * contrato `flat-surface-contract.test.mjs` ate exige tres deles literais. Por
 * isso a regra nao e "zero literais", e sim "o literal nasce num bloco de
 * paleta declarado" — o intervalo entre os marcadores abaixo. Cor espalhada
 * pelas regras continua sendo divida contada.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (relative) =>
  readFileSync(root + relative, "utf8").replace(/\r\n/g, "\n");

/** Marcadores do bloco de paleta declarada (ver comentario do cabecalho). */
const PALETTE_OPEN = "/* PALETA-DECLARADA:INICIO */";
const PALETTE_CLOSE = "/* PALETA-DECLARADA:FIM */";

/**
 * Comentario removido ANTES de qualquer contagem. Sem isto, a propria
 * explicacao do defeito ("o fluxo antigo era `window.prompt`") seria contada
 * como o defeito — e o autor seria punido por documentar o conserto.
 */
function stripComments(source, kind) {
  const withoutBlocks = source.replace(/\/\*[\s\S]*?\*\//g, " ");
  return kind === "css"
    ? withoutBlocks
    : withoutBlocks.replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

/**
 * Remove TODAS as regioes marcadas, nao so a primeira.
 *
 * Uma regiao unica bastava enquanto a paleta era um bloco de variaveis no topo.
 * Nao basta mais: dois literais desta folha sao exigidos DENTRO da propria
 * regra por `flat-surface-contract.test.mjs` (`.pc-canvas-wrap` e
 * `.pu-panel`), e a unica forma honesta de declara-los e marcar cada um onde
 * ele esta, com o motivo ao lado. Varrer so a primeira regiao deixaria o
 * segundo literal sendo contado como divida — e o teto nunca chegaria a zero
 * sem afrouxar alguma coisa.
 *
 * O laco consome a fonte em pedacos e nunca reprocessa o que ja passou, entao
 * marcador orfao (abre e nao fecha) simplesmente para a varredura em vez de
 * apagar o resto do arquivo.
 */
function stripDeclaredPalette(source) {
  let rest = source;
  let out = "";
  for (;;) {
    const open = rest.indexOf(PALETTE_OPEN);
    if (open === -1) return out + rest;
    const close = rest.indexOf(PALETTE_CLOSE, open);
    if (close === -1) return out + rest;
    out += rest.slice(0, open);
    rest = rest.slice(close + PALETTE_CLOSE.length);
  }
}

const LITERAL_COLOR =
  /#[0-9a-fA-F]{3,8}\b|\brgba?\(\s*\d|\bhsla?\(\s*\d/g;
const LEGACY_DIALOG = /\bwindow\s*\.\s*(?:prompt|confirm|alert)\s*\(/g;
const ARIA_ATTRIBUTE = /\baria-[a-z]+\s*=/g;

function countMatches(text, pattern) {
  return (text.match(pattern) ?? []).length;
}

/**
 * Primitivos que esta tela PRECISA usar. A lista nao e um gosto: cada um
 * substitui uma copia manual que ja existiu aqui — `MetricCard` substituiu seis
 * blocos `ds-metric` escritos a mao, `Modal` substituiu a corrente de
 * `window.prompt`, `Skeleton` substituiu a palavra "Carregando", `Badge`
 * substituiu o enum cru e o ponto colorido sem nome, `useToast` substituiu o
 * paragrafo verde que ficava preso na gaveta.
 */
const REQUIRED_PRIMITIVES = [
  "Badge",
  "Button",
  "ConfirmDialog",
  "EmptyState",
  "Field",
  "Input",
  "MetricCard",
  "Modal",
  "Skeleton",
  "Textarea",
  "Toggle",
  // Sensitive commands now retain their receipt on the page instead of a
  // transient toast. Require the rendered feedback (an import is not proof).
  ["useToast", "PlatformCommandFeedback"],
];

// Measure the same product surface after extracting route components. Every
// extracted source participates; debt cannot disappear by moving a component.
const pageFiles = readdirSync(root + "apps/web/src/pages")
  .filter((name) => /^Platform(?!Universe).*\.tsx$/.test(name) || name === "platform-page-shared.tsx")
  .map((name) => "apps/web/src/pages/" + name);
const panelFiles = readdirSync(root + "apps/web/src/components/platform")
  .filter((name) => /\.tsx$/.test(name))
  .map((name) => "apps/web/src/components/platform/" + name);
const primitiveSurface = stripComments([...pageFiles, ...panelFiles].map(read).join("\n"), "tsx");
const renderedPrimitive = (name) => name.startsWith("use")
  ? new RegExp(`\\b${name}\\s*\\(`).test(primitiveSurface)
  : new RegExp(`<${name}\\b`).test(primitiveSurface);
const sourceGroup = (relative) => relative === "apps/web/src/pages/PlatformAccountsPage.tsx"
  ? pageFiles : relative === "apps/web/src/components/platform/PlatformTenantPanels.tsx"
    ? panelFiles : [relative];

/**
 * CATRACA. Cada numero e o pior valor ACEITO. Baixe junto com a divida; nunca
 * suba para o portao passar. `ariaAttributes` e piso: o comparador inverte.
 */
const BUDGETS = Object.freeze({
  "apps/web/src/pages/PlatformAccountsPage.tsx": {
    kind: "tsx",
    legacyDialogs: 0,
    literalColors: 0,
    missingPrimitives: 0,
    ariaAttributesFloor: 18,
  },
  /*
   * DIVIDA PAGA EM 29/08/2026, E A CATRACA FECHADA EM CIMA DELA.
   *
   * Os cinco `window.confirm` da aba Plano (atribuir plano, reativar acesso,
   * trocar status, conceder e revogar isencao) viraram `ConfirmDialog` com a
   * consequencia escrita item a item. Eram decisoes COMERCIAIS sobre a conta de
   * um cliente que paga — atribuir CANCELA a assinatura anterior, suspender
   * FECHA o PDV de quem esta trabalhando agora — e a caixa do navegador nao
   * tinha onde escrever nenhuma delas.
   *
   * O teto foi de 5 para ZERO na mesma mudanca que removeu as chamadas: uma
   * catraca que congela o defeito nao impede a volta dele, so o legaliza.
   */
  "apps/web/src/components/platform/PlatformTenantPanels.tsx": {
    kind: "tsx",
    legacyDialogs: 0,
    literalColors: 0,
    ariaAttributesFloor: 15,
  },
  "apps/web/src/components/platform/BackgroundJobsDeadLetterPanel.tsx": {
    kind: "tsx",
    legacyDialogs: 0,
    literalColors: 0,
    ariaAttributesFloor: 2,
  },
  "apps/web/src/features/platform/platform-v2.css": {
    kind: "css",
    literalColors: 0,
  },
  /*
   * ZERO desde 29/08/2026.
   *
   * A cena 3D do Universo tem paleta propria — ela e escura nos DOIS temas, de
   * proposito, porque o grafo desapareceria dentro de uma superficie clara.
   * Isso justifica valores fora dos tokens do sistema; nao justificava trinta
   * deles espalhados por trezentas linhas. A paleta agora e declarada uma vez,
   * em variaveis `--pu-*`, no bloco marcado no topo daquela secao.
   *
   * Os dois unicos literais restantes estao marcados individualmente, cada um
   * onde esta: `flat-surface-contract.test.mjs` exige que eles apareçam DENTRO
   * da propria regra, e o comentario ao lado de cada um diz isso.
   */
  "apps/web/src/pages/platform-accounts.css": {
    kind: "css",
    literalColors: 0,
  },
  "apps/web/src/components/platform/platform-tenant-panels.css": { kind: "css", literalColors: 0 },
  "apps/web/src/components/platform/background-jobs-dead-letter.css": { kind: "css", literalColors: 0 },
  "apps/web/src/components/platform/outbox-notification-disposition.css": { kind: "css", literalColors: 0 },
});

const failures = [];
const rows = [];

for (const [relative, budget] of Object.entries(BUDGETS)) {
  const raw = sourceGroup(relative).map(read).join("\n");
  const body = stripComments(raw, budget.kind);
  /*
   * A paleta sai ANTES dos comentarios: os marcadores sao comentarios de bloco
   * e `stripComments` os apagaria, deixando o bloco impossivel de reconhecer —
   * a catraca contaria justamente as cores que ela deveria isolar.
   */
  const colorBody = stripComments(stripDeclaredPalette(raw), budget.kind);

  const measured = {
    legacyDialogs: countMatches(body, LEGACY_DIALOG),
    literalColors: countMatches(colorBody, LITERAL_COLOR),
    ariaAttributes: countMatches(body, ARIA_ATTRIBUTE),
    missingPrimitives: [],
  };

  if (budget.missingPrimitives !== undefined) {
    measured.missingPrimitives = REQUIRED_PRIMITIVES
      .filter((entry) => !(Array.isArray(entry) ? entry : [entry]).some(renderedPrimitive))
      .map((entry) => Array.isArray(entry) ? entry.join(" or ") : entry);
  }

  for (const metric of ["legacyDialogs", "literalColors"]) {
    if (budget[metric] === undefined) continue;
    if (measured[metric] > budget[metric]) {
      failures.push(
        `${relative}: ${metric} = ${measured[metric]}, teto ${budget[metric]}`,
      );
    }
  }

  if (
    budget.missingPrimitives !== undefined &&
    measured.missingPrimitives.length > budget.missingPrimitives
  ) {
    failures.push(
      `${relative}: primitivos do Design System ausentes (${measured.missingPrimitives.join(", ")})`,
    );
  }

  if (
    budget.ariaAttributesFloor !== undefined &&
    measured.ariaAttributes < budget.ariaAttributesFloor
  ) {
    failures.push(
      `${relative}: aria-* = ${measured.ariaAttributes}, piso ${budget.ariaAttributesFloor}`,
    );
  }

  rows.push({ relative, budget, measured });
}

const pad = (value, size) => String(value).padEnd(size);
console.log(
  `${pad("arquivo", 58)} ${pad("dialogos", 9)} ${pad("cores", 7)} ${pad("aria", 6)} faltando`,
);
for (const { relative, budget, measured } of rows) {
  console.log(
    `${pad(relative, 58)} ${pad(`${measured.legacyDialogs}/${budget.legacyDialogs ?? "-"}`, 9)} ${pad(
      `${measured.literalColors}/${budget.literalColors ?? "-"}`,
      7,
    )} ${pad(`${measured.ariaAttributes}/${budget.ariaAttributesFloor ?? "-"}`, 6)} ${
      measured.missingPrimitives.length
        ? measured.missingPrimitives.join(",")
        : "-"
    }`,
  );
}

if (failures.length > 0) {
  console.error("\n[platform-console] REPROVADO:");
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(
    "\nBaixe a divida, nao o teto. Se um numero precisa subir, ele precisa de justificativa no PR.",
  );
  process.exit(1);
}

console.log("\n[platform-console] OK — nenhuma regressao de conformidade.");
