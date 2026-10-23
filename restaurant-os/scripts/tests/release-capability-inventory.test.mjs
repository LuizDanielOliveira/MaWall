import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, cp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * O VERIFICADOR DA CAPACIDADE PRECISA SABER FICAR VERMELHO.
 *
 * Um portao que so sabe passar nao e portao. Estes casos exercitam o
 * verificador de verdade — copiando a arvore para um diretorio temporario,
 * estragando UM fato de cada vez e exigindo saida 1 — em vez de ler o fonte
 * dele e acreditar.
 *
 * O caso 1 e literalmente o incidente de 18/09/2026: a capacidade no catalogo,
 * a variavel declarada na API e ausente nos quatro workers. Se algum dia esse
 * caso passar a dar verde, o verificador voltou a ser decoracao.
 */

const raiz = fileURLToPath(new URL("../../", import.meta.url));
const VERIFICADOR = "scripts/check-release-capability-inventory.mjs";
const INVENTARIO = "deploy/railway/capability-inventory.json";
const CATALOGO = "services/api/src/config/release-capabilities.ts";

/** Copia so o que o verificador le: catalogo, inventario e os railway.json. */
async function arvoreDeTeste() {
  const destino = await mkdtemp(join(tmpdir(), "capacidade-"));
  for (const caminho of [
    "scripts/check-release-capability-inventory.mjs",
    INVENTARIO,
    CATALOGO,
    "deploy/railway",
  ]) {
    await cp(join(raiz, caminho), join(destino, caminho), { recursive: true });
  }
  return destino;
}

/** @returns {{ code: number, saida: string }} */
function rodar(destino) {
  try {
    const saida = execFileSync(process.execPath, [VERIFICADOR], {
      cwd: destino,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, saida };
  } catch (erro) {
    return {
      code: erro.status ?? 1,
      saida: `${erro.stdout ?? ""}${erro.stderr ?? ""}`,
    };
  }
}

async function comInventario(destino, mudar) {
  const caminho = join(destino, INVENTARIO);
  const dados = JSON.parse(await readFile(caminho, "utf8"));
  mudar(dados);
  await writeFile(caminho, JSON.stringify(dados, null, 2));
}

test("a arvore de verdade passa — senao os casos vermelhos nao valem nada", async (t) => {
  const destino = await arvoreDeTeste();
  t.after(() => rm(destino, { recursive: true, force: true }));
  const { code, saida } = rodar(destino);
  assert.equal(code, 0, saida);
  // 22: IFOOD_MANAGEMENT_ENABLED (Merchant/Review/Catalog), ligada por decisao
  // do dono em 22/10/2026, com concessoes por modulo preservadas;
  // 21: TERMINAL_ORDERS (cobranca Orders na Smart, 15/10/2026) entra desligada;
  // 20: password account access is independently gated while SMS stays off.
  assert.match(saida, /22 capacidades declaradas nos 5 servicos/);
});

test("O INCIDENTE DE 18/09: capacidade na API e ausente nos quatro workers", async (t) => {
  const destino = await arvoreDeTeste();
  t.after(() => rm(destino, { recursive: true, force: true }));
  await comInventario(destino, (dados) => {
    for (const servico of [
      "worker",
      "worker-analytics",
      "worker-outbound",
      "kafka-consumer",
    ]) {
      const lista = dados.servicos[servico].capacidades;
      lista.splice(lista.indexOf("COURIER_LINK"), 1);
    }
  });
  const { code, saida } = rodar(destino);
  assert.equal(code, 1, "o incidente exato tem de reprovar");
  // Os QUATRO precisam ser nomeados: nomear um e mandar o dono consertar um e
  // descobrir os outros tres no proximo deploy, que foi o que aconteceu.
  for (const servico of [
    "restaurant-os-worker",
    "restaurant-os-worker-analytics",
    "restaurant-os-worker-outbound",
    "restaurant-os-kafka-consumer",
  ]) {
    assert.match(saida, new RegExp(servico.replace(/-/g, "\\-")));
  }
});

test("servico que roda pre-deploy e nao esta no inventario reprova", async (t) => {
  const destino = await arvoreDeTeste();
  t.after(() => rm(destino, { recursive: true, force: true }));
  await comInventario(destino, (dados) => {
    delete dados.servicos["worker-outbound"];
  });
  const { code, saida } = rodar(destino);
  assert.equal(code, 1);
  assert.match(saida, /worker-outbound.*nao esta no inventario/s);
});

test("declaracao velha de capacidade que saiu do catalogo reprova", async (t) => {
  const destino = await arvoreDeTeste();
  t.after(() => rm(destino, { recursive: true, force: true }));
  await comInventario(destino, (dados) => {
    dados.servicos.api.capacidades.push("CAPACIDADE_QUE_NAO_EXISTE");
  });
  const { code, saida } = rodar(destino);
  assert.equal(code, 1);
  assert.match(saida, /CAPACIDADE_QUE_NAO_EXISTE/);
});

test("catalogo ilegivel reprova em vez de passar lendo zero chave", async (t) => {
  const destino = await arvoreDeTeste();
  t.after(() => rm(destino, { recursive: true, force: true }));
  const caminho = join(destino, CATALOGO);
  const fonte = await readFile(caminho, "utf8");
  await writeFile(
    caminho,
    fonte.replace("RELEASE_CAPABILITY_DEFINITIONS = {", "OUTRO_NOME = {"),
  );
  const { code, saida } = rodar(destino);
  assert.equal(code, 1, "sem achar o catalogo, passar seria falha aberta");
  assert.match(saida, /nao achei RELEASE_CAPABILITY_DEFINITIONS/);
});

test("a lista de servicos e DERIVADA dos railway.json, nao escrita a mao", async (t) => {
  const destino = await arvoreDeTeste();
  t.after(() => rm(destino, { recursive: true, force: true }));
  /*
   * Um worker novo, com pre-deploy e sem entrada no inventario, tem de
   * reprovar sozinho. E esta a propriedade que impede o esquecimento de
   * 18/09 de se repetir com o PROXIMO servico: ninguem precisa lembrar de
   * acrescentar nada a uma lista.
   */
  const modelo = await readFile(
    join(destino, "deploy/railway/worker-outbound/railway.json"),
    "utf8",
  );
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(destino, "deploy/railway/worker-novo"), { recursive: true });
  await writeFile(
    join(destino, "deploy/railway/worker-novo/railway.json"),
    modelo,
  );
  const { code, saida } = rodar(destino);
  assert.equal(code, 1, "servico novo sem declaracao tem de reprovar sozinho");
  assert.match(saida, /worker-novo/);
});

test("o nome Railway de cada servico do inventario e o mesmo que o coletor autentica", async () => {
  /*
   * 09/10/2026: a entrada `api` dizia `"railway": "MaWall"` — e `MaWall` e o
   * PAINEL (web) na Railway; a API e `intelligent-charm` (inventario
   * autenticado de 26/09). Este arquivo e a lista de conferencia do dono no
   * dia de criar uma capacidade nova: com o nome errado, a variavel iria
   * para o servico estatico e a API reprovaria o pre-deploy. A fonte do nome
   * e uma so: RAILWAY_RELEASE_SERVICE_DEFINITIONS, a mesma que o coletor usa
   * para achar o servico pelo `configFile`.
   */
  const { RAILWAY_RELEASE_SERVICE_DEFINITIONS } =
    await import("../lib/railway-inventory.mjs");
  const inventario = JSON.parse(await readFile(join(raiz, INVENTARIO), "utf8"));
  for (const [servico, dados] of Object.entries(inventario.servicos)) {
    assert.equal(
      dados.railway,
      RAILWAY_RELEASE_SERVICE_DEFINITIONS[servico]?.railwayName,
      `${servico}: nome Railway diverge do coletor`,
    );
  }
});
