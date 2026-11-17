import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { LAZY_BOUNDARY_MODULES } from "../../build-lazy-boundaries.mjs";

/*
 * O TEMPO DE PREPARO SALVO NA LOJA CHEGA A CONFIGURACOES > PRODUCAO
 * (16/11/2026, sub-onda E-2 do pronto pelo tempo).
 *
 * Configuracoes > Producao > Pronto do pedido mostra o fato "Tempo de preparo
 * da loja", lido da consulta ["branch-settings"]. A Loja grava esse tempo na
 * configuracao da filial, mas o evento que o servidor solta depois
 * (`kitchen.ready_clock.updated`) so invalida ["ready-clock"]: o fato ficava
 * velho ate a releitura. Agora o salvamento com sucesso da Loja invalida
 * tambem ["branch-settings"], junto das invalidacoes de hoje.
 *
 * Provas (leitura do fonte):
 * 1. no `onSuccess` do salvamento da Loja, depois da guarda de sessao: as
 *    invalidacoes de hoje (`invalidate()`, que e ["storefront-config"], e
 *    ["storefront-v5-published"]) e a nova, de ["branch-settings"];
 * 2. a falha nao invalida ["branch-settings"]: nada mudou na filial;
 * 3. o arquivo continua preguicoso. A rota de Configuracoes mora a poucos
 *    bytes do teto, e a linha nova nao pode entrar no fecho estatico dela.
 */

// Arvore CRLF (checkout do Windows): o fonte e lido em LF.
const read = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const PANEL_PATH = "src/components/settings/StorefrontPanel.tsx";
const panel = read("../components/settings/StorefrontPanel.tsx");

/** O trecho de `const saveMutation = useMutation({` ate o fecho dele. */
function saveMutationSource() {
  const start = panel.indexOf("const saveMutation = useMutation({");
  assert.ok(start >= 0, "o salvamento da Loja (saveMutation) sumiu");
  const end = panel.indexOf("\n  });", start);
  assert.ok(end > start, "o fecho do saveMutation nao foi encontrado");
  return panel.slice(start, end);
}

/** O corpo de uma chave do `saveMutation` (4 espacos), ate a seguinte ou o fim. */
function saveHandler(name) {
  const source = saveMutationSource();
  const from = source.indexOf(`\n    ${name}: `);
  assert.ok(from >= 0, `${name} do salvamento da Loja nao encontrado`);
  const next = source.slice(from + 1).search(/\n {4}\w+: /);
  return next < 0 ? source.slice(from) : source.slice(from, from + 1 + next);
}

const BRANCH_SETTINGS =
  /void queryClient\.invalidateQueries\(\{\s*queryKey: \["branch-settings"\],?\s*\}\);/;
const PUBLISHED =
  /void queryClient\.invalidateQueries\(\{\s*queryKey: \["storefront-v5-published"\],?\s*\}\);/;

test("Loja: o salvamento com sucesso invalida ['branch-settings'] junto das invalidacoes de hoje", () => {
  const onSuccess = saveHandler("onSuccess");
  // A guarda de sessao vem antes: a resposta de outra sessao nao mexe em nada.
  const guard = onSuccess.indexOf(
    "if (controller.signal.aborted || identity !== activeIdentity.current)",
  );
  assert.ok(guard >= 0, "a guarda de sessao do onSuccess sumiu");

  const today = onSuccess.indexOf("void invalidate();");
  const published = onSuccess.search(PUBLISHED);
  const branch = onSuccess.search(BRANCH_SETTINGS);
  assert.ok(
    today > guard,
    "a invalidacao de hoje (storefront-config) saiu do onSuccess",
  );
  assert.ok(
    published > guard,
    "a invalidacao de hoje (storefront-v5-published) saiu do onSuccess",
  );
  assert.ok(
    branch > guard,
    "o salvamento da Loja nao invalida ['branch-settings']",
  );
  assert.equal(
    onSuccess.match(/queryKey: \["branch-settings"\]/g)?.length,
    1,
    "['branch-settings'] invalidado mais de uma vez no onSuccess",
  );

  // `invalidate()` continua sendo a da configuracao da Loja, e o cliente e o
  // que o painel ja tinha (nada de cliente novo).
  assert.match(
    panel,
    /const invalidate = \(\) =>\s*queryClient\.invalidateQueries\(\{ queryKey: \["storefront-config"\] \}\);/,
  );
  assert.match(panel, /const queryClient = useQueryClient\(\);/);
});

test("Loja: a falha do salvamento nao invalida ['branch-settings']", () => {
  const onError = saveHandler("onError");
  // A varredura enxerga o onError de verdade (nao passa olhando o vazio).
  assert.ok(
    onError.includes("void invalidate();"),
    "o onError do salvamento mudou de forma",
  );
  assert.ok(
    !onError.includes('"branch-settings"'),
    "a falha invalida ['branch-settings']",
  );
});

/** Todo `.ts`/`.tsx` de `src`, fora os testes. */
function sourceFiles() {
  const root = fileURLToPath(new URL("../", import.meta.url));
  return readdirSync(root, { recursive: true })
    .map((name) => String(name).replaceAll("\\", "/"))
    .filter((name) => /\.tsx?$/.test(name) && !/\.(test|spec)\./.test(name))
    .map((name) => ({ name, source: readFileSync(join(root, name), "utf8") }));
}

test("Loja: o arquivo que invalida segue preguicoso (fora do fecho estatico de Configuracoes)", () => {
  // A identidade que o build confere (`build-lazy-boundaries.mjs`).
  assert.equal(LAZY_BOUNDARY_MODULES["StorefrontPanel-"], PANEL_PATH);
  // Configuracoes chega a ele so por import().
  assert.ok(
    read("../components/settings/SettingsCenter.tsx").includes(
      'import("./StorefrontPanel")',
    ),
    "Configuracoes nao carrega mais a Loja por import()",
  );
  // E ninguem o importa de forma estatica.
  const staticImport =
    /(?:from\s+|import\s+)["'][^"']*\/StorefrontPanel(?:\.tsx)?["']/;
  const offenders = sourceFiles()
    .filter(({ source }) => staticImport.test(source))
    .map(({ name }) => name);
  assert.deepEqual(offenders, [], "import estatico do painel da Loja");
});
