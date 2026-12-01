import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { brotliDecompressSync } from "node:zlib";
import { loadComponent, mount } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A COLUNA DE QUEM RECEBE (pacote P2; conceito 3.4 e 4.9; plano 2.5).
 *
 * O centro e a tabela de alcance da conceito 4.9: cada uma das 11 linhas, nas
 * duas colunas (conexao que publica e conexao que so recebe pedidos), montada
 * pela funcao pura `alcanceDa` e lida no catalogo pt-BR de verdade (i18next).
 * O oraculo e a tabela da 4.9 COM as decisoes registradas sobre ela, e nao a
 * tabela letra por letra:
 *   - decisao 4 do diretor (regra do dono: a linha inteira em no maximo 2
 *     linhas): as frases dos canais na forma curta ("iFood: ..."), e "Peca
 *     tambem" so sem a frase do iFood;
 *   - correcao B2: o envio ao iFood leva a condicao da conceito ("iFood, onde
 *     ja esta: pausa enviada"), porque o painel nao sabe se o produto ja esta
 *     no iFood; a frase comeca pelo nome curto ("Pizza Tradicional Grande");
 *     "(loja e balcao)" sai quando a frase nomeia as lojas; as frases longas
 *     (tirar, de volta, nome, foto, meio a meio) foram encurtadas para caber;
 *     sem saber o preco do iFood, a frase nao fala de envio.
 * Os textos esperados estao escritos aqui a mao (com os acentos por codigo:
 * arquivo de teste so leva ASCII) e nao lidos do catalogo: se a frase do
 * catalogo andar sozinha, o teste cai.
 * A regra das 2 linhas e MEDIDA: cada frase do catalogo e quebrada como o
 * navegador quebra, com a largura de cada letra lida da Hanken Grotesk que o
 * painel carrega (o woff2 do @fontsource-variable), na letra da regua unica
 * (meta 12/600; o atalho 14/700) e nas caixas da coluna (346 a 1920, 328 no
 * celular de 360 e 314 a 1366). E a tela escreve a mesma linha:
 * a linha aberta e a faixa recolhida sao montadas (jsdom) e o `aria-live`
 * delas e comparado com a frase esperada.
 * Depois, o resto da coluna em conta pura: as marcas da faixa e as que
 * acendem, o canal da ficha, a medida do celular (inteiro a 1920 x 1000,
 * recorte a 1366 x 768), a tela do celular e o "voltar", os colchetes, a
 * previa de preco e a de ordem (com o selo "Previa - ainda nao salvo" que
 * ela acende na linha), o cartao do balcao, a comanda e a ficha do canal,
 * com as regras unicas que moram nela (a 99Food que recebe e os produtos da
 * lente, que Canais e Produtos leem).
 * So texto, numero e booleano nos asserts (nunca elemento do DOM).
 */
registerTsxHooks();

const { alcanceDa, canaisQueRecebem, conexoesQuePublicam, faixasDosSabores, mudancaDesfeita, nomeCurto, nomeCurtoDaLista, notaDoLugar, textoDoAlcance, PONTOS_APAGADOS } =
  await import("../features/cardapio/casa/coluna/alcance.ts");
const coluna = await import("../features/cardapio/casa/coluna/objeto-da-coluna.ts");
const { dadoComPrevia } = await import("../features/cardapio/casa/coluna/previa-de-preco.ts");
const { montarVitrine } = await import("../features/cardapio/casa/espelho/espelho-vitrine.ts");
const { cartaoDoBalcao, nomeDoBalcao } = await import("../features/cardapio/casa/coluna/balcao.ts");
const { blocosDaFicha, limiteDaLente, nomeNoCanal, precoNoCanal, produtosDaLente, recebeNa99Food, regrasDaFicha, NOME_MAX_99FOOD } = await import(
  "../features/cardapio/casa/coluna/ficha.ts"
);
const { MAIN_STORE_ID } = await import("./brand-lens.tsx");

/* O catalogo pt-BR de verdade (o mesmo que a tela carrega com o Cardapio). */
const { default: i18next } = await import("i18next");
const { default: ptCardapio } = await import("../i18n/locales/parts/pt-BR.cardapio.ts");
const { default: enCardapio } = await import("../i18n/locales/parts/en-US.cardapio.ts");
const i18n = i18next.createInstance();
await i18n.init({
  lng: "pt-BR",
  fallbackLng: false,
  resources: { "pt-BR": { translation: ptCardapio }, "en-US": { translation: enCardapio } },
  interpolation: { escapeValue: false },
  returnNull: false,
});
/* `exists` com os parametros: a chave de plural so existe com a contagem. */
const t = (chave, params) => {
  assert.ok(i18n.exists(chave, params), `chave sem texto no catalogo: ${chave}`);
  return i18n.t(chave, params);
};

/* Os acentos da conceito, por codigo (este arquivo so leva ASCII). */
const LETRA = {
  "a~": 0xe3,
  "o~": 0xf5,
  "a'": 0xe1,
  "e'": 0xe9,
  "i'": 0xed,
  "o'": 0xf3,
  "u'": 0xfa,
  "a^": 0xe2,
  "e^": 0xea,
  "o^": 0xf4,
  "c,": 0xe7,
  "a`": 0xe0,
  "A'": 0xc1,
  ".": 0xb7,
  "1/2": 0xbd,
  x: 0xd7,
  up: 0x2197,
  ">": 0x203a,
};
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });

const dinheiro = (centavos) => `R$ ${(centavos / 100).toFixed(2).replace(".", ",")}`;

/**
 * A linha de alcance como a tela escreve (`textoDoAlcance`, a conta da tela):
 * as frases e, no fim, o ponto e o "Ver se chegou" (so na coluna larga e na
 * folha de 416; `comAtalho` falso e a coluna de 340, o celular e a faixa recolhida).
 */
function frase(alcance, comAtalho = true) {
  assert.ok(alcance, "sem alcance");
  return textoDoAlcance(alcance, t, comAtalho);
}

/* ---------- o cardapio de prova (os nomes da conceito 4.9) ---------- */

/* O nome de verdade da pizza da Caserita: a frase escreve o nome curto. */
const PIZZA_REAL = pt("Pizza Tradicional Grande (8 peda[c,]os) - 1 ou 2 sabores");
const produto = (id, name, extra = {}) => ({ id, name, isActive: true, category: null, categoryId: null, modifierGroups: [], ...extra });
const bordas = {
  id: "g-bordas",
  name: "Bordas",
  builderRole: "STANDARD",
  modifiers: [{ id: "o-catupiry", name: "Catupiry", priceCents: 900, isActive: true }],
};
const grande = {
  id: "g-grande",
  name: "Sabores Grande",
  builderRole: "HALVES",
  modifiers: [
    { id: "o-mussarela", name: "Mussarela", priceCents: 5890, isActive: true },
    { id: "o-marguerita", name: "Marguerita", priceCents: 6090, isActive: true },
    { id: "o-calabresa", name: "Calabresa", priceCents: 6290, isActive: true },
    { id: "o-portuguesa", name: "Portuguesa", priceCents: 6590, isActive: true },
    { id: "o-frango", name: "Frango", priceCents: 6890, isActive: true },
    { id: "o-camarao", name: "Camarao", priceCents: 8490, isActive: true },
  ],
};
const vinculo = (grupo) => ({ id: `l-${grupo.id}`, modifierGroupId: grupo.id, modifierGroup: { id: grupo.id }, sortOrder: 0 });
const comBordas = Array.from({ length: 14 }, (_, indice) => produto(`p-borda-${indice}`, `Pizza ${indice}`, { modifierGroups: [vinculo(bordas)] }));
const PRODUTOS = [
  produto("kuat", "Kuat 2 litros"),
  produto("burger", "Burger Artesanal"),
  produto("pizza", PIZZA_REAL, { modifierGroups: [vinculo(grande)] }),
  produto("agua", pt("[A']gua sem G[a']s")),
  produto("calzone", "Calzone"),
  ...comBordas,
];
const GRUPOS = new Map([
  [bordas.id, bordas],
  [grande.id, grande],
]);

const IFOOD_PUBLICA = { publicId: "ifood-caserita", provedor: "ifood", papel: "publica", loja: null };
const IFOOD_SO_PEDIDOS = { publicId: "ifood-caserita", provedor: "ifood", papel: "so-pedidos", loja: null };
const NOVENTA = { publicId: "99-caserita", provedor: "99food", papel: "so-pedidos", loja: null };

function ctx(extra = {}) {
  return {
    conexoes: [IFOOD_PUBLICA],
    produtos: PRODUTOS,
    lojasDoProduto: () => [],
    /* null: o iFood usa o preco da loja (a consulta voltou e o produto nao tem preco proprio). */
    precosDoCanal: () => null,
    dinheiro,
    juntarLojas: (lojas) => lojas.map((loja) => t("cardapio.casa.coluna.alcance.naLoja", { loja })).join(" e "),
    juntar: (itens) => itens.join(" e "),
    grupos: GRUPOS,
    nomeDaLista: () => "Grande",
    pracas: new Map([["coz", "Cozinha"]]),
    pecaTambem: new Set(),
    ...extra,
  };
}

let proximoId = 1;
const mudanca = (kind, productId, productName, before, after, extra = {}) => ({
  id: proximoId++,
  at: 0,
  kind,
  productId,
  productName,
  before,
  after,
  status: "open",
  ...extra,
});
const daOpcao = (item, label = { key: "cardapio.history.option", params: {} }) =>
  mudanca("catalog", "", "", {}, {}, { catalog: { label, items: [item], undoable: true } });
const doLote = (action, ids, after = {}) =>
  mudanca("bulk", "", "", {}, {}, {
    bulk: {
      action,
      items: ids.map((id) => ({ productId: id, productName: PRODUTOS.find((item) => item.id === id).name, before: {}, after })),
    },
  });

const PUBLICA = ctx({ conexoes: [IFOOD_PUBLICA] });
const SO_PEDIDOS = ctx({ conexoes: [IFOOD_SO_PEDIDOS] });

/* ---------- a tabela de alcance da conceito 4.9, linha por linha ---------- */

test("alcance 1: pausa ou volta, com a conexao que publica e com a que so recebe pedidos", () => {
  const pausa = mudanca("availability", "kuat", "Kuat 2 litros", { isAvailable: true }, { isAvailable: false });
  const publica = alcanceDa(pausa, PUBLICA);
  assert.equal(
    frase(publica),
    pt("Kuat 2 litros: pausou na loja e no balc[a~]o. iFood, onde j[a'] est[a']: pausa enviada [.] Ver se chegou [>]"),
  );
  assert.equal(publica.link, "ver-se-chegou");
  assert.equal(publica.conexao, "ifood-caserita");
  assert.deepEqual({ ...publica.pontos }, { loja: "cheio", balcao: "cheio", cozinha: "apagado", ifood: "vazado", "99food": "apagado" });
  /* Na coluna de 340, no celular e na faixa recolhida: a mesma frase, sem o atalho. */
  assert.equal(frase(publica, false), pt("Kuat 2 litros: pausou na loja e no balc[a~]o. iFood, onde j[a'] est[a']: pausa enviada"));
  const soPedidos = alcanceDa(pausa, SO_PEDIDOS);
  assert.equal(frase(soPedidos), pt("Kuat 2 litros: pausou na loja e no balc[a~]o. iFood: pause pelo app do iFood."));
  assert.equal(soPedidos.link, null);
  assert.equal(soPedidos.pontos.ifood, "apagado");
  const volta = mudanca("availability", "kuat", "Kuat 2 litros", { isAvailable: false }, { isAvailable: true });
  assert.equal(
    frase(alcanceDa(volta, PUBLICA)),
    pt("Kuat 2 litros: voltou na loja e no balc[a~]o. iFood, onde j[a'] est[a']: volta enviada [.] Ver se chegou [>]"),
  );
  assert.equal(frase(alcanceDa(volta, SO_PEDIDOS)), pt("Kuat 2 litros: voltou na loja e no balc[a~]o. iFood: volte a vender pelo app do iFood."));
});

test("alcance 2: preco sem preco proprio no iFood", () => {
  const preco = mudanca("price", "burger", "Burger Artesanal", { priceCents: 3490 }, { priceCents: 3690 });
  const publica = alcanceDa(preco, PUBLICA);
  assert.equal(
    frase(publica),
    pt("Burger Artesanal: R$ 36,90 na loja e no balc[a~]o. iFood, onde j[a'] est[a']: pre[c,]o enviado [.] Ver se chegou [>]"),
  );
  assert.equal(publica.pontos.ifood, "vazado");
  const soPedidos = alcanceDa(preco, SO_PEDIDOS);
  assert.equal(frase(soPedidos), pt("Burger Artesanal: R$ 36,90 na loja e no balc[a~]o. iFood: o pre[c,]o muda pelo app do iFood."));
  assert.equal(soPedidos.pontos.ifood, "apagado");
});

test("alcance 3: preco com preco proprio no iFood (igual nas duas colunas)", () => {
  const preco = mudanca("price", "burger", "Burger Artesanal", { priceCents: 3490 }, { priceCents: 3690 });
  const esperado = pt("Burger Artesanal: R$ 36,90 na loja e no balc[a~]o. iFood: continua R$ 39,90, o pre[c,]o de l[a'].");
  for (const conexoes of [[IFOOD_PUBLICA], [IFOOD_SO_PEDIDOS]]) {
    const alcance = alcanceDa(preco, ctx({ conexoes, precosDoCanal: (id) => (id === "burger" ? 3990 : null) }));
    assert.equal(frase(alcance), esperado);
    assert.equal(alcance.link, null, "o preco proprio nao foi enviado: sem 'Ver se chegou'");
    assert.equal(alcance.pontos.ifood, "apagado");
  }
});

/*
 * Enquanto a consulta de precos do canal nao volta (ou falha, ou o cargo tem
 * settings.manage sem settings.view e ela nunca liga), nao se sabe se o iFood
 * tem preco proprio: o servidor so manda o preco a quem nao tem. A frase nao
 * afirma o envio, nao leva o link e o ponto do iFood fica apagado.
 */
test("alcance 3b: preco sem saber o do iFood (lendo, falhou ou sem permissao)", () => {
  const preco = mudanca("price", "burger", "Burger Artesanal", { priceCents: 3490 }, { priceCents: 3690 });
  const naoSei = alcanceDa(preco, ctx({ conexoes: [IFOOD_PUBLICA], precosDoCanal: () => undefined }));
  assert.equal(frase(naoSei), pt("Burger Artesanal: R$ 36,90 na loja e no balc[a~]o."));
  assert.equal(naoSei.link, null);
  assert.equal(naoSei.pontos.ifood, "apagado");
  assert.doesNotMatch(frase(naoSei), /enviad/);
  /* So pedidos: o preco muda pelo app do iFood, saiba-se ou nao o de la. */
  assert.equal(
    frase(alcanceDa(preco, ctx({ conexoes: [IFOOD_SO_PEDIDOS], precosDoCanal: () => undefined }))),
    pt("Burger Artesanal: R$ 36,90 na loja e no balc[a~]o. iFood: o pre[c,]o muda pelo app do iFood."),
  );
});

test("alcance 4: nome (vai a comanda), pelo nome curto", () => {
  const nome = mudanca("field", "pizza", PIZZA_REAL, { name: "Pizza Grande" }, { name: PIZZA_REAL });
  const publica = alcanceDa(nome, PUBLICA);
  assert.equal(
    frase(publica),
    pt("Pizza Tradicional Grande: nome novo na loja, no balc[a~]o e na comanda. iFood: quando voc[e^] publicar."),
  );
  assert.equal(publica.pontos.cozinha, "cheio");
  assert.equal(publica.pontos.ifood, "vazado");
  assert.equal(
    frase(alcanceDa(nome, SO_PEDIDOS)),
    pt("Pizza Tradicional Grande: nome novo na loja, no balc[a~]o e na comanda. iFood: s[o'] pelo app do iFood."),
  );
});

test("alcance 5: descricao (sem a ultima frase quando a conexao so recebe pedidos)", () => {
  const descricao = mudanca("description", "agua", pt("[A']gua sem G[a']s"), { description: "" }, { description: "Mineral" });
  assert.equal(frase(alcanceDa(descricao, PUBLICA)), pt("[A']gua sem G[a']s: descri[c,][a~]o nova na loja. iFood: quando voc[e^] publicar."));
  const soPedidos = alcanceDa(descricao, SO_PEDIDOS);
  assert.equal(frase(soPedidos), pt("[A']gua sem G[a']s: descri[c,][a~]o nova na loja."));
  assert.equal(soPedidos.pontos.balcao, "apagado", "a descricao nao aparece no balcao");
});

test("alcance 6: foto (a 99Food nao leva: ponto tracejado)", () => {
  const foto = mudanca("image", "calzone", "Calzone", { imageUrl: null }, { imageUrl: "https://x/f.webp" });
  /* Com a frase da 99Food depois, a do iFood vem na forma curta: a linha cabe em 2 linhas. */
  const esperado = pt("Calzone: foto nova na loja e no balc[a~]o. iFood: ao publicar. 99Food: n[a~]o leva.");
  for (const ifood of [IFOOD_PUBLICA, IFOOD_SO_PEDIDOS]) {
    const alcance = alcanceDa(foto, ctx({ conexoes: [ifood, NOVENTA] }));
    assert.equal(frase(alcance), esperado);
    assert.equal(alcance.pontos["99food"], "tracejado");
  }
  assert.equal(alcanceDa(foto, ctx({ conexoes: [IFOOD_PUBLICA, NOVENTA] })).pontos.ifood, "vazado");
  assert.equal(frase(alcanceDa(foto, PUBLICA)), pt("Calzone: foto nova na loja e no balc[a~]o. iFood: quando voc[e^] publicar."));
});

test("alcance 7: produto em duas lojas (o comeco nomeia as duas, sem o atalho)", () => {
  const preco = mudanca("price", "pizza", PIZZA_REAL, { priceCents: 6090 }, { priceCents: 6290 });
  const duas = { lojasDoProduto: () => ["Caserita", pt("Dom Vit[o']rio")] };
  const emDuas = alcanceDa(preco, ctx({ ...duas, conexoes: [IFOOD_PUBLICA] }));
  assert.equal(frase(emDuas), pt("Pizza Tradicional Grande: R$ 62,90 na Caserita e na Dom Vit[o']rio. iFood, onde j[a'] est[a']: pre[c,]o enviado"));
  assert.equal(emDuas.link, null, "com as lojas nomeadas a linha nao tem lugar para o atalho");
  assert.equal(emDuas.pontos.ifood, "vazado", "o envio continua dito: o ponto do iFood fica vazado");
  assert.equal(
    frase(alcanceDa(preco, ctx({ ...duas, conexoes: [IFOOD_SO_PEDIDOS] }))),
    pt("Pizza Tradicional Grande: R$ 62,90 na Caserita e na Dom Vit[o']rio. iFood: o pre[c,]o muda pelo app do iFood."),
  );
  /* Uma loja so: a frase curta de sempre. */
  assert.equal(
    frase(alcanceDa(preco, ctx({ lojasDoProduto: () => ["Caserita"] }))),
    pt("Pizza Tradicional Grande: R$ 62,90 na loja e no balc[a~]o. iFood, onde j[a'] est[a']: pre[c,]o enviado [.] Ver se chegou [>]"),
  );
  const pausa = mudanca("availability", "pizza", PIZZA_REAL, { isAvailable: true }, { isAvailable: false });
  assert.equal(
    frase(alcanceDa(pausa, ctx(duas))),
    pt("Pizza Tradicional Grande: pausou na Caserita e na Dom Vit[o']rio. iFood, onde j[a'] est[a']: pausa enviada"),
  );
  /* O nome novo nas lojas nomeadas nao repete a comanda (o ponto da Cozinha diz). */
  const nome = mudanca("field", "pizza", PIZZA_REAL, { name: "Pizza Grande" }, { name: PIZZA_REAL });
  const nomeEmDuas = alcanceDa(nome, ctx({ ...duas, conexoes: [IFOOD_PUBLICA] }));
  assert.equal(frase(nomeEmDuas), pt("Pizza Tradicional Grande: nome novo na Caserita e na Dom Vit[o']rio. iFood: quando voc[e^] publicar."));
  assert.equal(nomeEmDuas.pontos.cozinha, "cheio");
});

test("alcance 8: tirar do cardapio (igual nas duas colunas)", () => {
  const tirar = mudanca("active", "calzone", "Calzone", { isActive: true, isAvailable: true }, { isActive: false, isAvailable: false });
  const esperado = pt("Calzone saiu do card[a']pio (loja, balc[a~]o e gar[c,]om). P[o^]r de volta em Fora do card[a']pio.");
  for (const contexto of [PUBLICA, SO_PEDIDOS]) {
    const alcance = alcanceDa(tirar, contexto);
    assert.equal(frase(alcance), esperado);
    assert.equal(alcance.link, null);
  }
});

test("alcance 9: opcao (preco ou pausa) nos produtos que usam o grupo", () => {
  const pausa = daOpcao({ entity: "modifier", id: "o-catupiry", groupId: "g-bordas", name: "Catupiry", before: { isActive: true }, after: { isActive: false } });
  const publica = alcanceDa(pausa, PUBLICA);
  assert.equal(
    frase(publica),
    pt("Catupiry: pausou nos 14 produtos que usam Bordas. iFood, onde j[a'] est[a']: pausa enviada [.] Ver se chegou [>]"),
  );
  assert.equal(publica.pontos.ifood, "vazado");
  assert.equal(frase(alcanceDa(pausa, SO_PEDIDOS)), "Catupiry: pausou nos 14 produtos que usam Bordas. iFood: pelo app do iFood.");
  const preco = daOpcao({ entity: "modifier", id: "o-catupiry", groupId: "g-bordas", name: "Catupiry", before: { priceCents: 900 }, after: { priceCents: 1000 } });
  assert.equal(
    frase(alcanceDa(preco, PUBLICA)),
    pt("Catupiry: R$ 10,00 nos 14 produtos que usam Bordas. iFood, onde j[a'] est[a']: pre[c,]o enviado [.] Ver se chegou [>]"),
  );
  assert.equal(frase(alcanceDa(preco, SO_PEDIDOS)), "Catupiry: R$ 10,00 nos 14 produtos que usam Bordas. iFood: pelo app do iFood.");
});

test("alcance 10: sabor que muda de faixa da loja (igual nas duas colunas)", () => {
  const sabor = daOpcao({
    entity: "modifier",
    id: "o-calabresa",
    groupId: "g-grande",
    name: "Calabresa",
    before: { priceCents: 6290 },
    after: { priceCents: 7290 },
  });
  const esperado = pt("Calabresa: R$ 72,90 na Grande. Agora [e'] 'Especial' na loja.");
  for (const contexto of [PUBLICA, SO_PEDIDOS]) {
    const alcance = alcanceDa(sabor, contexto);
    assert.equal(alcance.tipo, "sabor");
    assert.equal(frase(alcance), esperado);
  }
  /* Na mesma faixa, e a frase da opcao de sempre (o sabor nao vira noticia). */
  const mesmaFaixa = daOpcao({ entity: "modifier", id: "o-calabresa", groupId: "g-grande", name: "Calabresa", before: { priceCents: 6290 }, after: { priceCents: 6390 } });
  assert.equal(alcanceDa(mesmaFaixa, PUBLICA).tipo, "opcaoPreco");
});

/*
 * DECISAO DO DIRETOR (29/11, regra do dono: mensagem de no maximo 2 linhas):
 * com a frase do iFood (publica ou so pedidos), "Peca tambem" sai da linha,
 * que passaria de 2 linhas na coluna (a medida da letra, abaixo, prova). Sem
 * conexao do iFood, quando cabe, ele fica.
 */
test("alcance 11: a pausa que tira de 'Peca tambem' so fala dele quando nao vem a frase do iFood", () => {
  const pausa = mudanca("availability", "kuat", "Kuat 2 litros", { isAvailable: true }, { isAvailable: false });
  const pecaTambem = pt("Sai de 'Pe[c,]a tamb[e']m' enquanto estiver pausado.");
  const semIfood = frase(alcanceDa(pausa, ctx({ conexoes: [], pecaTambem: new Set(["kuat"]) })));
  assert.equal(semIfood, pt("Kuat 2 litros: pausou na loja e no balc[a~]o. Sai de 'Pe[c,]a tamb[e']m' enquanto estiver pausado."));
  for (const conexoes of [[IFOOD_PUBLICA], [IFOOD_SO_PEDIDOS]]) {
    const texto = frase(alcanceDa(pausa, ctx({ conexoes, pecaTambem: new Set(["kuat"]) })));
    assert.ok(texto.startsWith(pt("Kuat 2 litros: pausou na loja e no balc[a~]o. iFood")), texto);
    assert.ok(!texto.includes(pecaTambem), "com a frase do iFood, 'Peca tambem' sai: " + texto);
  }
  assert.ok(!frase(alcanceDa(pausa, ctx({ conexoes: [] }))).includes(pecaTambem), "fora de 'Peca tambem', a frase nao fala dele");
});

test("alcance: 'enviado' nunca vira 'confirmado', o envio leva a condicao, e toda frase comeca pelo nome curto", () => {
  const casos = [
    mudanca("availability", "kuat", "Kuat 2 litros", { isAvailable: true }, { isAvailable: false }),
    mudanca("price", "burger", "Burger Artesanal", { priceCents: 3490 }, { priceCents: 3690 }),
    mudanca("field", "pizza", PIZZA_REAL, { name: "x" }, { name: PIZZA_REAL }),
    mudanca("image", "calzone", "Calzone", { imageUrl: null }, { imageUrl: "https://x/f.webp" }),
    mudanca("field", "kuat", "Kuat 2 litros", { preparationTimeMinutes: 10 }, { preparationTimeMinutes: 20 }),
    mudanca("field", "kuat", "Kuat 2 litros", { costCents: 100 }, { costCents: 200 }),
  ];
  const condicao = pt("onde j[a'] est");
  for (const contexto of [PUBLICA, SO_PEDIDOS, ctx({ conexoes: [] })]) {
    for (const caso of casos) {
      const texto = frase(alcanceDa(caso, contexto));
      assert.ok(texto.startsWith(`${nomeCurto(caso.productName)}: `), texto);
      assert.doesNotMatch(texto.toLowerCase(), /confirmad|confirmou/, texto);
      if (/enviad/.test(texto)) assert.ok(texto.includes(condicao), "envio sem a condicao: " + texto);
    }
  }
  /* Toda frase de envio do catalogo leva a condicao, nos dois idiomas. */
  const folhas = (valor, saida = []) => {
    for (const filho of Object.values(valor)) {
      if (filho && typeof filho === "object") folhas(filho, saida);
      else saida.push(filho);
    }
    return saida;
  };
  for (const texto of folhas(ptCardapio.cardapio.casa.coluna.alcance.canal)) {
    if (/enviad/.test(texto)) assert.ok(texto.includes(condicao), "pt-BR sem a condicao: " + texto);
  }
  for (const texto of folhas(enCardapio.cardapio.casa.coluna.alcance.canal)) {
    if (/\bsent\b/.test(texto)) assert.ok(texto.includes("where"), "en-US sem a condicao: " + texto);
  }
  /* Sem conexao, nenhuma frase fala do iFood. */
  assert.equal(frase(alcanceDa(casos[0], ctx({ conexoes: [] }))), pt("Kuat 2 litros: pausou na loja e no balc[a~]o."));
  assert.equal(alcanceDa(null, PUBLICA), null);
});

test("o nome curto: o principal da loja, sem o detalhe nem os parenteses", () => {
  assert.equal(nomeCurto(PIZZA_REAL), "Pizza Tradicional Grande");
  assert.equal(nomeCurto("Kuat 2 litros"), "Kuat 2 litros");
  assert.equal(nomeCurto("2 Pizzas Tradicionais + Vedete 2 L"), "2 Pizzas Tradicionais + Vedete 2 L");
  assert.equal(nomeCurto("  Calzone   Tradicional "), "Calzone Tradicional");
  /* So parenteses: o nome como veio. */
  assert.equal(nomeCurto("(promo)"), "(promo)");
});

/*
 * O NOME CURTO E IDEMPOTENTE: nomeCurto(nomeCurto(x)) === nomeCurto(x), para
 * o gancho do Desfazer chamar uma vez so e quem ja passa o nome curto receber
 * o mesmo. O oraculo de "nao encurtar demais" e a regra de UMA volta de hoje
 * (o principal de `partesDoNome` sem os parenteses): todo nome em que ela ja
 * era estavel tem de sair igual. Os nomes: os 290 reais da bancada (produtos,
 * categorias, grupos e opcoes do data.json, quando ha bancada no clone), os
 * de canto escritos aqui e 20 mil sorteados com semente fixa dos pedacos que
 * mexem na regra (precos, parenteses, traco, digito colado).
 * Mutacao provada a mao: com o nomeCurto antigo (os parenteses depois de
 * `partesDoNome`) o teste cai em "Coca por 5 (lata)" (Coca por 5 -> Coca);
 * com o laco ate parar sem a guarda dos dois precos, cai em "X a 2 por 5"
 * (vira "X"); sem o ramo da volta unica, cai na preservacao ("A (x - y)").
 */
const { partesDoNome } = await import("../features/cardapio/casa/espelho/espelho-regras.ts");
const umaVoltaDeHoje = (nome) => {
  const curto = partesDoNome(nome).principal.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  return curto || nome.replace(/\s+/g, " ").trim();
};
const DADOS_DA_BANCADA_COLUNA = new URL("../../public/_bancada/data.json", import.meta.url);
const SO = String.fromCharCode(0xf3);
const NOMES_DE_CANTO = [
  "Coca por 5 (lata)",
  "X a 2 por 5",
  "X a 2",
  "Coca por 5",
  "X por 5 - Y",
  "X - por 5",
  "A - B a 2 por 5",
  "A - -",
  "A (x - y)",
  "X 5(x)Ab",
  "Refri a R$ 5,00 (lata)",
  "Combo (2 un) por R$ 19,90",
  `Agua s${SO} 5`,
  "Esfiha 3 por 10",
  "Coxinha por apenas 5 (un)",
  "Lata (350ml) - por 3",
  "Pizza (Grande) a 2 (promo) por 5",
  "A por 5 por 6 por 7",
  "Hot Dog (completo) - por 12",
  "Coca-Cola 2 L por 12",
  "(a) (b)",
  "(8 pedacos) - X R$ 5,00",
  "",
  "   ",
  "-",
  "a - b - c",
  PIZZA_REAL,
];

function nomesSorteados(quantos) {
  const pedacos = ["X", "Coca", "Pizza", "por", "a", "5", "2", "R$", "R$ 5,00", "(lata)", "(8 pedacos)", "-", " - ", "apenas", SO, "2L", "3Ab", "(", ")", "Grande", "  "];
  let semente = 7;
  const sorteio = (n) => {
    semente = (semente * 1103515245 + 12345) % 2147483648;
    return semente % n;
  };
  const saida = [];
  for (let i = 0; i < quantos; i += 1) {
    const partes = [];
    const n = 1 + sorteio(7);
    for (let j = 0; j < n; j += 1) partes.push(pedacos[sorteio(pedacos.length)]);
    saida.push(partes.join(sorteio(3) === 0 ? "" : " "));
  }
  return saida;
}

function nomesDaBancada() {
  if (!existsSync(DADOS_DA_BANCADA_COLUNA)) return [];
  const nomes = new Set();
  const anda = (valor) => {
    if (Array.isArray(valor)) valor.forEach(anda);
    else if (valor && typeof valor === "object") {
      for (const [chave, dentro] of Object.entries(valor)) {
        if (chave === "name" && typeof dentro === "string") nomes.add(dentro);
        else anda(dentro);
      }
    }
  };
  anda(JSON.parse(readFileSync(DADOS_DA_BANCADA_COLUNA, "utf8")));
  return [...nomes];
}

test("o nome curto e idempotente e nao encurta o que a volta unica de hoje ja dava estavel", () => {
  const reais = nomesDaBancada();
  if (existsSync(DADOS_DA_BANCADA_COLUNA)) assert.ok(reais.length >= 200, `poucos nomes reais na bancada: ${reais.length}`);
  const todos = [...reais, ...NOMES_DE_CANTO, ...nomesSorteados(20000)];
  const quebras = [];
  const encurtados = [];
  let estaveis = 0;
  for (const nome of todos) {
    const curto = nomeCurto(nome);
    if (nomeCurto(curto) !== curto) quebras.push(`${JSON.stringify(nome)} -> ${JSON.stringify(curto)} -> ${JSON.stringify(nomeCurto(curto))}`);
    const deHoje = umaVoltaDeHoje(nome);
    if (umaVoltaDeHoje(deHoje) === deHoje) {
      estaveis += 1;
      if (curto !== deHoje) encurtados.push(`${JSON.stringify(nome)}: hoje ${JSON.stringify(deHoje)}, agora ${JSON.stringify(curto)}`);
    }
  }
  assert.deepEqual(quebras.slice(0, 10), [], `${quebras.length} nomes mudam na segunda volta`);
  assert.deepEqual(encurtados.slice(0, 10), [], `${encurtados.length} nomes estaveis mudaram`);
  assert.ok(estaveis > 15000, `poucos nomes estaveis medidos: ${estaveis}`);
  /* Os nomes reais saem como saiam (todos ja eram estaveis numa volta). */
  for (const nome of reais) assert.equal(nomeCurto(nome), umaVoltaDeHoje(nome), nome);

  /* Os de canto que a volta unica deixava instaveis, um a um. */
  assert.equal(nomeCurto("Coca por 5 (lata)"), "Coca");
  assert.equal(nomeCurto("Refri a R$ 5,00 (lata)"), "Refri");
  assert.equal(nomeCurto("Coxinha por apenas 5 (un)"), "Coxinha");
  assert.equal(nomeCurto("Hot Dog (completo) - por 12"), "Hot Dog");
  assert.equal(nomeCurto("X por 5 - Y"), "X");
  /* Dois precos no fim: hoje "X a 2", e "X a 2" sozinho da "X" (estavel, fica). O par fica inteiro, nunca "X". */
  assert.equal(nomeCurto("X a 2"), "X");
  assert.equal(nomeCurto("X a 2 por 5"), "X a 2 por 5");
  assert.equal(nomeCurto("A por 5 por 6 por 7"), "A por 5 por 6 por 7");
  /* E os estaveis de hoje, como eram. */
  assert.equal(nomeCurto("Coca por 5"), "Coca");
  assert.equal(nomeCurto("Esfiha 3 por 10"), "Esfiha 3");
  assert.equal(nomeCurto("A (x - y)"), "A (x");
  assert.equal(nomeCurto("Combo (2 un) por R$ 19,90"), "Combo");
});

/*
 * As copias do nome curto (PRECO_NO_FIM e DIGITO_COLADO em alcance.ts) sao as
 * expressoes de `partesDoNome` (espelho-regras.ts) escritas de novo. O texto
 * de cada uma, com os escapes de acento levados a uma forma so (4 digitos e 2
 * digitos viram o mesmo), tem de estar dentro de espelho-regras.ts.
 * Mutacao provada a mao: trocar "apenas" por "so" no PRECO_NO_FIM de alcance.ts
 * (ou o \d do DIGITO_COLADO por [0-9]) derruba este teste.
 */
test("as copias do nome curto andam junto com partesDoNome", () => {
  const BARRA = String.fromCharCode(92);
  const umaForma = (texto) => texto.replace(new RegExp(BARRA + BARRA + "u00([0-9a-fA-F]{2})", "g"), (_, hex) => `${BARRA}x${hex.toLowerCase()}`);
  const alcance = readFileSync(new URL("../features/cardapio/casa/coluna/alcance.ts", import.meta.url), "utf8");
  const regras = umaForma(readFileSync(new URL("../features/cardapio/casa/espelho/espelho-regras.ts", import.meta.url), "utf8"));
  for (const nome of ["PRECO_NO_FIM", "DIGITO_COLADO"]) {
    const achado = new RegExp(`const ${nome} = (/.+/[a-z]*);`).exec(alcance);
    assert.ok(achado, `alcance.ts sem a constante ${nome}`);
    const copia = umaForma(achado[1]);
    assert.ok(regras.includes(copia), `${nome} de alcance.ts nao e a expressao de partesDoNome: ${copia}`);
  }
});

test("alcance: o lote diz o primeiro nome e 'e +N', sem o atalho, e o Desfazer diz o que voltou", () => {
  const ids = ["kuat", "burger", "calzone", "agua", "pizza"];
  const lote = doLote("pause", ids, { isAvailable: false });
  const alcance = alcanceDa(lote, PUBLICA);
  assert.equal(frase(alcance), pt("Kuat 2 litros e +4: pausaram na loja e no balc[a~]o. iFood, onde j[a'] est[a~]o: pausa enviada"));
  assert.equal(alcance.link, null, "o Ver se chegou do lote mora na linha do resultado, no palco");
  assert.equal(alcance.pontos.ifood, "vazado");
  /* O lote nao leva o "Peca tambem" (regra das 2 linhas). */
  const comPeca = alcanceDa(lote, ctx({ conexoes: [], pecaTambem: new Set(["kuat"]) }));
  assert.equal(frase(comPeca), pt("Kuat 2 litros e +4: pausaram na loja e no balc[a~]o."));
  /* O lote que comeca pela pizza: o nome curto. */
  assert.ok(frase(alcanceDa(doLote("pause", ["pizza", "kuat"], { isAvailable: false }), SO_PEDIDOS)).startsWith("Pizza Tradicional Grande e +1: "));
  /* Um produto so no lote: a frase do produto. */
  const um = doLote("pause", ["kuat"], { isAvailable: false });
  assert.ok(frase(alcanceDa(um, PUBLICA)).startsWith(pt("Kuat 2 litros: pausou na loja e no balc[a~]o.")));
  /* Desfeita: a pausa que voltou diz a volta. */
  const desfeita = { ...mudanca("availability", "kuat", "Kuat 2 litros", { isAvailable: true }, { isAvailable: false }), status: "done" };
  assert.ok(frase(alcanceDa(desfeita, SO_PEDIDOS)).startsWith(pt("Kuat 2 litros: voltou na loja e no balc[a~]o.")));
  assert.equal(mudancaDesfeita(lote).bulk.action, "resume");
  /* Desfazer recusado: nada voltou, a frase e a da mudanca. */
  const recusada = { ...desfeita, status: "refused" };
  assert.ok(frase(alcanceDa(recusada, SO_PEDIDOS)).startsWith(pt("Kuat 2 litros: pausou")));
  /* Tirar e por de volta em lote. */
  assert.equal(
    frase(alcanceDa(doLote("deactivate", ids, { isActive: false }), PUBLICA)),
    pt("Kuat 2 litros e +4 sa[i']ram do card[a']pio. P[o^]r de volta em Fora do card[a']pio."),
  );
  assert.equal(
    frase(alcanceDa(doLote("restore", ids, { isActive: true, isAvailable: false }), PUBLICA)),
    pt("Kuat 2 litros e +4 voltaram ao card[a']pio, pausados: aparecem sem vender."),
  );
});

/*
 * O lote de preco: o servidor so manda o preco a quem nao tem preco proprio
 * no iFood. "Enviado" so quando se sabe de todos e nenhum tem; com algum
 * preco proprio, a frase diz que esses nao mudam (sem afirmar envio); sem
 * saber de algum, nada do iFood.
 */
test("alcance: o lote de preco so afirma o envio quando se sabe de todos", () => {
  const ids = ["kuat", "burger", "calzone"];
  const lote = doLote("price", ids, { priceCents: 1000 });
  const comeco = pt("Kuat 2 litros e +2: pre[c,]o novo na loja e no balc[a~]o.");
  const todos = alcanceDa(lote, ctx({ precosDoCanal: () => null }));
  assert.equal(frase(todos), `${comeco} ${pt("iFood, onde j[a'] est[a~]o: pre[c,]o enviado")}`);
  assert.equal(todos.link, null);
  assert.equal(todos.pontos.ifood, "vazado");
  const umProprio = alcanceDa(lote, ctx({ precosDoCanal: (id) => (id === "burger" ? 3990 : null) }));
  assert.equal(frase(umProprio), `${comeco} ${pt("iFood: pre[c,]os pr[o']prios de l[a'] n[a~]o mudam.")}`);
  assert.equal(umProprio.link, null);
  assert.equal(umProprio.pontos.ifood, "apagado");
  const umNaoSei = alcanceDa(lote, ctx({ precosDoCanal: (id) => (id === "calzone" ? undefined : null) }));
  assert.equal(frase(umNaoSei), comeco);
  assert.equal(umNaoSei.link, null);
  assert.equal(frase(alcanceDa(lote, SO_PEDIDOS)), `${comeco} ${pt("iFood: o pre[c,]o muda pelo app do iFood.")}`);
});

test("alcance: categoria desligada lembra que o iFood continua vendendo", () => {
  const categoria = mudanca("catalog", "", "", {}, {}, {
    catalog: {
      label: { key: "x", params: {} },
      items: [{ entity: "category", id: "c-doces", name: "Pizzas Doces", before: { isActive: true }, after: { isActive: false } }],
      undoable: true,
    },
  });
  const comProduto = ctx({ produtos: [...PRODUTOS, produto("doce", "Pizza Doce", { categoryId: "c-doces" })] });
  assert.equal(frase(alcanceDa(categoria, comProduto)), pt("Pizzas Doces: categoria desligada. Some da loja e do balc[a~]o. iFood: continuam [a`] venda."));
  /* Sem iFood que venda a categoria, a frase para na loja. */
  assert.equal(frase(alcanceDa(categoria, ctx({ ...comProduto, conexoes: [] }))), pt("Pizzas Doces: categoria desligada. Some da loja e do balc[a~]o."));
});

test("alcance: a nota do grupo (grupo novo, ligar ou desligar num produto) nao inventa regra nova na loja", () => {
  const nota = mudanca("catalog", "", "", {}, {}, {
    catalog: {
      label: { key: "cardapio.casa.complementos.historico.criouGrupo", params: { name: "Bordas Recheadas" } },
      items: [{ entity: "group", id: "g-novo", name: "Bordas Recheadas", before: {}, after: {} }],
      undoable: false,
    },
  });
  assert.equal(alcanceDa(nota, ctx()), null, "a nota grava after vazio: nada mudou na loja por ela");
  const regra = mudanca("catalog", "", "", {}, {}, {
    catalog: {
      label: { key: "x", params: {} },
      items: [{ entity: "group", id: "g1", name: "Bordas", before: { maxSelect: 1 }, after: { maxSelect: 2 } }],
      undoable: true,
    },
  });
  assert.ok(alcanceDa(regra, ctx()) !== null, "a regra que mudou continua dizendo o alcance");
});

test("os canais que recebem: so a conexao que roda e cuja loja vende o produto", () => {
  const daMarca = produto("x", "X", { category: { id: "c", isActive: true, mainStoreHidden: true, brands: [{ brandId: "b-dom" }] } });
  const conexoes = [
    { publicId: "a", provedor: "ifood", papel: "publica", loja: null },
    { publicId: "b", provedor: "ifood", papel: "so-pedidos", loja: "b-dom" },
    { publicId: "c", provedor: "99food", papel: "com-erro", loja: "b-dom" },
  ];
  assert.deepEqual(canaisQueRecebem([daMarca], conexoes), { ifood: "so-pedidos", conexao: "b", noventa: false });
  assert.deepEqual(canaisQueRecebem([produto("y", "Y")], conexoes), { ifood: "publica", conexao: "a", noventa: false });
  assert.deepEqual(canaisQueRecebem([produto("y", "Y")], []), { ifood: null, conexao: null, noventa: false });
});

test("os iFood que publicam o que um lote mudou: a loja dos produtos do lote, na ordem das conexoes (o Ver se chegou do lote)", () => {
  const daDom = produto("x", "X", { category: { id: "c", isActive: true, mainStoreHidden: true, brands: [{ brandId: "b-dom" }] } });
  const daPrincipal = produto("y", "Y");
  const conexoes = [
    { publicId: "ifood-caserita", provedor: "ifood", papel: "publica", loja: null },
    { publicId: "ifood-dom", provedor: "ifood", papel: "publica", loja: "b-dom" },
    { publicId: "ifood-dom-velho", provedor: "ifood", papel: "so-pedidos", loja: "b-dom" },
    { publicId: "99-dom", provedor: "99food", papel: "publica", loja: "b-dom" },
  ];
  const ids = (produtos, lista = conexoes) => conexoesQuePublicam(produtos, lista).map((conexao) => conexao.publicId);
  assert.deepEqual(ids([daDom]), ["ifood-dom"], "o lote da Dom vai ao iFood da Dom, nunca ao primeiro que publica");
  assert.deepEqual(ids([daPrincipal]), ["ifood-caserita"]);
  assert.deepEqual(ids([daPrincipal, daDom]), ["ifood-caserita", "ifood-dom"], "duas lojas: o Ver se chegou pergunta qual");
  assert.deepEqual(ids([daDom], [conexoes[0]]), [], "o iFood da principal nao recebe o que so a Dom vende");
  assert.deepEqual(ids([]), [], "lote sem produto: nada a ver");
});

test("as faixas da loja: a mesma conta de priceBands (sem orfao)", () => {
  const faixas = (precos) => [...faixasDosSabores(precos.map((centavos, indice) => ({ id: `s${indice}`, centavos }))).values()];
  assert.deepEqual(faixas([1000, 1100, 2000, 2100, 3000, 3100]), ["classica", "classica", "daCasa", "daCasa", "especial", "especial"]);
  /* Uma faixa de um sabor so se junta a vizinha de baixo. */
  assert.deepEqual(faixas([1000, 1100, 2000, 2100, 3000]), ["classica", "classica", "daCasa", "daCasa", "daCasa"]);
  assert.equal(faixasDosSabores([]).size, 0);
});

test("o nome curto da lista: sem o comum dos produtos de pizza e sem os parenteses", () => {
  const produtos = [
    produto("g", "Pizza Tradicional Grande (8 peda) - 1 ou 2 sabores", { modifierGroups: [vinculo(grande)] }),
    produto("p", "Pizza Tradicional Pequena", { modifierGroups: [vinculo({ id: "g-pequena" })] }),
  ];
  const grupos = new Map([
    [grande.id, grande],
    ["g-pequena", { id: "g-pequena", name: "Sabores Pequena", builderRole: "HALVES", modifiers: [] }],
  ]);
  assert.equal(nomeCurtoDaLista("g-grande", produtos, grupos), "Grande");
  assert.equal(nomeCurtoDaLista("g-sem-uso", produtos, new Map([["g-sem-uso", { id: "g-sem-uso", name: "Sabores Doces" }]])), "Sabores Doces");
});

test("a nota do lugar: uma por vez, a previa vence, so com o celular", () => {
  const base = { objeto: "loja", previa: false, bloco: null, grupo: null, todas: null, pizza: false, semMarcas: false };
  assert.equal(notaDoLugar(base), null);
  assert.deepEqual(notaDoLugar({ ...base, previa: true, bloco: "custo" }), { tipo: "previa" });
  assert.deepEqual(notaDoLugar({ ...base, bloco: "custo", todas: { loja: "Caserita" } }), { tipo: "custo" });
  assert.deepEqual(notaDoLugar({ ...base, todas: { loja: "Caserita" }, pizza: true }), { tipo: "todas", loja: "Caserita" });
  assert.deepEqual(notaDoLugar({ ...base, pizza: true, semMarcas: true }), { tipo: "pizza" });
  assert.deepEqual(notaDoLugar({ ...base, semMarcas: true }), { tipo: "semMarcas" });
  assert.equal(notaDoLugar({ ...base, objeto: "balcao", semMarcas: true }), null);
  /* Os textos das notas sao os da conceito. */
  assert.equal(t("cardapio.casa.coluna.notas.semMarcas"), pt("Cores e capa da loja: padr[a~]o. Quem gerencia a filial v[e^] as reais."));
  assert.equal(t("cardapio.casa.coluna.notas.pizza"), "Na loja, esta pizza aparece como 'Monte sua pizza' e no trilho de sabores.");
  assert.equal(
    t("cardapio.casa.coluna.notas.custo"),
    pt("Custo, c[o']digo, ficha t[e']cnica e nota fiscal n[a~]o aparecem para o cliente."),
  );
  assert.equal(t("cardapio.casa.coluna.previa"), pt("Pr[e']via [.] ainda n[a~]o salvo"));
  assert.deepEqual({ ...PONTOS_APAGADOS }, { loja: "apagado", balcao: "apagado", cozinha: "apagado", ifood: "apagado", "99food": "apagado" });
});

/* ---------- a regra das 2 linhas, medida com a letra de verdade ---------- */

/*
 * A Hanken Grotesk Variable que o painel carrega (main.tsx importa o
 * @fontsource-variable; a letra latina mora neste woff2). Le-se a largura de
 * cada letra (hmtx, e o HVAR para os pesos 600 e 700), sem o kerning (que so
 * aperta: a conta fica do lado seguro). A seta do atalho nao esta no
 * subconjunto latino: vale 1 em (conservador).
 */
const exigir = createRequire(import.meta.url);
const ARQUIVO_DA_LETRA = exigir.resolve("@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2");
const TAGS = "cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill"
  .split(" ")
  .map((tag) => tag.replace("_", " "));

function tabelasDoWoff2(buf) {
  assert.equal(buf.toString("latin1", 0, 4), "wOF2", "a letra nao e woff2");
  const quantas = buf.readUInt16BE(12);
  const comprimido = buf.readUInt32BE(20);
  const pos = { p: 48 };
  const base128 = () => {
    let valor = 0;
    for (let i = 0; i < 5; i += 1) {
      const byte = buf[pos.p];
      pos.p += 1;
      valor = valor * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return valor;
    }
    throw new Error("base128");
  };
  const entradas = [];
  for (let i = 0; i < quantas; i += 1) {
    const flags = buf[pos.p];
    pos.p += 1;
    let tag = TAGS[flags & 0x3f];
    if ((flags & 0x3f) === 63) {
      tag = buf.toString("latin1", pos.p, pos.p + 4);
      pos.p += 4;
    }
    const versao = (flags >> 6) & 3;
    const original = base128();
    const transformada = tag === "glyf" || tag === "loca" ? versao !== 3 : versao !== 0;
    entradas.push({ tag, tamanho: transformada ? base128() : original, transformada });
  }
  /* As tabelas vem uma atras da outra no fluxo descomprimido, sem enchimento. */
  const dados = brotliDecompressSync(buf.subarray(pos.p, pos.p + comprimido));
  const saida = {};
  let inicio = 0;
  for (const entrada of entradas) {
    saida[entrada.tag] = { transformada: entrada.transformada, d: dados.subarray(inicio, inicio + entrada.tamanho) };
    inicio += entrada.tamanho;
  }
  return saida;
}

function carregarLetra(arquivo) {
  const tab = tabelasDoWoff2(readFileSync(arquivo));
  const upem = tab.head.d.readUInt16BE(18);
  const quantasMetricas = tab.hhea.d.readUInt16BE(34);
  const avancos = Array.from({ length: quantasMetricas }, (_, i) =>
    tab.hmtx.transformada ? tab.hmtx.d.readUInt16BE(1 + 2 * i) : tab.hmtx.d.readUInt16BE(4 * i),
  );
  /* cmap: o subformato 12 ou o 4 (Unicode). */
  const cm = tab.cmap.d;
  let sub12 = null;
  let sub4 = null;
  for (let i = 0; i < cm.readUInt16BE(2); i += 1) {
    const plataforma = cm.readUInt16BE(4 + 8 * i);
    const codificacao = cm.readUInt16BE(6 + 8 * i);
    const off = cm.readUInt32BE(8 + 8 * i);
    const formato = cm.readUInt16BE(off);
    if (formato === 12 && (plataforma === 3 || plataforma === 0)) sub12 = off;
    if (formato === 4 && ((plataforma === 3 && codificacao === 1) || plataforma === 0)) sub4 = off;
  }
  const glifo = (cp) => {
    if (sub12 !== null) {
      for (let i = 0; i < cm.readUInt32BE(sub12 + 12); i += 1) {
        const g = sub12 + 16 + 12 * i;
        if (cp >= cm.readUInt32BE(g) && cp <= cm.readUInt32BE(g + 4)) return cm.readUInt32BE(g + 8) + (cp - cm.readUInt32BE(g));
      }
      return 0;
    }
    const segmentos = cm.readUInt16BE(sub4 + 6) / 2;
    const fins = sub4 + 14;
    const inicios = fins + 2 * segmentos + 2;
    const deltas = inicios + 2 * segmentos;
    const faixas = deltas + 2 * segmentos;
    for (let i = 0; i < segmentos; i += 1) {
      if (cm.readUInt16BE(fins + 2 * i) < cp) continue;
      const ini = cm.readUInt16BE(inicios + 2 * i);
      if (ini > cp) return 0;
      const delta = cm.readInt16BE(deltas + 2 * i);
      const faixa = cm.readUInt16BE(faixas + 2 * i);
      if (faixa === 0) return (cp + delta) & 0xffff;
      const g = cm.readUInt16BE(faixas + 2 * i + faixa + 2 * (cp - ini));
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };
  /* fvar e avar: a coordenada normalizada do peso. */
  const f2 = (d, o) => d.readInt16BE(o) / 16384;
  const fv = tab.fvar.d;
  const eixos = Array.from({ length: fv.readUInt16BE(8) }, (_, i) => {
    const o = fv.readUInt16BE(4) + i * fv.readUInt16BE(10);
    return { tag: fv.toString("latin1", o, o + 4), min: fv.readInt32BE(o + 4) / 65536, padrao: fv.readInt32BE(o + 8) / 65536, max: fv.readInt32BE(o + 12) / 65536 };
  });
  const mapas = [];
  if (tab.avar) {
    let o = 8;
    for (let i = 0; i < eixos.length; i += 1) {
      const pares = [];
      const n = tab.avar.d.readUInt16BE(o);
      o += 2;
      for (let j = 0; j < n; j += 1, o += 4) pares.push([f2(tab.avar.d, o), f2(tab.avar.d, o + 2)]);
      mapas.push(pares);
    }
  }
  const coordenadas = (peso) =>
    eixos.map((eixo, i) => {
      const v = eixo.tag === "wght" ? peso : eixo.padrao;
      let n = v === eixo.padrao ? 0 : v < eixo.padrao ? (v - eixo.padrao) / (eixo.padrao - eixo.min) : (v - eixo.padrao) / (eixo.max - eixo.padrao);
      const pares = mapas[i] ?? [];
      for (let j = 1; j < pares.length; j += 1) {
        const [a0, b0] = pares[j - 1];
        const [a1, b1] = pares[j];
        if (n <= a1) {
          n = a1 === a0 ? b0 : b0 + ((n - a0) * (b1 - b0)) / (a1 - a0);
          break;
        }
      }
      return n;
    });
  /* HVAR: o quanto o avanco muda no peso pedido. */
  let delta = () => 0;
  if (tab.HVAR) {
    const hv = tab.HVAR.d;
    const loja = hv.readUInt32BE(4);
    const mapa = hv.readUInt32BE(8);
    const regioesEm = loja + hv.readUInt32BE(loja + 2);
    const blocos = Array.from({ length: hv.readUInt16BE(loja + 6) }, (_, i) => loja + hv.readUInt32BE(loja + 8 + 4 * i));
    const porRegiao = hv.readUInt16BE(regioesEm);
    const regioes = Array.from({ length: hv.readUInt16BE(regioesEm + 2) }, (_, r) =>
      Array.from({ length: porRegiao }, (_, a) => {
        const o = regioesEm + 4 + (r * porRegiao + a) * 6;
        return [f2(hv, o), f2(hv, o + 2), f2(hv, o + 4)];
      }),
    );
    const escalar = (regiao, coords) => {
      let s = 1;
      regiao.forEach(([ini, pico, fim], a) => {
        const v = coords[a];
        if (ini > pico || pico > fim || (ini < 0 && fim > 0 && pico !== 0) || pico === 0) return;
        if (v < ini || v > fim) s = 0;
        else if (v !== pico) s *= v < pico ? (v - ini) / (pico - ini) : (fim - v) / (fim - pico);
      });
      return s;
    };
    const indice = (g) => {
      if (!mapa) return { externo: 0, interno: g };
      const formato = hv.readUInt8(mapa);
      const ef = hv.readUInt8(mapa + 1);
      const n = formato === 0 ? hv.readUInt16BE(mapa + 2) : hv.readUInt32BE(mapa + 2);
      const ini = mapa + (formato === 0 ? 4 : 6);
      const tam = ((ef >> 4) & 3) + 1;
      const bits = (ef & 0xf) + 1;
      let v = 0;
      for (let b = 0; b < tam; b += 1) v = v * 256 + hv.readUInt8(ini + Math.min(g, n - 1) * tam + b);
      return { externo: Math.floor(v / 2 ** bits), interno: v % 2 ** bits };
    };
    delta = (g, coords) => {
      const { externo, interno } = indice(g);
      const bloco = blocos[externo];
      const itens = hv.readUInt16BE(bloco);
      const palavras = hv.readUInt16BE(bloco + 2);
      const quantos = hv.readUInt16BE(bloco + 4);
      if (interno >= itens) return 0;
      const longas = (palavras & 0x8000) !== 0;
      const largas = palavras & 0x7fff;
      const linha = largas * (longas ? 4 : 2) + (quantos - largas) * (longas ? 2 : 1);
      let o = bloco + 6 + 2 * quantos + interno * linha;
      let soma = 0;
      for (let i = 0; i < quantos; i += 1) {
        const regiao = regioes[hv.readUInt16BE(bloco + 6 + 2 * i)];
        let d;
        if (i < largas) {
          d = longas ? hv.readInt32BE(o) : hv.readInt16BE(o);
          o += longas ? 4 : 2;
        } else {
          d = longas ? hv.readInt16BE(o) : hv.readInt8(o);
          o += longas ? 2 : 1;
        }
        soma += d * escalar(regiao, coords);
      }
      return soma;
    };
  }
  /* O avanco de cada letra num peso, guardado (a medida passa por milhares de frases). */
  const guardados = new Map();
  const avanco = (letra, peso) => {
    const chave = `${peso}:${letra}`;
    if (!guardados.has(chave)) {
      const g = glifo(letra.codePointAt(0));
      guardados.set(chave, g ? avancos[Math.min(g, avancos.length - 1)] + delta(g, coordenadas(peso)) : upem);
    }
    return guardados.get(chave);
  };
  return {
    upem,
    pesoPadrao: eixos.find((eixo) => eixo.tag === "wght")?.padrao,
    /** A largura de um texto em px; letra fora do subconjunto vale 1 em. */
    largura(texto, px, peso = 400) {
      let soma = 0;
      for (const letra of texto) soma += avanco(letra, peso);
      return (soma / upem) * px;
    },
  };
}

const LETRA_DO_PAINEL = carregarLetra(ARQUIVO_DA_LETRA);
const NBSP = String.fromCharCode(0xa0);
const ROTULO_DO_ATALHO = t("cardapio.casa.canais.verSeChegou");
/* A linha de alcance (cdm-alcance) e meta da regua unica: Hanken 12/600. */
const LETRA_DA_LINHA = { px: 12, peso: 600 };
/* O atalho (o ir da linha, cdm-alcance__ir): o ir unico da regua, inline-flex, nao quebra por dentro,
   14/700 com respiro de 4 de cada lado. */
const LARGURA_DO_ATALHO = LETRA_DO_PAINEL.largura(ROTULO_DO_ATALHO, 14, 700) + 8;

/** As linhas da frase numa caixa: quebra nos espacos, como o navegador (o NBSP nao quebra). */
function linhasDaFrase(texto, caixa) {
  let corpo = texto;
  const pedacos = [];
  if (corpo.endsWith(ROTULO_DO_ATALHO)) corpo = corpo.slice(0, -ROTULO_DO_ATALHO.length).trimEnd();
  for (const palavra of corpo.split(" ").filter(Boolean)) pedacos.push(LETRA_DO_PAINEL.largura(palavra, LETRA_DA_LINHA.px, LETRA_DA_LINHA.peso));
  if (corpo !== texto) pedacos.push(LARGURA_DO_ATALHO);
  const espaco = LETRA_DO_PAINEL.largura(" ", LETRA_DA_LINHA.px, LETRA_DA_LINHA.peso);
  const linhas = [];
  for (const largura of pedacos) {
    const ultima = linhas.length - 1;
    if (ultima >= 0 && linhas[ultima] + espaco + largura <= caixa) linhas[ultima] += espaco + largura;
    else linhas.push(largura);
  }
  return linhas;
}

test("a letra da medida e a do painel: Hanken Grotesk, 1000 por em, peso padrao 400", () => {
  assert.equal(LETRA_DO_PAINEL.upem, 1000);
  assert.equal(LETRA_DO_PAINEL.pesoPadrao, 400);
  const az = LETRA_DO_PAINEL.largura("abcdefghijklmnopqrstuvwxyz", 13.5);
  /* Um alfabeto de texto comum a 13,5 px: perto de 0,5 em por letra. */
  assert.ok(az > 150 && az < 200, `a-z a 13,5 px: ${az}`);
  /* Os pesos 600 e 700 saem do HVAR: um pouco mais largos que o regular, nunca menos (e nunca o dobro). */
  const regular = LETRA_DO_PAINEL.largura("Ver se chegou", 14, 400);
  const negrito = LETRA_DO_PAINEL.largura("Ver se chegou", 14, 700);
  const razao = negrito / regular;
  assert.ok(razao >= 1 && razao < 1.15, `negrito / regular: ${razao}`);
  assert.ok(LETRA_DO_PAINEL.largura("Ver se chegou", 14, 600) <= negrito, "o 600 nao passa do 700");
  /* A conta quebra como o navegador: uma frase curta numa linha, a longa em mais. */
  assert.equal(linhasDaFrase("Kuat 2 litros: pausou.", 346).length, 1);
  assert.ok(linhasDaFrase("palavra ".repeat(40).trim(), 346).length >= 5);
});

/*
 * As caixas da frase (a coluna menos o respiro de 12 da regua unica e a borda
 * de 1 de cada lado): 346 na coluna de 372 (1920), 328 na folha do celular de
 * 360 (16 de cada lado) e 314 na coluna de 340 (1366, aberta a mao: Produtos, Sabores,
 * Categorias e Producao nascem recolhidos). As frases do catalogo, montadas
 * por `alcanceDa` para cada tipo de mudanca e cada conexao, cabem em 2
 * linhas, sem nenhuma sobra declarada (regra do dono: ate 2 linhas no maximo):
 *   - a 346 (a coluna larga, COM o atalho "Ver se chegou") e a 328 (a folha
 *     do celular, sem o atalho) com os nomes da conceito e o nome curto da
 *     pizza de verdade da Caserita ("Pizza Tradicional Grande", 24 letras);
 *   - a 314 (a coluna de 340, sem o atalho) com os nomes curtos da conceito
 *     ("Kuat 2 litros", "Calzone", "Agua sem Gas", "Catupiry" nas Bordas).
 * A letra e a da regua unica: a linha em 12/600 (meta) e o atalho em 14/700
 * com respiro de 4 de cada lado (o ir unico).
 * O que fez caber (integracao B, medido com a letra de verdade): o atalho, uma
 * caixa inteira de cerca de 96 px que nao quebra, so vai onde cabe e nunca no lote
 * nem com as lojas nomeadas; o lote diz "e +N" e nao leva o "Peca tambem"; o
 * nome novo nas lojas nomeadas nao repete a comanda.
 * O dinheiro vem como a tela escreve (o "R$" preso ao numero).
 */
test("a linha de alcance cabe em 2 linhas a 346, 328 e 314 (a letra de verdade, regua unica)", () => {
  const dinheiroDaTela = (centavos) => `R$${NBSP}${(centavos / 100).toFixed(2).replace(".", ",")}`;
  const casoDe = (nome) => ({ id: "x", nome });
  const cenarios = (nome) => {
    const p = produto("x", nome);
    const base = { produtos: [...PRODUTOS, p], dinheiro: dinheiroDaTela, pecaTambem: new Set(["x"]) };
    const contextos = {
      publica: ctx({ ...base, conexoes: [IFOOD_PUBLICA] }),
      soPedidos: ctx({ ...base, conexoes: [IFOOD_SO_PEDIDOS] }),
      semIfood: ctx({ ...base, conexoes: [] }),
      com99: ctx({ ...base, conexoes: [IFOOD_PUBLICA, NOVENTA] }),
      duasLojas: ctx({ ...base, conexoes: [IFOOD_PUBLICA], lojasDoProduto: () => ["Caserita", pt("Dom Vit[o']rio")] }),
      proprio: ctx({ ...base, conexoes: [IFOOD_PUBLICA], precosDoCanal: () => 3990 }),
    };
    const c = casoDe(nome);
    const m = (kind, before, after) => mudanca(kind, c.id, c.nome, before, after);
    const mudancas = [
      m("availability", { isAvailable: true }, { isAvailable: false }),
      m("availability", { isAvailable: false }, { isAvailable: true }),
      m("price", { priceCents: 6090 }, { priceCents: 6290 }),
      m("field", { name: "x" }, { name: nome }),
      m("description", { description: "" }, { description: "x" }),
      m("image", { imageUrl: null }, { imageUrl: "https://x/f.webp" }),
      m("field", {}, { galleryImageUrls: [] }),
      m("field", {}, { videoUrl: "https://x/v" }),
      m("field", {}, { compareAtCents: 100 }),
      m("field", {}, { tags: ["x"] }),
      m("field", {}, { preparationTimeMinutes: 20 }),
      m("field", {}, { kitchenStationId: "coz" }),
      m("field", {}, { kitchenStationId: null }),
      m("field", {}, { categoryId: "c" }),
      m("field", {}, { costCents: 200 }),
      m("field", {}, { type: "SIMPLE" }),
      m("builder", {}, { builderKind: "HALF_AND_HALF" }),
      m("builder", {}, { builderKind: "NONE" }),
      m("active", {}, { isActive: false, isAvailable: false }),
      m("active", {}, { isActive: true, isAvailable: false }),
      m("active", {}, { isActive: true, isAvailable: true }),
      m("field", {}, { sku: "1" }),
    ];
    const lote = (action, after) =>
      mudanca("bulk", "", "", {}, {}, {
        bulk: { action, target: "Cozinha", items: [{ productId: "x", productName: nome, before: {}, after }, ...["kuat", "burger", "calzone", "agua"].map((id) => ({ productId: id, productName: id, before: {}, after }))] },
      });
    const lotes = [
      lote("pause", { isAvailable: false }),
      lote("resume", { isAvailable: true }),
      lote("price", { priceCents: 1000 }),
      lote("deactivate", { isActive: false }),
      lote("restore", { isActive: true, isAvailable: false }),
      lote("category", { categoryId: "c" }),
      lote("station", { kitchenStationId: "coz" }),
      lote("prep", { preparationTimeMinutes: 20 }),
    ];
    const saida = [];
    for (const [rotulo, contexto] of Object.entries(contextos)) {
      for (const entrada of mudancas) saida.push({ contexto: rotulo, familia: "produto", alcance: alcanceDa(entrada, contexto) });
      for (const entrada of lotes) saida.push({ contexto: rotulo, familia: "lote", alcance: alcanceDa(entrada, contexto) });
    }
    return saida;
  };
  const doCatalogo = () => {
    const opcao = (after) => daOpcao({ entity: "modifier", id: "o-catupiry", groupId: "g-bordas", name: "Catupiry", before: {}, after });
    const categoria = (after) =>
      mudanca("catalog", "", "", {}, {}, { catalog: { label: { key: "x" }, items: [{ entity: "category", id: "c-doces", name: "Pizzas Doces", before: {}, after }], undoable: true } });
    const praca = (after) =>
      mudanca("catalog", "", "", {}, {}, { catalog: { label: { key: "x" }, items: [{ entity: "station", id: "coz", name: "Cozinha", before: {}, after }], undoable: true } });
    const base = { dinheiro: dinheiroDaTela, produtos: [...PRODUTOS, produto("doce", "Pizza Doce", { categoryId: "c-doces" })] };
    const saida = [];
    for (const [rotulo, contexto] of Object.entries({ publica: ctx(base), soPedidos: ctx({ ...base, conexoes: [IFOOD_SO_PEDIDOS] }) })) {
      for (const entrada of [
        opcao({ isActive: false }),
        opcao({ isActive: true }),
        opcao({ priceCents: 1000 }),
        opcao({ name: "x" }),
        categoria({ isActive: false }),
        categoria({ isActive: true }),
        categoria({ name: "x" }),
        praca({ isActive: false }),
        praca({ isActive: true }),
        praca({ name: "x" }),
      ]) {
        saida.push({ contexto: rotulo, familia: "catalogo", alcance: alcanceDa(entrada, contexto) });
      }
    }
    return saida;
  };
  const NOMES_DA_CONCEITO = ["Kuat 2 litros", "Calzone", pt("[A']gua sem G[a']s"), "Burger Artesanal"];
  /* O atalho so vai na coluna larga (346): na folha do celular (328) e na coluna de 340 (314), a linha vai sem ele. */
  const caixas = [
    { caixa: 346, comAtalho: true, nomes: [...NOMES_DA_CONCEITO, PIZZA_REAL] },
    { caixa: 328, comAtalho: false, nomes: [...NOMES_DA_CONCEITO, PIZZA_REAL] },
    { caixa: 314, comAtalho: false, nomes: ["Kuat 2 litros", "Calzone", pt("[A']gua sem G[a']s")] },
  ];
  const passam = [];
  let medidas = 0;
  let comOAtalho = 0;
  for (const { caixa, comAtalho, nomes } of caixas) {
    const frases = [...nomes.flatMap((nome) => cenarios(nome).map((caso) => ({ ...caso, nome: nomeCurto(nome) }))), ...doCatalogo().map((caso) => ({ ...caso, nome: "" }))];
    for (const { contexto, familia, nome, alcance } of frases) {
      const texto = frase(alcance, comAtalho);
      const linhas = linhasDaFrase(texto, caixa).length;
      medidas += 1;
      if (comAtalho && alcance.link) comOAtalho += 1;
      if (linhas > 2) passam.push({ caixa, contexto, familia, tipo: alcance.tipo, letras: nome.length, linhas, texto });
    }
  }
  assert.ok(medidas > 400, `poucas frases medidas: ${medidas}`);
  assert.ok(comOAtalho > 20, `a 346 mediu poucas frases com o atalho: ${comOAtalho}`);
  assert.deepEqual(
    passam.map((sobra) => `${sobra.caixa} px, ${sobra.linhas} linhas (${sobra.contexto} ${sobra.familia}:${sobra.tipo}, nome de ${sobra.letras}): ${sobra.texto}`),
    [],
    "frases com mais de 2 linhas",
  );
});

/* ---------- a tela escreve a mesma linha (montada, jsdom) ---------- */

/* O t da tela sobre o catalogo de verdade; o atalho e o de verdade (o ir da linha). */
const i18nDaTela = {
  useTranslation: () => ({ t: (chave, params) => i18n.t(chave, params), i18n: { language: "pt-BR" } }),
  initReactI18next: { type: "3rdParty", init: () => undefined },
};
const { LinkParaFora } = loadComponent("features/cardapio/casa/pecas/LinkParaFora.tsx");
const { LinhaDeAlcance } = loadComponent("features/cardapio/casa/coluna/LinhaDeAlcance.tsx", {
  "react-i18next": i18nDaTela,
  "../pecas": { LinkParaFora, ItemDoPainel: () => null, PainelPreso: () => null },
});
const { FaixaRecolhida } = loadComponent("features/cardapio/casa/coluna/FaixaRecolhida.tsx", { "react-i18next": i18nDaTela });
const textoVivo = (raiz) => (raiz.querySelector("[aria-live]")?.textContent ?? "").replace(/\s+/g, " ").trim();

test("a linha aberta e a faixa recolhida escrevem no aria-live a frase esperada", async () => {
  const pausa = mudanca("availability", "kuat", "Kuat 2 litros", { isAvailable: true }, { isAvailable: false });
  const preco = mudanca("price", "burger", "Burger Artesanal", { priceCents: 3490 }, { priceCents: 3690 });
  const casos = [
    {
      alcance: alcanceDa(pausa, PUBLICA),
      esperado: pt("Kuat 2 litros: pausou na loja e no balc[a~]o. iFood, onde j[a'] est[a']: pausa enviada [.] Ver se chegou [>]"),
    },
    { alcance: alcanceDa(pausa, SO_PEDIDOS), esperado: pt("Kuat 2 litros: pausou na loja e no balc[a~]o. iFood: pause pelo app do iFood.") },
    {
      alcance: alcanceDa(preco, ctx({ precosDoCanal: () => 3990 })),
      esperado: pt("Burger Artesanal: R$ 36,90 na loja e no balc[a~]o. iFood: continua R$ 39,90, o pre[c,]o de l[a']."),
    },
  ];
  const marcas = coluna.marcasDaFaixa([IFOOD_PUBLICA]);
  /* Na coluna de 340, no celular e na faixa recolhida a linha vai sem o atalho (regra das 2 linhas). */
  const semAtalho = (texto) => texto.replace(pt(" [.] Ver se chegou [>]"), "");
  for (const { alcance, esperado } of casos) {
    assert.equal(textoDoAlcance(alcance, t), esperado);
    const idas = [];
    const aberta = await mount(LinhaDeAlcance, { alcance, nota: null, acender: 1, opcoes: [], atual: null, aoTrocar: () => undefined, aoVerSeChegou: (conexao) => idas.push(conexao) });
    try {
      assert.equal(textoVivo(aberta.element), esperado);
      const atalho = aberta.element.querySelector("button.cdm-alcance__ir");
      assert.equal(Boolean(atalho), alcance.link === "ver-se-chegou", "o atalho so com o envio");
      assert.ok(!aberta.element.querySelector("a"), "o Ver se chegou fica no Cardapio: nenhum link para fora");
      if (atalho) {
        assert.equal(atalho.textContent, t("cardapio.casa.canais.verSeChegou"));
        assert.ok(atalho.hasAttribute("data-ir"), "o ir da casa (a regua do dourado o conhece)");
        atalho.click();
        assert.deepEqual(idas, [alcance.conexao], "leva a pagina da conexao da frase");
      }
    } finally {
      await aberta.unmount();
    }
    const estreita = await mount(LinhaDeAlcance, { alcance, nota: null, acender: 1, opcoes: [], atual: null, aoTrocar: () => undefined, aoVerSeChegou: () => undefined, comAtalho: false });
    try {
      assert.equal(textoVivo(estreita.element), semAtalho(esperado));
      assert.ok(estreita.element.querySelector("button.cdm-alcance__ir") === null, "sem o atalho onde ele nao cabe");
    } finally {
      await estreita.unmount();
    }
    const recolhida = await mount(FaixaRecolhida, { marcas, pontos: alcance.pontos, acender: 1, frase: textoDoAlcance(alcance, t, false), aoMostrar: () => undefined });
    try {
      assert.equal(textoVivo(recolhida.element), semAtalho(esperado));
      const acesos = [...recolhida.element.querySelectorAll(".cdm-ponto[data-acende]")].map((ponto) => ponto.getAttribute("data-marca"));
      assert.deepEqual(acesos, coluna.marcasQueAcendem(marcas, alcance.pontos));
    } finally {
      await recolhida.unmount();
    }
  }
  /* Sem mudanca, nada no aria-live. */
  const vazia = await mount(LinhaDeAlcance, { alcance: null, nota: null, acender: 0, opcoes: [], atual: null, aoTrocar: () => undefined, aoVerSeChegou: () => undefined });
  try {
    assert.equal(textoVivo(vazia.element), "");
  } finally {
    await vazia.unmount();
  }
});

/* ---------- a faixa, o canal e os titulos ---------- */

test("a faixa 'Quem recebe': de 3 a 5 marcas, iFood e 99Food so com conexao", () => {
  assert.deepEqual(coluna.marcasDaFaixa([]), ["loja", "balcao", "cozinha"]);
  assert.deepEqual(coluna.marcasDaFaixa([IFOOD_PUBLICA]), ["loja", "balcao", "cozinha", "ifood"]);
  assert.deepEqual(coluna.marcasDaFaixa([NOVENTA, IFOOD_PUBLICA]), ["loja", "balcao", "cozinha", "ifood", "99food"]);
  assert.equal(coluna.objetoDaMarca("99food"), "canal");
  assert.equal(coluna.objetoDaMarca("cozinha"), "cozinha");
  assert.equal(coluna.marcaApertada("canal", "99food"), "99food");
  assert.equal(coluna.marcaApertada("balcao", "ifood"), "balcao");
  assert.equal(t("cardapio.casa.coluna.faixa.rotulo"), "Quem recebe: ver como chega em cada lugar");
});

/*
 * Cena 4 (conceito 11): os pontos de TODOS os que receberam (cheios) acendem,
 * em fila; o vazado (vai ao publicar, ou enviado sem confirmacao) e o
 * tracejado (nao leva) ficam como estao (conceito 2.1). Numa mudanca de nome
 * acendem Loja, Balcao e Cozinha; o iFood fica vazado.
 */
test("os pontos que acendem: todos os cheios, nunca o vazado nem o tracejado", () => {
  const todas = ["loja", "balcao", "cozinha", "ifood", "99food"];
  const nome = alcanceDa(mudanca("field", "pizza", PIZZA_REAL, { name: "x" }, { name: PIZZA_REAL }), PUBLICA);
  assert.deepEqual(coluna.marcasQueAcendem(todas, nome.pontos), ["loja", "balcao", "cozinha"]);
  const descricao = alcanceDa(mudanca("description", "agua", "Agua", { description: "" }, { description: "x" }), PUBLICA);
  assert.deepEqual(coluna.marcasQueAcendem(todas, descricao.pontos), ["loja"], "o iFood vazado nao acende");
  const foto = alcanceDa(mudanca("image", "calzone", "Calzone", { imageUrl: null }, { imageUrl: "x" }), ctx({ conexoes: [IFOOD_PUBLICA, NOVENTA] }));
  assert.deepEqual(coluna.marcasQueAcendem(todas, foto.pontos), ["loja", "balcao"], "a 99Food tracejada nao acende");
  assert.deepEqual(coluna.marcasQueAcendem(todas, PONTOS_APAGADOS), []);
  assert.equal(coluna.PONTOS_QUE_ACENDEM, undefined, "nenhum teto de pontos: a fila e uma animacao de grupo");
});

test("o canal da ficha: a escolha, a conexao aberta, ou o iFood", () => {
  const conexoes = [IFOOD_PUBLICA, NOVENTA];
  assert.equal(coluna.canalDaFicha({ escolhido: "99food", conexaoDaFicha: null, conexoes }), "99food");
  assert.equal(coluna.canalDaFicha({ escolhido: null, conexaoDaFicha: "99-caserita", conexoes }), "99food");
  assert.equal(coluna.canalDaFicha({ escolhido: null, conexaoDaFicha: null, conexoes }), "ifood");
  assert.equal(coluna.canalDaFicha({ escolhido: null, conexaoDaFicha: null, conexoes: [NOVENTA] }), "99food");
});

test("os titulos e as dicas da coluna sao os da conceito", () => {
  const titulo = (marca) => t(coluna.TITULO_DO_OBJETO[marca]);
  const dica = (objeto) => t(coluna.DICA_DO_OBJETO[objeto]);
  assert.equal(titulo("loja"), pt("Como o cliente v[e^]"));
  assert.equal(titulo("balcao"), pt("Como o balc[a~]o v[e^]"));
  assert.equal(titulo("cozinha"), "Como a cozinha recebe");
  assert.equal(titulo("ifood"), "Como chega no iFood");
  assert.equal(titulo("99food"), "Como chega na 99Food");
  assert.equal(dica("loja"), "toque no celular para editar");
  assert.equal(dica("balcao"), pt("Novo pedido, Vender e gar[c,]om"));
  assert.equal(dica("cozinha"), "a comanda que imprime");
  assert.equal(dica("canal"), pt("regras de cada canal; n[a~]o [e'] a tela do iFood"));
});

/* ---------- a medida do celular (conceito 4.9) ---------- */

test("a 1920 x 1000: o celular inteiro a 0,828, moldura 339 x 715, nome a 14,1 px", () => {
  const medida = coluna.medidaDoCelular({ largura: 344, altura: 715 }, "larga");
  assert.equal(medida.forma, "inteiro");
  assert.equal(medida.escala.toFixed(3), "0.828");
  assert.equal(Math.round(coluna.MOLDURA.largura * medida.escala), 339);
  assert.equal(Math.round(coluna.MOLDURA.altura * medida.escala), 715);
  assert.equal((17 * medida.escala).toFixed(1), "14.1");
});

test("a 1366 x 768: o recorte de 312 x 483 a 0,871, nome a 14,8 px, cerca de 555 px de tela", () => {
  const medida = coluna.medidaDoCelular({ largura: 312, altura: 483 }, "media");
  assert.equal(medida.forma, "recorte");
  /* 312 / 358 = 0,8715...: a conceito escreve 0,871. */
  assert.equal(Math.floor(medida.escala * 1000) / 1000, 0.871);
  assert.equal(medida.escala, 312 / 358);
  assert.equal(medida.corte, 16);
  assert.equal(medida.largura, 312);
  assert.equal(medida.altura, 483);
  assert.equal((17 * medida.escala).toFixed(1), "14.8");
  assert.equal(Math.round(medida.altura / medida.escala), 554);
  /* O inteiro nessa caixa ficaria a 0,559: pequeno demais para editar. */
  assert.equal(coluna.escalaDoInteiro({ largura: 312, altura: 483 }).toFixed(3), "0.559");
});

test("a folha do celular: a tela na largura cheia, sem corte, no maximo 1", () => {
  const medida = coluna.medidaDoCelular({ largura: 358, altura: 600 }, "celular");
  assert.equal(medida.forma, "recorte");
  assert.equal(medida.corte, 0);
  assert.equal(medida.escala.toFixed(3), (358 / 390).toFixed(3));
  assert.equal(coluna.medidaDoCelular({ largura: 700, altura: 600 }, "celular").escala, 1);
  assert.deepEqual(coluna.medidaDoCelular(null, "larga"), { forma: "inteiro", escala: 1 });
});

/* ---------- a tela, o voltar e os colchetes ---------- */

const LUGAR = { pagina: null, produto: null, bloco: null, grupo: null };

test("a tela do celular: o produto aberto, o grupo da etapa e o 'voltar' so do celular", () => {
  const naLoja = (id) => id !== "fora";
  const aberto = { ...LUGAR, pagina: "produto", produto: "pizza", bloco: "complementos", grupo: "g-bordas" };
  assert.deepEqual(coluna.telaDoCelular({ lugar: aberto, marca: null, voltou: null, naLoja }), { produto: "pizza", grupoAtivo: "g-bordas" });
  assert.deepEqual(coluna.telaDoCelular({ lugar: aberto, marca: null, voltou: "pizza", naLoja }), { produto: null, grupoAtivo: null });
  const grupo = { tipo: "grupo", produto: "pizza", grupo: "g-grande" };
  assert.deepEqual(coluna.telaDoCelular({ lugar: LUGAR, marca: grupo, voltou: null, naLoja }), { produto: "pizza", grupoAtivo: "g-grande" });
  assert.deepEqual(coluna.telaDoCelular({ lugar: { ...LUGAR, pagina: "produto", produto: "fora" }, marca: null, voltou: null, naLoja }), {
    produto: null,
    grupoAtivo: null,
  });
  assert.deepEqual(coluna.telaDoCelular({ lugar: LUGAR, marca: { tipo: "produto", produto: "kuat" }, voltou: null, naLoja }), {
    produto: null,
    grupoAtivo: null,
  });
});

test("os colchetes: um conjunto por vez, no alvo certo", () => {
  const sel = (entrada) => coluna.seletorDosColchetes({ marca: null, bloco: null, selecionado: null, ehTrilho: () => false, ...entrada });
  const naTela = { produto: "pizza", grupoAtivo: null };
  assert.equal(sel({ tela: naTela, marca: { tipo: "opcao", produto: "pizza", grupo: "g", opcao: "o-1" } }), '[data-cdm-opcao="o-1"]');
  assert.equal(sel({ tela: { produto: "pizza", grupoAtivo: "g-bordas" } }), '[data-cdm-grupo="g-bordas"]');
  assert.equal(sel({ tela: naTela, bloco: "nome" }), '[data-cdm-topo="pizza"]');
  assert.equal(sel({ tela: naTela, bloco: "custo" }), null);
  const cardapio = { produto: null, grupoAtivo: null };
  assert.equal(sel({ tela: cardapio, marca: { tipo: "produto", produto: "kuat" } }), '[data-cdm-produto="kuat"]');
  assert.equal(sel({ tela: cardapio, marca: { tipo: "produto", produto: "pizza" }, ehTrilho: (id) => id === "pizza" }), '[data-cdm-trilho~="pizza"]');
  assert.equal(sel({ tela: cardapio, marca: { tipo: "trilho", produto: "pizza", grupo: "g" } }), '[data-cdm-trilho~="pizza"]');
  assert.equal(sel({ tela: cardapio, marca: { tipo: "categoria", categoria: "c-1" } }), '[data-cdm-categoria="c-1"]');
  assert.equal(sel({ tela: cardapio, selecionado: "kuat" }), '[data-cdm-produto="kuat"]');
  assert.equal(sel({ tela: cardapio }), null);
  assert.equal(sel({ tela: cardapio, selecionado: 'a"b' }), '[data-cdm-produto="a\\"b"]');
});

test("o produto do balcao, da comanda e da ficha", () => {
  const vitrine = { produtos: [{ id: "p1", categoriaId: "c1" }, { id: "p2", categoriaId: "c2" }] };
  assert.equal(coluna.produtoDaColuna({ pagina: "produto", produto: "x" }, null, vitrine), "x");
  assert.equal(coluna.produtoDaColuna(LUGAR, { tipo: "opcao", produto: "y", grupo: "g", opcao: "o" }, vitrine), "y");
  assert.equal(coluna.produtoDaColuna(LUGAR, { tipo: "categoria", categoria: "c2" }, vitrine), "p2");
  assert.equal(coluna.produtoDaColuna(LUGAR, null, vitrine), "p1");
  assert.equal(coluna.produtoDaColuna(LUGAR, null, { produtos: [] }), null);
});

/* ---------- a previa de preco ---------- */

test("a previa troca os precos no dado da vitrine, sem tocar no resto", () => {
  const produtos = [
    { id: "a", priceCents: 3490 },
    { id: "b", priceCents: 1000 },
  ];
  const grupos = new Map([["g", { id: "g", modifiers: [{ id: "o1", priceCents: 500 }, { id: "o2", priceCents: 700 }] }]]);
  const nada = dadoComPrevia(produtos, grupos, null);
  assert.ok(nada.produtos === produtos && nada.gruposPorId === grupos && !nada.mudou);
  const lote = dadoComPrevia(produtos, grupos, { origem: "lote", precos: new Map([["a", 3840], ["z", 10], ["b", -1]]) });
  assert.equal(lote.mudou, true);
  assert.deepEqual(lote.produtos.map((item) => item.priceCents), [3840, 1000]);
  assert.ok(lote.produtos[1] === produtos[1], "o produto que nao muda e o mesmo objeto");
  assert.deepEqual([...lote.alterados], ["a"]);
  const reajuste = dadoComPrevia(produtos, grupos, { origem: "reajuste", opcoes: new Map([["o2", 800]]) });
  assert.deepEqual(reajuste.gruposPorId.get("g").modifiers.map((item) => item.priceCents), [500, 800]);
  assert.ok(reajuste.produtos === produtos);
  const igual = dadoComPrevia(produtos, grupos, { origem: "lote", precos: new Map([["a", 3490]]) });
  assert.equal(igual.mudou, false);
});

test("a previa da ordem: a vitrine do celular segue o rascunho da secao; as outras secoes, os precos e a ordem de hoje ficam", () => {
  const categoria = (id, name, sortOrder) => ({ id, name, sortOrder, isActive: true, isFeatured: false, publicNote: null, brands: [], mainStoreHidden: false });
  const produto = (id, name, categoryId, sortOrder, extra = {}) => ({
    id,
    name,
    categoryId,
    sortOrder,
    type: "PREPARED",
    priceCents: 1000 + sortOrder,
    compareAtCents: null,
    description: null,
    imageUrl: null,
    isActive: true,
    isAvailable: true,
    kitchenStationId: null,
    kitchenStation: null,
    builderKind: "NONE",
    tags: [],
    modifierGroups: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  });
  const categorias = [categoria("c1", "Bebidas", 1), categoria("c2", "Pizzas", 2)];
  const produtos = [
    produto("a", "Coca", "c1", 0),
    produto("b", "Kuat", "c1", 1),
    produto("c", "Suco", "c1", 2),
    produto("x", "Fora", "c1", 3, { isActive: false }),
    produto("p", "Calabresa", "c2", 0),
    produto("q", "Mussarela", "c2", 1),
    produto("s", "Solto", null, 0),
    produto("t", "Avulso", null, 1),
  ];
  const grupos = new Map();
  const vitrineCom = (dado) =>
    montarVitrine({ produtos: dado.produtos, categorias, gruposPorId: dado.gruposPorId, pracas: [], marca: null, nomes: { outros: "Outros", unica: "Cardapio" }, agora: 0 });
  const daSecao = (vitrine, id) => vitrine.produtos.filter((item) => item.categoriaId === id).map((item) => item.id);
  const hoje = vitrineCom({ produtos, gruposPorId: grupos });
  assert.deepEqual(daSecao(hoje, "c1"), ["a", "b", "c"], "a ordem de hoje (o inativo nao aparece)");

  /* O rascunho da pagina Ordem: a secao inteira, o inativo inclusive. */
  const ordem = dadoComPrevia(produtos, grupos, { origem: "ordem", categoria: "c1", ids: ["c", "x", "a", "b"] });
  assert.equal(ordem.mudou, true);
  assert.deepEqual([...ordem.alterados].sort(), ["a", "b", "c", "x"], "os que mudaram de casa na secao");
  const comRascunho = vitrineCom(ordem);
  assert.deepEqual(daSecao(comRascunho, "c1"), ["c", "a", "b"], "o celular mostra a ordem do rascunho");
  assert.deepEqual(daSecao(comRascunho, "c2"), ["p", "q"], "a outra secao fica como esta");
  const precos = (vitrine) => Object.fromEntries(vitrine.produtos.map((item) => [item.id, item.precoCents]));
  assert.deepEqual(precos(comRascunho), precos(hoje), "nenhum preco muda");
  for (const id of ["p", "q", "s", "t"]) {
    assert.ok(ordem.produtos.find((item) => item.id === id) === produtos.find((item) => item.id === id), `${id}: o produto de fora da secao e o mesmo objeto`);
  }
  assert.ok(produtos.find((item) => item.id === "c").sortOrder === 2, "o dado da tela fica intocado");

  /* O rascunho igual a ordem de hoje: a vitrine de sempre serve. */
  const igual = dadoComPrevia(produtos, grupos, { origem: "ordem", categoria: "c1", ids: ["a", "b", "c", "x"] });
  assert.equal(igual.mudou, false);
  assert.ok(igual.produtos === produtos);

  /* O rascunho que nao nomeia um produto (nasceu noutra tela): ele vai para o fim, na ordem de hoje. */
  const semUm = dadoComPrevia(produtos, grupos, { origem: "ordem", categoria: "c1", ids: ["b", "a"] });
  assert.deepEqual(daSecao(vitrineCom(semUm), "c1"), ["b", "a", "c"]);

  /* "Sem categoria" (null) e a secao dos produtos sem categoria, no fim da loja principal. */
  const soltos = dadoComPrevia(produtos, grupos, { origem: "ordem", categoria: null, ids: ["t", "s"] });
  const vitrineDosSoltos = vitrineCom(soltos);
  assert.deepEqual(daSecao(vitrineDosSoltos, "__sem_categoria__"), ["t", "s"]);
  assert.deepEqual(daSecao(vitrineDosSoltos, "c1"), ["a", "b", "c"], "as secoes com categoria ficam");
});

test("a previa da ordem acende o selo do celular como a do lote: a nota do lugar e a previa, e a linha diz Previa - ainda nao salvo no lugar da frase", async () => {
  /* A previa que a pagina Ordem poe a cada troca (a secao inteira, na ordem do rascunho). */
  const daOrdem = { origem: "ordem", categoria: "c1", ids: ["c", "a", "b"] };
  const base = { objeto: "loja", previa: false, bloco: null, grupo: null, todas: null, pizza: false, semMarcas: false };
  /* Como a coluna liga a nota (ColunaDaCasa: `previa: Boolean(coluna.previa)`): toda previa da coluna acende o selo, a de ordem tambem. */
  const nota = notaDoLugar({ ...base, previa: Boolean(daOrdem) });
  assert.deepEqual(nota, { tipo: "previa" });
  /* A frase da ultima gravacao, que estaria na linha, sai enquanto a previa vale; o selo fica no lugar dela. */
  const pausa = mudanca("availability", "kuat", "Kuat 2 litros", { isAvailable: true }, { isAvailable: false });
  const alcance = alcanceDa(pausa, PUBLICA);
  const props = { alcance, acender: 1, opcoes: [], atual: null, aoTrocar: () => undefined, aoVerSeChegou: () => undefined };
  const comPrevia = await mount(LinhaDeAlcance, { ...props, nota });
  try {
    assert.equal(comPrevia.element.querySelector(".cdm-alcance__previa")?.textContent, t("cardapio.casa.coluna.previa"));
    assert.equal(textoVivo(comPrevia.element), "", "a frase da ultima gravacao sai enquanto a previa vale");
  } finally {
    await comPrevia.unmount();
  }
  /* Sem previa (salvou, desfez, a pagina saiu): o selo sai e a frase volta. */
  const semPrevia = await mount(LinhaDeAlcance, { ...props, nota: notaDoLugar(base) });
  try {
    assert.ok(semPrevia.element.querySelector(".cdm-alcance__previa") === null, "sem o selo");
    assert.equal(textoVivo(semPrevia.element), textoDoAlcance(alcance, t), "a frase volta");
  } finally {
    await semPrevia.unmount();
  }
});

/* ---------- o balcao, a comanda e a ficha ---------- */

const opcao = (id, name, priceCents, extra = {}) => ({ id, name, description: null, priceCents, isActive: true, sortOrder: 0, priceMultiplierBps: 10000, ...extra });
const grupoReal = (id, name, extra = {}) => ({
  id,
  name,
  description: null,
  minSelected: 0,
  maxSelected: 1,
  isRequired: false,
  isActive: true,
  builderRole: "STANDARD",
  pricingMode: "ADDITIVE",
  sortOrder: 0,
  modifiers: [],
  ...extra,
});

test("o cartao do balcao: etiquetas pelo grupo principal, 'a partir de' da loja e a acao", () => {
  const metades = grupoReal("m", "Escolha as Duas Metades", {
    builderRole: "HALVES",
    pricingMode: "MAX_OF_SELECTED",
    minSelected: 1,
    maxSelected: 2,
    isRequired: true,
    modifiers: [opcao("o1", "Abobrinha", 6290), opcao("o2", "Atum II", 7290), opcao("o3", "Alho", 6090, { isActive: false })],
  });
  const gruposPorId = new Map([[metades.id, metades]]);
  const pizza = {
    name: "Pizza Tradicional Grande (8 pedacos) - 1 ou 2 sabores",
    imageUrl: null,
    priceCents: 0,
    builderKind: "HALF_AND_HALF",
    isActive: true,
    isAvailable: true,
    modifierGroups: [{ id: "l", modifierGroupId: "m", modifierGroup: { id: "m" }, sortOrder: 0 }],
  };
  const cartao = cartaoDoBalcao(pizza, gruposPorId);
  assert.equal(cartao.nome, "Pizza Tradicional Grande (8 pedacos)");
  assert.deepEqual(cartao.etiquetas.map((etiqueta) => t(etiqueta.key, etiqueta.params)), ["2 sabores", "inteira ou meio a meio"]);
  assert.deepEqual(cartao.preco, { centavos: 6290, aPartir: true });
  assert.equal(cartao.acao, "montar");
  assert.equal(cartao.inicial, "P");
  const simples = cartaoDoBalcao({ name: "Kuat 2 litros", imageUrl: "https://x/k.webp", priceCents: 1200, builderKind: "NONE", isActive: true, isAvailable: true, modifierGroups: [] }, new Map());
  assert.deepEqual({ acao: simples.acao, etiquetas: simples.etiquetas.length, foto: simples.foto }, { acao: "mais", etiquetas: 0, foto: "https://x/k.webp" });
  const pausado = cartaoDoBalcao({ ...pizza, isAvailable: false }, gruposPorId);
  assert.equal(pausado.acao, "pausado");
  assert.equal(pausado.etiquetas.length, 0);
  assert.equal(nomeDoBalcao("Pizza Doce - 1 ou 2 sabores"), "Pizza Doce");
  assert.equal(nomeDoBalcao("Combo X"), "Combo X");
  assert.equal(t("cardapio.casa.coluna.balcao.nota"), pt("No gar[c,]om e em Vender, o nome e o pre[c,]o s[a~]o estes."));
});

test("a comanda: as primeiras escolhas obrigatorias, o tempo e a praca padrao", () => {
  const metades = grupoReal("m", "Metades", {
    builderRole: "HALVES",
    pricingMode: "MAX_OF_SELECTED",
    minSelected: 1,
    maxSelected: 2,
    isRequired: true,
    modifiers: [opcao("o1", "Abobrinha", 6290), opcao("o2", "Atum II", 7290)],
  });
  const borda = grupoReal("b", "Borda:", { isRequired: true, minSelected: 1, modifiers: [opcao("s", "sem borda", 0), opcao("c", "Catupiry", 900)] });
  const extra = grupoReal("x", "Adicionais", { modifiers: [opcao("bacon", "Bacon", 500)] });
  const gruposPorId = new Map([metades, borda, extra].map((grupo) => [grupo.id, grupo]));
  const produto = {
    preparationTimeMinutes: 25,
    modifierGroups: ["m", "b", "x"].map((id, indice) => ({ id: `l${id}`, modifierGroupId: id, modifierGroup: { id }, sortOrder: indice })),
  };
  const linhas = coluna.linhasDaComanda(produto, gruposPorId).map((linha) => t(linha.key, linha.params));
  /* A conceito: as duas metades, "Borda: Catupiry", "Tempo: 25 min" (o "sem borda" a loja ja escolhe). */
  assert.deepEqual(linhas, [pt("[1/2] Abobrinha [.] [1/2] Atum II"), "Borda: Catupiry", "Tempo: 25 min"]);
  assert.equal(t("cardapio.casa.coluna.comanda.item", { nome: "Pizza Tradicional Grande" }), pt("1[x] Pizza Tradicional Grande"));
  const pracas = [
    { id: "bar", name: "Bar", isActive: true },
    { id: "coz", name: "Cozinha", isActive: true, isDefault: true },
  ];
  assert.equal(coluna.pracaDaComanda({ kitchenStationId: null }, pracas).name, "Cozinha");
  assert.equal(coluna.pracaDaComanda({ kitchenStationId: "bar" }, pracas).name, "Bar");
  assert.equal(coluna.pracaDaComanda({ kitchenStationId: null }, []), null);
  assert.equal(t("cardapio.casa.coluna.comanda.nota"), "A comanda imprime o nome atual do produto.");
});

test("a ficha do canal: um bloco por conexao que vende, a 99Food corta na letra 50 e nao leva foto", () => {
  const conexoes = [
    { publicId: "ifood-dom", provedor: "ifood", papel: "publica", loja: "b-dom", nome: "iFood Dom" },
    { publicId: "ifood-cas", provedor: "ifood", papel: "so-pedidos", loja: null, nome: "iFood Caserita" },
    { publicId: "99-cas", provedor: "99food", papel: "so-pedidos", loja: null, nome: "99Food Caserita" },
    { publicId: "ifood-off", provedor: "ifood", papel: "desconectada", loja: null, nome: "iFood antigo" },
  ];
  const nome = "Combo Familia com Duas Pizzas Grandes e Refrigerante de 2 litros";
  const produto = { id: "p", name: nome, imageUrl: "https://x/p.webp", category: null };
  const blocos = blocosDaFicha(produto, conexoes, "99food");
  assert.deepEqual(blocos.map((bloco) => bloco.conexao.publicId), ["99-cas", "ifood-cas"]);
  assert.deepEqual(blocos[0].foto, { tipo: "naoLeva" });
  assert.deepEqual(blocos[1].foto, { tipo: "foto", url: "https://x/p.webp" });
  assert.equal(Array.from(blocos[0].nome.fica).length, NOME_MAX_99FOOD);
  assert.equal(blocos[0].nome.fica + blocos[0].nome.perde, nome);
  assert.deepEqual(blocos[1].nome, { fica: nome, perde: "" });
  assert.deepEqual(nomeNoCanal("Kuat", "99food"), { fica: "Kuat", perde: "" });
  assert.deepEqual(precoNoCanal(undefined, 6090), { centavos: 6090, origem: null });
  assert.deepEqual(precoNoCanal({ channelPriceCents: null }, 6090), { centavos: 6090, origem: "loja" });
  assert.deepEqual(precoNoCanal({ channelPriceCents: 6990 }, 6090), { centavos: 6990, origem: "proprio" });
  assert.deepEqual(precoNoCanal({ channelPriceCents: 0 }, 6090), { centavos: 0, origem: "proprio" }, "zero e preco decidido no canal");
  assert.deepEqual(
    regrasDaFicha(blocos).map((regra) => t(regra.key)),
    ["Pausa: pelo app do iFood, nesta conex[a~]o", "Meio a meio: a 99Food n[a~]o leva", "Nome, foto e descri[c,][a~]o: quando voc[e^] publicar"].map(pt),
  );
  /* Com um iFood que publica, a pausa vai sozinha (o pe da conceito 4.9). */
  assert.equal(
    t(regrasDaFicha([{ ...blocos[1], conexao: { ...blocos[1].conexao, papel: "publica" } }])[0].key),
    pt("Pausa: vai sozinha, se ele j[a'] est[a'] l[a']"),
  );
  /* A frase "Regras de cada canal..." mora so na cabeca da coluna (a dica do canal, acima): a ficha nao a repete. */
  assert.equal(t("cardapio.casa.coluna.ficha.precoIgual", { preco: "R$ 60,90" }), pt("R$ 60,90 [.] igual [a`] loja"));
  assert.equal(t("cardapio.casa.coluna.ficha.precoProprio", { preco: "R$ 69,90" }), pt("R$ 69,90 [.] pre[c,]o pr[o']prio"));
});

/*
 * As regras unicas que moram na ficha e que Canais e Produtos leem sem um
 * puxar o pedaco do outro: a 99Food que recebe o cardapio (o limite do nome e
 * as letras do bloco Canais do produto) e os produtos da lente (a lista de
 * Produtos e o cartao "Nomes que nao cabem"). Os numeros sao os de antes da
 * mudanca de casa: os mesmos do teste de Canais que monta o cartao e a lista
 * lado a lado (o da marca e o do cardapio sem categoria; nunca o fora do
 * cardapio nem o de outra loja).
 */
test("as regras unicas da ficha: a 99Food que recebe o cardapio e os produtos da lente", () => {
  assert.equal(recebeNa99Food({ provedor: "99food", papel: "so-pedidos" }), true);
  assert.equal(recebeNa99Food({ provedor: "99food", papel: "publica" }), true);
  assert.equal(recebeNa99Food({ provedor: "99food", papel: "com-erro" }), true, "com erro ainda recebe o cardapio");
  assert.equal(recebeNa99Food({ provedor: "99food", papel: "desconectada" }), false, "a desconectada nao corta nada");
  assert.equal(recebeNa99Food({ provedor: "ifood", papel: "publica" }), false, "o iFood nao e a 99Food");
  assert.equal(recebeNa99Food({ provedor: "outro", papel: "so-pedidos" }), false);
  /* O limite do nome le a mesma regra: so a 99Food que recebe corta na 50. */
  const lente = { id: null, todas: false };
  assert.equal(limiteDaLente([{ provedor: "99food", papel: "com-erro", loja: null }], lente, true), NOME_MAX_99FOOD);
  assert.equal(limiteDaLente([{ provedor: "99food", papel: "desconectada", loja: null }], lente, true), 100);
  assert.equal(limiteDaLente([{ provedor: "ifood", papel: "publica", loja: null }], lente, true), 100);

  const produto = (id, extra = {}) => ({ id, name: `Combo ${id}`, isActive: true, categoryId: "c-dom", ...extra });
  const daMarca = produto("a");
  const semCategoria = produto("b", { categoryId: null });
  const foraDoCardapio = produto("c", { categoryId: null, isActive: false });
  const deOutraLoja = produto("d", { categoryId: "c-sab" });
  const todos = [daMarca, semCategoria, foraDoCardapio, deOutraLoja];
  const ids = (entrada) => produtosDaLente(entrada).map((item) => item.id);
  assert.deepEqual(ids({ produtos: [daMarca], todos, marca: "b-dom" }), ["a", "b"], "numa marca: os dela e os do cardapio sem categoria, que ela perde");
  assert.deepEqual(ids({ produtos: [daMarca, semCategoria], todos, marca: "b-dom" }), ["a", "b"], "sem repetir o que o recorte ja tem");
  assert.deepEqual(ids({ produtos: [daMarca], todos, marca: null }), ["a"], "em Todas as marcas, so o recorte da lente");
  assert.deepEqual(ids({ produtos: [daMarca], todos, marca: MAIN_STORE_ID }), ["a"], "na loja principal, so o recorte da lente");
});

/* ---------- o catalogo da coluna nos dois idiomas ---------- */

test("o ramo da coluna tem as mesmas chaves nos dois idiomas, todas com texto", async () => {
  const folhas = (valor, prefixo = "", saida = []) => {
    for (const [chave, filho] of Object.entries(valor)) {
      const caminho = prefixo ? `${prefixo}.${chave}` : chave;
      if (filho && typeof filho === "object") folhas(filho, caminho, saida);
      else saida.push([caminho, filho]);
    }
    return saida;
  };
  const ptColuna = (await import("../i18n/locales/parts/cardapio-casa/coluna.pt-BR.ts")).default;
  const enColuna = (await import("../i18n/locales/parts/cardapio-casa/coluna.en-US.ts")).default;
  const chavesPt = folhas(ptColuna).map(([chave]) => chave).sort();
  assert.deepEqual(chavesPt, folhas(enColuna).map(([chave]) => chave).sort());
  for (const [chave, texto] of [...folhas(ptColuna), ...folhas(enColuna)]) {
    assert.ok(typeof texto === "string" && texto.trim().length > 0, chave);
    assert.doesNotMatch(texto, /confirmad|confirmed/i, `${chave}: enviado nunca vira confirmado`);
  }
  assert.ok(ptCardapio.cardapio.casa.coluna === ptColuna, "o ramo chega a cardapio.casa.coluna");
});
