import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";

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
 * INT-PROVIDER-MANIFEST-001 — o vocabulario de capability atravessa a fronteira.
 *
 * O servidor declara um vocabulario FECHADO
 * (`INTEGRATION_PROVIDER_CAPABILITIES`) e recusa no BOOT o adapter que declare
 * qualquer coisa fora dele — a justificativa escrita no proprio modulo e que
 * "um valor fora dele seria ignorado em silencio no melhor caso".
 *
 * So que a tela mantem uma SEGUNDA lista fechada e independente
 * (`INTEGRATION_TABS`), e `normalizeCapabilities` DESCARTA sem aviso qualquer
 * capability que nao esteja nela. Enquanto ninguem cruzasse as duas, o modo de
 * falha era exatamente o que a guarda do servidor existe para impedir:
 * acrescentar uma capability no backend passava na validacao de boot, aparecia
 * na resposta da API e SUMIA da tela — sem log, sem erro, sem aba. O sintoma
 * chega como "liguei a capability e nao apareceu nada", e nada no servidor
 * acusa.
 *
 * Este arquivo faz a divergencia reprovar em segundos, nos dois sentidos:
 * capability nova no servidor sem aba correspondente, e aba nova na tela sem
 * capability que a autorize.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const serverContract = read(
  "../../../../services/api/src/integrations/contracts/integration-provider-manifest.ts",
);
const webManifest = read(
  "../components/integrations/integration-hub-manifest.ts",
);

/** Comentario nao entra na leitura da lista. */
const semComentario = (fonte) =>
  fonte.replaceAll(/\/\/.*$/gm, "").replaceAll(/\/\*[\s\S]*?\*\//g, "");

/** Os literais de string de `export const <nome> = [ ... ] as const;`. */
function listaFechada(fonte, nome) {
  const bloco = new RegExp(
    `export const ${nome}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*as const`,
  ).exec(semComentario(fonte));
  assert.ok(bloco, `lista ${nome} nao encontrada — o contrato mudou de forma`);
  return [...bloco[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1]);
}

const capabilities = listaFechada(
  serverContract,
  "INTEGRATION_PROVIDER_CAPABILITIES",
);
const tabs = listaFechada(webManifest, "INTEGRATION_TABS");

test("as duas listas fechadas sao a MESMA lista, na mesma ordem, mais a aba de visao geral", () => {
  assert.ok(capabilities.length > 0);
  // A primeira aba nao e capability: e a visao geral, que todo provider tem.
  assert.equal(tabs[0], "overview");
  assert.deepEqual(
    tabs.slice(1),
    capabilities,
    "capability declarada no servidor sem aba correspondente (ou vice-versa): " +
      "a tela descarta em silencio o que nao estiver nas DUAS listas",
  );
  // Ninguem pode repetir: aba duplicada renderiza duas vezes, capability
  // duplicada e recusada no boot pelo servidor.
  assert.equal(new Set(tabs).size, tabs.length);
});

test("a tela deriva o filtro de capability da PROPRIA lista de abas — a premissa deste contrato continua valendo", () => {
  // Se `CAPABILITY_SET` deixar de sair de `INTEGRATION_TABS`, comparar as duas
  // listas para de dizer alguma coisa sobre o que a tela aceita.
  assert.match(
    webManifest,
    /const CAPABILITY_SET = new Set<string>\(INTEGRATION_TABS\.slice\(1\)\)/,
  );
  // E o descarte silencioso continua sendo o comportamento: e por existir que
  // este arquivo precisa existir.
  assert.match(webManifest, /if \(CAPABILITY_SET\.has\(value\)\)/);
});

test("o servidor recusa no boot o que estiver fora do vocabulario — a lista nao e decorativa", () => {
  assert.match(
    serverContract,
    /const KNOWN_CAPABILITIES: readonly string\[\] = INTEGRATION_PROVIDER_CAPABILITIES/,
  );
  assert.match(
    serverContract,
    /if \(!KNOWN_CAPABILITIES\.includes\(capability\)\) \{/,
  );
  assert.match(serverContract, /capability desconhecida/);
});

test("o fallback legado da tela nao inventa capability fora do vocabulario", () => {
  const bloco =
    /const LEGACY_CAPABILITIES: Readonly<Record<string, IntegrationCapability\[\]>> = \{([\s\S]*?)\n\};/.exec(
      webManifest,
    );
  assert.ok(bloco, "LEGACY_CAPABILITIES nao encontrado");
  // So o conteudo dos COLCHETES: a chave do mapa e o provider (ifood,
  // csv-br-pos, ...), e ela nao e capability nenhuma.
  const declaradas = [...bloco[1].matchAll(/\[([^\]]*)\]/g)].flatMap((lista) =>
    [...lista[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]),
  );
  assert.ok(declaradas.length > 0, "nenhum valor legado lido");
  const vocabulario = new Set(capabilities);
  for (const valor of declaradas) {
    assert.ok(
      vocabulario.has(valor),
      `LEGACY_CAPABILITIES declara "${valor}", que o servidor nao conhece`,
    );
  }
});
