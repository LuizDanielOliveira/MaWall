import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PLATFORM_KPI_UNKNOWN, platformKpiValue } from "./platform-kpi.ts";
import { readCatalogSource } from "./locale-catalog.mjs";

/**
 * ESTADO HONESTO NAS TELAS DE CONFIGURACAO, ADMIN E PLATAFORMA.
 *
 * Tres defeitos da mesma familia, todos encontrados na jornada de uma conta
 * recem-provisionada:
 *
 *  1. StorefrontPanel — falha de leitura reaproveitava o texto de "Carregando"
 *     e o dono ficava para sempre olhando uma tela que mentia sobre si mesma,
 *     justamente na UNICA tela onde o endereco publico e criado.
 *  2. FeatureFlagsPanel — falha de leitura desenhava TODOS os recursos como
 *     desligados; estado inventado que ainda convidava a clicar.
 *  3. PlatformAccountsPage — o KPI mostrava travessao para o valor 0, ou seja,
 *     confundia "nenhum" (fato) com "nao li" (ausencia).
 *
 * Assercoes tolerantes a fim de linha: a arvore no Windows e CRLF e no CI e LF.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const has = (source, needle) =>
  source.replace(/\r\n/g, "\n").includes(needle.replace(/\r\n/g, "\n"));

const storefrontPanel = read("../components/settings/StorefrontPanel.tsx");
const featureFlagsPanel = read("../components/admin/FeatureFlagsPanel.tsx");
const platformPage = read("../pages/PlatformAccountsPage.tsx");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

test("KPI da plataforma: o esqueleto ocupa a linha do numero", () => {
  /*
   * O esqueleto de `KpiValue` mede 28 px; a linha do numero, 1lh (41 px em
   * 768 de largura). Sem o piso, os subtitulos dos seis cartoes desciam 13 px
   * no quadro em que a leitura chegava (medido em /platform, 11/10/2026).
   */
  assert.ok(has(platformPage, "<Skeleton width={64} height={28} />"));
  const folha = read("../features/platform/platform-v2.css").replace(
    /\r\n/g,
    "\n",
  );
  const inicio = folha.indexOf(
    '[data-ui-version="2"] .pc-kpis .ds-metric-value {',
  );
  assert.notEqual(inicio, -1, "a regra do valor do KPI sumiu");
  assert.match(
    folha.slice(inicio, folha.indexOf("}", inicio)),
    /min-block-size: 1lh;/,
  );
});

test("KPI da plataforma: zero e um fato lido, travessao e ausencia de leitura", () => {
  // O defeito original, reproduzido para provar que ele existia de verdade:
  // `??` liga mais forte que `? :`, entao a expressao virava
  // `(v ?? (v === 0)) ? v : "—"` e o proprio 0 caia no ramo falsy.
  const antigo = (v) => ((v ?? v === 0) ? v : "—");
  assert.equal(antigo(0), "—", "a expressao antiga escondia o zero");
  assert.equal(antigo(3), 3);

  assert.equal(platformKpiValue(0), 0, "zero sessoes abertas e uma leitura");
  assert.equal(platformKpiValue(3), 3);
  assert.equal(platformKpiValue(undefined), PLATFORM_KPI_UNKNOWN);
  assert.equal(platformKpiValue(null), PLATFORM_KPI_UNKNOWN);
  assert.equal(platformKpiValue(Number.NaN), PLATFORM_KPI_UNKNOWN);
  assert.equal(
    platformKpiValue(Number.POSITIVE_INFINITY),
    PLATFORM_KPI_UNKNOWN,
  );
  assert.equal(PLATFORM_KPI_UNKNOWN, "—");

  // E a tela usa a funcao, em vez de recriar a expressao quebrada. A pagina
  // importa tambem o simbolo do travessao, porque a contagem de clientes passou
  // a usar o MESMO vocabulario de ausencia de leitura.
  assert.ok(
    has(
      platformPage,
      'import { PLATFORM_KPI_UNKNOWN, platformKpiValue } from "../lib/platform-kpi";',
    ),
  );
  assert.ok(has(platformPage, "const dash = platformKpiValue;"));
  assert.ok(
    !/\(v \?\? v === 0\)/.test(platformPage),
    "a precedencia quebrada nao pode voltar para a pagina",
  );
  // As cinco metricas continuam passando pelo mesmo filtro.
  assert.equal((platformPage.match(/\{dash\(ov\?\./g) ?? []).length, 5);
});

test("StorefrontPanel separa 'carregando' de 'falhou ao carregar'", () => {
  assert.ok(
    !has(storefrontPanel, "if (isLoading || !data) {"),
    "o ramo unico era o defeito: sem dado e com a carga encerrada nao e carregando",
  );

  const carregando = storefrontPanel.indexOf("if (isLoading) {");
  const falhou = storefrontPanel.indexOf("if (isError || !data) {");
  assert.ok(carregando >= 0, "o ramo de carregando precisa continuar existindo");
  assert.ok(falhou > carregando, "o ramo de falha vem depois do de carregando");

  const ramoDeFalha = storefrontPanel.slice(falhou, falhou + 1_400);
  assert.ok(has(ramoDeFalha, 't("settings.storefront.loadFailed")'));
  assert.ok(
    !has(ramoDeFalha, 'className="sfp__loading"'),
    "falha nao pode reaproveitar o rotulo de carregando",
  );
  assert.ok(has(ramoDeFalha, 'role="alert"'));
  assert.ok(
    has(ramoDeFalha, "onClick={() => void refetch()}"),
    "sem botao de repetir a tela continua sendo um beco sem saida",
  );
  // O motivo que o servidor deu chega ate a tela: 403 e 500 nao podem virar a
  // mesma frase generica.
  assert.ok(
    has(
      ramoDeFalha,
      "const detail = loadError instanceof Error ? loadError.message : null;",
    ),
  );

  // A query precisa expor os sinais que o ramo consome.
  assert.ok(has(storefrontPanel, "isError,"));
  assert.ok(has(storefrontPanel, "error: loadError,"));
  assert.ok(has(storefrontPanel, "refetch,"));

  assert.ok(has(ptBR, "Nada aqui foi alterado"));
  assert.ok(has(enUS, "Nothing here was changed"));
});

test("FeatureFlagsPanel nao inventa 'tudo desligado' quando a leitura falha", () => {
  // A atribuicao (nao o comentario que explica o defeito) e o que nao pode
  // voltar a usar `?.`: era ele que transformava erro de rede em mapa vazio.
  assert.ok(
    !/const flags[^\n]*flagsQuery\.data\?\.flags/.test(featureFlagsPanel),
    "o `?.` na atribuicao de flags nao pode voltar",
  );

  // A guarda nao pode ser so `isError`. A rota vai sem schema e `fetchJson`
  // devolve o payload cru: um 200 com forma errada (`{}`, `{"flags": null}` —
  // gateway, API antiga, resposta parcial) chega como `status === "success"` e
  // reproduziria exatamente a mesma mentira que este contrato existe para
  // impedir. O criterio e "leitura bem-sucedida E bem-formada".
  assert.ok(
    has(featureFlagsPanel, "const leituraConfirmada") &&
      has(featureFlagsPanel, "flagsQuery.isSuccess") &&
      has(featureFlagsPanel, 'typeof flagsMap === "object"'),
    "a guarda precisa exigir resposta bem-formada, nao apenas ausencia de erro",
  );

  const guardaDeErro = featureFlagsPanel.indexOf(
    "if (flagsQuery.isError || !leituraConfirmada) {",
  );
  const mapaDeFlags = featureFlagsPanel.indexOf(
    "const flags = flagsMap as Record<string, boolean | undefined>",
  );
  const listaDeInterruptores = featureFlagsPanel.indexOf(
    "EFFECTIVE_FEATURE_FLAG_KEYS.map",
  );

  assert.ok(guardaDeErro >= 0, "falta o ramo de erro de carga");
  assert.ok(
    mapaDeFlags > guardaDeErro,
    "o mapa de flags so pode ser derivado depois da guarda",
  );
  assert.ok(
    listaDeInterruptores > mapaDeFlags,
    "nenhum interruptor pode ser desenhado antes de haver leitura confirmada",
  );

  const ramoDeFalha = featureFlagsPanel.slice(guardaDeErro, mapaDeFlags);
  assert.ok(has(ramoDeFalha, 't("admin.flags.loadFailed")'));
  assert.ok(has(ramoDeFalha, 'role="alert"'));
  assert.ok(has(ramoDeFalha, "onClick={() => void flagsQuery.refetch()}"));
  assert.ok(
    !has(ramoDeFalha, "alternar.mutate("),
    "o estado de falha nao pode oferecer o PATCH que dependeria do estado nao lido",
  );

  assert.ok(has(ptBR, 'loadFailed: "Não foi possível ler os recursos da conta"'));
  assert.ok(has(ptBR, "mostrar tudo desligado seria inventar"));
  assert.ok(has(enUS, "Could not read this account"));
  assert.ok(has(enUS, "showing everything as off would be made up"));
});
