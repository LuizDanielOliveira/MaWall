import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O INVENTARIO DO CARDAPIO COMO PROVA (conceito 8.0; plano 2.9 e 3, P0).
 * `casa/inventario-cardapio.ts` lista, uma entrada por item, o que a tela de
 * antes (com um sub-id por regra que vira texto ou trava), o INVENTARIO, as
 * telas vizinhas e a pagina no ar fazem, e diz em que destino do Prato cada
 * coisa mora e em que onda. Este contrato:
 *  1. confere o arquivo (so ASCII, sem CR, ids unicos, os quatro campos);
 *  2. confere as fontes contra as contagens que a propria conceito escreve
 *     nos cabecalhos da tela de antes (A 14, B 7 ... M a T 41), e cada sub-id
 *     contra o item de primeiro nivel de que ele sai;
 *  3. tira a contagem por onda DO ARQUIVO (portao 3: nenhum total escrito a
 *     mao, a 1a edicao errou o proprio corpo);
 *  4. poe cada item numa pasta da casa: a principal do destino, ou a que
 *     NA_PASTA diz (o que mora numa pasta de outro pacote). Quando os arquivos
 *     DAQUELA pasta ja sairam do esboco (sem o marcador de esboco do P0), cobra
 *     ali a porta de cada item de 1a onda e o atalho de cada item "fora": o
 *     pacote que termina antes e cobrado sem esperar o que e de outro;
 *  5. porta e o id escrito no VALOR de um data-inv (`data-inv="1.pausar K1"`,
 *     ou a chave `"data-inv": "..."` no objeto de uma lista que uma peca
 *     desenha); atalho e o valor de um data-inv-fora (ou da chave
 *     `"data-inv-fora"`) ou o inv do LinkParaFora. Um id solto noutro texto
 *     do arquivo (uma tabela, uma constante) nao e porta;
 *  6. confere que toda porta escrita no codigo aponta um item que existe;
 *  7. tira do arquivo a lista de portas de cada pacote (pasta -> pacote): e
 *     ela, e nao a lista escrita no plano, que diz a cada dono o que cobrar;
 *  8. no dia da troca (o CardapioScreen montando a casa), nada pode sobrar em
 *     esboco e toda pasta e cobrada (plano 6.4, item 3; risco R22).
 * Mais de um id no mesmo controle: lista separada por espaco, como em class
 * (`data-inv="1.pausar K1"`; na bancada, `[data-inv~="K1"]`).
 */
registerTsxHooks();

const src = fileURLToPath(new URL("..", import.meta.url));
const feature = join(src, "features/cardapio");
const casa = join(feature, "casa");
const arquivo = join(casa, "inventario-cardapio.ts");
const read = (path) => readFileSync(path, "utf8");
const onde = (path) => relative(src, path).split(sep).join("/");
const { INVENTARIO_CARDAPIO: inventario } = await import("../features/cardapio/casa/inventario-cardapio.ts");

const FONTES = ["inv", "antes", "moldura", "vizinha", "nova"];
const ONDAS = ["1", "1+C", "2", "fora"];
const AREAS = ["inicio", "produtos", "sabores", "complementos", "categorias", "producao", "canais"];
const DESTINOS = [...AREAS, "produto", "coluna", "trilho", "busca", "fora"];
const MARCADOR_DE_ESBOCO = ["casa", "stub"].join(":");

/*
 * Onde mora o codigo de cada destino (plano 1.3); a primeira pasta e a
 * principal. A pagina "trazer" e de Produtos e o bloco Custo e nota fiscal e
 * do produto aberto, mas sao do P8 (etapa D), e Produtos e o produto aberto
 * sao do P3 e do P4 (etapa C): por isso a cobranca e por pasta (NA_PASTA).
 * "trilho" e o trilho mais a casca (os arquivos da raiz da casa, sem descer:
 * e la que moram "Acesso restrito" e "Confirmando a conta e a filial"); a
 * coluna junta coluna/ e espelho/. Pasta sem lista em NA_PASTA e cobrada
 * junto com a principal.
 */
const PASTAS = {
  inicio: ["areas/inicio"],
  produtos: ["areas/produtos", "areas/trazer"],
  produto: ["areas/produto", "areas/custo"],
  sabores: ["areas/sabores"],
  complementos: ["areas/complementos"],
  categorias: ["areas/categorias"],
  producao: ["areas/producao"],
  canais: ["areas/canais"],
  coluna: ["coluna", "espelho"],
  trilho: ["trilho", "."],
  busca: ["indice"],
};

/*
 * O que mora numa pasta que nao e a principal do destino. Tirado da lista de
 * portas do P8 (plano 3) e do escopo dele: a pagina "Trazer cardapio" e o
 * bloco Custo e nota fiscal, com os dois niveis de permissao de estoque e de
 * configuracoes (R3, R5), o produto de outra filial (S1), a nota da copia
 * sem ficha e sem fiscal (D4.sem-ficha-fiscal) e as regras de antes que
 * moram nos campos Codigo, Custo e margem. Um sub-id mora com o seu item,
 * salvo quando aparece aqui.
 */
const NA_PASTA = {
  "areas/trazer": ["12.importar", "P1", "V7.importar"],
  "areas/custo": [
    "1.custo", "1.sku", "9.ficha", "9.codigos", "E3", "E4", "E6", "F3", "N1", "V7.ficha",
    "R3", "R5", "S1", "D4.sem-ficha-fiscal", "E1.sku.unico", "E1.custo.ficha-vence", "E1.margem",
  ],
};

/* O pacote dono de cada pasta (plano 1.3); o grupo de cobranca e do dono da
   sua primeira pasta. */
const PACOTE_DA_PASTA = {
  "areas/inicio": "P9",
  "areas/produtos": "P3",
  "areas/trazer": "P8",
  "areas/produto": "P4",
  "areas/custo": "P8",
  "areas/sabores": "P5",
  "areas/complementos": "P5",
  "areas/categorias": "P6",
  "areas/producao": "P6",
  "areas/canais": "P7",
  coluna: "P2",
  espelho: "P2",
  trilho: "P1",
  ".": "P0",
  indice: "P9",
};

/* As contagens que a conceito 8.2 escreve nos cabecalhos (K tem 8 e mais o
   Desfazer, que entra como K.desfazer; a linha R1-R7 vale 7). */
const POR_LETRA = { A: 14, B: 7, C: 10, D: 9, E: 6, F: 7, G: 10, H: 15, I: 9, J: 9, K: 8, L: 8 };
const M_A_T = 41;

/* Os ids que o plano cita nas portas de cada pacote: o gerador nao pode
   trocar o nome deles sem que o pacote saiba. */
const CITADOS_NO_PLANO = [
  "1.criar", "1.editar", "1.preco", "1.pausar", "1.ativo", "2.enviar", "2.trocar", "12.busca", "12.acoes",
  "1.nome", "1.descricao", "1.preco-antes", "1.categoria", "1.tipo", "1.etiquetas", "1.tempo", "1.praca", "1.duplicar",
  "7.posicao", "1.montar", "2.foto", "7.ordenar", "7.aviso", "11.preco", "11.publicar", "11.trazer", "11.99food",
  "11.vinculo", "11.divergencias", "1.custo", "1.sku", "9.ficha", "9.codigos", "12.importar", "12.faixa",
  "A1", "A14", "B1", "B7", "C2", "C10", "D2", "D6", "D9", "E1", "E2", "E3", "E4", "E6", "F1", "F2", "F3", "F7",
  "G1", "G2", "G3", "G9", "H1", "H14", "I1", "I9", "J1", "J9", "K1", "K4", "K5", "L1", "L8", "N1", "P1",
  "Q1", "Q5", "T1", "T3", "T8", "T9",
  "V7.preco-do-ifood", "V7.publicar", "V7.trazer", "V7.sem-confirmacao", "V7.ficha", "V7.importar", "N.busca-sabor",
];

/* Os sub-ids que a propria conceito 8.0 da de exemplo. */
const EXEMPLOS_DE_SUBID = ["E2.galeria.link", "H6.trava-tamanho", "B6.impacto"];

const contar = (lista, chave) => lista.reduce((acc, item) => ({ ...acc, [item[chave]]: (acc[item[chave]] ?? 0) + 1 }), {});
const semComentarios = (codigo) => codigo.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const deOnda = (item) => item.onda === "1" || item.onda === "1+C";
/* O item de primeiro nivel de um sub-id da tela de antes ("E2.galeria.link" -> "E2"). */
const paiDe = (id) => (/^[A-T]\d+\./.test(id) ? id.split(".")[0] : null);

function arquivosEm(pasta, { descer = true } = {}) {
  if (!existsSync(pasta)) return [];
  const saida = [];
  for (const nome of readdirSync(pasta)) {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) {
      if (descer) saida.push(...arquivosEm(caminho));
    } else if (/\.(tsx?|css)$/.test(nome) && caminho !== arquivo) saida.push(caminho);
  }
  return saida;
}

const arquivosDaPasta = (pasta) => (pasta === "." ? arquivosEm(casa, { descer: false }) : arquivosEm(join(casa, pasta)));

// ---- portas: o id no VALOR do atributo -------------------------------------------

/* O valor literal depois de `=`: "x", 'x', `x` ou {"x"} (sem expressao). */
const VALOR = "\\{?\\s*[\"'`]([^\"'`]*)[\"'`]";
const idsDe = (valores) => valores.flatMap((valor) => valor.split(/\s+/).filter(Boolean));
const valores = (codigo, padrao) => [...codigo.matchAll(new RegExp(padrao, "g"))].map((m) => m[1]);

/* Os ids das portas de 1a onda escritas no codigo (sem comentarios). */
function portasDe(codigo) {
  return idsDe([...valores(codigo, "data-inv\\s*=\\s*" + VALOR), ...valores(codigo, "[\"']data-inv[\"']\\s*:\\s*[\"'`]([^\"'`]*)[\"'`]")]);
}

/* Os ids dos atalhos para fora: data-inv-fora (que tambem aceita o id do
   atalho de casa-fora.ts) e o inv do LinkParaFora (so id do inventario). */
function atalhosDe(codigo) {
  return {
    fora: idsDe([
      ...valores(codigo, "data-inv-fora\\s*=\\s*" + VALOR),
      ...valores(codigo, "[\"']data-inv-fora[\"']\\s*:\\s*[\"'`]([^\"'`]*)[\"'`]"),
    ]),
    link: idsDe(valores(codigo, "<LinkParaFora\\b[^>]*?(?<![\\w-])inv\\s*=\\s*" + VALOR)),
  };
}

/*
 * A cobranca de um grupo de pastas: `null` quando algum arquivo dele ainda e
 * esboco (ou nao ha arquivo); senao, a lista do que falta. Recebe os arquivos
 * em texto, para os casos de prova passarem pela mesma regra.
 */
function cobranca(itens, arquivos) {
  if (!arquivos.length || arquivos.some(({ texto }) => texto.includes(MARCADOR_DE_ESBOCO))) return null;
  const codigos = arquivos.filter(({ caminho }) => /\.tsx?$/.test(caminho)).map(({ texto }) => semComentarios(texto));
  const portas = new Set(codigos.flatMap(portasDe));
  const atalhos = new Set(
    codigos.flatMap((codigo) => {
      const { fora, link } = atalhosDe(codigo);
      return [...fora, ...link];
    }),
  );
  const faltas = [];
  for (const item of itens) {
    if (deOnda(item) && !portas.has(item.id)) faltas.push(`${item.id} (data-inv)`);
    else if (item.onda === "fora" && !atalhos.has(item.id)) faltas.push(`${item.id} (data-inv-fora)`);
  }
  return faltas;
}

/* Os grupos de cobranca: por destino, o resto (a principal e as pastas sem
   lista) e cada pasta com lista propria em NA_PASTA. */
function gruposDeCobranca() {
  const grupos = [];
  for (const [destino, pastas] of Object.entries(PASTAS)) {
    const resto = pastas.filter((pasta) => !NA_PASTA[pasta]);
    grupos.push({ destino, pastas: resto, pacote: PACOTE_DA_PASTA[resto[0]] });
    for (const pasta of pastas.filter((candidata) => NA_PASTA[candidata])) grupos.push({ destino, pastas: [pasta], pacote: PACOTE_DA_PASTA[pasta] });
  }
  return grupos;
}

/* A pasta com lista onde o item mora (ele mesmo, ou o seu item de primeiro
   nivel), ou null: o item mora no resto do destino. */
function pastaComLista(item) {
  const candidatos = [item.id, paiDe(item.id)].filter(Boolean);
  for (const id of candidatos) {
    for (const [pasta, ids] of Object.entries(NA_PASTA)) {
      if (ids.includes(id) && (PASTAS[item.destino] ?? []).includes(pasta)) return pasta;
    }
  }
  return null;
}

function grupoDoItem(item, grupos) {
  if (!PASTAS[item.destino]) return null;
  const pasta = pastaComLista(item);
  return grupos.find((grupo) => grupo.destino === item.destino && (pasta ? grupo.pastas[0] === pasta : !NA_PASTA[grupo.pastas[0]])) ?? null;
}

const rotuloDo = (grupo) => `${grupo.destino} (${grupo.pastas.join(" + ")})`;
const textosDo = (grupo) => grupo.pastas.flatMap(arquivosDaPasta).map((caminho) => ({ caminho, texto: read(caminho) }));

// ---- os testes -----------------------------------------------------------------

test("o inventario e dado: so ASCII, sem CR, ids unicos e so os quatro campos", () => {
  const texto = read(arquivo);
  const fora = texto.split("\n").findIndex((linha) => /[^\x00-\x7F]/.test(linha));
  assert.equal(fora, -1, `inventario-cardapio.ts:${fora + 1} tem caractere fora do ASCII`);
  assert.ok(!texto.includes("\r"), "inventario-cardapio.ts com CR");
  assert.ok(inventario.length > 0, "inventario vazio");
  const vistos = new Set();
  const repetidos = [];
  for (const item of inventario) {
    if (vistos.has(item.id)) repetidos.push(item.id);
    vistos.add(item.id);
    assert.deepEqual(Object.keys(item).sort(), ["destino", "fonte", "id", "onda"], `${item.id}: o texto humano fica na conceito`);
    assert.ok(FONTES.includes(item.fonte), `${item.id}: fonte ${item.fonte}`);
    assert.ok(ONDAS.includes(item.onda), `${item.id}: onda ${item.onda}`);
    assert.ok(DESTINOS.includes(item.destino), `${item.id}: destino ${item.destino}`);
    assert.ok(/^[\x21-\x7E]+$/.test(item.id), `${item.id}: id com espaco ou fora do ASCII`);
    if (item.destino === "fora") assert.equal(item.onda, "fora", `${item.id}: destino fora pede onda fora`);
  }
  assert.deepEqual(repetidos, [], "ids repetidos");
});

test("as cinco fontes da conceito 8 estao la, com as contagens que a conceito escreve", () => {
  const formato = {
    inv: /^(?:[1-9]|1[0-2])\.[a-z0-9]+(?:-[a-z0-9]+)*$/,
    // o item de primeiro nivel (A1, K.desfazer) ou um sub-id dele (E2.galeria.link)
    antes: /^[A-T](?:\d+(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*|\.[a-z]+)$/,
    moldura: /^0\.[a-z]+(?:-[a-z]+)*$/,
    vizinha: /^V7\.[a-z0-9]+(?:-[a-z0-9]+)*$/,
    nova: /^N\.[a-z]+(?:-[a-z]+)*$/,
  };
  for (const fonte of FONTES) {
    const desta = inventario.filter((item) => item.fonte === fonte);
    assert.ok(desta.length > 0, `fonte ${fonte} sem item`);
    for (const item of desta) assert.match(item.id, formato[fonte], `${item.id}: id fora do formato da fonte ${fonte}`);
  }
  // As secoes 1 a 12 do INVENTARIO (a 10, Fiscal, divide a tabela com a 9).
  const secoes = new Set(inventario.filter((item) => item.fonte === "inv").map((item) => Number(item.id.split(".")[0])));
  assert.deepEqual([...secoes].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12]);
  // A tela de antes: as contagens dos cabecalhos da conceito 8.2 (so o primeiro nivel).
  const antes = inventario.filter((item) => item.fonte === "antes");
  for (const [letra, esperado] of Object.entries(POR_LETRA)) {
    const ids = antes.filter((item) => new RegExp("^" + letra + "\\d+$").test(item.id));
    assert.equal(ids.length, esperado, `tela de antes, grupo ${letra}`);
  }
  assert.equal(antes.filter((item) => /^[M-T]\d+$/.test(item.id)).length, M_A_T, "tela de antes, M a T");
  assert.ok(antes.some((item) => item.id === "K.desfazer"), "o Desfazer do grupo K");
  assert.ok(["R1", "R2", "R3", "R4", "R5", "R6", "R7"].every((id) => antes.some((item) => item.id === id)), "R1 a R7");
  // A moldura de antes tem a linha com dois ids (0.fronteira-identidade e 0.guarda).
  for (const id of ["0.rota", "0.fronteira-identidade", "0.guarda", "0.deep-link", "0.faixa"]) {
    assert.ok(inventario.some((item) => item.id === id), `moldura: ${id}`);
  }
  const ids = new Set(inventario.map((item) => item.id));
  const faltam = CITADOS_NO_PLANO.filter((id) => !ids.has(id));
  assert.deepEqual(faltam, [], "ids citados no plano que o inventario perdeu");
});

test("cada sub-id da tela de antes sai de um item de primeiro nivel e leva a onda dele", (t) => {
  const primeiro = new Map(inventario.filter((item) => item.fonte === "antes" && !paiDe(item.id)).map((item) => [item.id, item]));
  const subids = inventario.filter((item) => paiDe(item.id));
  const erros = [];
  for (const item of subids) {
    const pai = primeiro.get(paiDe(item.id));
    if (item.fonte !== "antes") erros.push(`${item.id}: sub-id fora da fonte "antes"`);
    else if (!pai) erros.push(`${item.id}: o item ${paiDe(item.id)} nao existe`);
    else if (item.onda !== pai.onda) erros.push(`${item.id}: onda ${item.onda}, e o item ${pai.id} e da onda ${pai.onda}`);
    if (item.destino === "fora") erros.push(`${item.id}: sub-id e regra que vira texto ou trava no Prato, nunca "fora"`);
  }
  assert.deepEqual(erros, []);
  const ids = new Set(inventario.map((item) => item.id));
  assert.deepEqual(EXEMPLOS_DE_SUBID.filter((id) => !ids.has(id)), [], "os sub-ids de exemplo da conceito 8.0");
  t.diagnostic(`sub-ids: ${subids.length}; por letra: ${JSON.stringify(contar(subids.map((item) => ({ letra: item.id[0] })), "letra"))}`);
});

test("a contagem por onda sai do arquivo", (t) => {
  const porOnda = contar(inventario, "onda");
  const porFonte = contar(inventario, "fonte");
  const porDestino = contar(inventario, "destino");
  assert.equal(Object.values(porOnda).reduce((soma, n) => soma + n, 0), inventario.length);
  for (const onda of ONDAS) assert.ok(porOnda[onda] > 0, `nenhum item na onda ${onda}`);
  for (const area of AREAS) assert.ok(porDestino[area] > 0, `nenhum item com destino ${area}`);
  // Sem destino de area, so o que nao vai ao Prato (C1, C6 e a faixa de antes).
  assert.ok(inventario.filter((item) => item.destino === "fora").every((item) => item.onda === "fora"));
  t.diagnostic(`itens: ${inventario.length} (${inventario.filter((item) => paiDe(item.id)).length} sub-ids)`);
  t.diagnostic(`por onda: ${JSON.stringify(porOnda)}`);
  t.diagnostic(`por fonte: ${JSON.stringify(porFonte)}`);
  t.diagnostic(`por destino: ${JSON.stringify(porDestino)}`);
});

test("cada destino aponta pastas que existem na casa, e cada pasta tem dono", () => {
  for (const [destino, pastas] of Object.entries(PASTAS)) {
    for (const pasta of pastas) {
      const caminho = pasta === "." ? casa : join(casa, pasta);
      assert.ok(existsSync(caminho) && statSync(caminho).isDirectory(), `${destino}: pasta ${pasta} nao existe`);
      assert.ok(arquivosEm(caminho, { descer: pasta !== "." }).length > 0, `${destino}: pasta ${pasta} vazia`);
      assert.ok(PACOTE_DA_PASTA[pasta], `${destino}: pasta ${pasta} sem pacote dono`);
    }
    assert.ok(!NA_PASTA[pastas[0]], `${destino}: a pasta principal nao tem lista propria`);
  }
  for (const destino of DESTINOS) assert.ok(destino === "fora" || PASTAS[destino], `${destino}: sem pastas no contrato`);
  // Cada id de NA_PASTA existe e o destino dele tem aquela pasta.
  const porId = new Map(inventario.map((item) => [item.id, item]));
  const erros = [];
  for (const [pasta, ids] of Object.entries(NA_PASTA)) {
    for (const id of ids) {
      const item = porId.get(id);
      if (!item) erros.push(`${pasta}: ${id} nao esta no inventario`);
      else if (!(PASTAS[item.destino] ?? []).includes(pasta)) erros.push(`${pasta}: ${id} tem destino ${item.destino}, que nao inclui a pasta`);
    }
  }
  assert.deepEqual(erros, []);
});

test("a cobranca le o id no valor do atributo, e nao solto no arquivo (casos de prova)", () => {
  const itens = [
    { id: "1.criar", onda: "1" },
    { id: "K1", onda: "1" },
    { id: "J5", onda: "1+C" },
    { id: "11.vinculo", onda: "fora" },
    { id: "1.excluir", onda: "2" },
  ];
  const ts = (texto) => ({ caminho: "X.tsx", texto });
  const css = (texto) => ({ caminho: "x.css", texto });
  // id solto numa tabela, um data-inv qualquer e um `inv:` de objeto nao cumprem nada
  assert.deepEqual(
    cobranca(itens, [ts('const PORTAS = ["1.criar", "K1", "J5"]; const t = { inv: "11.vinculo" };\nexport const X = () => <div data-inv="Z9" />;')]),
    ["1.criar (data-inv)", "K1 (data-inv)", "J5 (data-inv)", "11.vinculo (data-inv-fora)"],
  );
  // a expressao nao e porta: a porta e o id escrito no atributo
  assert.deepEqual(cobranca(itens, [ts('const t = { inv: "1.criar" };\nconst X = () => <b data-inv={t.inv} data-inv-fora={atalho.id} />;')]).length, 4);
  // porta no comentario nao vale
  assert.deepEqual(cobranca(itens, [ts('/* data-inv="1.criar K1 J5" */\n// data-inv-fora="11.vinculo"\nconst X = 1;')]).length, 4);
  // atalho nao cumpre item de 1a onda, porta nao cumpre item "fora"
  assert.deepEqual(cobranca(itens, [ts('<a data-inv-fora="1.criar K1 J5" /><b data-inv="11.vinculo" />')]).length, 4);
  // o valor no atributo cumpre, inclusive a lista e o {"..."}
  assert.deepEqual(
    cobranca(itens, [ts('<button data-inv="1.criar K1">x</button>'), ts('<i data-inv={"J5"} />\n<LinkParaFora id="vinculoIfood" rotulo={r} inv="11.vinculo" />')]),
    [],
  );
  // a chave "data-inv" no objeto de uma lista que uma peca desenha tambem cumpre
  assert.deepEqual(cobranca(itens, [ts('const itens = [{ id: "a", "data-inv": "1.criar K1" }, { id: "b", "data-inv": "J5" }];\n<a data-inv-fora="11.vinculo" />')]), []);
  // a folha nao conta porta, so marca o esboco
  assert.deepEqual(cobranca(itens, [css('.x::after { content: "data-inv=1.criar" }'), ts('<a data-inv="1.criar K1 J5" data-inv-fora="11.vinculo" />')]), []);
  // um arquivo em esboco deixa o grupo inteiro sem cobranca; sem arquivo, tambem
  assert.equal(cobranca(itens, [ts("const x = 1;"), css(`/* ${MARCADOR_DE_ESBOCO} */`)]), null);
  assert.equal(cobranca(itens, []), null);
  // o atalho para fora: o valor de data-inv-fora e a chave "data-inv-fora" tambem cumprem
  assert.deepEqual(cobranca([{ id: "11.vinculo", onda: "fora" }], [ts('const l = [{ "data-inv-fora": "11.vinculo" }];')]), []);
});

test("a pasta de cada item: a principal do destino, ou a que NA_PASTA diz (casos de prova)", () => {
  const grupos = gruposDeCobranca();
  const pastaDe = (item) => grupoDoItem(item, grupos)?.pastas.join(" + ") ?? null;
  assert.equal(pastaDe({ id: "1.criar", destino: "produtos", onda: "1" }), "areas/produtos");
  assert.equal(pastaDe({ id: "12.importar", destino: "produtos", onda: "1" }), "areas/trazer");
  assert.equal(pastaDe({ id: "1.nome", destino: "produto", onda: "1" }), "areas/produto");
  assert.equal(pastaDe({ id: "9.ficha", destino: "produto", onda: "1" }), "areas/custo");
  // o sub-id mora com o seu item, salvo quando a lista diz outra pasta
  assert.equal(pastaDe({ id: "E3.conflito", destino: "produto", onda: "1" }), "areas/custo");
  assert.equal(pastaDe({ id: "E1.nome.minimo", destino: "produto", onda: "1" }), "areas/produto");
  assert.equal(pastaDe({ id: "E1.margem", destino: "produto", onda: "1" }), "areas/custo");
  // a lista so vale para o destino que tem a pasta
  assert.equal(pastaDe({ id: "E1.meio-a-meio", destino: "complementos", onda: "1" }), "areas/complementos");
  assert.equal(pastaDe({ id: "0.layout", destino: "trilho", onda: "1" }), "trilho + .");
  assert.equal(pastaDe({ id: "C1", destino: "fora", onda: "fora" }), null);
  // P3 (etapa C) e cobrado sem esperar o trazer do P8 (etapa D)
  const doP3 = grupos.find((grupo) => grupo.pastas[0] === "areas/produtos");
  const doP8 = grupos.find((grupo) => grupo.pastas[0] === "areas/trazer");
  assert.ok(doP3 && doP8 && doP3 !== doP8 && doP3.pacote === "P3" && doP8.pacote === "P8");
});

test("pasta fora do esboco tem porta para cada item de 1a onda e atalho para cada item fora", (t) => {
  const grupos = gruposDeCobranca();
  const cobrados = [];
  const emEsboco = [];
  const faltas = [];
  for (const grupo of grupos) {
    const itens = inventario.filter((item) => grupoDoItem(item, grupos) === grupo);
    const resultado = cobranca(itens, textosDo(grupo));
    if (resultado === null) {
      emEsboco.push(rotuloDo(grupo));
      continue;
    }
    cobrados.push(rotuloDo(grupo));
    for (const falta of resultado) faltas.push(`${rotuloDo(grupo)}: ${falta}`);
  }
  t.diagnostic(`cobrados: ${cobrados.join(", ") || "nenhum"}`);
  t.diagnostic(`em esboco: ${emEsboco.join(", ") || "nenhum"}`);
  assert.deepEqual(faltas, [], "itens sem porta na pasta");
});

test("toda porta escrita no codigo aponta um item do inventario", () => {
  const ids = new Set(inventario.map((item) => item.id));
  /* data-inv-fora tambem aceita o id do atalho de casa-fora.ts (o LinkParaFora
     sem `inv` escreve o id do atalho). */
  const fora = join(casa, "casa-fora.ts");
  const tipo = existsSync(fora) ? /export type AtalhoId\s*=([^;]+);/.exec(read(fora)) : null;
  const atalhos = new Set(tipo ? [...tipo[1].matchAll(/"([\w-]+)"/g)].map((m) => m[1]) : []);
  const erros = [];
  for (const caminho of arquivosEm(feature).filter((nome) => /\.tsx?$/.test(nome))) {
    const codigo = semComentarios(read(caminho));
    for (const id of portasDe(codigo)) if (!ids.has(id)) erros.push(`${onde(caminho)}: porta ${id}`);
    const { fora: escritos, link } = atalhosDe(codigo);
    for (const id of escritos) if (!ids.has(id) && !atalhos.has(id)) erros.push(`${onde(caminho)}: atalho ${id}`);
    for (const id of link) if (!ids.has(id)) erros.push(`${onde(caminho)}: inv do LinkParaFora ${id}`);
  }
  assert.deepEqual(erros, [], "portas que nao apontam item do inventario");
});

test("as portas de cada pacote saem do inventario (pasta -> pacote)", (t) => {
  const grupos = gruposDeCobranca();
  const semPacote = [];
  const porPacote = new Map();
  for (const item of inventario) {
    if (item.destino === "fora" || item.onda === "2") continue;
    const grupo = grupoDoItem(item, grupos);
    if (!grupo?.pacote) {
      semPacote.push(item.id);
      continue;
    }
    if (!porPacote.has(grupo.pacote)) porPacote.set(grupo.pacote, []);
    porPacote.get(grupo.pacote).push({ item, grupo });
  }
  assert.deepEqual(semPacote, [], "item de 1a onda ou fora sem pacote dono");
  // O que ja esta escrito (o P0 deixou portas na raiz da casa, que entra no grupo do trilho).
  const escritas = new Map(
    grupos.map((grupo) => {
      const codigos = textosDo(grupo)
        .filter(({ caminho }) => /\.tsx?$/.test(caminho))
        .map(({ texto }) => semComentarios(texto));
      const ja = new Set(codigos.flatMap((codigo) => [...portasDe(codigo), ...atalhosDe(codigo).fora, ...atalhosDe(codigo).link]));
      return [grupo, ja];
    }),
  );
  const ordem = [...porPacote.keys()].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  for (const pacote of ordem) {
    const lista = porPacote.get(pacote);
    const portas = lista.filter(({ item }) => deOnda(item));
    const atalhos = lista.filter(({ item }) => item.onda === "fora");
    const pastas = [...new Set(lista.map(({ grupo }) => rotuloDo(grupo)))].join(", ");
    const escritasDoPacote = lista.filter(({ item, grupo }) => escritas.get(grupo).has(item.id)).map(({ item }) => item.id);
    t.diagnostic(`${pacote} [${pastas}] data-inv (${portas.length}): ${portas.map(({ item }) => item.id).join(" ")}`);
    if (atalhos.length) t.diagnostic(`${pacote} data-inv-fora (${atalhos.length}): ${atalhos.map(({ item }) => item.id).join(" ")}`);
    if (escritasDoPacote.length) t.diagnostic(`${pacote} ja escritas (${escritasDoPacote.length}): ${escritasDoPacote.join(" ")}`);
  }
  assert.ok(ordem.length > 0);
});

test("no dia da troca nada sobra em esboco e toda pasta e cobrada", (t) => {
  const tela = semComentarios(read(join(feature, "CardapioScreen.tsx")));
  const montaACasa = /<CardapioCasa\b/.test(tela) || /["']\.\/casa\/CardapioCasa["']/.test(tela);
  const esbocos = arquivosEm(casa)
    .filter((caminho) => read(caminho).includes(MARCADOR_DE_ESBOCO))
    .map(onde);
  if (!montaACasa) {
    t.diagnostic(`a tela de verdade ainda nao monta a casa (${esbocos.length} arquivos da casa em esboco)`);
    return;
  }
  assert.deepEqual(esbocos, [], "a casa entrou na tela de verdade com esboco");
  const semCobranca = gruposDeCobranca()
    .filter((grupo) => cobranca([], textosDo(grupo)) === null)
    .map(rotuloDo);
  assert.deepEqual(semCobranca, [], "pasta sem cobranca no dia da troca");
});
