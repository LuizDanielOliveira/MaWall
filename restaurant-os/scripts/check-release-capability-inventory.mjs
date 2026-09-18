#!/usr/bin/env node
/**
 * CAPACIDADE NOVA SEM VARIAVEL DECLARADA REPROVA ANTES DO MERGE.
 *
 * O INCIDENTE QUE ESTE VERIFICADOR EXISTE PARA NAO REPETIR, 18/09/2026:
 * a capacidade COURIER_LINK entrou no catalogo junto com o Portal do Motoboy.
 * `releaseCapabilityIssues` reprova o pre-deploy quando uma chave do catalogo
 * nao tem valor — e ela roda para os TRES perfis, nao so para a API. A API
 * recebeu a variavel no mesmo dia e voltou ao ar; os tres workers e o consumer
 * NAO receberam e ficaram reprovando por mais de seis horas, rodando a versao
 * do dia anterior. Ninguem viu, porque quem olha o painel olha a API.
 *
 * O QUE ELE PROVA, e o limite e honesto: que ALGUEM DECLAROU, por escrito e
 * por servico, que a variavel foi criada. Ele NAO fala com a Railway e NAO
 * prova que a variavel existe la — nenhum portao consegue isso sem credencial
 * de producao, que este repositorio deliberadamente nao tem. Declarar sem
 * criar continua possivel; esquecer sem declarar, nao. E a declaracao vira a
 * lista de conferencia do dono no dia do deploy.
 *
 * A LISTA DE SERVICOS E DERIVADA, NAO ESCRITA A MAO. Ela sai dos proprios
 * `deploy/railway/*_/railway.json`, procurando quem invoca
 * `deploy:preflight:(api|worker|consumer)`. Um worker novo nasce cobrado sem
 * ninguem lembrar de acrescenta-lo ao inventario — que e exatamente o tipo de
 * lembranca que falhou em 18/09.
 */

import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const raiz = new URL("../", import.meta.url);
const CATALOGO = new URL(
  "services/api/src/config/release-capabilities.ts",
  raiz,
);
const INVENTARIO = new URL("deploy/railway/capability-inventory.json", raiz);
const RAILWAY = new URL("deploy/railway/", raiz);

/** O pre-deploy (e o start) invocam o verificador com o perfil no fim. */
const INVOCACAO = /deploy:preflight:(api|worker|consumer)\b/g;

/**
 * As chaves do catalogo, lidas do FONTE.
 *
 * Ler o fonte e deliberado: o `dist/` pode estar velho, e um verificador que
 * le artefato de build prova o build passado, nao o codigo que esta sendo
 * mesclado. O bloco e delimitado pelo literal do objeto de definicoes.
 */
async function chavesDoCatalogo() {
  const fonte = await readFile(CATALOGO, "utf8");
  const abertura = fonte.indexOf("RELEASE_CAPABILITY_DEFINITIONS = {");
  if (abertura === -1) {
    throw new Error(
      "check-release-capability-inventory: nao achei RELEASE_CAPABILITY_DEFINITIONS " +
        "em services/api/src/config/release-capabilities.ts. O catalogo mudou de " +
        "forma e este verificador precisa ser reescrito junto — reprovar aqui e " +
        "melhor do que passar lendo nada.",
    );
  }
  const fim = fonte.indexOf("\n} as const", abertura);
  if (fim === -1) {
    throw new Error(
      "check-release-capability-inventory: achei a abertura do catalogo e nao o " +
        "fechamento `} as const`. Sem delimitar o bloco eu leria chaves de outro " +
        "objeto e daria um falso verde.",
    );
  }
  const bloco = fonte.slice(abertura, fim);
  const chaves = [...bloco.matchAll(/^ {2}([A-Z][A-Z0-9_]*):/gm)].map(
    (casamento) => casamento[1],
  );
  if (chaves.length === 0) {
    throw new Error(
      "check-release-capability-inventory: o catalogo veio vazio. Isso nunca e " +
        "verdade, entao e falha de leitura.",
    );
  }
  return chaves;
}

/**
 * Os servicos que rodam o pre-deploy, derivados dos railway.json.
 *
 * `preDeployCommand` e string ou lista (a Railway aceita as duas formas), e o
 * mesmo verificador tambem aparece no `startCommand` — olho os dois, porque um
 * servico que so o chama na partida reprova do mesmo jeito, so que mais tarde
 * e com a instancia ja de pe.
 */
async function servicosComPreflight() {
  const entradas = await readdir(RAILWAY, { withFileTypes: true });
  const achados = new Map();
  for (const entrada of entradas) {
    if (!entrada.isDirectory()) continue;
    const arquivo = new URL(`${entrada.name}/railway.json`, RAILWAY);
    let bruto;
    try {
      bruto = await readFile(arquivo, "utf8");
    } catch {
      continue;
    }
    const perfis = new Set(
      [...bruto.matchAll(INVOCACAO)].map((casamento) => casamento[1]),
    );
    if (perfis.size === 0) continue;
    if (perfis.size > 1) {
      throw new Error(
        `check-release-capability-inventory: ${entrada.name}/railway.json invoca ` +
          `mais de um perfil de pre-deploy (${[...perfis].join(", ")}). Um servico ` +
          "tem um papel so; dois perfis no mesmo arquivo e engano de copia.",
      );
    }
    achados.set(entrada.name, [...perfis][0]);
  }
  return achados;
}

function relatar(problemas, inventario) {
  console.error("[capacidade] FALHA — o inventario nao cobre o catalogo.\n");
  for (const problema of problemas) console.error(`  x ${problema}`);
  console.error(
    "\n[capacidade] O pre-deploy reprova quando uma chave do catalogo nao tem\n" +
      "valor, e ele roda para a API E para cada worker. Em 18/09/2026 a API\n" +
      "recebeu a variavel e os quatro workers nao: eles reprovaram em silencio\n" +
      "por mais de seis horas, rodando a versao do dia anterior.\n\n" +
      "[capacidade] A ORDEM QUE FUNCIONA: crie a variavel em CADA servico da\n" +
      "Railway listado abaixo, depois declare-a aqui, e so entao mescle a chave\n" +
      "no catalogo. O pre-deploy do primeiro servico a subir ja a cobra.\n",
  );
  for (const [pasta, dados] of Object.entries(inventario.servicos ?? {})) {
    console.error(`    - ${dados.railway ?? pasta}  (perfil ${dados.perfil})`);
  }
  console.error("");
}

async function main() {
  const [chaves, servicos, inventarioBruto] = await Promise.all([
    chavesDoCatalogo(),
    servicosComPreflight(),
    readFile(INVENTARIO, "utf8"),
  ]);
  const inventario = JSON.parse(inventarioBruto);
  const declarados = inventario.servicos ?? {};
  const problemas = [];

  for (const [pasta, perfil] of servicos) {
    const dados = declarados[pasta];
    if (!dados) {
      problemas.push(
        `o servico "${pasta}" roda deploy:preflight:${perfil} e nao esta no ` +
          "inventario. Todo servico que roda o pre-deploy precisa declarar as " +
          "capacidades dele.",
      );
      continue;
    }
    if (dados.perfil !== perfil) {
      problemas.push(
        `o servico "${pasta}" roda o perfil "${perfil}" e o inventario declara ` +
          `"${dados.perfil}".`,
      );
    }
    const temChave = new Set(dados.capacidades ?? []);
    for (const chave of chaves) {
      if (!temChave.has(chave)) {
        problemas.push(
          `"${chave}" esta no catalogo e NAO foi declarada em "${pasta}" ` +
            `(Railway: ${dados.railway ?? pasta}).`,
        );
      }
    }
    for (const chave of temChave) {
      if (!chaves.includes(chave)) {
        problemas.push(
          `"${chave}" esta declarada em "${pasta}" e nao existe mais no ` +
            "catalogo. Declaracao velha vira lista de conferencia errada.",
        );
      }
    }
  }

  for (const pasta of Object.keys(declarados)) {
    if (!servicos.has(pasta)) {
      problemas.push(
        `o inventario declara "${pasta}", que nao roda pre-deploy nenhum. ` +
          "Ou o servico deixou de rodar e a entrada tem de sair, ou o railway.json " +
          "dele parou de invocar o verificador sem querer.",
      );
    }
  }

  if (problemas.length > 0) {
    relatar(problemas, inventario);
    process.exitCode = 1;
    return;
  }

  console.log(
    `[capacidade] OK — ${chaves.length} capacidades declaradas nos ` +
      `${servicos.size} servicos que rodam o pre-deploy ` +
      `(${[...servicos.keys()].join(", ")}).`,
  );
  console.log(
    "[capacidade] Lembrete honesto: isto prova a DECLARACAO, nao a variavel na " +
      "Railway. Ninguem aqui fala com a Railway.",
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}

export { chavesDoCatalogo, servicosComPreflight };
