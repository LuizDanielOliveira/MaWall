import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * Contrato do bloco "Uso da API do iFood" (aba Saude do Centro de
 * Integracoes) com o backend.
 *
 * O que este arquivo prende:
 *  1. a rota do `api.ts`, letra por letra, contra o controller do backend —
 *     rota errada e 404 silencioso (o guard fail-closed responde igual para
 *     rota inexistente e proibida), e a permissao e `settings.view`;
 *  2. o tipo do `api.ts` espelha o do backend: as MESMAS familias de endpoint
 *     e os MESMOS tipos de violacao, na mesma ordem — a tela faz `switch`
 *     no tipo, e um tipo novo no servidor sem texto na tela viraria
 *     "Violacao desconhecida";
 *  3. toda string do bloco existe nos DOIS catalogos, inclusive as montadas
 *     por template (`families.names.<familia>`, `violations.<TIPO>`).
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const center = read("../components/integrations/IntegrationManagementCenter.tsx");
const backendCore = read(
  "../../../../services/api/src/integrations/ifood-misuse-metrics.ts",
);
const backendController = read(
  "../../../../services/api/src/integrations/ifood-misuse.controller.ts",
);
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

test("api.ts declares the misuse route exactly as the backend serves it", () => {
  assert.match(
    apiSource,
    /fetchIfoodMisuse\(token: string, publicId: string\)/,
  );
  assert.match(
    apiSource,
    /`\/integrations\/connections\/\$\{encodeURIComponent\(publicId\)\}\/misuse`/,
  );
  assert.match(apiSource, /apiFetch<IfoodMisuseResponse>\(/);

  assert.match(backendController, /@Controller\('integrations'\)/);
  assert.match(backendController, /@Get\('connections\/:publicId\/misuse'\)/);
  assert.match(backendController, /@RequirePermissions\('settings\.view'\)/);
  // A conexao e lida ESCOPADA (tenant + filial), nunca por publicId solto.
  assert.match(
    backendController,
    /findScoped\(\s*user\.tenantId,\s*user\.branchId,\s*publicId,\s*\)/,
  );
});

function unionMembers(source, typeName) {
  /*
   * `\r?\n`, e nao `\n`.
   *
   * Este contrato compara o CONTEUDO de duas unioes — as familias que o backend
   * declara contra as que o front espelha. Quebra de linha nao faz parte da
   * pergunta, e ancorar em `\n` fazia o teste depender de um detalhe do sistema
   * de arquivos: o repositorio guarda LF, mas no Windows a copia de trabalho
   * nasce CRLF (`core.autocrlf`), entao `;\n` nunca casava e o teste falhava
   * com "IfoodEndpointFamily ausente" — dizendo que o tipo nao existe quando ele
   * esta la, byte por byte igual ao do CI.
   *
   * O sintoma e cruel porque a mensagem aponta para o lugar errado: quem a le
   * vai procurar um tipo que alguem removeu, e nao ha nada para achar. Em
   * 25/08/2026 isso reprovou a etapa "contratos do front" do gate local sem uma
   * linha de codigo nova ter mudado o conteudo.
   */
  const block = source.match(
    new RegExp(`export type ${typeName} =([\\s\\S]*?);\\r?\\n`),
  );
  assert.ok(block, `${typeName} ausente`);
  return [...block[1].matchAll(/["']([A-Za-z-]+)["']/g)].map((m) => m[1]);
}

test("the api.ts types mirror the backend families and violation types", () => {
  const backendFamilies = unionMembers(backendCore, "IfoodEndpointFamily");
  const webFamilies = unionMembers(apiSource, "IfoodEndpointFamily");
  assert.deepEqual(webFamilies, backendFamilies);
  // 29/08/2026: 14 -> 16. `opening-hours` saiu de `merchants` (o portal nao
  // lista o endpoint na tabela de limites, e os erros dele inflavam uma taxa
  // que o iFood corta em 2%) e `token` saiu de `other` (sem familia propria,
  // a falta de renovacao de token nao era mensuravel).
  assert.equal(backendFamilies.length, 16);
  assert.ok(backendFamilies.includes("opening-hours"));
  assert.ok(backendFamilies.includes("token"));
  // A ORDEM E FORMATO DE FIO: o espelho no Redis grava o INDICE da lista de
  // familias e sobrevive 25 h a um deploy. Familia nova entra no FIM.
  assert.deepEqual(backendFamilies.slice(-2), ["opening-hours", "token"]);

  const violationTypes = (source) =>
    [...source.matchAll(/type: ["']([A-Z_]+)["'];/g)].map((m) => m[1]);
  const backendViolations = violationTypes(
    backendCore.match(
      /export type IfoodMisuseViolation =([\s\S]*?)export type IfoodMisuseViolationType/,
    )[1],
  );
  const webViolations = violationTypes(
    apiSource.match(
      /export type IfoodMisuseViolation =([\s\S]*?)export type IfoodMisuseViolationType/,
    )[1],
  );
  assert.deepEqual(webViolations, backendViolations);
  assert.deepEqual(backendViolations, [
    "ERROR_RATE_ENDPOINT",
    "ACK_RATIO_LOW",
    "ORDER_DETAIL_OVERREAD",
    "POLLING_TOO_FAST",
    "INACTIVITY",
  ]);

  // A FAIXA DE AVISO e uma uniao SEPARADA, e espelhada do mesmo jeito: um
  // aviso novo no servidor sem texto na tela viraria "Aviso desconhecido".
  const backendWarnings = violationTypes(
    backendCore.match(
      /export type IfoodMisuseWarning =([\s\S]*?)export type IfoodMisuseWarningType/,
    )[1],
  );
  const webWarnings = violationTypes(
    apiSource.match(
      /export type IfoodMisuseWarning =([\s\S]*?)export type IfoodMisuseWarningType/,
    )[1],
  );
  assert.deepEqual(webWarnings, backendWarnings);
  assert.deepEqual(backendWarnings, [
    "ERROR_RATE_NEAR_LIMIT",
    "ACK_RATIO_NEAR_LIMIT",
    "INACTIVITY_NEAR",
    "POLLING_FAILURE_STREAK",
    "TOKEN_REFRESH_FAILING",
  ]);

  // A tela tem um caso por tipo — sem isso um tipo cai no "desconhecida".
  for (const type of [...backendViolations, ...backendWarnings]) {
    assert.match(
      center,
      new RegExp(`case "${type}":`),
      `IntegrationCenter sem case para ${type}`,
    );
  }
  // E os campos que a tela le existem no retrato do backend.
  for (const field of [
    "families",
    "ack",
    "orderDetail",
    "polling",
    "token",
    "violations",
    "warnings",
    "thresholds",
    "sampled",
    "totals",
  ]) {
    assert.match(backendCore, new RegExp(`\\b${field}:`));
    assert.match(apiSource, new RegExp(`\\b${field}:`));
  }
  assert.match(
    apiSource,
    /mirror: \{ configured: boolean; processes: number; error: string \| null \}/,
  );
});

/**
 * O FURO MAIS PERIGOSO, prendido dos dois lados: o iFood mede por APLICACAO
 * (Client ID) e pune o aplicativo inteiro — o nivel III bloqueia as APIs para
 * TODOS os merchants integrados. A rota tem de devolver o total do aplicativo,
 * a tela tem de mostra-lo, e nada disso pode carregar a credencial.
 */
test("the application total crosses the whole contract, and never carries the credential", () => {
  assert.match(apiSource, /export type IfoodApplicationMisuseReport =/);
  assert.match(
    apiSource,
    /application: \{\s*ref: string;\s*connections: number;\s*report: IfoodApplicationMisuseReport;\s*\} \| null;/,
  );
  assert.match(backendController, /application: await this\.applicationReport\(/);
  // O agrupamento e por impressao digital, nunca pelo proprio Client ID.
  assert.match(backendCore, /export function ifoodApplicationRef\(/);
  assert.match(backendCore, /createHash\('sha256'\)/);
  assert.match(center, /usage\.data\?\.application \?\? null/);
  assert.match(center, /misuse\.application\.note/);

  // Nenhum dos tres arquivos que atravessam a rede escreve `clientId` na
  // resposta: o clientId viaja no mesmo corpo do clientSecret no POST de
  // token e nao pode aparecer em rota, tela ou metrica.
  const semComentarios = (source) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const misuseTypes = apiSource.slice(
    apiSource.indexOf("export type IfoodEndpointFamily ="),
    apiSource.indexOf("export type IfoodMisuseResponse ="),
  );
  assert.ok(!semComentarios(misuseTypes).includes("clientId"));
  const core = semComentarios(backendCore);
  assert.ok(!core.includes("clientId"), "o nucleo nao pode ler clientId");
  assert.ok(!core.includes("clientSecret"));
});

test("every misuse string exists in BOTH catalogs", () => {
  const used = new Set();
  for (const match of center.matchAll(
    /"integrations\.center\.misuse\.([a-zA-Z0-9_.]+)"/g,
  )) {
    used.add(match[1]);
  }
  assert.ok(used.size > 25, "o bloco deveria usar dezenas de strings");
  // Chaves montadas por template literal.
  const families = unionMembers(backendCore, "IfoodEndpointFamily");
  for (const family of families) used.add(`families.names.${family}`);
  for (const type of [
    "ERROR_RATE_ENDPOINT",
    "ACK_RATIO_LOW",
    "ORDER_DETAIL_OVERREAD",
    "POLLING_TOO_FAST",
    "INACTIVITY",
    "unknown",
  ]) {
    used.add(`violations.${type}`);
  }
  for (const type of [
    "ERROR_RATE_NEAR_LIMIT",
    "ACK_RATIO_NEAR_LIMIT",
    "INACTIVITY_NEAR",
    "POLLING_FAILURE_STREAK",
    "TOKEN_REFRESH_FAILING",
    "unknown",
  ]) {
    used.add(`warnings.${type}`);
  }
  // Plurais do i18next: a tela pede a base, o catalogo tem _one/_other.
  for (const plural of [
    "mirrorProcesses",
    "topOrderReads",
    "application.shared",
  ]) {
    assert.ok(used.has(plural), `a tela precisa usar misuse.${plural}`);
    used.delete(plural);
    used.add(`${plural}_one`);
    used.add(`${plural}_other`);
  }

  for (const [name, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const block = source.split(/\r?\n/);
    const start = block.findIndex((line) => /^ {6}misuse: \{$/.test(line));
    assert.ok(
      start >= 0,
      `${name}: bloco misuse ausente em integrations.center`,
    );

    const leaves = new Set();
    const stack = [];
    for (let i = start + 1; i < block.length; i += 1) {
      const line = block[i];
      if (/^ {6}\},?$/.test(line)) break;
      const open = line.match(/^\s+"?([a-zA-Z0-9_-]+)"?: \{$/);
      if (open) {
        stack.push(open[1]);
        continue;
      }
      if (/^\s+\},?$/.test(line)) {
        stack.pop();
        continue;
      }
      const leaf = line.match(/^\s+"?([a-zA-Z0-9_-]+)"?:/);
      if (leaf) leaves.add([...stack, leaf[1]].join("."));
    }

    for (const key of used) {
      assert.ok(
        leaves.has(key),
        `${name}: falta integrations.center.misuse.${key}`,
      );
    }
  }
});

test("the block lives in the health tab, only for iFood, keyed by connection", () => {
  assert.match(
    center,
    /\(!hubExperience \|\| activeTab === "health"\) &&\s*!ifoodManagementOnly &&\s*selected\.provider === "ifood" && \(\s*<IfoodApiUsageCard/,
  );
  assert.match(center, /key=\{`misuse-\$\{selected\.publicId\}`\}/);
  assert.match(center, /api\.fetchIfoodMisuse\(token, connection\.publicId\)/);
  // Reler sozinho: a violacao nasce de um polling, nao de um F5.
  assert.match(
    center,
    /queryKey: \["integration-ifood-misuse", connection\.publicId\]/,
  );
});
