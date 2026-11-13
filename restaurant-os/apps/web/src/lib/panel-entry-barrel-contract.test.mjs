import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");

/**
 * NENHUM MODULO ENTRA NA ABERTURA DO PAINEL SO PORQUE MORA NUM BARRIL.
 *
 * O Rolldown poe no pacote de entrada todo modulo que o grafo ESTATICO do
 * `main.tsx` alcanca e que alguem, em qualquer rota, usa. Um barril
 * (`ui/components/index.ts`) re-exporta dezenas de componentes: quando um
 * modulo do shell importa UM nome dele, o grafo da entrada passa a alcancar
 * todos os outros, e cada um que uma rota use desce em TODA rota, antes do
 * primeiro quadro. Medido em 12/11/2026: `providers.tsx` (ToastProvider) e
 * `MfaStepUpProvider.tsx` (Modal) pelo barril prendiam na entrada Input,
 * use-tab-list, operational-motion, ConfirmDialog, RealtimeStatus, MetricCard,
 * Toggle, Skeleton, EmptyState e Badge, que nenhum modulo do shell usa (esta
 * regra tambem apontava Button e press-ember; esses dois o grupo `entry-ui`
 * do vite.config.ts poe na entrada de proposito, barril ou nao).
 *
 * A regra compara dois fechos estaticos da entrada:
 *  - o BRUTO segue toda aresta, inclusive todo re-export de barril (e o que o
 *    bundler alcanca);
 *  - o POR NOME so atravessa um barril pelos nomes que alguem do fecho pediu
 *    dele (e o que a entrada de fato usa).
 * Modulo que esta no bruto, nao esta no por nome e e usado por alguem do app
 * esta preso na entrada so pelo barril. Modulo que ninguem usa o tree-shaking
 * apaga, e nao conta. O conserto e importar do arquivo direto no shell,
 * nunca subir o teto.
 *
 * Aresta e `import ... from`, `import "x"` e `export ... from` de VALOR:
 * `import type`/`export type` somem no build; `import(...)` dinamico e
 * fronteira de chunk e nao e seguido.
 */

const EXTENSOES = [".ts", ".tsx", ".js", ".mjs", ".jsx"];

function resolverLocal(origem, especificador) {
  if (!especificador.startsWith(".")) return null;
  const base = resolve(dirname(origem), especificador);
  for (const candidato of [
    base,
    ...EXTENSOES.map((ext) => `${base}${ext}`),
    ...EXTENSOES.map((ext) => join(base, `index${ext}`)),
  ]) {
    if (existsSync(candidato) && statSync(candidato).isFile()) return candidato;
  }
  return null;
}

/**
 * Tira comentarios sem engolir texto: um literal como "dist/assets/*.js" abre um
 * falso inicio de bloco que, por regex simples, comeria codigo ate o proximo
 * fim de bloco. Strings e templates passam intactos; so comentario sai.
 */
const semComentarios = (fonte) =>
  fonte.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (achado, texto) => texto ?? "",
  );

const cacheArestas = new Map();
/**
 * Arestas de valor de um modulo local: { alvo, nomes, originais, tudo,
 * reexporta }. `nomes` e null quando a clausula nao tem chaves (`import "x"`,
 * `import * as X`, `export *`); `tudo` marca `* as`/`export *`.
 */
function arestas(arquivo) {
  if (cacheArestas.has(arquivo)) return cacheArestas.get(arquivo);
  const fonte = semComentarios(readFileSync(arquivo, "utf8").replace(/\r\n/g, "\n"))
    .replace(/\bimport\s*\(/g, "IMPORT_DINAMICO(");
  const saida = [];
  const padrao =
    /(?:^|[\n;])\s*(import|export)\s+(type\s+)?([^;'"]*?)\s*(?:from\s*)?["']([^"']+)["']/g;
  for (const [, verbo, soTipo, clausula, especificador] of fonte.matchAll(padrao)) {
    if (soTipo) continue;
    const limpa = clausula.trim();
    if (verbo === "export" && !/^(?:\*|\{)/.test(limpa)) continue;
    const alvo = resolverLocal(arquivo, especificador);
    if (!alvo || !/\.[cm]?[jt]sx?$/.test(alvo)) continue;
    const chaves = limpa.match(/\{([^}]*)\}/);
    let nomes = null;
    let originais = null;
    if (chaves) {
      const partes = chaves[1]
        .split(",")
        .map((parte) => parte.trim())
        .filter((parte) => parte && !parte.startsWith("type "))
        .map((parte) => parte.split(/\s+as\s+/));
      // `import { type A } from` ou `export { type A } from`: so tipo.
      if (partes.length === 0) continue;
      originais = partes.map(([original]) => original);
      // Num re-export o nome publico e o apelido; num import, o original.
      nomes =
        verbo === "export"
          ? partes.map(([original, apelido]) => apelido ?? original)
          : originais;
    }
    // `export * as ns from`: o barril empresta UM nome, e quem o pede leva tudo.
    const comoNome =
      verbo === "export" ? limpa.match(/^\*\s+as\s+([\w$]+)$/) : null;
    if (comoNome) nomes = [comoNome[1]];
    const tudo = (!chaves && /^\*/.test(limpa)) || Boolean(comoNome);
    saida.push({
      alvo,
      nomes,
      originais,
      tudo,
      comoNome: Boolean(comoNome),
      reexporta: verbo === "export",
    });
  }
  cacheArestas.set(arquivo, saida);
  return saida;
}

function ehBarril(arquivo) {
  return (
    /[\\/]index\.[jt]sx?$/.test(arquivo) &&
    arestas(arquivo).some((a) => a.reexporta)
  );
}

function nomesExportados(arquivo) {
  const fonte = semComentarios(readFileSync(arquivo, "utf8"));
  const nomes = new Set();
  for (const [, nome] of fonte.matchAll(
    /export\s+(?:declare\s+)?(?:async\s+)?(?:function\s*\*?|const\s+enum|const|let|var|abstract\s+class|class|enum)\s+([\w$]+)/g,
  )) {
    nomes.add(nome);
  }
  if (/export\s+default\b/.test(fonte)) nomes.add("default");
  for (const [, nome] of fonte.matchAll(/export\s+\*\s+as\s+([\w$]+)\s+from/g)) {
    nomes.add(nome);
  }
  for (const [, lista] of fonte.matchAll(/export\s*\{([^}]*)\}(?!\s*from)/g)) {
    for (const parte of lista.split(",")) {
      const limpo = parte.trim();
      if (!limpo || limpo.startsWith("type ")) continue;
      const [original, apelido] = limpo.split(/\s+as\s+/);
      nomes.add(apelido ?? original);
    }
  }
  return nomes;
}

/** Os nomes publicos que uma aresta de re-export empresta ao barril. */
const publicosDe = (aresta) => aresta.nomes ?? [...nomesExportados(aresta.alvo)];

/**
 * Fecho estatico. `porNome` falso segue toda aresta; verdadeiro so atravessa
 * um re-export de barril quando alguem do fecho pediu um nome que ele empresta
 * (repete ate parar de crescer, porque um pedido novo abre arestas novas).
 */
function fecho(entrada, porNome) {
  const pedidos = new Map();
  const pedir = (barril, nomes) => {
    if (!pedidos.has(barril)) pedidos.set(barril, new Set());
    const conjunto = pedidos.get(barril);
    let novos = 0;
    for (const nome of nomes) {
      if (!conjunto.has(nome)) {
        conjunto.add(nome);
        novos++;
      }
    }
    return novos;
  };
  let alcancados = new Set();
  for (let mudou = true; mudou; ) {
    mudou = false;
    const vistos = new Set();
    const fila = [entrada];
    while (fila.length > 0) {
      const modulo = fila.pop();
      if (vistos.has(modulo)) continue;
      vistos.add(modulo);
      const barril = porNome && ehBarril(modulo);
      for (const aresta of arestas(modulo)) {
        if (barril && aresta.reexporta) {
          const pedido = pedidos.get(modulo) ?? new Set();
          const publicos = publicosDe(aresta);
          const servidos = publicos.filter(
            (nome) => pedido.has(nome) || pedido.has("*"),
          );
          if (servidos.length === 0) continue;
          // Barril que re-exporta barril: o pedido segue pelo nome original.
          if (ehBarril(aresta.alvo)) {
            const originais = aresta.comoNome
              ? ["*"]
              : aresta.originais
                ? servidos.map(
                    (nome) => aresta.originais[aresta.nomes.indexOf(nome)],
                  )
                : servidos;
            if (pedir(aresta.alvo, originais) > 0) mudou = true;
          }
        } else if (porNome && ehBarril(aresta.alvo)) {
          const nomes = aresta.tudo ? ["*"] : (aresta.nomes ?? []);
          if (pedir(aresta.alvo, nomes) > 0) mudou = true;
        }
        fila.push(aresta.alvo);
      }
    }
    if (vistos.size !== alcancados.size) mudou = true;
    alcancados = vistos;
  }
  return alcancados;
}

function arquivosDoApp(raiz) {
  const fora = new Set(["node_modules", "dist", ".cache", "public"]);
  const saida = [];
  const andar = (pasta) => {
    for (const nome of readdirSync(pasta)) {
      if (fora.has(nome)) continue;
      const caminho = join(pasta, nome);
      if (statSync(caminho).isDirectory()) andar(caminho);
      else if (/\.[jt]sx?$/.test(nome) && !/\.test\.|\.d\.ts$/.test(nome))
        saida.push(caminho);
    }
  };
  andar(raiz);
  return saida;
}

/**
 * Os modulos presos na entrada so por barril, como "modulo (usado por N,
 * ex.: arquivo)". Entrada e raiz por parametro para o teste de fixture provar
 * a regra num grafo minusculo.
 */
export function presosPorBarril(entrada = join(src, "main.tsx"), raiz = src) {
  // A fixture reescreve a mesma entrada entre as chamadas.
  cacheArestas.clear();
  const bruto = fecho(entrada, false);
  const porNome = fecho(entrada, true);
  const todos = arquivosDoApp(raiz);
  // Quem empresta o que a cada barril do app.
  const barris = todos.filter(ehBarril);
  const presos = [];
  for (const modulo of bruto) {
    if (porNome.has(modulo) || ehBarril(modulo)) continue;
    const portas = barris.flatMap((barril) =>
      arestas(barril)
        .filter((a) => a.reexporta && a.alvo === modulo)
        .map((a) => ({ barril, publicos: publicosDe(a) })),
    );
    const usuarios = todos.filter(
      (arquivo) =>
        arquivo !== modulo &&
        !ehBarril(arquivo) &&
        arestas(arquivo).some(
          (a) =>
            a.alvo === modulo ||
            portas.some(
              ({ barril, publicos }) =>
                a.alvo === barril &&
                (a.tudo ||
                  (a.nomes ?? []).some((nome) => publicos.includes(nome))),
            ),
        ),
    );
    if (usuarios.length === 0) continue;
    const rel = (f) => relative(raiz, f).replaceAll("\\", "/");
    presos.push(
      `${rel(modulo)} (usado por ${usuarios.length}, ex.: ${rel(usuarios[0])})`,
    );
  }
  return { presos: presos.sort(), modulos: porNome.size, fechoPorNome: porNome };
}

test("a regra ve um modulo preso na entrada so pelo barril (fixture)", (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "contrato-entry-barril-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "ui"));
  const escrever = (nome, texto) => writeFileSync(join(raiz, nome), texto);
  escrever(
    "ui/index.ts",
    'export { Aviso } from "./Aviso";\nexport { Selo } from "./Selo";\nexport * from "./sobra";\n',
  );
  escrever("ui/Aviso.tsx", "export const Aviso = () => null;\n");
  // Selo depende de um ajudante: preso Selo, preso o ajudante.
  escrever(
    "ui/Selo.tsx",
    'import { cor } from "./cor";\nexport const Selo = () => cor;\n',
  );
  escrever("ui/cor.ts", "export const cor = 1;\n");
  escrever("ui/sobra.ts", "export const sobra = 1;\n");
  // A rota usa Selo pelo barril; ninguem usa `sobra`.
  escrever("rota.tsx", 'import { Selo } from "./ui";\nexport const r = Selo;\n');
  const presos = () =>
    presosPorBarril(join(raiz, "entrada.tsx"), raiz).presos.map(
      (p) => p.split(" (")[0],
    );

  escrever("entrada.tsx", 'import { Aviso } from "./ui";\nexport const e = Aviso;\n');
  assert.deepEqual(
    presos(),
    ["ui/Selo.tsx", "ui/cor.ts"],
    "a entrada pede Aviso ao barril: Selo (so a rota usa) e o ajudante dele ficam presos; Aviso (a entrada usa) e `sobra` (ninguem usa) nao",
  );

  // O conserto: a entrada importa do arquivo direto e o barril sai do grafo.
  escrever(
    "entrada.tsx",
    'import { Aviso } from "./ui/Aviso";\nexport const e = Aviso;\n',
  );
  assert.deepEqual(presos(), []);

  // `import type` do barril some no build e nao prende nada.
  escrever(
    "entrada.tsx",
    'import { Aviso } from "./ui/Aviso";\nimport type { Selo } from "./ui";\nexport const e = Aviso;\n',
  );
  assert.deepEqual(presos(), []);

  // `import * as` pede o barril inteiro: tudo o que ele empresta e da entrada.
  escrever("entrada.tsx", 'import * as ui from "./ui";\nexport const e = ui;\n');
  assert.deepEqual(presos(), []);
});

test("nenhum modulo fica preso na entrada do painel so por barril", () => {
  const { presos, modulos } = presosPorBarril();
  // A prova nao olha para o nada: o grafo da entrada tem dezenas de modulos.
  assert.ok(modulos > 50, `o caminhador parou cedo (${modulos} modulos)`);
  assert.deepEqual(
    presos,
    [],
    "modulo usado por rota que so entra no pacote de entrada porque um modulo do shell importa do barril.\n" +
      "Importe do arquivo direto no shell (ex.: `../ui/components/Toast`), nao do barril:\n" +
      presos.join("\n"),
  );
});

test("a regra le export enum, export default, export * as e texto com /* sem engolir codigo (fixture)", (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "contrato-entry-barril-borda-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "ui"));
  const escrever = (nome, texto) => writeFileSync(join(raiz, nome), texto);
  escrever(
    "ui/index.ts",
    'export { Aviso } from "./Aviso";\nexport * from "./cores";\nexport * from "./padrao";\nexport * as formas from "./formas";\n',
  );
  escrever("ui/Aviso.tsx", "export const Aviso = () => null;\n");
  escrever("ui/cores.ts", "export enum Cor { Brasa }\n");
  escrever("ui/padrao.tsx", "export default function Padrao() { return null; }\n");
  escrever("ui/formas.ts", "export const quadrado = 1;\n");
  const presos = () =>
    presosPorBarril(join(raiz, "entrada.tsx"), raiz).presos.map(
      (p) => p.split(" (")[0],
    );

  // A entrada pede `Cor`, `default` e `formas` ao barril; a rota usa os tres
  // modulos DIRETO. Se o nome nao for reconhecido, o modulo some do fecho por
  // nome e vira falso "preso".
  escrever(
    "entrada.tsx",
    'import { Cor, default as Padrao, formas } from "./ui";\nexport const e = [Cor, Padrao, formas];\n',
  );
  escrever(
    "rota.tsx",
    'import { Aviso } from "./ui";\nimport { Cor } from "./ui/cores";\nimport Padrao from "./ui/padrao";\nimport { quadrado } from "./ui/formas";\nexport const r = [Aviso, Cor, Padrao, quadrado];\n',
  );
  assert.deepEqual(
    presos(),
    ["ui/Aviso.tsx"],
    "enum, default e `export * as` tem de ser lidos como nomes exportados, senao viram falso positivo",
  );

  // Um texto com "/*" antes do import nao pode esconder a aresta para o barril.
  escrever(
    "entrada.tsx",
    'const glob = "dist/assets/*.js";\nimport { Cor, default as Padrao, formas } from "./ui";\nexport const e = [glob, Cor, Padrao, formas];\n/* fim */\n',
  );
  assert.deepEqual(
    presos(),
    ["ui/Aviso.tsx"],
    "o texto `dist/assets/*.js` abriu um falso comentario e escondeu o import do barril",
  );
});

/**
 * O CAMINHO MAIS PROVAVEL DE VOLTA: um modulo do shell importar um arquivo do
 * kit DIRETO (ex.: `../ui/components/Skeleton`). Sem barril nenhum, a regra
 * acima nao ve nada; mas o grupo `SHELL_UI_KIT_CHUNK` do vite.config.ts junta
 * o kit inteiro num chunk so, e esse chunk passaria a descer na entrada. A
 * regex e lida do proprio vite.config.ts, para nunca divergir do build.
 */
function regexDoKit() {
  const vite = readFileSync(join(src, "..", "vite.config.ts"), "utf8");
  const bloco = vite.match(/const SHELL_UI_KIT_CHUNK = \{([\s\S]*?)\n\};/);
  assert.ok(bloco, "vite.config.ts nao declara mais `const SHELL_UI_KIT_CHUNK = {`");
  // Regex literal: escape, classe `[...]` (onde `/` nao fecha) ou caractere comum.
  const literal = bloco[1].match(
    /\btest:\s*\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+)\/([a-z]*),/,
  );
  assert.ok(literal, "o `test` de SHELL_UI_KIT_CHUNK deixou de ser uma regex literal");
  return new RegExp(literal[1], literal[2]);
}

test("nenhum modulo do fecho estatico da entrada cai no chunk shell-ui-kit", () => {
  const kit = regexDoKit();
  // A regex le o que pretende ler: os dois extremos da lista casam.
  assert.ok(kit.test(join(src, "ui", "components", "Badge.tsx")));
  assert.ok(kit.test(join(src, "pages", "operational-shared.ts")));
  const { fechoPorNome } = presosPorBarril();
  const dentro = [...fechoPorNome]
    .filter((modulo) => kit.test(modulo))
    .map((modulo) => relative(src, modulo).replaceAll("\\", "/"))
    .sort();
  assert.deepEqual(
    dentro,
    [],
    "modulo do grupo SHELL_UI_KIT_CHUNK (vite.config.ts) no fecho estatico da entrada: o chunk inteiro do kit (~4,4 KiB gz) passa a descer em toda tela, inclusive no login.\n" +
      "Tire o import estatico do shell (carregue sob demanda, ou use outro componente), ou, se o modulo virou do shell de verdade, tire-o da regex do grupo:\n" +
      dentro.join("\n"),
  );
});

/**
 * DOIS MODULOS QUE ABREM FORA DE `/app` E SO USAM Button/Modal: o dialogo de
 * MFA (abre em qualquer tela, inclusive no login) e a folha de opcoes do
 * garcom. Sao chunks sob demanda, fora do fecho da entrada, e o teto de bytes
 * nao mede o fecho deles: se voltarem a importar do barril, baixam o
 * shell-ui-kit inteiro (o barril mora nele) e nenhuma outra regra reprova.
 */
const SO_BOTAO_E_MODAL = ["auth/MfaStepUpDialog.tsx", "waiter/components/ModifierSheet.tsx"];

test("o dialogo de MFA e a folha de opcoes do garcom nao importam nada do shell-ui-kit", () => {
  const kit = regexDoKit();
  for (const relativo of SO_BOTAO_E_MODAL) {
    const doKit = arestas(join(src, ...relativo.split("/")))
      .filter((aresta) => kit.test(aresta.alvo))
      .map((aresta) => relative(src, aresta.alvo).replaceAll("\\", "/"));
    assert.deepEqual(
      doKit,
      [],
      `${relativo} importa modulo do grupo SHELL_UI_KIT_CHUNK e passa a baixar o kit inteiro fora de /app.\n` +
        "Importe Button e Modal dos arquivos (ui/components/Button, ui/components/Modal), nao do barril:\n" +
        doKit.join("\n"),
    );
  }
});
