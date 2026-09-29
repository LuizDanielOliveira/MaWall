import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";

/*
 * UM TOQUE NA CENTRAL NAO RENDERIZA A FILA INTEIRA (27/09/2026).
 *
 * `bench-delivery-scenarios.mjs` (cenario `comandos`, perfil pico: 250
 * entregas, 83 corridas) mediu o toque ate o quadro pintado em 250-580 ms no
 * Recolher e ate 1,2 s ao abrir o planejador de rota — o orcamento do roteiro
 * e 100 ms de resposta visual e 200 ms de interacao. As causas, achadas por
 * perfil de CPU, trace do Chromium e um comparador temporario de `memo`, eram
 * todas de IDENTIDADE, nao de trabalho necessario:
 *
 *  - `invalidate` recriada a cada render -> `confirmAgain` -> `onConfirmAgain`
 *    novo em todo `RunCard`;
 *  - `collectRun` dependia de `collectStates` -> `onCollect` novo a cada
 *    mudanca de UM recolhimento;
 *  - `giveUp`/`waiveCode` dependiam do OBJETO do `useMutation` (novo a cada
 *    render no TanStack Query v5) -> 76 `DeliveryRow` + 40 `ActiveRow`;
 *  - `onToggle` das fichas era uma seta por ficha -> 60 `CourierFiche`;
 *  - `selectedStopId` global -> todo `RunCard` a cada selecao;
 *  - `html:has(... .rd-page)` na folha -> recalculo de estilo do DOCUMENTO
 *    inteiro a cada no inserido (264 ms ao abrir o planejador);
 *  - `visibility: hidden` (herdada) na doca durante o planejamento ->
 *    recalculo de cada linha da fila.
 *
 * Este contrato prende as regras, nao os numeros: os numeros estao em
 * docs/reviews/entregas-v2-2026-09-26/bench/cenario-comandos.md.
 */

const source = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);
const flowCss = await readFile(
  new URL("../components/delivery/delivery-flow.css", import.meta.url),
  "utf8",
);
const v2Css = await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
);

/** Os componentes `memo` que a Central repete por linha, cartao ou ficha. */
const MEMO_REPEATED = ["ActiveRow", "DeliveryRow", "CourierFiche", "RunCard"];

/** O trecho `<Nome ... />` de cada uso JSX do componente. */
function jsxUsages(name) {
  const usages = [];
  let from = 0;
  for (;;) {
    const start = source.indexOf(`<${name}\n`, from);
    if (start === -1) break;
    const end = source.indexOf("/>", start);
    assert.ok(end > start, `<${name} sem fechamento`);
    usages.push(source.slice(start, end));
    from = end;
  }
  return usages;
}

test("os componentes repetidos da Central sao memo e recebem props estaveis", () => {
  for (const name of MEMO_REPEATED) {
    const usages = jsxUsages(name);
    assert.ok(usages.length > 0, `<${name}> sumiu da Central`);
    for (const usage of usages) {
      // Uma seta ou function no JSX e uma funcao nova por render: o memo
      // compara por identidade e renderiza a linha inteira de novo.
      assert.doesNotMatch(
        usage,
        /=\{\s*(?:\([^)]*\)|[a-zA-Z_]\w*)\s*=>/,
        `<${name}> recebe uma seta criada no render`,
      );
      assert.doesNotMatch(
        usage,
        /=\{\s*function\b/,
        `<${name}> recebe uma function criada no render`,
      );
    }
  }
  for (const name of ["ActiveRow", "DeliveryRow", "CourierFiche"]) {
    assert.match(
      source,
      new RegExp(`const ${name} = memo\\(function ${name}\\(`),
      `${name} deixou de ser memo`,
    );
  }
});

test("nenhum callback depende do OBJETO do useMutation (novo a cada render no v5)", () => {
  const mutations = [
    ...source.matchAll(/const (\w+) = useMutation\(/g),
  ].map((match) => match[1]);
  assert.ok(mutations.length >= 8, "as mutacoes da Central sumiram do fonte");
  const deps = [...source.matchAll(/\n\s*\[([^\]\n]*(?:\n[^\]]*)?)\],?\s*\n\s*\);/g)].map(
    (match) => match[1],
  );
  for (const list of deps) {
    for (const name of mutations) {
      // `fooMut.isPending` como dependencia e estado; `fooMut` sozinho e o
      // objeto que muda sempre.
      assert.doesNotMatch(
        list,
        new RegExp(`(?:^|[\\s,])${name}(?:$|[\\s,])`),
        `dependencia no objeto inteiro de ${name}: use o \`mutate\` desestruturado`,
      );
    }
  }
});

test("invalidate, collectRun, giveUp, waiveCode e o filtro da ficha tem identidade estavel", () => {
  assert.match(
    source,
    /const invalidate = useCallback\(\s*\(\) => invalidateDeliveryQueries\(queryClient\),\s*\[queryClient\],\s*\);/,
  );
  const collectRun = source.slice(
    source.indexOf("const collectRun = useCallback("),
    source.indexOf("const confirmAgain = useCallback("),
  );
  assert.match(collectRun, /collectStatesRef\.current\[dock\.id\]/);
  assert.match(
    collectRun,
    /\[collectBases, collectMutate, setCollectState\],/,
    "collectRun nao pode depender de collectStates",
  );
  assert.match(source, /const \{ mutate: cancelDelivery \} = cancelMut;/);
  assert.match(source, /const \{ mutate: waiveDeliveryCode \} = waiveCodeMut;/);
  assert.match(source, /onToggle=\{toggleCourierFilter\}/);
  assert.match(source, /onClick=\{\(\) => onToggle\(courier\.id\)\}/);
});

test("so o cartao que tem a parada selecionada recebe o id", () => {
  const [usage] = jsxUsages("RunCard");
  assert.match(
    usage,
    /selectedStopId=\{\s*selectedId !== null && dock\.stops\.some\(\(stop\) => stop\.id === selectedId\)\s*\?\s*selectedId\s*:\s*null\s*\}/,
  );
});

test("o html nao tem :has() e a doca escondida pelo planejador nao recalcula a fila", () => {
  assert.doesNotMatch(v2Css, /html:has\(/);
  assert.match(
    flowCss,
    /\[data-ui-version="2"\] \.rd-dock-scroll > \.rd-list \{\s*contain-intrinsic-size: auto none;\s*\}/,
  );
  assert.match(
    flowCss,
    /\[data-ui-version="2"\] \.rd-page\[data-planning="true"\] \.rd-dock-scroll > \.rd-list \{\s*content-visibility: hidden;\s*\}/,
  );
  // Um universal sob o atributo invalida a subarvore INTEIRA da pagina a
  // cada troca (medido: 4.356 elementos em vez de ~600).
  assert.doesNotMatch(
    flowCss,
    /\[data-planning="true"\][^{]*>\s*\*\s*\{/,
    "seletor universal sob [data-planning]",
  );
  // A rolagem da fila e devolvida ao fechar o planejador.
  assert.match(
    source,
    /const planning = routePlanningId !== null;\s*useLayoutEffect\(\(\) => \{\s*if \(!planning\) return;/,
  );
  assert.match(
    source,
    /if \(scroll\.isConnected && scroll\.scrollTop !== top\)\s+scroll\.scrollTop = top;/,
  );
});
