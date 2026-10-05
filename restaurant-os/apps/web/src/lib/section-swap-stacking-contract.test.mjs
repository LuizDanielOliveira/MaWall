import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF normalizado na leitura, como nos outros contratos de CSS: a árvore no
 * Windows vem em CRLF e os recortes abaixo são escritos em LF.
 */
const readFile = async (alvo) =>
  (await bytesDoArquivoAsync(alvo, "utf8")).replace(/\r\n/g, "\n");

/**
 * O CONTEXTO DE EMPILHAMENTO DA SEÇÃO É EXPLÍCITO, NÃO UM EFEITO COLATERAL.
 *
 * Medido em produção em 05/09/2026 e reproduzido em Chromium (1920×900, tema
 * escuro, /app/floor): o popover "Sincronização e turno" abria com o conteúdo
 * coberto pela barra de controles do mapa do salão. A cadeia:
 *
 *  - o popover (`.lsc-popover`, z 140) vive DENTRO do cabeçalho
 *    (`.app-topbar`, sticky, z 30 no shell de operação);
 *  - a barra do mapa (`.salon-controlbar`, relative, z 60) vive dentro da
 *    seção (`.app-section-swap`);
 *  - até o #206 o keyframe `app-section-enter` terminava em
 *    `transform: translateY(0)` com `both`: o transform ficava residente, a
 *    seção era um contexto de empilhamento e a barra ficava confinada abaixo
 *    do cabeçalho — por acidente. O #206 trocou o fim para `transform: none`
 *    e `backwards`; 240 ms depois de cada troca de seção o contexto sumia e a
 *    barra (z 60) passava por cima do cabeçalho (z 30) e do popover dele.
 *
 * `isolation: isolate` dá à seção o contexto que a animação dava sem querer,
 * sem transform residente e valendo também sob `prefers-reduced-motion`, onde
 * a animação nunca existiu (o defeito lá era anterior ao #206). Este contrato
 * fixa a declaração no lugar certo e o fato que a torna necessária: a página
 * pode empilhar acima do z do cabeçalho, então a seção precisa isolar.
 */

const BASE = new URL("../", import.meta.url);

const styles = await readFile(new URL("styles.css", BASE));
const operationsShell = await readFile(
  new URL("features/shell/operations-shell-v2.css", BASE),
);
const floor = await readFile(new URL("features/floor/floor-v2.css", BASE));
const liveShiftChip = await readFile(
  new URL("components/layout/live-shift-chip.css", BASE),
);
const dashboard = await readFile(
  new URL("pages/OperationalDashboard.tsx", BASE),
);
// A moldura saiu do painel para `components/layout/SectionSwap.tsx`
// (04/10/2026): o `isPending` da troca acende so nela, sem re-renderizar o
// painel. A classe que este contrato fixa continua no elemento real.
const sectionSwap = await readFile(
  new URL("components/layout/SectionSwap.tsx", BASE),
);

function bloco(folha, seletor) {
  const inicio = folha.indexOf(`\n${seletor} {\n`);
  assert.notEqual(inicio, -1, `regra ${seletor} não encontrada`);
  const fim = folha.indexOf("\n}\n", inicio);
  return folha.slice(inicio, fim);
}

function zIndexDe(folha, seletor) {
  const regra = bloco(folha, seletor);
  const hit = regra.match(/^\s*z-index:\s*(\d+);/mu);
  assert.ok(hit, `${seletor} sem z-index numérico`);
  return Number(hit[1]);
}

test("a seção em troca isola o próprio empilhamento, e a regra vale para o elemento real", () => {
  const regra = bloco(styles, ".app-section-swap");
  assert.match(
    regra,
    /^\s*isolation: isolate;$/mu,
    "`.app-section-swap` precisa de `isolation: isolate` — sem ele a barra do mapa (z 60) cobre o popover do cabeçalho (z 30)",
  );
  assert.match(
    regra,
    /^\s*position: relative;$/mu,
    "o contexto isolado é posicionado, para o `::before` de progresso continuar ancorado",
  );
  assert.match(
    sectionSwap,
    /className=\{`app-section-swap\$\{/u,
    "o container de troca de seção precisa continuar usando a classe que este contrato fixa",
  );
  assert.match(
    dashboard,
    /<SectionSwap\b/u,
    "o painel continua desenhando a troca de seção pela moldura SectionSwap",
  );
});

test("o motivo continua de pé: a página empilha acima do cabeçalho, e o popover vive dentro dele", () => {
  const topbar = zIndexDe(operationsShell, ".ros-operations-shell .app-topbar");
  const controlbar = zIndexDe(floor, ".salon-page.ros-floor-v3 .salon-controlbar");
  const popover = zIndexDe(liveShiftChip, ".lsc-popover");
  assert.ok(
    controlbar > topbar,
    `a barra do mapa (z ${controlbar}) fica acima do cabeçalho (z ${topbar}) se dividirem o mesmo contexto: é por isso que a seção isola`,
  );
  assert.ok(
    popover > controlbar,
    `o z do popover (${popover}) só vence a barra (${controlbar}) dentro de um contexto comum, que o cabeçalho sticky não oferece`,
  );
  assert.match(
    bloco(liveShiftChip, ".lsc-popover"),
    /^\s*position: absolute;$/mu,
    "o popover é absoluto dentro do cabeçalho: herda o contexto do cabeçalho, não o da página",
  );
});

test("o keyframe da troca não devolve um transform residente para fazer o papel do isolamento", () => {
  const inicio = styles.indexOf("@keyframes app-section-enter {");
  assert.notEqual(inicio, -1);
  const keyframes = styles.slice(inicio, styles.indexOf("\n}\n", inicio));
  const fim = keyframes.slice(keyframes.indexOf("  to {"));
  assert.match(
    fim,
    /transform: none;/u,
    "o fim da animação é `transform: none`: um transform residente sequestraria o `position: fixed` dos filhos",
  );
});

test("o progresso de navegacao tem tres ciclos finitos sem mudar a geometria da barra", () => {
  const progress = bloco(styles, ".app-section-swap.is-pending::before");
  assert.match(progress, /^\s*animation: app-section-progress 1s ease-in-out 120ms 3 both;$/mu,
    "pending residual nunca conserva um progresso infinito; ainda sinaliza uma navegacao real por tres ciclos");
  assert.doesNotMatch(progress, /\binfinite\b/u);
  assert.match(progress, /^\s*height: 2px;$/mu);
  assert.match(progress, /^\s*position: absolute;$/mu);
  assert.match(progress, /^\s*pointer-events: none;$/mu);
  // CSSOM/React provam declaracoes e estado, nao frames do Chromium: o gate
  // nativo precisa exigir zero animacoes infinitas e teto de CPU apos cache.
});
