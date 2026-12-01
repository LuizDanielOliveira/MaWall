import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { React, act, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * SABORES (pacote P5; conceito 4.4 e 6; plano 3, P5 "Pronto quando").
 *
 * Tudo com os numeros reais do banco e os modulos de verdade da area:
 *   - as familias da Caserita saem dos dados: "Tradicional | Doce", com as
 *     colunas Grande, Pequena e Calzone (o rotulo vem do nome do grupo);
 *   - os 75 sabores da Tradicional Grande (73 a venda) ficam todos na grade,
 *     sem pagina e sem corte (a busca vazia devolve tudo; "cala" acha as
 *     calabresas da tarefa 5);
 *   - a conta da pizza (a regra do servidor, `getSelectedModifiersTotal`):
 *     1/2 Abobrinha R$ 62,90 + 1/2 Atum II R$ 72,90 -> "O cliente paga R$
 *     72,90"; a lista de 1 sabor; o Tamanho com multiplicador ("Camarao R$
 *     18,00 x 1,6 = R$ 28,80" -> "O cliente paga R$ 148,70"), com as frases
 *     lidas do catalogo pt-BR de verdade;
 *   - o menor valor da conta e o "a partir de" do espelho (`aPartirDeCents`,
 *     a conta da loja): a mesma regra, nunca duas;
 *   - o reajuste da tarefa 9 ("Subir 10 % os sabores doces da Pequena" ->
 *     "Aplicar nos 21") e a trava de preco zero;
 *   - as faixas da loja ("Classica", "Da casa", "Especial") e o preco digitado
 *     que muda a faixa ao vivo;
 *   - a venda da linha ("Em 2 de 3"), o artigo do rotulo ("So na Grande", "So
 *     no Calzone");
 *   - a cena 6 nos componentes de verdade: "O cliente paga" troca so o trecho
 *     que mudou, num elemento so (R$ 9,90 -> R$ 148,70 continua um), e com o
 *     mesmo sabor nas duas metades so a metade escolhida entra na mola (o teto
 *     de 3 elementos com transform da conceito 11);
 *   - a celula SABOR da grade do computador montada de verdade (decisao A da
 *     observacao 8): o topo so com o nome, o selo da faixa sempre na 2a linha,
 *     nenhum "Por foto" escrito (a miniatura e o botao, com o nome acessivel),
 *     e a fase do envio no lugar do selo enquanto a foto sobe.
 * O recorte da Caserita esta congelado aqui (a bancada mora fora do git);
 * onde a bancada existe, um teste confere que ele e o mesmo do data.json. Os
 * textos esperados estao escritos a mao (acentos por codigo: arquivo de teste
 * so leva ASCII), nunca lidos do catalogo. So texto, numero e booleano nos
 * asserts.
 */
registerTsxHooks();

const familias = await import("../features/cardapio/casa/areas/sabores/familias.ts");
const grade = await import("../features/cardapio/casa/areas/sabores/grade.ts");
const conta = await import("../features/cardapio/casa/areas/sabores/conta-da-pizza.ts");
const reajuste = await import("../features/cardapio/casa/areas/sabores/reajuste-da-grade.ts");
const { faixasDaLista, ROTULO_DA_FAIXA } = await import("../features/cardapio/casa/areas/sabores/faixas.ts");
const { aPartirDeCents, gruposNaLoja } = await import("../features/cardapio/casa/espelho/espelho-vitrine.ts");
const formatadores = await import("../ui/formatters.ts");
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { formatMoney } = await import("../features/cardapio/model/dinheiro.ts");

/* O catalogo pt-BR de verdade (o mesmo que a tela carrega com o Cardapio). */
const { default: i18next } = await import("i18next");
const { default: ptCardapio } = await import("../i18n/locales/parts/pt-BR.cardapio.ts");
const i18n = i18next.createInstance();
await i18n.init({
  lng: "pt-BR",
  fallbackLng: false,
  resources: { "pt-BR": { translation: ptCardapio } },
  interpolation: { escapeValue: false },
  returnNull: false,
});
const t = (chave, params) => {
  assert.ok(i18n.exists(chave, params), `chave sem texto no catalogo: ${chave}`);
  return i18n.t(chave, params);
};

/* Os acentos por codigo (este arquivo so leva ASCII). */
const LETRA = { "a~": 0xe3, "o~": 0xf5, "a'": 0xe1, "a`": 0xe0, "e'": 0xe9, "i'": 0xed, "o'": 0xf3, "o^": 0xf4, "c,": 0xe7, x: 0xd7 };
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
/* O formatador da casa escreve "R$" e o valor com o espaco fino que nao quebra. */
const ESPACO_DURO = new RegExp(String.fromCharCode(0xa0), "g");
const dinheiro = (centavos) => formatMoney(centavos).replace(ESPACO_DURO, " ");

/* --------------------- o recorte congelado da Caserita --------------------- */

/*
 * As listas de sabores da Caserita (e a "Massa e borda" das pizzas), tiradas do
 * data.json da bancada em 30/11. Nome com acento em percent-encoding (volta
 * por decodeURIComponent).
 */
const CASERITA_SABORES = {
  /* [id, nome] */
  cats: [["casc0", "Pizzas Tradicionais"], ["casc1", "Pizzas Doces"], ["casc2", "Calzones"], ["casc3", "Bebidas"]],
  /* [id, categoria, nome, meio a meio, grupos] */
  products: [
    ["p0", "casc0", "Pizza Tradicional Grande (8 peda%C3%A7os) - 1 ou 2 sabores", 1, ["g0", "g1"]],
    ["p1", "casc0", "Pizza Tradicional Pequena (4 peda%C3%A7os)", 0, ["g2", "g1"]],
    ["p2", "casc1", "Pizza Doce Grande (8 peda%C3%A7os) - 1 ou 2 sabores", 1, ["g3"]],
    ["p3", "casc1", "Pizza Doce Pequena (4 peda%C3%A7os)", 0, ["g4"]],
    ["p4", "casc2", "Calzone Tradicional", 0, ["g5"]],
    ["p5", "casc2", "Calzone Doce", 0, ["g6"]],
  ],
  /* [id, nome, papel, min, max, cobranca, [[id, nome, preco, ligada], ...]] (todos obrigatorios e ligados) */
  groups: [
    ["g0", "Sabores tradicionais (grande)", "HALVES", 1, 2, "MAX", [
      ["o0", "Abobrinha", 6290, 1],
      ["o1", "Alemanha", 6290, 1],
      ["o2", "Alho", 6090, 1],
      ["o3", "Alho Por%C3%B3", 4800, 0],
      ["o4", "Andorra", 6490, 1],
      ["o5", "Atum II", 7290, 1],
      ["o6", "Atum Especial", 7690, 1],
      ["o7", "Bacon", 6390, 1],
      ["o8", "Baiana", 6690, 1],
      ["o9", "Batata andina", 7090, 1],
      ["o10", "Batatinha cozida 1,2,3", 7290, 1],
      ["o11", "Bauru", 6090, 1],
      ["o12", "Bauru Especial", 7500, 1],
      ["o13", "Beringela", 5400, 0],
      ["o14", "Br%C3%B3colis com Mussarela", 6690, 1],
      ["o15", "Calabresa I", 6090, 1],
      ["o16", "Calabresa II", 6490, 1],
      ["o17", "Calabresa com Catupiry", 6690, 1],
      ["o18", "Calafrango", 7490, 1],
      ["o19", "5 Queijos", 8290, 1],
      ["o20", "Comendatore", 6290, 1],
      ["o21", "2 Queijos", 6690, 1],
      ["o22", "Caseritta", 8490, 1],
      ["o23", "Francesa 1", 6290, 1],
      ["o24", "Frango com Catupiry", 7090, 1],
      ["o25", "Frango com Mussarela", 6290, 1],
      ["o26", "Holanda", 6690, 1],
      ["o27", "Inglaterra", 7290, 1],
      ["o28", "Jardineira", 6490, 1],
      ["o29", "Lombo com Mussarela", 6390, 1],
      ["o30", "Lombo especial", 7490, 1],
      ["o31", "Marguerita", 6690, 1],
      ["o32", "Marseille", 6690, 1],
      ["o33", "Milho com Mussarela", 6090, 1],
      ["o34", "Milho verde especial", 7090, 1],
      ["o35", "Mussarela", 6290, 1],
      ["o36", "Napolitana", 6290, 1],
      ["o37", "Palmito especial", 7490, 1],
      ["o38", "Pepperoni com Mussarela", 7590, 1],
      ["o39", "Pepperoni especial", 7890, 1],
      ["o40", "Peruana", 6400, 1],
      ["o41", "Portugal", 7290, 1],
      ["o42", "Portuguesa com Mussarela", 6990, 1],
      ["o43", "Portuguesa 2", 6990, 1],
      ["o44", "Portuguesa 3", 7290, 1],
      ["o45", "Portuguesa especial", 7990, 1],
      ["o46", "Quatrino", 6400, 1],
      ["o47", "4 Queijos", 7290, 1],
      ["o48", "Quatro queijos com frango", 7990, 1],
      ["o49", "Romana", 7990, 1],
      ["o50", "San Marino", 6900, 1],
      ["o51", "Sorocabana", 6300, 1],
      ["o52", "Toscana", 6290, 1],
      ["o53", "3 Queijos", 6690, 1],
      ["o54", "Vars%C3%B3via", 6090, 1],
      ["o55", "Vegetariana", 7490, 1],
      ["o56", "Americana", 7290, 1],
      ["o57", "Batata Frita com Catupiry", 7090, 1],
      ["o58", "Batata Frita com Cheddar", 7090, 1],
      ["o59", "Br%C3%B3colis com Catupiry", 7290, 1],
      ["o60", "Doritos e Cheddar", 8490, 1],
      ["o61", "Franbacon", 7090, 1],
      ["o62", "Francheddar", 8490, 1],
      ["o63", "Hot Dog", 7290, 1],
      ["o64", "Milho com Catupiry", 6390, 1],
      ["o65", "Moda da Casa", 8290, 1],
      ["o66", "Moda do Chef", 7090, 1],
      ["o67", "Palmito", 6990, 1],
      ["o68", "Peito de Peru com Mussarela", 6690, 1],
      ["o69", "Peito de Peru Especial", 7890, 1],
      ["o70", "Pepperoni com Catupiry", 7590, 1],
      ["o71", "Portuguesa com Catupiry", 7490, 1],
      ["o72", "R%C3%BAcula", 6890, 1],
      ["o73", "Strogonoff de Frango", 7490, 1],
      ["o74", "Tomate Seco", 6890, 1],
    ]],
    ["g1", "Massa e borda", "STANDARD", 1, 1, "ADD", [
      ["o75", "Massa Tradicional + Borda Tradicional", 0, 1],
      ["o76", "Massa Tradicional + Borda Cheddar Cremoso", 1500, 1],
      ["o77", "Massa Tradicional + Borda Chocolate Branco", 1500, 1],
      ["o78", "Massa Tradicional + Borda Chocolate Preto", 1500, 1],
      ["o79", "Massa Tradicional + Borda Cream Cheese", 1500, 1],
      ["o80", "Massa Tradicional + Borda Catupiry Cremoso", 1500, 1],
      ["o81", "Massa Tradicional + Borda Mussarela", 2500, 1],
    ]],
    ["g2", "Sabores tradicionais (pequena)", "STANDARD", 1, 1, "ADD", [
      ["o82", "Abobrinha", 3900, 1],
      ["o83", "Alemanha", 4700, 1],
      ["o84", "Alho e %C3%B3leo", 3400, 1],
      ["o85", "Andorra", 4700, 1],
      ["o86", "Atum", 4600, 1],
      ["o87", "Atum Especial", 5000, 1],
      ["o88", "Bacon", 4200, 1],
      ["o89", "Baiana", 3800, 1],
      ["o90", "Batata andina", 5400, 1],
      ["o91", "Batatinha cozida 1,2,3", 4300, 1],
      ["o92", "Bauru", 4300, 1],
      ["o93", "Bauru Especial", 5300, 1],
      ["o94", "Beringela", 5800, 0],
      ["o95", "Br%C3%B3colis com bacon", 4500, 1],
      ["o96", "Calabresa 1", 3200, 1],
      ["o97", "Calabresa 2", 4500, 1],
      ["o98", "Calacatu", 4500, 1],
      ["o99", "Cinco queijos", 5100, 1],
      ["o100", "Comendatore", 4300, 1],
      ["o101", "Dois Queijos", 4000, 1],
      ["o102", "Caseritta", 5400, 1],
      ["o103", "Francesa", 4700, 1],
      ["o104", "Frango Catupiry", 4200, 1],
      ["o105", "Frango com Mussarela", 4400, 1],
      ["o106", "Holanda", 4900, 1],
      ["o107", "Inglaterra", 4900, 1],
      ["o108", "Jardineira", 4600, 1],
      ["o109", "Lombo", 4800, 1],
      ["o110", "Lombo especial", 5200, 1],
      ["o111", "Marguerita", 3900, 1],
      ["o112", "Marseille", 4900, 1],
      ["o113", "Milho verde", 3900, 1],
      ["o114", "Milho verde especial", 5200, 1],
      ["o115", "Mu%C3%A7arela", 3400, 1],
      ["o116", "Napolitana", 3700, 1],
      ["o117", "Palmito especial", 5700, 1],
      ["o118", "Pepperoni", 4700, 1],
      ["o119", "Pepperoni especial", 5700, 1],
      ["o120", "Peruana", 4900, 1],
      ["o121", "Portugal", 5100, 1],
      ["o122", "Portuguesa 1", 4600, 1],
      ["o123", "Portuguesa 2", 4900, 1],
      ["o124", "Portuguesa 3", 5300, 1],
      ["o125", "Portuguesa especial", 6400, 1],
      ["o126", "Quatrino", 4900, 1],
      ["o127", "Quatro queijos", 4900, 1],
      ["o128", "Quatro queijos com frango", 5400, 1],
      ["o129", "Romana", 5600, 1],
      ["o130", "San Marino", 5400, 1],
      ["o131", "Sorocabana", 4800, 1],
      ["o132", "Toscana", 4400, 1],
      ["o133", "Tr%C3%AAs queijos", 4400, 1],
      ["o134", "Vars%C3%B3via", 4400, 1],
      ["o135", "Vegetariana", 4700, 1],
    ]],
    ["g3", "Sabores doces (grande)", "HALVES", 1, 2, "MAX", [
      ["o136", "Abacaxi", 5200, 1],
      ["o137", "Banana especial", 8290, 1],
      ["o138", "Banana nevada", 6390, 1],
      ["o139", "Banoffee", 5200, 1],
      ["o140", "Bombocado", 5400, 1],
      ["o141", "Brigadeiro", 8090, 1],
      ["o142", "Caribe", 5600, 1],
      ["o143", "Caribe 2", 5800, 1],
      ["o144", "Charge", 5900, 1],
      ["o145", "Choconinho", 9600, 1],
      ["o146", "Kit Kat", 8790, 1],
      ["o147", "M&M", 7000, 1],
      ["o148", "Negresco", 8490, 1],
      ["o149", "Ouro Branco", 7000, 1],
      ["o150", "Pa%C3%A7oquita", 8490, 1],
      ["o151", "Prest%C3%ADgio", 8090, 1],
      ["o152", "Queijadinha", 6500, 1],
      ["o153", "Romeu e Julieta", 8090, 1],
      ["o154", "Sensa%C3%A7%C3%A3o", 7100, 1],
      ["o155", "Sonho de Valsa", 8790, 1],
      ["o156", "Trento", 6900, 1],
      ["o157", "Banana", 8490, 1],
      ["o158", "Banana com Nutella", 10490, 1],
      ["o159", "Bis", 8490, 1],
      ["o160", "Confeti", 8290, 1],
      ["o161", "Kinder Bueno", 12890, 1],
      ["o162", "Kinder Ovo Edi%C3%A7%C3%A3o Limitada", 11490, 1],
      ["o163", "Mineirinha", 8790, 1],
      ["o164", "Ovomaltine", 10290, 1],
      ["o165", "Raffaello", 8990, 1],
    ]],
    ["g4", "Sabores doces (pequena)", "STANDARD", 1, 1, "ADD", [
      ["o166", "Abacaxi", 4700, 1],
      ["o167", "Banana especial", 5100, 1],
      ["o168", "Banana nevada", 4700, 1],
      ["o169", "Banoffee", 4900, 1],
      ["o170", "Bombocado", 4300, 1],
      ["o171", "Brigadeiro", 4800, 1],
      ["o172", "Caribe", 5100, 1],
      ["o173", "Caribe 2", 5900, 1],
      ["o174", "Charge", 5400, 1],
      ["o175", "Choconinho", 7100, 1],
      ["o176", "Kitkat", 6500, 1],
      ["o177", "M&M", 6900, 1],
      ["o178", "Negresco", 5600, 1],
      ["o179", "Ouro Branco", 6500, 1],
      ["o180", "Pa%C3%A7oquinha", 6200, 1],
      ["o181", "Prest%C3%ADgio", 4800, 1],
      ["o182", "Queijadinha", 5300, 1],
      ["o183", "Romeu e Julieta", 5700, 1],
      ["o184", "Sensa%C3%A7%C3%A3o", 7000, 1],
      ["o185", "Sonho de Valsa", 6200, 1],
      ["o186", "Trento", 5800, 1],
    ]],
    ["g5", "Sabores calzone tradicional", "STANDARD", 1, 1, "ADD", [
      ["o187", "Abobrinha", 5800, 1],
      ["o188", "Alemanha", 6300, 1],
      ["o189", "Alho e %C3%B3leo", 6300, 1],
      ["o190", "Alho Por%C3%B3", 5000, 0],
      ["o191", "Andorra", 6200, 1],
      ["o192", "Atum", 4900, 1],
      ["o193", "Atum Especial", 7500, 1],
      ["o194", "Bacon", 5800, 1],
      ["o195", "Baiana", 5100, 1],
      ["o196", "Batata andina", 7000, 1],
      ["o197", "Batatinha cozida 1,2,3", 5900, 1],
      ["o198", "Bauru", 5900, 1],
      ["o199", "Bauru Especial", 7600, 1],
      ["o200", "Beringela", 5500, 0],
      ["o201", "Br%C3%B3colis com bacon", 6100, 1],
      ["o202", "Calabresa 1", 4800, 1],
      ["o203", "Calabresa 2", 6000, 1],
      ["o204", "Calacatu", 6000, 1],
      ["o205", "Calafrango", 5100, 1],
      ["o206", "Cinco queijos", 6700, 1],
      ["o207", "Comendatore", 5900, 1],
      ["o208", "Dois Queijos", 5600, 1],
      ["o209", "Caseritta", 8400, 1],
      ["o210", "Francesa", 6300, 1],
      ["o211", "Frango Catupiry", 5800, 1],
      ["o212", "Frango com Mussarela", 6000, 1],
      ["o213", "Holanda", 6500, 1],
      ["o214", "Inglaterra", 6500, 1],
      ["o215", "Jardineira", 6200, 1],
      ["o216", "Lombo", 6400, 1],
      ["o217", "Lombo especial", 6800, 1],
      ["o218", "Marguerita", 5500, 1],
      ["o219", "Marseille", 6500, 1],
      ["o220", "Milho verde", 6800, 1],
      ["o221", "Milho verde especial", 6800, 1],
      ["o222", "Mussarela", 5000, 1],
      ["o223", "Napolitana", 5300, 1],
      ["o224", "Oriental", 6900, 1],
      ["o225", "Palmito especial", 7300, 1],
      ["o226", "Pepperoni", 6300, 1],
      ["o227", "Pepperoni especial", 7300, 1],
      ["o228", "Peruana", 6500, 1],
      ["o229", "Portugal", 6700, 1],
      ["o230", "Portuguesa 1", 6200, 1],
      ["o231", "Portuguesa 2", 6500, 1],
      ["o232", "Portuguesa 3", 6900, 1],
      ["o233", "Portuguesa especial", 8000, 1],
      ["o234", "Quatrino", 6500, 1],
      ["o235", "Quatro queijos", 6500, 1],
      ["o236", "Quatro queijos com frango", 7000, 1],
      ["o237", "Romana", 7200, 1],
      ["o238", "San Marino", 7000, 1],
      ["o239", "Sorocabana", 6400, 1],
      ["o240", "Toscana", 6000, 1],
      ["o241", "Tr%C3%AAs queijos", 6000, 1],
      ["o242", "Vars%C3%B3via", 6000, 1],
      ["o243", "Vegetariana", 6300, 1],
    ]],
    ["g6", "Sabores calzone doce", "STANDARD", 1, 1, "ADD", [
      ["o244", "Banana especial", 5600, 1],
      ["o245", "Banana nevada", 5300, 1],
      ["o246", "Banoffee", 5300, 1],
      ["o247", "Bombocado", 5500, 1],
      ["o248", "Brigadeiro", 5300, 1],
      ["o249", "Caribe", 5700, 1],
      ["o250", "Caribe 2", 5900, 1],
      ["o251", "Charge", 6000, 1],
      ["o252", "Choconinho", 9700, 1],
      ["o253", "Kitkat", 7100, 1],
      ["o254", "M&M", 7100, 1],
      ["o255", "Negresco", 6200, 1],
      ["o256", "Ouro Branco", 7100, 1],
      ["o257", "Pa%C3%A7oquinha", 5400, 1],
      ["o258", "Prest%C3%ADgio", 6200, 1],
      ["o259", "Queijadinha", 6600, 1],
      ["o260", "Romeu e Julieta", 6100, 1],
      ["o261", "Sensa%C3%A7%C3%A3o", 7200, 1],
      ["o262", "Sonho de Valsa", 7400, 1],
      ["o263", "Trento", 7000, 1],
    ]],
  ],
};

const dec = (texto) => decodeURIComponent(texto);

function montarCaserita(mudar = (grupo) => grupo) {
  const categorias = CASERITA_SABORES.cats.map(([id, nome], indice) => ({
    id,
    name: dec(nome),
    sortOrder: indice + 1,
    isActive: true,
    brands: [],
    mainStoreHidden: false,
  }));
  const grupos = CASERITA_SABORES.groups.map(([id, nome, papel, min, max, cobranca, opcoes]) =>
    mudar({
      id,
      name: dec(nome),
      description: null,
      builderRole: papel,
      minSelected: min,
      maxSelected: max,
      isRequired: true,
      isActive: true,
      sortOrder: 0,
      pricingMode: cobranca === "MAX" ? "MAX_OF_SELECTED" : "ADDITIVE",
      modifiers: opcoes.map(([idDaOpcao, nomeDaOpcao, preco, ligada], posicao) => ({
        id: idDaOpcao,
        modifierGroupId: id,
        name: dec(nomeDaOpcao),
        description: null,
        priceCents: preco,
        priceMultiplierBps: 10000,
        isActive: ligada === 1,
        sortOrder: posicao,
        imageUrl: null,
      })),
    }),
  );
  const gruposPorId = new Map(grupos.map((grupo) => [grupo.id, grupo]));
  const produtos = CASERITA_SABORES.products.map(([id, categoria, nome, meio, ids], posicao) => ({
    id,
    name: dec(nome),
    categoryId: categoria,
    category: { id: categoria, brands: [], mainStoreHidden: false },
    isActive: true,
    isAvailable: true,
    priceCents: 0,
    sortOrder: posicao,
    type: "SIMPLE",
    builderKind: meio === 1 ? "HALF_AND_HALF" : "NONE",
    modifierGroups: ids.map((idDoGrupo, ordem) => ({ id: `${id}-${idDoGrupo}`, modifierGroupId: idDoGrupo, sortOrder: ordem, modifierGroup: { id: idDoGrupo } })),
  }));
  return { categorias, grupos, gruposPorId, produtos };
}

function familiasDa(dados) {
  const listas = familias.listasDaLoja({ produtos: dados.produtos, categorias: dados.categorias, gruposPorId: dados.gruposPorId });
  return familias.familiasDe(listas).map((familia) => {
    const rotulos = familias.rotulosDasListas(familia.listas, familia.nome);
    return { familia, colunas: grade.colunasDaFamilia(familia, rotulos) };
  });
}

const opcaoPorNome = (grupo, nome) => {
  const opcao = grupo.modifiers.find((item) => item.name === nome);
  assert.ok(opcao, `sem a opcao ${nome} em ${grupo.name}`);
  return opcao;
};

/* ------------------------------- familias ---------------------------------- */

test("as familias da Caserita saem dos dados: Tradicional | Doce, com Grande, Pequena e Calzone", () => {
  const [tradicional, doce, ...sobra] = familiasDa(montarCaserita());
  assert.equal(sobra.length, 0);
  assert.equal(tradicional.familia.nome, "Tradicional");
  assert.equal(doce.familia.nome, "Doce");
  assert.deepEqual(
    tradicional.colunas.map((coluna) => [coluna.id, coluna.rotulo, coluna.genero]),
    [
      ["g0", "Grande", "a"],
      ["g2", "Pequena", "a"],
      ["g5", "Calzone", "o"],
    ],
  );
  assert.deepEqual(
    doce.colunas.map((coluna) => [coluna.id, coluna.rotulo]),
    [
      ["g3", "Grande"],
      ["g4", "Pequena"],
      ["g6", "Calzone"],
    ],
  );
  // O artigo do rotulo vai para a frase da chave: "So na Grande", "So no Calzone".
  assert.equal(t("cardapio.casa.sabores.pausar.soNaA", { lista: "Grande" }), pt("S[o'] na Grande"));
  assert.equal(t("cardapio.casa.sabores.pausar.soNoO", { lista: "Calzone" }), pt("S[o'] no Calzone"));
  // A borda ("Massa e borda") nunca entra em Sabores.
  const ids = [tradicional, doce].flatMap((item) => item.colunas.map((coluna) => coluna.id));
  assert.ok(!ids.includes("g1"));
});

test("o Tentar de novo da foto do sabor acha a familia da loja que usa a lista, e nunca o sabor de mesmo nome da outra marca", async () => {
  const { saborNaFamilia, celulasNaFamilia } = await import("../features/cardapio/casa/areas/sabores/use-sabores.ts");
  const caserita = montarCaserita();
  /* A Dom Vitorio: as mesmas listas e os mesmos sabores, com ids proprios e a categoria so na marca. */
  const dom = montarCaserita((grupo) => ({
    ...grupo,
    id: `d-${grupo.id}`,
    modifiers: grupo.modifiers.map((opcao) => ({ ...opcao, id: `d-${opcao.id}`, modifierGroupId: `d-${grupo.id}` })),
  }));
  const daDom = dom.produtos.map((produto) => ({
    ...produto,
    id: `d-${produto.id}`,
    categoryId: `d-${produto.categoryId}`,
    category: { id: `d-${produto.categoryId}`, brands: [{ brandId: "b-dom" }], mainStoreHidden: true },
    modifierGroups: produto.modifierGroups.map((vinculo) => ({
      ...vinculo,
      id: `d-${vinculo.id}`,
      modifierGroupId: `d-${vinculo.modifierGroupId}`,
      modifierGroup: { id: `d-${vinculo.modifierGroupId}` },
    })),
  }));
  const categoriasDaDom = dom.categorias.map((categoria) => ({ ...categoria, id: `d-${categoria.id}`, brands: [{ brandId: "b-dom" }], mainStoreHidden: true }));
  const dados = {
    lens: { enabled: true, brands: [{ id: "b-dom" }] },
    allProducts: [...caserita.produtos, ...daDom],
    allCategories: [...caserita.categorias, ...categoriasDaDom],
    groupsById: new Map([...caserita.gruposPorId, ...dom.gruposPorId]),
  };
  /* Um sabor que esta nas tres listas da Tradicional (Grande, Pequena e Calzone). */
  const [tradicional] = familiasDa(caserita);
  const linhaCheia = grade.linhasDaGrade(tradicional.colunas).find((linha) => ["g0", "g2", "g5"].every((id) => linha.cells[id]));
  assert.ok(linhaCheia, "a Caserita tem sabor nas tres listas");
  const sabor = linhaCheia.cells.g0;

  const daCaserita = saborNaFamilia(dados, "g0", sabor.id);
  assert.ok(daCaserita, "acha a familia da Caserita");
  assert.deepEqual(
    daCaserita.familia.map((coluna) => coluna.id),
    ["g0", "g2", "g5"],
    "a familia Tradicional da Caserita: Grande, Pequena e Calzone, nenhuma lista da Dom",
  );
  const celulas = celulasNaFamilia(daCaserita.linha, daCaserita.familia);
  assert.deepEqual(
    celulas.map((celula) => celula.coluna.id),
    ["g0", "g2", "g5"],
    `a foto de ${sabor.name} vale nas tres listas`,
  );
  assert.ok(
    celulas.every((celula) => !celula.opcao.id.startsWith("d-")),
    "so as opcoes da Caserita",
  );

  const daDomVitorio = saborNaFamilia(dados, "d-g0", `d-${sabor.id}`);
  assert.ok(daDomVitorio, "acha a familia da Dom Vitorio");
  const celulasDaDom = celulasNaFamilia(daDomVitorio.linha, daDomVitorio.familia);
  assert.equal(celulasDaDom.length, 3, "as tres listas da Dom");
  assert.ok(
    celulasDaDom.every((celula) => celula.opcao.id.startsWith("d-")),
    "a foto do sabor da Dom nunca vai ao sabor de mesmo nome da Caserita",
  );
  assert.equal(saborNaFamilia(dados, "g0", "nao-existe"), null, "a opcao que nao esta na lista: null (o reenvio simples cuida)");
});

test("os 75 sabores da Tradicional Grande ficam na grade inteira, sem pagina e sem corte", () => {
  const [tradicional] = familiasDa(montarCaserita());
  const linhas = grade.linhasDaGrade(tradicional.colunas);
  const daGrande = linhas.filter((linha) => linha.cells.g0);
  assert.equal(daGrande.length, 75);
  assert.equal(daGrande.filter((linha) => linha.cells.g0.isActive).length, 73);
  // A busca vazia devolve todas as linhas da familia (nenhum limite de pagina).
  assert.equal(grade.buscarNaGrade(linhas, tradicional.colunas, "").length, linhas.length);
  assert.ok(linhas.length >= 75);
  // Tarefa 5: "cala" acha as calabresas, com a celula da Grande.
  const cala = grade.buscarNaGrade(linhas, tradicional.colunas, "cala");
  assert.ok(cala.length >= 3);
  assert.ok(cala.some((linha) => linha.cells.g0 && linha.cells.g0.name === "Calabresa I"));
  assert.ok(cala.every((linha) => linha.name.toLowerCase().includes("cala")));
});

test("a venda da linha: pausado em todas, ou 'Em 2 de 3' quando falta uma", () => {
  const [tradicional] = familiasDa(montarCaserita());
  const linhas = grade.linhasDaGrade(tradicional.colunas);
  const beringela = grade.linhaDoSabor("Beringela", linhas);
  assert.ok(beringela);
  assert.deepEqual(grade.vendaDaLinha(beringela, tradicional.colunas), { estado: "pausado", vendendo: 0, listas: 3 });
  // Voltando a Beringela na Pequena e no Calzone, so a Grande fica pausada: "Em 2 de 3".
  const [volta] = familiasDa(
    montarCaserita((grupo) =>
      grupo.id === "g2" || grupo.id === "g5"
        ? { ...grupo, modifiers: grupo.modifiers.map((opcao) => (opcao.name === "Beringela" ? { ...opcao, isActive: true } : opcao)) }
        : grupo,
    ),
  );
  const linhaDaVolta = grade.linhaDoSabor("Beringela", grade.linhasDaGrade(volta.colunas));
  const venda = grade.vendaDaLinha(linhaDaVolta, volta.colunas);
  assert.deepEqual(venda, { estado: "parcial", vendendo: 2, listas: 3 });
  assert.equal(t("cardapio.casa.sabores.grade.emAlgumas", { vendendo: venda.vendendo, listas: venda.listas }), "Em 2 de 3");
});

test("a linha aberta segue o sabor pelo id da opcao: o nome novo nas 3 listas nao a troca", () => {
  const [tradicional] = familiasDa(montarCaserita());
  const linhas = grade.linhasDaGrade(tradicional.colunas);
  const abobrinha = grade.linhaDoSabor("Abobrinha", linhas);
  const id = grade.idDaLinha(abobrinha, tradicional.colunas);
  assert.equal(id, abobrinha.cells.g0.id, "a identidade e a opcao da primeira lista (a Grande)");
  // O nome novo nas 3 listas (o lote da linha aberta): a chave do nome muda, a identidade nao.
  const ids = new Set(Object.values(abobrinha.cells).map((opcao) => opcao.id));
  assert.equal(ids.size, 3);
  const [renomeada] = familiasDa(
    montarCaserita((grupo) => ({
      ...grupo,
      modifiers: grupo.modifiers.map((opcao) => (ids.has(opcao.id) ? { ...opcao, name: "Zucchini" } : opcao)),
    })),
  );
  const depois = grade.linhasDaGrade(renomeada.colunas);
  assert.equal(grade.linhaDoSabor("Abobrinha", depois), null);
  const zucchini = grade.linhaDoSabor("Zucchini", depois);
  assert.ok(zucchini.key !== abobrinha.key);
  assert.equal(grade.idDaLinha(zucchini, renomeada.colunas), id);
  // A linha aberta e guardada pelo id de uma opcao dela: qualquer das 3 acha a mesma linha.
  for (const opcao of ids) assert.equal(depois.filter((linha) => grade.linhaTemAOpcao(linha, opcao)).length, 1);
  assert.ok(grade.linhaTemAOpcao(zucchini, abobrinha.cells.g2.id));
  assert.equal(grade.linhaTemAOpcao(zucchini, null), false);
  // O escopo diz em quantas listas o nome muda.
  assert.equal(
    t("cardapio.casa.sabores.linha.escopo", { count: 3, sabor: "Abobrinha" }),
    pt("Nome, recheio e foto mudam nas 3 listas em que o sabor Abobrinha est[a']."),
  );
});

test("'Vende meio a meio em': as pizzas da Caserita pelo nome curto, e no maximo duas a vista", () => {
  const dados = montarCaserita();
  const meio = grade.pizzasMeioAMeio(dados.produtos).map((item) => item.nome);
  // O nome curto sem o comeco comum ("Pizza"), sem os parenteses e sem o "- 1 ou 2 sabores".
  assert.deepEqual(meio, ["Tradicional Grande", "Doce Grande"]);
  assert.deepEqual(grade.pizzasAVista(meio), { aVista: ["Tradicional Grande", "Doce Grande"], resto: 0 });
  // Muitas pizzas: duas pelo nome e "e mais N" (o painel do "Mudar" lista todas).
  const muitas = grade.pizzasAVista(["Tradicional Grande", "Doce Grande", "Grande Salgada", "Broto", "Calzone"]);
  assert.deepEqual(muitas, { aVista: ["Tradicional Grande", "Doce Grande"], resto: 3 });
  assert.equal(
    t("cardapio.casa.sabores.pizza.meioAMeio", {
      pizzas: t("cardapio.casa.sabores.pizza.pizzasEMais", { pizzas: t("cardapio.casa.sabores.pizza.duasPizzas", { a: "Tradicional Grande", b: "Doce Grande" }), count: 3 }),
    }),
    "Vende meio a meio em: Tradicional Grande, Doce Grande e mais 3",
  );
  // Nomes longos: so o primeiro a vista.
  assert.deepEqual(grade.pizzasAVista(["Pizza Tradicional Grande Especial", "Pizza Doce Grande da Casa"]), {
    aVista: ["Pizza Tradicional Grande Especial"],
    resto: 1,
  });
  assert.deepEqual(grade.pizzasAVista([]), { aVista: [], resto: 0 });
});

test("o lote conta sabores, nao celulas: 'Pausou 5 sabores.' e o historico pelo nome", () => {
  const [tradicional] = familiasDa(montarCaserita());
  const linhas = grade.linhasDaGrade(tradicional.colunas);
  const nomes = ["Abobrinha", "Atum II", "Bacon", "Baiana", "Bauru"];
  const marcadas = nomes.map((nome) => {
    const linha = grade.linhaDoSabor(nome, linhas);
    assert.ok(linha, `sem a linha de ${nome}`);
    return linha;
  });
  // O lote grava uma celula por lista: os 5 sabores viram mais de 5 itens.
  const itens = marcadas.flatMap((linha) => tradicional.colunas.flatMap((coluna) => (linha.cells[coluna.id] ? [{ name: linha.cells[coluna.id].name }] : [])));
  assert.ok(itens.length > nomes.length, "a Abobrinha esta nas 3 listas");
  assert.deepEqual(grade.saboresDoLote(itens), nomes);
  assert.equal(t("cardapio.casa.sabores.lote.pausou", { count: grade.saboresDoLote(itens).length }), "Pausou 5 sabores.");
  assert.equal(t("cardapio.casa.sabores.lote.voltou", { count: 1 }), "1 sabor voltou a vender.");
  // O historico diz quais sabores (o lote poe no `count` as celulas, que a frase nao usa).
  assert.equal(grade.nomesDoLote(["Abobrinha"], t, "pt-BR"), "Abobrinha");
  assert.equal(grade.nomesDoLote(["Abobrinha", "Atum II"], t, "pt-BR"), "Abobrinha e Atum II");
  assert.equal(grade.nomesDoLote(nomes, t, "pt-BR"), "Abobrinha, Atum II e mais 3");
  assert.equal(t("cardapio.casa.sabores.historico.lotePausa", { nomes: grade.nomesDoLote(nomes, t, "pt-BR"), count: itens.length }), "Pausou Abobrinha, Atum II e mais 3");
  assert.equal(t("cardapio.casa.sabores.historico.loteVolta", { nomes: "Abobrinha e Atum II", count: 6 }), "Voltou a vender Abobrinha e Atum II");
});

test("plural certo e nenhum numero inventado: '1 preco', '1 lista', e nada de 'Pausar 1' com nada marcado", () => {
  assert.equal(t("cardapio.casa.sabores.reajuste.falhou", { count: 1, motivo: "x" }), pt("1 pre[c,]o n[a~]o mudou: x"));
  assert.equal(t("cardapio.casa.sabores.reajuste.falhou", { count: 2, motivo: "x" }), pt("2 pre[c,]os n[a~]o mudaram: x"));
  assert.equal(t("cardapio.casa.sabores.historico.foto", { name: "Abobrinha", count: 1 }), "Sabor Abobrinha: foto em 1 lista");
  assert.equal(t("cardapio.casa.sabores.historico.foto", { name: "Abobrinha", count: 3 }), "Sabor Abobrinha: foto em 3 listas");
  assert.equal(t("cardapio.casa.sabores.historico.pausa", { name: "Alho", count: 1 }), "Pausou Alho em 1 lista");
  assert.equal(t("cardapio.casa.sabores.historico.volta", { name: "Alho", count: 2 }), "Alho voltou a vender em 2 listas");
  assert.equal(t("cardapio.casa.sabores.historico.reajuste", { count: 1 }), pt("Reajustou 1 pre[c,]o de sabor"));
  assert.equal(t("cardapio.casa.sabores.historico.reajuste", { count: 54 }), pt("Reajustou 54 pre[c,]os de sabor"));
  // Com nada marcado (o plural do 0 e o do 1 em pt-BR), a barra e os botoes ficam sem numero.
  assert.equal(t("cardapio.casa.sabores.lote.nenhum"), "Nenhum sabor marcado");
  assert.equal(t("cardapio.casa.sabores.lote.pausarSo"), "Pausar");
  assert.equal(t("cardapio.casa.sabores.lote.voltarSo"), "Voltar a vender");
  assert.equal(t("cardapio.casa.sabores.reajuste.aplicarSo"), "Aplicar");
  assert.equal(t("cardapio.casa.sabores.lote.pausar", { count: 1 }), "Pausar 1");
  assert.equal(t("cardapio.casa.sabores.lote.pausar", { count: 5 }), "Pausar os 5");
  assert.equal(t("cardapio.casa.sabores.lote.voltar", { count: 1 }), "Voltar a vender 1");
});

/* --------------------------- a conta da pizza ------------------------------ */

test("1/2 Abobrinha R$ 62,90 + 1/2 Atum II R$ 72,90: o cliente paga R$ 72,90 (vale o mais caro)", () => {
  const dados = montarCaserita();
  const grande = dados.gruposPorId.get("g0");
  const pizza = dados.produtos.find((produto) => produto.id === "p0");
  const abobrinha = opcaoPorNome(grande, "Abobrinha");
  const atum = opcaoPorNome(grande, "Atum II");
  assert.equal(abobrinha.priceCents, 6290);
  assert.equal(atum.priceCents, 7290);
  const resultado = conta.contaDaPizza({ produto: pizza, lista: grande, tamanho: null, escolha: { sabores: [abobrinha, atum], tamanho: null } });
  assert.equal(resultado.total, 7290);
  assert.equal(resultado.regra, "maisCaro");
  assert.equal(resultado.maximo, 2);
  assert.equal(resultado.linhas.length, 0, "sem tamanho, o cartao nao escreve a conta por partes");
  assert.equal(`${t("cardapio.casa.sabores.pizza.paga")} ${dinheiro(resultado.total)}`, "O cliente paga R$ 72,90");
  assert.equal(t("cardapio.casa.sabores.pizza.regraMaisCaro", { count: 2 }), pt("Vale o pre[c,]o do sabor mais caro. At[e'] 2 sabores."));
  // A ordem das metades nao muda a conta.
  assert.equal(conta.contaDaPizza({ produto: pizza, lista: grande, tamanho: null, escolha: { sabores: [atum, abobrinha], tamanho: null } }).total, 7290);
  // O cartao abre com o sabor mais barato e o mais caro a venda (a faixa de preco da lista).
  const padrao = conta.escolhaPadrao(grande, null);
  assert.deepEqual(
    padrao.sabores.map((opcao) => opcao.priceCents),
    [6090, 8490],
  );
  // O preco digitado na grade entra ao vivo (ainda nao salvo).
  const aoVivo = conta.contaDaPizza({
    produto: pizza,
    lista: grande,
    tamanho: null,
    escolha: { sabores: [abobrinha, atum], tamanho: null },
    digitado: { opcao: abobrinha.id, centavos: 7990 },
  });
  assert.equal(aoVivo.total, 7990);
});

test("a lista de 1 sabor: o disco inteiro e 'Esta lista vende 1 sabor por pizza.'", () => {
  const dados = montarCaserita();
  const pequena = dados.gruposPorId.get("g2");
  const pizza = dados.produtos.find((produto) => produto.id === "p1");
  const padrao = conta.escolhaPadrao(pequena, null);
  assert.equal(padrao.sabores.length, 1);
  const [primeiro] = padrao.sabores;
  const maisBarato = Math.min(...pequena.modifiers.filter((opcao) => opcao.isActive).map((opcao) => opcao.priceCents));
  assert.equal(primeiro.priceCents, maisBarato);
  // Duas metades pedidas numa lista de 1 sabor: so a primeira conta.
  const calabresa = opcaoPorNome(pequena, "Calabresa 2");
  const resultado = conta.contaDaPizza({ produto: pizza, lista: pequena, tamanho: null, escolha: { sabores: [calabresa, primeiro], tamanho: null } });
  assert.equal(resultado.maximo, 1);
  assert.equal(resultado.regra, "umSabor");
  assert.equal(resultado.total, 4500);
  assert.equal(t("cardapio.casa.sabores.pizza.umSabor"), "Esta lista vende 1 sabor por pizza.");
});

/* A casa que vende por tamanho (public/_bancada/dados/casa-tamanho.json). */
const TAMANHO = {
  produto: { id: "pt0", name: "Pizza", priceCents: 6990, builderKind: "HALF_AND_HALF", type: "SIMPLE" },
  tamanhos: [
    ["ot0", "Broto", 0, 6000],
    ["ot1", pt("M[e']dia"), 2000, 10000],
    ["ot2", "Grande", 5000, 16000],
  ],
  sabores: [
    ["os0", "Mussarela", 1000],
    ["os1", "Margherita", 1200],
    ["os2", "Calabresa", 1200],
    ["os3", "Frango com Catupiry", 1400],
    ["os4", "Portuguesa", 1500],
    ["os5", "Quatro Queijos", 1600],
    ["os6", pt("Camar[a~]o"), 1800],
  ],
  bordas: [
    ["ob0", "Sem borda", 0],
    ["ob1", "Catupiry", 1500],
    ["ob2", "Cheddar", 1500],
    ["ob3", "Chocolate", 1800],
  ],
};

function casaDoTamanho() {
  const opcao = (grupo, [id, name, priceCents, bps = 10000], posicao) => ({
    id,
    modifierGroupId: grupo,
    name,
    description: null,
    priceCents,
    priceMultiplierBps: bps,
    isActive: true,
    sortOrder: posicao,
    imageUrl: null,
  });
  const grupo = (id, name, regra, opcoes) => ({ id, name, description: null, isActive: true, sortOrder: 0, ...regra, modifiers: opcoes.map((item, posicao) => opcao(id, item, posicao)) });
  const tamanho = grupo("gt0", "Tamanho", { builderRole: "SIZE", minSelected: 1, maxSelected: 1, isRequired: true, pricingMode: "ADDITIVE" }, TAMANHO.tamanhos);
  const sabores = grupo("gt1", "Sabores", { builderRole: "HALVES", minSelected: 1, maxSelected: 2, isRequired: true, pricingMode: "MAX_OF_SELECTED" }, TAMANHO.sabores);
  const bordas = grupo("gt2", "Bordas", { builderRole: "STANDARD", minSelected: 0, maxSelected: 1, isRequired: false, pricingMode: "ADDITIVE" }, TAMANHO.bordas);
  const produto = {
    ...TAMANHO.produto,
    modifierGroups: ["gt0", "gt1", "gt2"].map((id, ordem) => ({ id: `pt0-${id}`, modifierGroupId: id, sortOrder: ordem, modifierGroup: { id } })),
  };
  return { produto, tamanho, sabores, bordas, gruposPorId: new Map([tamanho, sabores, bordas].map((item) => [item.id, item])) };
}

test("Tamanho com multiplicador: 'Camarao R$ 18,00 x 1,6 = R$ 28,80' e o cliente paga R$ 148,70", () => {
  const casa = casaDoTamanho();
  const grande = opcaoPorNome(casa.tamanho, "Grande");
  const mussarela = opcaoPorNome(casa.sabores, "Mussarela");
  const camarao = opcaoPorNome(casa.sabores, pt("Camar[a~]o"));
  const resultado = conta.contaDaPizza({
    produto: casa.produto,
    lista: casa.sabores,
    tamanho: casa.tamanho,
    escolha: { sabores: [mussarela, camarao], tamanho: grande },
    nomeDaBase: "Pizza",
  });
  assert.equal(resultado.total, 14870);
  assert.equal(resultado.regra, "tamanho");
  const linhas = resultado.linhas.map((linha) => {
    const frase = conta.fraseDaLinha(linha, formatMoney, "pt-BR");
    return t(frase.key, frase.params).replace(ESPACO_DURO, " ");
  });
  assert.deepEqual(linhas, ["Pizza R$ 69,90", "Grande + R$ 50,00", pt("Camar[a~]o R$ 18,00 [x] 1,6 = R$ 28,80")]);
  assert.equal(`${t("cardapio.casa.sabores.pizza.paga")} ${dinheiro(resultado.total)}`, "O cliente paga R$ 148,70");
  // A regra da conceito, em duas frases no cartao (numa so ela passaria de 2 linhas nos 300).
  assert.equal(
    `${t("cardapio.casa.sabores.pizza.regraTamanho")} ${t("cardapio.casa.sabores.pizza.regraSomam")}`,
    pt("Vale o sabor mais caro, uma vez. O tamanho multiplica o pre[c,]o do sabor. Borda e adicionais somam."),
  );
  // O cartao abre no tamanho de referencia (x 1) e o multiplicador aparece "1,6" na conta e "1,60" no campo.
  assert.equal(conta.escolhaPadrao(casa.sabores, casa.tamanho).tamanho.id, "ot1");
  assert.equal(conta.multiplicadorCurto(16000, "pt-BR"), "1,6");
  assert.equal(conta.multiplicadorDoCampo(6000, "pt-BR"), "0,60");
  // Sem multiplicador (a Media, x 1), a linha do sabor fica so com o preco.
  const media = conta.contaDaPizza({ produto: casa.produto, lista: casa.sabores, tamanho: casa.tamanho, escolha: { sabores: [camarao], tamanho: opcaoPorNome(casa.tamanho, pt("M[e']dia")) } });
  assert.equal(media.total, 6990 + 2000 + 1800);
  const linhaDoSabor = conta.fraseDaLinha(media.linhas[2], formatMoney, "pt-BR");
  assert.equal(t(linhaDoSabor.key, linhaDoSabor.params).replace(ESPACO_DURO, " "), pt("Camar[a~]o R$ 18,00"));
});

test("o menor valor da conta e o 'a partir de' do espelho (a conta da loja)", () => {
  const casa = casaDoTamanho();
  const contas = casa.tamanho.modifiers.flatMap((tamanho) =>
    casa.sabores.modifiers.map(
      (sabor) => conta.contaDaPizza({ produto: casa.produto, lista: casa.sabores, tamanho: casa.tamanho, escolha: { sabores: [sabor], tamanho } }).total,
    ),
  );
  const piso = aPartirDeCents(casa.produto.priceCents, gruposNaLoja(casa.produto, casa.gruposPorId), casa.produto.builderKind);
  assert.equal(piso, 7590, "Broto (x 0,6) com a Mussarela: 69,90 + 6,00");
  assert.equal(Math.min(...contas), piso);

  // Na Caserita (sem tamanho), o "a partir de R$ 60,90" da Tradicional Grande: o sabor mais barato.
  const dados = montarCaserita();
  const pizza = dados.produtos.find((produto) => produto.id === "p0");
  const grande = dados.gruposPorId.get("g0");
  const daLoja = aPartirDeCents(pizza.priceCents, gruposNaLoja(pizza, dados.gruposPorId), pizza.builderKind);
  const menor = Math.min(
    ...grande.modifiers
      .filter((opcao) => opcao.isActive)
      .map((opcao) => conta.contaDaPizza({ produto: pizza, lista: grande, tamanho: null, escolha: { sabores: [opcao], tamanho: null } }).total),
  );
  assert.equal(daLoja, 6090);
  assert.equal(menor, daLoja);
});

/* ------------------------------- reajuste ---------------------------------- */

const PEDIDO = { modo: "subir", unidade: "pct", valor: "10", noventa: false, proporcoes: {} };

test("tarefa 9: subir 10 % os sabores doces da Pequena e 'Aplicar nos 21'", () => {
  const [, doce] = familiasDa(montarCaserita());
  const linhas = grade.linhasDaGrade(doce.colunas);
  const plano = reajuste.planoDoReajuste({ linhas, colunas: doce.colunas, ligadas: new Set(["g4"]), referencia: doce.colunas[0], pedido: PEDIDO });
  assert.equal(plano.erro, null);
  assert.equal(plano.mudam.length, 21);
  assert.ok(plano.mudam.every((linha) => linha.coluna.id === "g4" && linha.depois === Math.round(linha.antes * 1.1)));
  assert.equal(plano.zeradas.length, 0);
  assert.equal(t("cardapio.casa.sabores.reajuste.aplicar", { count: plano.mudam.length }), "Aplicar nos 21");
  // O impacto e os dois exemplos: o mais barato e o mais caro.
  assert.deepEqual(reajuste.faixaDoImpacto(plano.mudam), { de: 4300, ate: 7100, para: 4730, paraAte: 7810 });
  assert.deepEqual(
    reajuste.exemplosDoReajuste(plano.mudam).map((linha) => [linha.antes, linha.depois]),
    [
      [4300, 4730],
      [7100, 7810],
    ],
  );
});

test("as travas do reajuste: nada a zero, valor vazio ou ilegivel, ,90 e o sinal de menos", () => {
  const [, doce] = familiasDa(montarCaserita());
  const linhas = grade.linhasDaGrade(doce.colunas);
  const plano = (pedido, ligadas = ["g4"]) =>
    reajuste.planoDoReajuste({ linhas, colunas: doce.colunas, ligadas: new Set(ligadas), referencia: doce.colunas[0], pedido: { ...PEDIDO, ...pedido } });
  // Baixar 100 % zeraria os 21: a trava acende (nada aplica).
  assert.equal(plano({ valor: "-100" }).zeradas.length, 21);
  assert.equal(plano({ valor: "" }).erro, "semValor");
  assert.equal(plano({ valor: "abc" }).erro, "valorInvalido");
  // O menos da tipografia tambem baixa; ,90 no sentido pedido.
  const menos = String.fromCharCode(0x2212);
  const baixa = plano({ valor: `${menos}10`, noventa: true });
  assert.ok(baixa.mudam.every((linha) => linha.depois < linha.antes && linha.depois % 100 === 90));
  // "Mesmo preco": todas as celulas da lista vao ao valor digitado.
  const mesmo = plano({ modo: "mesmo", valor: "49,90" });
  assert.ok(mesmo.mudam.every((linha) => linha.depois === 4990));
  // "Proporcional a Grande": a Pequena vale 65 % da Grande, sabor a sabor.
  const proporcional = plano({ modo: "proporcional", proporcoes: { g4: "65" } });
  assert.equal(proporcional.erro, null);
  for (const linha of proporcional.mudam) {
    const daGrande = linhas.find((item) => item.cells.g4 && item.cells.g4.id === linha.opcao.id)?.cells.g3;
    assert.ok(daGrande, "a proporcao so mexe no sabor que existe na Grande");
    assert.equal(linha.depois, Math.round((daGrande.priceCents * 65) / 100));
  }
  assert.equal(plano({ modo: "proporcional", proporcoes: {} }).erro, "semValor");
});

test("'Proporcional a Grande': a Grande e a base e nao muda; so com ela ligada, as outras ligam", () => {
  const [, doce] = familiasDa(montarCaserita());
  const [grande, pequena, calzone] = doce.colunas;
  const todas = new Set(doce.colunas.map((coluna) => coluna.id));
  // Em "Proporcional", a Grande fica de fora das listas que mudam (e da frase do impacto).
  assert.deepEqual(
    reajuste.listasDoReajuste(doce.colunas, todas, "proporcional", grande).map((coluna) => coluna.id),
    [pequena.id, calzone.id],
  );
  assert.deepEqual(
    reajuste.listasDoReajuste(doce.colunas, todas, "subir", grande).map((coluna) => coluna.id),
    [grande.id, pequena.id, calzone.id],
  );
  // A regua abriu com a coluna da Grande em foco (so ela ligada): escolher "Proporcional" liga as outras.
  const soAGrande = new Set([grande.id]);
  assert.deepEqual([...reajuste.ligadasNoProporcional(doce.colunas, soAGrande, grande)].sort(), [...todas].sort());
  // Com a Pequena ligada, fica como estava.
  const soAPequena = new Set([pequena.id]);
  assert.ok(reajuste.ligadasNoProporcional(doce.colunas, soAPequena, grande) === soAPequena);
  // O plano com a Grande ligada nao toca nela.
  const linhas = grade.linhasDaGrade(doce.colunas);
  const plano = reajuste.planoDoReajuste({ linhas, colunas: doce.colunas, ligadas: todas, referencia: grande, pedido: { ...PEDIDO, modo: "proporcional", proporcoes: { [pequena.id]: "65", [calzone.id]: "80" } } });
  assert.equal(plano.erro, null);
  assert.ok(plano.mudam.length > 0);
  assert.ok(plano.mudam.every((linha) => linha.coluna.id !== grande.id));
  assert.equal(t("cardapio.casa.sabores.reajuste.proporcionalA", { lista: "Grande" }), pt("Proporcional [a`] Grande"));
});

/* -------------------------------- faixas ----------------------------------- */

test("as faixas da loja: Classica ate o mais barato + R$ 3, Da casa ate + R$ 13, Especial o resto", () => {
  const dados = montarCaserita();
  const grande = dados.gruposPorId.get("g0");
  const faixas = faixasDaLista(grande);
  const faixaDe = (nome) => faixas.get(opcaoPorNome(grande, nome).id);
  assert.equal(faixaDe("Calabresa I"), "classica", "R$ 60,90, o mais barato");
  assert.equal(faixaDe("Abobrinha"), "classica", "R$ 62,90");
  assert.equal(faixaDe("Atum II"), "daCasa", "R$ 72,90");
  assert.equal(faixaDe("Calafrango"), "especial", "R$ 74,90");
  assert.equal(faixas.has(opcaoPorNome(grande, pt("Alho Por[o']")).id), false, "pausado nao entra no trilho da loja");
  // O preco digitado (ainda nao salvo) muda a faixa ao vivo.
  const aoVivo = faixasDaLista(grande, { opcao: opcaoPorNome(grande, "Abobrinha").id, centavos: 7490 });
  assert.equal(aoVivo.get(opcaoPorNome(grande, "Abobrinha").id), "especial");
  assert.deepEqual(
    Object.values(ROTULO_DA_FAIXA).map((chave) => t(chave)),
    [pt("Cl[a']ssica"), "Da casa", "Especial"],
  );
});

/* --------------------- o recorte e o da bancada (se ha) -------------------- */

const DADOS_DA_BANCADA = new URL("../../public/_bancada/data.json", import.meta.url);
const CASA_DO_TAMANHO = new URL("../../public/_bancada/dados/casa-tamanho.json", import.meta.url);
const cod = (texto) => [...texto].map((letra) => (letra.charCodeAt(0) < 128 ? letra : encodeURIComponent(letra))).join("");

test(
  "o recorte congelado da Caserita e o mesmo do data.json da bancada",
  { skip: existsSync(DADOS_DA_BANCADA) ? false : "sem a bancada neste clone: os testes acima ja rodaram com o recorte" },
  () => {
    const cru = JSON.parse(readFileSync(DADOS_DA_BANCADA, "utf8"));
    const produtos = cru.products.filter((produto) => produto.store === "cas" && produto.groups.some((id) => /^g[0-6]$/.test(id) && id !== "g1"));
    assert.deepEqual(
      produtos.map((produto) => [produto.id, produto.cat, cod(produto.name), produto.half ? 1 : 0, produto.groups]),
      CASERITA_SABORES.products,
    );
    const ids = [...new Set(produtos.flatMap((produto) => produto.groups))];
    const porId = new Map(cru.groups.map((grupo) => [grupo.id, grupo]));
    assert.deepEqual(
      ids.map((id) => {
        const grupo = porId.get(id);
        return [grupo.id, cod(grupo.name), grupo.role, grupo.min, grupo.max, grupo.pricing, grupo.opts.map((opcao) => [opcao.id, cod(opcao.name), opcao.price, opcao.on ? 1 : 0])];
      }),
      CASERITA_SABORES.groups,
    );
  },
);

test(
  "a casa do tamanho da bancada e a deste teste",
  { skip: existsSync(CASA_DO_TAMANHO) ? false : "sem a bancada neste clone" },
  () => {
    const cru = JSON.parse(readFileSync(CASA_DO_TAMANHO, "utf8"));
    const grupo = (id) => cru.groups.find((item) => item.id === id);
    assert.equal(cru.products[0].price, TAMANHO.produto.priceCents);
    assert.deepEqual(
      grupo("gt0").opts.map((opcao) => [opcao.id, opcao.name, opcao.price, opcao.bps]),
      TAMANHO.tamanhos,
    );
    assert.deepEqual(
      grupo("gt1").opts.map((opcao) => [opcao.id, opcao.name, opcao.price]),
      TAMANHO.sabores,
    );
    assert.equal(grupo("gt2").required, false, "Bordas nasce opcional: a tarefa da bancada e torna-la obrigatoria");
  },
);

/* ----------------------- cena 6: a pizza se monta -------------------------- */

const { DiscoDaPizza } = loadComponent("features/cardapio/casa/areas/sabores/DiscoDaPizza.tsx");
const { ValorQueTroca, partesDaTroca } = loadComponent("features/cardapio/casa/areas/sabores/ValorQueTroca.tsx");

test("cena 6: 'O cliente paga' troca so o trecho que mudou, num elemento so, sem passar pelos valores do meio", async () => {
  // Os valores do formatador de verdade (com o espaco duro entre "R$" e o numero).
  const casos = [
    [8490, 6690, "66", ",90"],
    [7290, 6290, "6", "2,90"],
    [990, 14870, "148,7", "0"],
  ];
  for (const [antes, agora, meio, fim] of casos) {
    const partes = partesDaTroca(formatMoney(antes), formatMoney(agora));
    assert.equal(partes.meio, meio, `${antes} -> ${agora}`);
    assert.equal(partes.fim, fim, `${antes} -> ${agora}`);
    assert.equal(partes.comeco + partes.meio + partes.fim, formatMoney(agora));
  }
  assert.equal(partesDaTroca(formatMoney(7290), formatMoney(7290)).meio, "", "o mesmo valor nao troca nada");

  const props = (centavos) => ({ valor: formatMoney(centavos), className: "cda-sab-pizza__valor" });
  const tela = await mount(ValorQueTroca, props(8490));
  try {
    const trechos = () => [...tela.element.querySelectorAll(".cda-sab-troca")];
    assert.equal(trechos().length, 0, "ao montar nada entra (o silencio da conceito 11)");
    assert.equal(tela.element.textContent, formatMoney(8490));
    await tela.render(props(6690));
    assert.equal(trechos().length, 1, "um elemento so com transform por troca");
    assert.equal(trechos()[0].textContent, "66");
    assert.equal(tela.element.textContent, formatMoney(6690), "o texto e o valor inteiro, na ordem");
    const primeiro = trechos()[0];
    await tela.render(props(6690));
    assert.ok(trechos()[0] === primeiro, "o mesmo valor nao remonta o trecho (nada entra de novo)");
    await tela.render(props(14870));
    assert.equal(trechos().length, 1, "tres digitos mudam e continua um elemento so");
    assert.equal(trechos()[0].textContent, "148,7");
    assert.ok(trechos()[0] !== primeiro, "a troca nova remonta o trecho (a entrada recomeca)");
    assert.equal(tela.element.textContent, formatMoney(14870));
  } finally {
    await tela.unmount();
  }
});

test("cena 6: com o mesmo sabor nas duas metades, so a metade escolhida entra na mola", async () => {
  const alho = { id: "o2", nome: "Alho", fotoUrl: null };
  const entram = async (metades, nova) => {
    const tela = await mount(DiscoDaPizza, { metades, tamanho: 160, nova });
    try {
      return [...tela.element.querySelectorAll(".cda-sab-disco__metade")].map((metade) => [
        metade.getAttribute("data-lado"),
        metade.classList.contains("cda-sab-disco__metade--nova"),
      ]);
    } finally {
      await tela.unmount();
    }
  };
  assert.deepEqual(await entram([alho, alho], { lado: "dir", id: "o2" }), [["esq", false], ["dir", true]]);
  assert.deepEqual(await entram([alho, alho], { lado: "esq", id: "o2" }), [["esq", true], ["dir", false]]);
  assert.deepEqual(await entram([alho, alho], { lado: "dir", id: "o9" }), [["esq", false], ["dir", false]], "outro sabor na metade: nada entra");
  assert.deepEqual(await entram([alho, alho], null), [["esq", false], ["dir", false]]);
  assert.deepEqual(await entram([alho], { lado: "esq", id: "o2" }), [["esq", true]], "no disco inteiro, a metade unica");
});

/* ------------- a celula SABOR da grade (decisao A da observacao 8) ------------- */

/*
 * A celula de verdade (CelulaDoSabor, FotoDoSabor, FotoMini, use-gravacao,
 * use-sabores e o registro dos envios), com o catalogo pt-BR de verdade. So
 * as fronteiras sao trocadas: o contexto da casa (o catalogo que grava), o
 * i18n (o mesmo catalogo deste arquivo) e o envio pela rede (o mesmo duble
 * de cardapio-casa-pecas.behavior.test.mjs: preparando, enviando 42 %,
 * conferindo, e a foto que subiu).
 * Prova de mutacao (cada uma deixa este teste vermelho):
 *   - levar `<SeloOuFase>` de volta para dentro de `.cda-sab-sabor__topo` (o selo ao
 *     lado do nome) -> "o topo leva so o nome" e "o selo mora na 2a linha";
 *   - voltar a usar `useAoLadoDaFoto` na celula (o "Por foto" escrito) ->
 *     "nenhum Por foto escrito na grade";
 *   - em `SeloOuFase`, mostrar o selo antes da fase (`faixa ? selo : fase`)
 *     -> "a fase entra no lugar do selo";
 *   - tirar `aoEnvio` da `FotoDoSabor` da celula -> a fase nunca aparece.
 */
/* Uma funcao so (estavel entre renderizacoes, como o t do react-i18next). */
const textoDaCelula = (chave, params) => i18n.t(chave, params);
const i18nDaCelula = {
  useTranslation: () => ({ t: textoDaCelula, i18n: { language: "pt-BR" } }),
  initReactI18next: { type: "3rdParty", init: () => undefined },
};
const casaDaCelula = {
  gravados: [],
  catalog: {
    isPending: () => false,
    errorOf: () => null,
    patch: async (alvo, _antes, depois) => {
      casaDaCelula.gravados.push([alvo.id, depois.imageUrl ?? null]);
      return true;
    },
    patchMany: async (itens) => {
      for (const item of itens) casaDaCelula.gravados.push([item.id, item.after?.imageUrl ?? null]);
      return { ok: true, motivo: null };
    },
  },
  pagina: { addOption: async () => true },
  gravacao: { estado: "ok", hora: null, falhas: [], registrarTentativa: () => () => undefined, registrarFalha: () => () => undefined },
};
const contextoDaCelula = {
  useCasa: () => casaDaCelula,
  useCasaSeHouver: () => casaDaCelula,
  useSegundaOnda: () => true,
  CasaProvedor: ({ children }) => children,
};
const envioDaCelula = { soltar: null };
const uploadDaCelula = {
  PRODUCT_PHOTO_ACCEPT: "image/jpeg",
  validateProductMediaFile: () => undefined,
  productUploadErrorKey: () => "upload",
  uploadProductMedia: (_arquivo, _tipo, { signal, onProgress }) =>
    new Promise((resolver, recusar) => {
      onProgress("preparing", 0);
      signal.addEventListener("abort", () => recusar(new DOMException("Upload cancelled", "AbortError")));
      envioDaCelula.soltar = (etapa) => {
        if (etapa === "uploading") onProgress("uploading", 42);
        else {
          onProgress("confirming", 100);
          resolver("https://bancada.test/f/atum.webp");
        }
      };
    }),
};
const { CelulaDoSabor } = loadComponent("features/cardapio/casa/areas/sabores/CelulaDoSabor.tsx", {
  "../../casa-contexto": contextoDaCelula,
  "../../../../../ui/formatters": formatadores,
  "../../../../../lib/product-media-upload": uploadDaCelula,
  "react-i18next": i18nDaCelula,
});

/* A celula mora numa tr.cda-sab-linha de uma tabela, como na grade. */
function LinhaDaGradeDeTeste(props) {
  return React.createElement("table", null, React.createElement("tbody", null, React.createElement("tr", { className: "cda-sab-linha" }, React.createElement(CelulaDoSabor, props))));
}

function celulaDoAtum(extra = {}) {
  const dados = montarCaserita();
  const [tradicional] = familiasDa(dados);
  const linha = grade.linhaDoSabor("Atum II", grade.linhasDaGrade(tradicional.colunas));
  assert.ok(linha, "a Caserita tem o Atum II na Tradicional");
  const faixa = faixasDaLista(dados.gruposPorId.get("g0")).get(linha.cells.g0.id) ?? null;
  return {
    linha,
    colunas: tradicional.colunas,
    familia: tradicional.colunas,
    editar: true,
    aberta: false,
    aoAbrir: () => undefined,
    faixa,
    marcar: null,
    idDoNome: "cda-sab-grade-sabor-0",
    ...extra,
  };
}

/* O que a celula mostra, so em texto e booleano. */
function retratoDaCelula(raiz) {
  const topo = raiz.querySelector(".cda-sab-sabor__topo");
  const meta = raiz.querySelector(".cda-sab-sabor__meta");
  const fase = raiz.querySelector(".cda-sab-sabor__fase");
  const selo = raiz.querySelector(".cda-sab-faixa");
  const miniatura = raiz.querySelector(".cdk-ph__botao");
  return {
    filhosDoTopo: topo ? [...topo.children].map((filho) => filho.className) : null,
    seloNoTopo: Boolean(topo && topo.querySelector(".cda-sab-faixa, .cda-sab-sabor__fase")),
    selo: selo ? selo.textContent : null,
    seloNaMeta: Boolean(selo && meta && meta.contains(selo)),
    fase: fase ? fase.textContent : null,
    faseNaMeta: Boolean(fase && meta && meta.contains(fase)),
    faseEscondida: fase ? fase.getAttribute("aria-hidden") : null,
    meta: meta ? meta.textContent : null,
    porFotoEscrito: Boolean(raiz.querySelector(".cda-sab-sabor__porfoto")),
    nomeDaMiniatura: miniatura ? miniatura.getAttribute("aria-label") : null,
  };
}

test("a celula SABOR da grade: o topo so com o nome, o selo da faixa na 2a linha e nenhum 'Por foto' escrito", async (t2) => {
  const tela = await mount(LinhaDaGradeDeTeste, celulaDoAtum());
  t2.after(() => tela.unmount());
  const retrato = retratoDaCelula(tela.element);
  assert.deepEqual(retrato.filhosDoTopo, ["cda-sab-sabor__nome"], "o topo leva so o nome (o botao que abre a linha)");
  assert.equal(retrato.seloNoTopo, false, "o selo nunca fica ao lado do nome");
  assert.equal(retrato.selo, "Da casa", "R$ 72,90 na Grande: a faixa Da casa");
  assert.equal(retrato.seloNaMeta, true, "o selo mora na 2a linha");
  assert.equal(retrato.meta, "Da casa", "a 2a linha diz so o selo");
  assert.equal(retrato.porFotoEscrito, false, "nenhum Por foto escrito na grade");
  assert.ok(!tela.element.textContent.includes(pt("P[o^]r foto")), "o texto da celula nao diz Por foto");
  assert.equal(retrato.nomeDaMiniatura, pt("P[o^]r foto no sabor Atum II"), "a miniatura vazia e o botao, com o nome acessivel");

  /* Com "Selecionar": a caixa de marcar entra na frente; o topo e a 2a linha nao mudam. */
  await tela.render(celulaDoAtum({ marcar: { marcado: false, aoMarcar: () => undefined } }));
  const marcando = retratoDaCelula(tela.element);
  assert.ok(tela.element.querySelector(".cda-sab-sabor__marcar input[type='checkbox']") !== null, "a caixa de marcar a vista");
  assert.deepEqual(marcando.filhosDoTopo, ["cda-sab-sabor__nome"]);
  assert.equal(marcando.seloNaMeta, true);
  assert.equal(marcando.porFotoEscrito, false);

  /* Sem permissao de editar: so a foto (sem botao) e o selo; nada de Por foto. */
  await tela.render(celulaDoAtum({ editar: false }));
  const lendo = retratoDaCelula(tela.element);
  assert.equal(lendo.nomeDaMiniatura, null, "sem quem receba o arquivo, a miniatura nao e botao");
  assert.equal(lendo.meta, "Da casa");
  assert.equal(lendo.porFotoEscrito, false);

  /* O sabor sem faixa (pausado nao entra no trilho da loja): nenhuma 2a linha, e nada escrito no lugar. */
  await tela.render(celulaDoAtum({ faixa: null }));
  const semFaixa = retratoDaCelula(tela.element);
  assert.equal(semFaixa.meta, null, "sem faixa e sem envio, a 2a linha nao aparece");
  assert.equal(semFaixa.porFotoEscrito, false);
});

test("a celula SABOR da grade: enquanto a foto sobe, a fase entra no lugar do selo, e o selo volta quando ela grava", async (t2) => {
  casaDaCelula.gravados = [];
  envioDaCelula.soltar = null;
  const tela = await mount(LinhaDaGradeDeTeste, celulaDoAtum());
  t2.after(() => tela.unmount());
  const entrada = tela.element.querySelector("input.cdk-ph__arquivo");
  assert.ok(entrada !== null, "a miniatura recebe o arquivo");
  const arquivo = new window.File(["x"], "atum.jpg", { type: "image/jpeg" });
  await act(async () => {
    Object.defineProperty(entrada, "files", { configurable: true, value: [arquivo] });
    entrada.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await waitFor(() => envioDaCelula.soltar !== null, "o envio comecou");
  await act(async () => envioDaCelula.soltar("uploading"));
  await waitFor(() => retratoDaCelula(tela.element).fase === "Enviando 42%", "a fase do envio a vista");
  const subindo = retratoDaCelula(tela.element);
  assert.equal(subindo.selo, null, "o selo sai enquanto a foto sobe");
  assert.equal(subindo.faseNaMeta, true, "a fase mora na 2a linha, no lugar do selo");
  assert.equal(subindo.meta, "Enviando 42%", "a 2a linha diz so a fase");
  assert.equal(subindo.faseEscondida, "true", "a fase escrita e para o olho: o leitor ouve o status da miniatura");
  assert.deepEqual(subindo.filhosDoTopo, ["cda-sab-sabor__nome"], "o topo continua so com o nome");
  assert.equal(subindo.porFotoEscrito, false);
  const status = tela.element.querySelector(".cdk-ph__botao [role='status']");
  assert.equal(status ? status.textContent : null, "Enviando 42%", "o leitor de tela ouve a fase pela miniatura");

  await act(async () => envioDaCelula.soltar("confirming"));
  await waitFor(() => retratoDaCelula(tela.element).selo === "Da casa", "o selo voltou depois do envio");
  const depois = retratoDaCelula(tela.element);
  assert.equal(depois.fase, null, "a fase saiu");
  assert.equal(depois.seloNaMeta, true);
  assert.ok(casaDaCelula.gravados.length > 0, "a foto que subiu foi gravada no catalogo");
  assert.ok(
    casaDaCelula.gravados.every(([, url]) => url === "https://bancada.test/f/atum.webp"),
    "gravou o endereco da foto que subiu",
  );
});
