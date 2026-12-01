import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chaves, compostos, fechamento, lerFolha, semComentariosCss } from "./testing/leitor-de-css.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O CONTRATO DA CASA DO CARDAPIO "PRATO" (plano 2.1, 2.7, 2.8 e 5; pacote P0).
 * Varios pacotes escrevem a casa ao mesmo tempo, cada um nos seus arquivos;
 * este contrato segura o que um descuido de um quebraria em todos:
 *  1. folha de area so comeca seletor pela classe da propria area (e o
 *     @keyframes dela tambem leva o prefixo); o modo leve
 *     (`html[data-ros-power="lite"]`) e a unica moldura que vem antes;
 *  2. folha de area pode mexer em grade e largura de peca cdk-/cdf-, nunca na
 *     letra, na entrelinha, na altura nem no raio dela: nem na peca (tambem
 *     dentro de :is(), :where(), :not() e de [class*=]), nem num elemento sem
 *     classe propria dentro dela (`.cdk-prow strong`). O elemento da area com
 *     a classe da area, mesmo dentro de uma peca que o contem (a bandeja, a
 *     folha), e da area;
 *  3. nenhum className com cdk-btn (seria a nona classe de botao: o botao e
 *     sempre o Button do sistema, ds-btn);
 *  4. nada do kit das Configuracoes, de integrations.css nem das folhas da
 *     pagina de antes, e nenhuma leitura da loja publica (cada leitura de
 *     /public/v1/s conta uma visita no funil);
 *  5. area so importa outra area pelo publico.ts dela;
 *  6. nenhum codigo de tela importa o inventario (ele e prova, nao tela);
 *  7. a casca nao usa nome de ramo, e os dois agregadores espalham os 16
 *     ramos da casa (nenhum texto se perde no espalhamento).
 * Cada regra e uma funcao: corre sobre o codigo como esta (esbocos inclusos)
 * e sobre os casos de prova em texto, que dizem o que ela tem de reprovar e
 * o que tem de deixar passar (uma regra que nunca reprovou nada nao prova
 * nada). O leitor de CSS e conferido contra a contagem de chaves da folha.
 */
registerTsxHooks();

const src = fileURLToPath(new URL("..", import.meta.url));
const feature = join(src, "features/cardapio");
const casa = join(feature, "casa");
const areas = join(casa, "areas");
const indice = join(casa, "indice");
const read = (path) => readFileSync(path, "utf8");
const onde = (path) => relative(src, path).split(sep).join("/");
const MARCADOR_DE_ESBOCO = ["casa", "stub"].join(":");

/* O prefixo de classe de cada pasta de area (plano 2.8). */
const PREFIXO_DA_AREA = {
  inicio: "cda-ini-",
  produtos: "cda-pro-",
  produto: "cda-ed-",
  sabores: "cda-sab-",
  complementos: "cda-com-",
  categorias: "cda-cat-",
  producao: "cda-prd-",
  canais: "cda-can-",
  custo: "cda-cus-",
  trazer: "cda-tra-",
};
const PREFIXO_DA_BUSCA = "cda-bus-";

/* Os ramos de texto da casa, cada um em cardapio.casa.<ramo> (plano 2.7). */
const RAMOS = [
  "completude",
  "fora",
  "comum",
  "trilho",
  "coluna",
  "inicio",
  "busca",
  "produtos",
  "produto",
  "sabores",
  "complementos",
  "categorias",
  "producao",
  "canais",
  "custo",
  "trazer",
];

function arquivosEm(pasta, padrao) {
  if (!existsSync(pasta)) return [];
  const saida = [];
  for (const nome of readdirSync(pasta)) {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) {
      if (nome !== "node_modules") saida.push(...arquivosEm(caminho, padrao));
    } else if (padrao.test(nome)) saida.push(caminho);
  }
  return saida;
}

/* As folhas de area e o prefixo que cada uma deve usar. */
function folhasDeArea() {
  const folhas = [];
  for (const [area, prefixo] of Object.entries(PREFIXO_DA_AREA)) {
    for (const caminho of arquivosEm(join(areas, area), /\.css$/)) folhas.push({ caminho, prefixo });
  }
  for (const caminho of arquivosEm(indice, /\.css$/)) folhas.push({ caminho, prefixo: PREFIXO_DA_BUSCA });
  return folhas;
}

// ---- leitura de CSS ------------------------------------------------------------

/* O leitor (lerFolha, declaracoes, compostos, semComentariosCss, chaves,
   fechamento) mora em testing/leitor-de-css.mjs, junto com a catraca da regua. */

/* O modo leve e a unica moldura que pode vir antes da classe da area. */
const MODO_LEVE = /^html\[data-ros-power=(["'])lite\1\]\s+/;

function comecaPelo(seletor, prefixo) {
  return new RegExp("^\\." + prefixo + "[a-z0-9]").test(seletor.replace(MODO_LEVE, ""));
}

/* Tira o miolo de :has(): o que o elemento contem nao diz o que ele e. */
function semHas(composto) {
  let saida = "";
  for (let i = 0; i < composto.length; i++) {
    if (composto.startsWith(":has(", i)) {
      i = fechamento(composto, i + 4, "(", ")");
      continue;
    }
    saida += composto[i];
  }
  return saida;
}

/* Peca no composto: a classe cdk-/cdf- (tambem dentro de :is(), :where(),
   :matches() e :not()) ou o atributo de classe que a cita. */
const PECA = /\.cd[kf]-|\[\s*class\s*[*^$~|]?=\s*["']?[^\]"']*cd[kf]-/;
/* O composto tem classe propria (fora do :has()). */
const COM_CLASSE = /\.[\w-]|\[\s*class\b/;

/*
 * A regra pinta uma peca cdk-/cdf-? Do ultimo composto para tras, o primeiro
 * que tem classe diz de quem e o elemento: da peca (pinta a peca) ou da area
 * (pinta o elemento da area). Composto sem classe (`strong`, `svg`, `li`)
 * e da peca ou da area que o contem. No primeiro composto, a classe da area
 * nao conta como peca (`.cda-pro-linha.cdk-prow` e a peca).
 */
function pintaPeca(seletor) {
  const lista = compostos(seletor.replace(MODO_LEVE, ""));
  for (let i = lista.length - 1; i >= 0; i--) {
    let composto = semHas(lista[i]);
    if (i === 0) composto = composto.replace(/^\.cda-[a-z]+-[\w-]*/, "");
    if (PECA.test(composto)) return true;
    if (i === 0 || COM_CLASSE.test(composto)) return false;
  }
  return false;
}

const DA_PECA = /^(?:font(?:-[a-z-]+)?|line-height|min-height|height|min-block-size|block-size|border(?:-[a-z]+)*-radius)$/;

/* Regra 1: seletor e @keyframes fora do prefixo da area. */
function errosDePrefixo(css, prefixo) {
  const { regras, keyframes } = lerFolha(css);
  const erros = [];
  for (const { seletores } of regras) {
    for (const seletor of seletores) if (!comecaPelo(seletor, prefixo)) erros.push(`"${seletor}" nao comeca por .${prefixo}`);
  }
  for (const nome of keyframes) if (!nome.startsWith(prefixo)) erros.push(`@keyframes ${nome} sem o prefixo ${prefixo}`);
  return [...new Set(erros)];
}

/* Regra 2: letra, entrelinha, altura ou raio de peca. */
function errosDePeca(css) {
  const erros = [];
  for (const { seletores, declaracoes: lista } of lerFolha(css).regras) {
    const daPeca = seletores.filter(pintaPeca);
    if (!daPeca.length) continue;
    for (const [propriedade] of lista) {
      if (DA_PECA.test(propriedade)) erros.push(`"${daPeca.join(", ")}" muda ${propriedade} da peca`);
    }
  }
  return [...new Set(erros)];
}

// ---- leitura de TS ---------------------------------------------------------------

const semComentariosTs = (codigo) => codigo.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

function importsDe(codigo) {
  return [...codigo.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])([^"'\n]+)\1/g)].map((m) => m[2]);
}

/* O disco que as regras de import consultam (os casos de prova somam
   arquivos em memoria por cima do disco de verdade). */
function ambienteReal() {
  return { existe: (caminho) => existsSync(caminho) && statSync(caminho).isFile(), ler: read, lidos: new Map() };
}
function ambienteCom(virtuais) {
  const real = ambienteReal();
  return {
    existe: (caminho) => virtuais.has(caminho) || real.existe(caminho),
    ler: (caminho) => (virtuais.has(caminho) ? virtuais.get(caminho) : read(caminho)),
    lidos: new Map(),
  };
}
const DISCO = ambienteReal();

const EXTENSOES = ["", ".ts", ".tsx", ".js", ".mjs", ".css", "/index.ts", "/index.tsx"];
function resolver(arquivo, especificador, ambiente = DISCO) {
  if (!especificador.startsWith(".")) return null;
  const base = resolve(dirname(arquivo), especificador);
  for (const extensao of EXTENSOES) {
    const caminho = base + extensao;
    if (ambiente.existe(caminho)) return caminho;
  }
  return base;
}

const codigoDa = (pasta) => arquivosEm(pasta, /\.tsx?$/);

/* Regra 3: className com cdk-btn. */
const temCdkBtn = (codigo) => /(?<![\w-])cdk-btn(?!\w)/.test(semComentariosTs(codigo));

/* Regra 4: kit das Configuracoes, integrations.css, folhas de antes e loja publica. */
const LOJA_PUBLICA = /public\/v1\/s\b/;
function errosDeImportDaCasa(caminho, codigoBruto, ambiente = DISCO) {
  const kit = join(src, "components/settings/kit") + sep;
  const api = join(src, "lib/api.ts");
  const folhasDeAntes = new Set([join(feature, "cardapio.css"), join(feature, "pagina/cardapio-pagina.css")]);
  const leLojaPublica = (alvo) => {
    if (!ambiente.lidos.has(alvo)) ambiente.lidos.set(alvo, LOJA_PUBLICA.test(semComentariosTs(ambiente.ler(alvo))));
    return ambiente.lidos.get(alvo);
  };
  const codigo = semComentariosTs(codigoBruto);
  const daCasa = caminho.startsWith(casa + sep);
  const erros = [];
  if (LOJA_PUBLICA.test(codigo)) erros.push(`${onde(caminho)}: chama /public/v1/s`);
  if (/\.publishedState\s*\(/.test(codigo)) erros.push(`${onde(caminho)}: le a loja publica (publishedState)`);
  for (const especificador of importsDe(codigo)) {
    const alvo = resolver(caminho, especificador, ambiente);
    if (/components\/settings\/kit\//.test(especificador) || (alvo && alvo.startsWith(kit))) {
      erros.push(`${onde(caminho)}: importa o kit das Configuracoes (${especificador})`);
    }
    if (/(^|[\\/])integrations\.css$/.test(alvo ?? especificador)) erros.push(`${onde(caminho)}: importa integrations.css`);
    if (daCasa && alvo && folhasDeAntes.has(alvo)) erros.push(`${onde(caminho)}: importa a folha da pagina de antes (${especificador})`);
    if (alvo && alvo !== api && /\.(tsx?|js|mjs)$/.test(alvo) && ambiente.existe(alvo) && leLojaPublica(alvo)) {
      erros.push(`${onde(caminho)}: importa ${especificador}, que le /public/v1/s`);
    }
  }
  return erros;
}

/* Regra 5: area importa outra area so pelo publico.ts dela. */
function areaDe(caminho) {
  const caminhoRelativo = relative(areas, caminho);
  if (!caminhoRelativo || caminhoRelativo.startsWith("..") || caminhoRelativo === caminho) return null;
  return caminhoRelativo.split(sep)[0];
}
function errosEntreAreas(caminho, codigo, ambiente = DISCO) {
  const dona = areaDe(caminho);
  const erros = [];
  for (const especificador of importsDe(semComentariosTs(codigo))) {
    const alvo = resolver(caminho, especificador, ambiente);
    const outra = alvo ? areaDe(alvo) : null;
    if (!outra || outra === dona) continue;
    const publico = dirname(alvo) === join(areas, outra) && /^publico(\.tsx?)?$/.test(basename(alvo));
    if (!publico) erros.push(`${onde(caminho)}: importa ${especificador} (de ${outra}, fora do publico.ts)`);
  }
  return erros;
}

/* Regra 6: codigo de tela que importa o inventario. */
function errosDeInventario(caminho, codigo, ambiente = DISCO) {
  const inventario = join(casa, "inventario-cardapio.ts");
  if (caminho === inventario) return [];
  const erros = [];
  for (const especificador of importsDe(semComentariosTs(codigo))) {
    const alvo = resolver(caminho, especificador, ambiente);
    if (alvo === inventario || /inventario-cardapio(\.ts)?$/.test(especificador)) erros.push(`${onde(caminho)}: importa ${especificador}`);
  }
  return erros;
}

// ---- os casos de prova (o que cada regra tem de reprovar e de deixar passar) ------

test("caso de prova: seletor e @keyframes fora do prefixo da area", () => {
  const reprova = (css) => assert.ok(errosDePrefixo(css, "cda-pro-").length > 0, `devia reprovar: ${css}`);
  const passa = (css) => assert.deepEqual(errosDePrefixo(css, "cda-pro-"), [], `devia passar: ${css}`);
  reprova(".cda-pro-x {} .cdk-prow {}");
  reprova("@keyframes giro { from { opacity: 0 } to { opacity: 1 } }");
  reprova(".cda-pro-x, .cdk-prow { color: var(--ros-text) }");
  reprova("@container cdk (min-width: 40rem) { .cdk-prow { min-height: 3rem } }");
  reprova("@media (prefers-reduced-motion: reduce) { .cdk-prow { animation: none } }");
  reprova("@starting-style { .cdk-prow { opacity: 0 } }");
  reprova(".cda-pro-x { .cda-vizinha & { color: var(--ros-text) } }");
  reprova("/* { */ .cdk-prow { opacity: 1 }");
  reprova(".cda-prox-y { display: grid }");
  reprova(".cda-ed-x { display: grid }");
  reprova("body .cda-pro-x { display: grid }");
  reprova('html[data-ros-power="full"] .cda-pro-x { display: grid }');
  passa(".cda-pro-x { display: grid }");
  passa('html[data-ros-power="lite"] .cda-pro-x { transition: none }');
  passa("html[data-ros-power='lite'] .cda-pro-x .cdk-prow { grid-column: 1 }");
  passa(".cda-pro-a { & .cdk-pill { margin: 0 } &:hover { opacity: 1 } }");
  passa("@media (prefers-reduced-motion: reduce) { .cda-pro-x { animation: none } }");
  passa("@keyframes cda-pro-giro { from { opacity: 0 } to { opacity: 1 } }");
  passa('.cda-pro-x::after { content: "{ }" }');
});

test("caso de prova: letra, entrelinha, altura e raio de peca cdk-/cdf- em folha de area", () => {
  const reprova = (css) => assert.ok(errosDePeca(css).length > 0, `devia reprovar: ${css}`);
  const passa = (css) => assert.deepEqual(errosDePeca(css), [], `devia passar: ${css}`);
  reprova(".cda-pro-lista .cdk-prow { min-height: 3rem }");
  reprova(".cda-pro-a { & .cdk-pill { border-radius: 0.125rem } }");
  reprova(".cda-pro-lista .cdk-prow strong { font-size: 1.25rem }");
  reprova(".cda-pro-lista :is(.cdk-prow) { min-height: 3rem }");
  reprova(".cda-pro-lista :where(.cdf-ctl) { height: 2rem }");
  reprova(".cda-pro-lista [class*=\"cdk-prow\"] { line-height: 1 }");
  reprova(".cda-pro-lista :not(.cdk-prow) { min-height: 3rem }");
  reprova(".cda-pro-linha.cdk-prow { block-size: 4rem }");
  reprova(".cda-pro-a { &.cdk-prow { font-weight: 800 } }");
  reprova(".cda-pro-a > .cdk-prow { border-start-start-radius: 0 }");
  reprova("@container cdk (min-width: 40rem) { .cda-pro-x .cdk-pill { border-radius: 0 } }");
  reprova(".cda-pro-a { @media (min-width: 40rem) { & .cdk-prow { font: inherit } } }");
  reprova(".cda-pro-a.cdk-prow { @media (min-width: 40rem) { min-height: 2rem } }");
  reprova("@starting-style { .cda-pro-x .cdk-prow { height: 0 } }");
  reprova('html[data-ros-power="lite"] .cda-pro-x .cdk-prow { line-height: 1.2 }');
  passa(".cda-pro-x { display: grid }");
  passa(".cda-pro-x .cdk-prow { grid-column: 2 }");
  passa(".cda-pro-x .cdk-prow { inline-size: 100% }");
  passa(".cda-pro-x { min-height: 3rem; font-size: 1rem }");
  passa(".cda-pro-x strong { font-weight: 700 }");
  passa(".cda-pro-y:has(.cdk-prow--atual) { min-height: 3rem }");
  passa(".cda-sab-x .cdk-tray .cda-sab-celula { min-height: 3.5rem }");
  passa(".cda-pro-x .cdk-prow .cda-pro-nota span { font-size: 0.875rem }");
  passa(".cda-pro-a { @media (min-width: 40rem) { min-height: 2rem } }");
});

test("caso de prova: o leitor de CSS ve todo bloco da folha", () => {
  const folha = [
    '@import url("x.css");',
    ".cda-pro-a { & .cdk-pill { margin: 0 } &:hover { opacity: 1 } }",
    "@container cdk (min-width: 40rem) { .cda-pro-b { display: grid } .cda-pro-c { gap: 0 } }",
    "@media (prefers-reduced-motion: reduce) { .cda-pro-d { animation: none } }",
    '@keyframes cda-pro-giro { from { opacity: 0 } 50% { opacity: 0.5 } to { opacity: 1 } }',
    "@starting-style { .cda-pro-e { opacity: 0 } }",
    '.cda-pro-f::after { content: "{ ; }" }',
    "/* .cdk-x { } */",
  ].join("\n");
  const lida = lerFolha(folha);
  assert.equal(lida.blocos, chaves(semComentariosCss(folha)));
  assert.equal(lida.blocos, 15);
  assert.deepEqual(lida.keyframes, ["cda-pro-giro"]);
  const seletores = lida.regras.flatMap((regra) => regra.seletores);
  for (const esperado of [".cda-pro-a", ".cda-pro-a .cdk-pill", ".cda-pro-a:hover", ".cda-pro-b", ".cda-pro-c", ".cda-pro-d", ".cda-pro-e", ".cda-pro-f::after"]) {
    assert.ok(seletores.includes(esperado), `o leitor perdeu ${esperado}`);
  }
});

test("caso de prova: cdk-btn, kit, integrations.css, folhas de antes, loja publica e inventario", () => {
  assert.equal(temCdkBtn('<button className="cdk-btn" />'), true);
  assert.equal(temCdkBtn('<i className={"cdk-pill cdk-btn--leve"} />'), true);
  assert.equal(temCdkBtn('<i className="cdk-btnx" />'), false);
  assert.equal(temCdkBtn("// cdk-btn\nconst x = 1;"), false);
  // de casa/areas/produtos, cinco niveis acima e src/
  const daCasa = join(casa, "areas/produtos/CasoDeProva.tsx");
  const lojaFalsa = join(src, "lib/caso-de-prova-loja.ts");
  const ambiente = ambienteCom(new Map([[lojaFalsa, 'export const ler = (slug) => fetch("/public/v1/s/" + slug);']]));
  const reprova = (codigo) => assert.ok(errosDeImportDaCasa(daCasa, codigo, ambiente).length > 0, `devia reprovar: ${codigo}`);
  reprova('import { KitShell } from "../../../../../components/settings/kit/KitShell";');
  reprova('import { x } from "@/components/settings/kit/kit-page";');
  reprova('import "../../../../../components/integrations/integrations.css";');
  reprova('import "../../../cardapio.css";');
  reprova('import "../../../pagina/cardapio-pagina.css";');
  reprova('const r = await fetch("/public/v1/s/caserita");');
  reprova("const r = api.storefront.publishedState(slug);");
  reprova('import { ler } from "../../../../../lib/caso-de-prova-loja";');
  assert.ok(resolver(daCasa, "../../../../../lib/api") === join(src, "lib/api.ts"), "o caso de prova aponta o arquivo de verdade");
  assert.deepEqual(errosDeImportDaCasa(daCasa, 'import { api } from "../../../../../lib/api";\nimport "./produtos.css";', ambiente), []);
  assert.ok(errosDeInventario(daCasa, 'import { INVENTARIO_CARDAPIO } from "../../inventario-cardapio";').length > 0);
  assert.ok(errosDeInventario(join(casa, "CasoDeProva.tsx"), 'const m = await import("./inventario-cardapio");').length > 0);
  assert.deepEqual(errosDeInventario(daCasa, 'import { CasaPalco } from "../../casa-pecas";'), []);
});

test("caso de prova: area so importa outra area pelo publico.ts", () => {
  const de = (area) => join(areas, area, "CasoDeProva.tsx");
  assert.ok(errosEntreAreas(de("produtos"), 'import BlocoPreparo from "../produto/BlocoPreparo";').length > 0);
  assert.ok(errosEntreAreas(de("produto"), 'const B = lazy(() => import("../custo/BlocoCustoENota"));').length > 0);
  assert.ok(errosEntreAreas(de("complementos"), 'export { grade } from "../sabores/grade";').length > 0);
  assert.ok(errosEntreAreas(de("inicio"), 'import { x } from "../produtos/sub/publico";').length > 0);
  assert.deepEqual(errosEntreAreas(de("inicio"), 'import { LinhaDoProduto } from "../produtos/publico";'), []);
  assert.deepEqual(errosEntreAreas(de("produtos"), 'import "./produtos.css";\nimport { useCasa } from "../../casa-contexto";'), []);
  assert.deepEqual(errosEntreAreas(de("produto"), 'import { DiscoDaPizza } from "../sabores/publico";'), []);
});

// ---- o codigo como esta ----------------------------------------------------------

test("toda pasta de area tem o seu prefixo no contrato", () => {
  const pastas = readdirSync(areas).filter((nome) => statSync(join(areas, nome)).isDirectory());
  assert.deepEqual(
    pastas.filter((nome) => !PREFIXO_DA_AREA[nome]),
    [],
    "pasta de area sem prefixo (acrescente em PREFIXO_DA_AREA e no plano 2.8)",
  );
  for (const area of Object.keys(PREFIXO_DA_AREA)) assert.ok(pastas.includes(area), `areas/${area} nao existe`);
  assert.ok(existsSync(indice), "casa/indice nao existe");
  assert.ok(folhasDeArea().length >= Object.keys(PREFIXO_DA_AREA).length + 1, "faltam folhas de area");
});

test("o leitor de CSS ve todo bloco de cada folha de area, e folha fora do esboco tem regra", (t) => {
  const erros = [];
  let comRegra = 0;
  for (const { caminho } of folhasDeArea()) {
    const css = read(caminho);
    const lida = lerFolha(css);
    const esperado = chaves(semComentariosCss(css));
    if (lida.blocos !== esperado) erros.push(`${onde(caminho)}: o leitor viu ${lida.blocos} blocos de ${esperado}`);
    if (!css.includes(MARCADOR_DE_ESBOCO) && lida.regras.length === 0) erros.push(`${onde(caminho)}: saiu do esboco sem nenhuma regra (o leitor falhou?)`);
    if (lida.regras.length) comRegra++;
  }
  t.diagnostic(`folhas de area: ${folhasDeArea().length}; com regra: ${comRegra}`);
  assert.deepEqual(erros, []);
});

test("folha de area so comeca seletor pela classe da propria area", () => {
  const erros = [];
  for (const { caminho, prefixo } of folhasDeArea()) {
    for (const erro of errosDePrefixo(read(caminho), prefixo)) erros.push(`${onde(caminho)}: ${erro}`);
  }
  assert.deepEqual(erros, []);
});

test("folha de area nao muda letra, entrelinha, altura nem raio de peca cdk- e cdf-", () => {
  const erros = [];
  for (const { caminho } of folhasDeArea()) {
    for (const erro of errosDePeca(read(caminho))) erros.push(`${onde(caminho)}: ${erro}`);
  }
  assert.deepEqual(erros, []);
});

test("nenhum className com cdk-btn: o botao e sempre o Button do sistema", () => {
  const erros = codigoDa(feature).filter((caminho) => temCdkBtn(read(caminho))).map(onde);
  assert.deepEqual(erros, [], "cdk-btn em codigo do Cardapio");
});

test("a casa nao importa o kit das Configuracoes, integrations.css nem as folhas de antes, e nao le a loja publica", () => {
  const erros = codigoDa(feature).flatMap((caminho) => errosDeImportDaCasa(caminho, read(caminho)));
  assert.deepEqual(erros, []);
});

test("area so importa outra area pelo publico.ts dela", () => {
  const erros = codigoDa(areas).flatMap((caminho) => errosEntreAreas(caminho, read(caminho)));
  assert.deepEqual(erros, []);
});

test("nenhum codigo de tela importa o inventario", () => {
  const erros = codigoDa(feature).flatMap((caminho) => errosDeInventario(caminho, read(caminho)));
  assert.deepEqual(erros, []);
});

test("a casca nao usa nome de ramo e os agregadores espalham os 16 ramos da casa", async () => {
  for (const idioma of ["pt-BR", "en-US"]) {
    const casca = (await import(`../i18n/locales/parts/cardapio-casa/casca.${idioma}.ts`)).default;
    assert.deepEqual(
      Object.keys(casca).filter((chave) => RAMOS.includes(chave) || chave === "espelho"),
      [],
      `casca.${idioma}: chave com nome de ramo some no espalhamento`,
    );
    const catalogo = (await import(`../i18n/locales/parts/${idioma}.cardapio.ts`)).default;
    for (const chave of Object.keys(casca)) {
      assert.ok(catalogo.cardapio.casa[chave] === casca[chave], `${idioma}: cardapio.casa.${chave} nao veio da casca`);
    }
    for (const ramo of RAMOS) {
      const proprio = (await import(`../i18n/locales/parts/cardapio-casa/${ramo}.${idioma}.ts`)).default;
      assert.ok(proprio && typeof proprio === "object", `${ramo}.${idioma}: export default nao e objeto`);
      assert.ok(catalogo.cardapio.casa[ramo] === proprio, `${idioma}: o ramo ${ramo} nao chegou a cardapio.casa.${ramo}`);
    }
    const espelho = (await import(`../i18n/locales/parts/cardapio-casa/espelho.${idioma}.ts`)).default;
    assert.ok(catalogo.cardapio.espelho === espelho, `${idioma}: o espelho mora em cardapio.espelho`);
  }
});
