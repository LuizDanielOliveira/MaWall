import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");

/**
 * NENHUM CONTRATO PODE GUARDAR UMA FOLHA MORTA.
 *
 * `waiter/waiter.css` tinha 2.868 linhas e NINGUÉM o importava — o app do
 * garçom carrega `waiter-v3.css`. Ainda assim SETE contratos deste diretório
 * o liam e ficavam verdes, entre eles o antizoom do iOS, que existe para
 * impedir exatamente o defeito que estava vivo no arquivo real: campo de busca
 * do cardápio a 13,6px, observação do pagamento a 11,2px, nota do modificador
 * a 11,2px. O telefone dava zoom no foco e a suíte dizia que estava tudo bem.
 *
 * Custou trabalho real mais de uma vez: `auditoria/EXECUCAO-metas.md:73`
 * registra uma correção de contraste ESCRITA dentro de waiter.css que não teve
 * efeito nenhum e foi revertida quando alguém descobriu que o arquivo é morto.
 *
 * Enquanto uma folha morta existe, toda busca por seletor e todo contrato novo
 * continuam pousando nela. Este teste é o mecanismo, não o curativo: ele
 * reprova no dia em que um contrato apontar para folha que o app não importa,
 * antes de a folha virar um segundo universo com meses de asserções falsas.
 *
 * Vale para as folhas de `src/`. Ele NÃO julga a folha em si — julga a
 * combinação "contrato lê folha que ninguém importa", que é a que produz
 * verde mentiroso.
 */

function arquivos(diretorio, filtro, encontrados = []) {
  for (const entrada of readdirSync(diretorio)) {
    const caminho = join(diretorio, entrada);
    if (statSync(caminho).isDirectory()) arquivos(caminho, filtro, encontrados);
    else if (filtro.test(caminho)) encontrados.push(caminho);
  }
  return encontrados;
}

/** Folhas de estilo alcançadas por algum `import "...css"` do código-fonte. */
function folhasImportadas() {
  const importadas = new Set();
  for (const modulo of arquivos(src, /\.(?:ts|tsx|js|jsx)$/)) {
    if (modulo.endsWith(".test.mjs")) continue;
    const fonte = readFileSync(modulo, "utf8");
    for (const achado of fonte.matchAll(
      /import\s+["']([^"']+\.css)["']|from\s+["']([^"']+\.css)(?:\?[^"']*)?["']/g,
    )) {
      const referencia = achado[1] ?? achado[2];
      if (referencia.startsWith(".")) {
        importadas.add(resolve(dirname(modulo), referencia));
      }
    }
  }
  return importadas;
}

/** Folhas que um contrato de `src/lib` abre para ler. */
function folhasLidasPorContratos() {
  const lidas = new Map();
  for (const contrato of arquivos(lib, /\.test\.mjs$/)) {
    const fonte = readFileSync(contrato, "utf8");
    for (const achado of fonte.matchAll(/["'`]([^"'`]*\.css)["'`]/g)) {
      const referencia = achado[1];
      // Contratos leem por caminho relativo ao proprio arquivo ("../x.css") ou
      // relativo a src ("kds/kds.css"). Os dois viram caminho absoluto aqui.
      const candidatos = referencia.startsWith(".")
        ? [resolve(lib, referencia)]
        : [resolve(src, referencia), resolve(lib, referencia)];
      for (const candidato of candidatos) {
        let existe = false;
        try {
          existe = statSync(candidato).isFile();
        } catch {
          existe = false;
        }
        if (!existe) continue;
        if (!lidas.has(candidato)) lidas.set(candidato, new Set());
        lidas.get(candidato).add(relative(lib, contrato));
      }
    }
  }
  return lidas;
}

test("nenhum contrato guarda folha de estilo que o app nao importa", () => {
  const importadas = folhasImportadas();
  const lidas = folhasLidasPorContratos();

  // Guarda contra teste vazio: se a varredura parar de achar contratos ou
  // imports, o laco abaixo nao rodaria e este teste viraria enfeite.
  assert.ok(
    importadas.size > 0,
    "nenhum `import \"...css\"` encontrado em src/ — a varredura quebrou.",
  );
  assert.ok(
    lidas.size > 0,
    "nenhum contrato de src/lib le folha de estilo — a varredura quebrou.",
  );

  const mortas = [...lidas.entries()]
    .filter(([folha]) => !importadas.has(folha))
    .map(
      ([folha, contratos]) =>
        `${relative(src, folha)} <- ${[...contratos].sort().join(", ")}`,
    )
    .sort();

  assert.deepEqual(
    mortas,
    [],
    `contrato lendo folha morta. O arquivo nao e importado por nenhum modulo de src/, entao o que ele afirma NAO vale para o app: o antizoom do iOS ficou verde por meses assim, enquanto o CSS real do garcom dava zoom no foco. Ou aponte o contrato para a folha que o app carrega, ou apague a folha.`,
  );
});
