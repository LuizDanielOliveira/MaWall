import assert from "node:assert/strict";
import test from "node:test";
import { click, loadComponent, mount } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * COMPLEMENTOS (pacote P5; conceito 4.5, 5.2 e 6.1; plano 3, P5).
 *
 * As regras de um grupo e do meio a meio, com os modulos de verdade da area e
 * as frases lidas do catalogo pt-BR de verdade:
 *   - as travas da REGRA, uma a uma: minimo de 0 a 20 e maximo de 1 a 20 com
 *     minimo ate o maximo; "Obrigatorio" poe o minimo em 1; "So a mais cara"
 *     com maximo 1 e recusado no campo (e o maximo nao desce de 2); Tamanho e
 *     Sabores tem a regra fixa do papel (`ROLE_RULES`), que a guarda de antes
 *     (`explicitBuilderGroupsReady`) aceita;
 *   - o problema que trava a venda (a faixa ambar do mestre) e a segunda
 *     linha do mestre ("Opcional - ate 3 - 12 opcoes - 2 pausadas - em 9
 *     produtos");
 *   - as travas do meio a meio no produto, cada frase da conceito, e a mesma
 *     resposta da guarda de antes (`halvesCheck`);
 *   - "Novo grupo": os seis cartoes e o que cada um cria;
 *   - a opcao que esta em 3 grupos ("Catupiry esta em 3 grupos. Pausar so
 *     aqui ou nos 3?"), a ordem das opcoes e as opcoes pelo nome no bloco do
 *     produto ("Borda Tradicional (incluso), Catupiry + R$ 15,00 e mais 5");
 *   - o valor da parte "Complementos" do produto ("sabores e borda");
 *   - o resultado de "Reenviar Bordas ao iFood" pela resposta do servidor
 *     (`resultadoDoReenvio`): "Reenviado" so com algo na fila;
 *   - o plural certo dos textos que chegam a 1 e as frases sem numero do 0;
 *   - montado de verdade (jsdom, React real, casa falsa): a chegada numa
 *     opcao ("complementos.opcao:ID", da busca e do Inicio) abre a linha
 *     dela no bloco OPCOES do detalhe do grupo.
 * Os textos esperados estao escritos a mao (acentos por codigo: arquivo de
 * teste so leva ASCII). So texto, numero e booleano nos asserts.
 */
registerTsxHooks();

const regras = await import("../features/cardapio/casa/areas/complementos/regras-do-grupo.ts");
const { textosDoGrupo, resultadoDoReenvio, LETRAS_NO_CELULAR } = await import("../features/cardapio/casa/areas/complementos/textos-do-grupo.ts");
const { valorComplementos } = await import("../features/cardapio/casa/areas/complementos/valor-complementos.ts");
const { explicitBuilderGroupsReady } = await import("../components/modifiers/product-builder-groups.ts");
const { halvesCheck } = await import("../features/cardapio/model/grupos.ts");
const formatadores = await import("../ui/formatters.ts");
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { formatMoney } = await import("../features/cardapio/model/dinheiro.ts");
const { joinList } = await import("../features/cardapio/model/texto.ts");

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

const LETRA = { "a~": 0xe3, "o~": 0xf5, "a'": 0xe1, "e'": 0xe9, "e^": 0xea, "a`": 0xe0, "i'": 0xed, "o'": 0xf3, "u'": 0xfa, "c,": 0xe7, ".": 0xb7, ">": 0x2192, "<": 0x203a, "q": 0x201c, "Q": 0x201d };
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
const ESPACO_DURO = new RegExp(String.fromCharCode(0xa0), "g");
const semEspacoDuro = (texto) => texto.replace(ESPACO_DURO, " ");
const textos = textosDoGrupo(t, "pt-BR", formatMoney);

/* ---------------------------- o cardapio de prova --------------------------- */

const opcao = (grupo, id, name, priceCents, extra = {}) => ({
  id,
  modifierGroupId: grupo,
  name,
  description: null,
  priceCents,
  priceMultiplierBps: 10000,
  isActive: true,
  sortOrder: 0,
  imageUrl: null,
  ...extra,
});
const grupo = (id, name, regra, opcoes = []) => ({
  id,
  name,
  description: null,
  builderRole: "STANDARD",
  pricingMode: "ADDITIVE",
  minSelected: 0,
  maxSelected: 1,
  isRequired: false,
  isActive: true,
  sortOrder: 0,
  ...regra,
  modifiers: opcoes.map((item, posicao) => ({ ...item, modifierGroupId: id, sortOrder: posicao })),
});
const METADES = { builderRole: "HALVES", pricingMode: "MAX_OF_SELECTED", minSelected: 1, maxSelected: 2, isRequired: true };
const TAMANHO = { builderRole: "SIZE", pricingMode: "ADDITIVE", minSelected: 1, maxSelected: 1, isRequired: true };
const sabores = (id = "g-sab") => grupo(id, "Sabores tradicionais (grande)", METADES, [opcao(id, "o-cala", "Calabresa", 6090), opcao(id, "o-atum", "Atum II", 7290)]);
const tamanho = (id = "g-tam", bps = [6000, 10000, 16000]) =>
  grupo(id, "Tamanho", TAMANHO, [
    opcao(id, "o-broto", "Broto", 0, { priceMultiplierBps: bps[0] }),
    opcao(id, "o-media", "Media", 2000, { priceMultiplierBps: bps[1] }),
    opcao(id, "o-grande", "Grande", 5000, { priceMultiplierBps: bps[2] }),
  ]);
const bordas = (ativas = true) =>
  grupo("g-bordas", "Bordas", { minSelected: 1, maxSelected: 1, isRequired: true }, [
    opcao("g-bordas", "o-trad", "Borda Tradicional", 0, { isActive: ativas }),
    opcao("g-bordas", "o-catu", "Catupiry", 1500, { isActive: ativas }),
  ]);

/* ------------------------------ travas da REGRA ----------------------------- */

const regra = (minimo, maximo, obrigatorio = false, cobranca = "ADDITIVE") => ({ minimo, maximo, obrigatorio, cobranca });

test("REGRA, trava 1: o minimo nunca passa do maximo, nem o maximo fica abaixo do minimo", () => {
  assert.deepEqual(regras.mudancaDoPasso(regra(1, 3, true), "minimo", 5), { minSelected: 3 });
  assert.deepEqual(regras.mudancaDoPasso(regra(2, 3, true), "maximo", 1), { maxSelected: 2 });
  assert.deepEqual(regras.limitesDosPassos(regra(2, 3, true)), { minimo: { de: 1, ate: 3 }, maximo: { de: 2, ate: 20 } });
});

test("REGRA, trava 2: minimo de 0 a 20 e maximo de 1 a 20", () => {
  assert.deepEqual(regras.mudancaDoPasso(regra(0, 3), "minimo", -2), { minSelected: 0 });
  assert.deepEqual(regras.mudancaDoPasso(regra(0, 3), "maximo", 25), { maxSelected: 20 });
  assert.deepEqual(regras.mudancaDoPasso(regra(0, 3), "maximo", 0), { maxSelected: 1 });
  assert.deepEqual(regras.mudancaDoPasso(regra(0, 20), "minimo", 40), { minSelected: 20 });
  assert.equal(regras.MINIMO_DE_ESCOLHAS, 0);
  assert.equal(regras.MAXIMO_DE_ESCOLHAS, 20);
});

test("REGRA, trava 3: 'Obrigatorio' poe o minimo em 1; 'Opcional' volta a 0", () => {
  assert.deepEqual(regras.mudancaDaObrigacao(regra(0, 3), true), { isRequired: true, minSelected: 1, maxSelected: 3 });
  assert.deepEqual(regras.mudancaDaObrigacao(regra(2, 3, true), true), { isRequired: true, minSelected: 2, maxSelected: 3 });
  assert.deepEqual(regras.mudancaDaObrigacao(regra(1, 1, true), false), { isRequired: false, minSelected: 0 });
  // Com obrigatorio, o passo do minimo nao desce de 1.
  assert.deepEqual(regras.mudancaDoPasso(regra(1, 3, true), "minimo", 0), { minSelected: 1 });
  assert.equal(t("cardapio.casa.complementos.regra.obrigatorioMinimo"), pt("Obrigat[o']rio: no m[i']nimo 1."));
});

test("REGRA, trava 4: 'So a mais cara' pede 2 escolhas ou mais", () => {
  assert.equal(regras.recusaDaCobranca(regra(0, 1), "MAX_OF_SELECTED"), "maisCaraPedeDois");
  assert.equal(regras.recusaDaCobranca(regra(0, 2), "MAX_OF_SELECTED"), null);
  assert.equal(regras.recusaDaCobranca(regra(0, 1), "ADDITIVE"), null);
  // Cobrando a mais cara, o maximo nao desce de 2.
  assert.deepEqual(regras.mudancaDoPasso(regra(1, 2, true, "MAX_OF_SELECTED"), "maximo", 1), { maxSelected: 2 });
  assert.equal(
    t("cardapio.casa.complementos.regra.maisCaraPedeDois"),
    pt("Para cobrar s[o'] a mais cara, o cliente tem de poder escolher 2 ou mais."),
  );
});

test("REGRA, trava 5: Tamanho e Sabores tem a regra fixa do papel, e a guarda de antes aceita", () => {
  assert.equal(regras.regraFixa("SIZE"), true);
  assert.equal(regras.regraFixa("HALVES"), true);
  assert.equal(regras.regraFixa("STANDARD"), false);
  assert.deepEqual(regras.corpoDoPapel("SIZE"), { builderRole: "SIZE", minSelected: 1, maxSelected: 1, isRequired: true, pricingMode: "ADDITIVE" });
  assert.deepEqual(regras.corpoDoPapel("HALVES"), { builderRole: "HALVES", minSelected: 1, maxSelected: 2, isRequired: true, pricingMode: "MAX_OF_SELECTED" });
  assert.deepEqual(regras.corpoDoPapel("STANDARD"), { builderRole: "STANDARD" });
  // O grupo com o corpo do papel passa na guarda do montador (a do painel de antes).
  const metades = grupo("g-m", "Sabores", regras.corpoDoPapel("HALVES"), [opcao("g-m", "o-1", "Calabresa", 6090)]);
  const doTamanho = grupo("g-t", "Tamanho", regras.corpoDoPapel("SIZE"), [opcao("g-t", "o-2", "Grande", 5000, { priceMultiplierBps: 16000 })]);
  assert.equal(explicitBuilderGroupsReady([metades, doTamanho]), true);
  assert.equal(t("cardapio.casa.complementos.regra.saboresSempre"), pt("Sabores [e'] sempre: escolha 1 ou 2, vale o mais caro."));
  assert.equal(t("cardapio.casa.complementos.regra.tamanhoSempre"), pt("Tamanho [e'] sempre: obrigat[o']rio, escolha 1, soma ao pre[c,]o."));
  assert.equal(regras.papelDe({ builderRole: undefined }), "STANDARD");
});

/* --------------------------------- o mestre --------------------------------- */

test("a segunda linha do mestre e a regra como a loja diz", () => {
  const adicionais = grupo(
    "g-add",
    "Adicionais",
    { minSelected: 0, maxSelected: 3 },
    Array.from({ length: 12 }, (_, indice) => opcao("g-add", `o-a${indice}`, `Adicional ${indice}`, 300, { isActive: indice >= 2 })),
  );
  assert.equal(textos.resumo(adicionais, 9), pt("Opcional [.] at[e'] 3 [.] 12 op[c,][o~]es [.] 2 pausadas [.] em 9 produtos"));
  assert.equal(textos.regra(bordas()), pt("Obrigat[o']rio [.] escolha 1"));
  assert.equal(textos.regra(grupo("g", "x", { minSelected: 1, maxSelected: 2, isRequired: true })), pt("Obrigat[o']rio [.] de 1 a 2"));
  assert.equal(textos.regra(grupo("g", "x", { minSelected: 2, maxSelected: 2, isRequired: true })), pt("Obrigat[o']rio [.] escolha 2"));
  assert.equal(textos.resumo(bordas(), 0), pt("Obrigat[o']rio [.] escolha 1 [.] 2 op[c,][o~]es [.] em nenhum produto"));
  assert.equal(
    [t("cardapio.casa.complementos.mestre.grupos", { count: 36 }), t("cardapio.casa.complementos.mestre.opcoes", { count: 504 })].join(textos.separador),
    pt("36 grupos [.] 504 op[c,][o~]es"),
  );
});

test("o problema que trava a venda: a faixa ambar do mestre", () => {
  const tres = [{ isActive: true }, { isActive: true }, { isActive: true }];
  const semNenhuma = regras.problemaDo(bordas(false), tres);
  assert.deepEqual(semNenhuma, { tipo: "semOpcao", produtos: 3 });
  assert.equal(textos.problema(semNenhuma), pt("Nenhuma op[c,][a~]o [a`] venda: 3 produtos travam"));
  const pedeDois = grupo("g-2", "Dois sabores", { minSelected: 2, maxSelected: 2, isRequired: true }, [
    opcao("g-2", "o-a", "A", 100),
    opcao("g-2", "o-b", "B", 100, { isActive: false }),
  ]);
  const curto = regras.problemaDo(pedeDois, tres);
  assert.deepEqual(curto, { tipo: "pedeMais", minimo: 2, disponiveis: 1 });
  assert.equal(textos.problema(curto), pt("Pede 2 escolhas e s[o'] tem 1 [a`] venda"));
  // Opcional, desligado, ou sem produto no cardapio: nada a dizer.
  assert.equal(regras.problemaDo({ ...bordas(false), isRequired: false }, tres), null);
  assert.equal(regras.problemaDo({ ...bordas(false), isActive: false }, tres), null);
  assert.equal(textos.problema(regras.problemaDo(bordas(false), [{ isActive: false }])), null);
});

/* ------------------------------ o meio a meio ------------------------------- */

test("as travas do meio a meio, cada uma com a frase da conceito e a resposta da guarda de antes", () => {
  const frases = (grupos) => regras.travasDoMeioAMeio(grupos).map((trava) => textos.trava(trava));
  const pronto = (grupos) => halvesCheck(grupos, "HALF_AND_HALF", "NONE", grupos.length).canSave;

  assert.deepEqual(frases([bordas()]), [pt("Falta: lista de sabores [>]")]);
  assert.equal(pronto([bordas()]), false);
  assert.deepEqual(frases([sabores("g-1"), sabores("g-2")]), ["Esta pizza tem 2 listas de sabores: deixe uma."]);
  assert.equal(pronto([sabores("g-1"), sabores("g-2")]), false);
  assert.deepEqual(frases([sabores(), tamanho("t-1"), tamanho("t-2")]), ["Esta pizza tem 2 grupos de tamanho: deixe um."]);
  assert.equal(pronto([sabores(), tamanho("t-1"), tamanho("t-2")]), false);
  assert.deepEqual(frases([sabores(), bordas(false)]), [pt("Bordas [e'] obrigat[o']rio e n[a~]o tem op[c,][a~]o [a`] venda.")]);
  const listaFora = { ...sabores(), maxSelected: 3 };
  assert.equal(regras.travasDoMeioAMeio([listaFora])[0].tipo, "listaFora");
  assert.equal(pronto([listaFora]), false);
  assert.equal(regras.travasDoMeioAMeio([sabores(), tamanho("t", [1000, 10000, 16000])])[0].tipo, "tamanhoFora");
  assert.equal(pronto([sabores(), tamanho("t", [1000, 10000, 16000])]), false);
  // Pronta: uma lista certa, um tamanho certo e a borda com opcao a venda.
  assert.deepEqual(regras.travasDoMeioAMeio([sabores(), tamanho(), bordas()]), []);
  assert.equal(pronto([sabores(), tamanho(), bordas()]), true);
  // O grupo desligado nao conta (a segunda lista desligada nao trava).
  assert.deepEqual(regras.travasDoMeioAMeio([sabores("g-1"), { ...sabores("g-2"), isActive: false }]), []);
  assert.equal(t("cardapio.casa.complementos.bloco.inteiraOuMeio"), "Inteira ou meio a meio");
  assert.equal(t("cardapio.casa.complementos.bloco.inteiraOuMeioFrase"), pt("Na pizza de 2 sabores vale o pre[c,]o do sabor mais caro."));
});

/* ------------------------------- "Novo grupo" ------------------------------- */

test("'Novo grupo': os seis cartoes da conceito e o que cada um cria", () => {
  assert.deepEqual(regras.MODELOS_DE_GRUPO, ["tamanho", "sabores", "borda", "adicional", "bebida", "outro"]);
  const cartoes = regras.MODELOS_DE_GRUPO.map((modelo) => [t(`cardapio.casa.complementos.novo.${modelo}`), t(`cardapio.casa.complementos.novo.${modelo}Frase`)]);
  assert.deepEqual(cartoes, [
    ["Tamanho", pt("Grande, m[e']dia, pequena")],
    ["Sabores", "Inteira ou meio a meio"],
    ["Massa ou borda", pt("Uma s[o'], obrigat[o']ria")],
    ["Adicional", "Bacon extra, queijo"],
    ["Bebida", "A bebida do combo"],
    ["Outro", pt("Voc[e^] define")],
  ]);
  const corpo = (modelo) => {
    const { name, ...resto } = regras.corpoDoModelo(modelo, "  Nome  ");
    assert.equal(name, "Nome");
    return resto;
  };
  assert.deepEqual(corpo("borda"), { isActive: true, builderRole: "STANDARD", isRequired: true, minSelected: 1, maxSelected: 1, pricingMode: "ADDITIVE" });
  assert.deepEqual(corpo("adicional"), { isActive: true, builderRole: "STANDARD", isRequired: false, minSelected: 0, maxSelected: 3, pricingMode: "ADDITIVE" });
  assert.deepEqual(corpo("bebida"), { isActive: true, builderRole: "STANDARD", isRequired: true, minSelected: 1, maxSelected: 1, pricingMode: "ADDITIVE" });
  assert.deepEqual(corpo("outro"), { isActive: true, builderRole: "STANDARD", isRequired: false, minSelected: 0, maxSelected: 1, pricingMode: "ADDITIVE" });
  assert.deepEqual(corpo("tamanho"), { isActive: true, builderRole: "SIZE", minSelected: 1, maxSelected: 1, isRequired: true, pricingMode: "ADDITIVE" });
  assert.deepEqual(corpo("sabores"), { isActive: true, builderRole: "HALVES", minSelected: 1, maxSelected: 2, isRequired: true, pricingMode: "MAX_OF_SELECTED" });
  // Os atalhos da loja ja trazem o nome que ela reconhece.
  assert.deepEqual(
    regras.MODELOS_DE_GRUPO.filter((modelo) => regras.modeloTemNome(modelo)),
    ["borda", "adicional", "bebida"],
  );
  assert.deepEqual(
    ["nomeBorda", "nomeAdicional", "nomeBebida"].map((chave) => t(`cardapio.casa.complementos.novo.${chave}`)),
    ["Massa e borda", "Adicionais", "Bebida do combo"],
  );
  // O tipo do grupo (o icone de 34) reconhece borda e bebida pelo nome.
  assert.deepEqual(
    [regras.tipoDe({ name: "Massa e borda" }), regras.tipoDe({ name: "Bebida do combo" }), regras.tipoDe({ name: "Adicionais" }), regras.tipoDe(tamanho()), regras.tipoDe(sabores())],
    ["borda", "bebida", "outro", "tamanho", "sabores"],
  );
});

/* --------------------------- opcoes e vinculos ------------------------------ */

test("a opcao em 3 grupos: 'Catupiry esta em 3 grupos. Pausar so aqui ou nos 3?'", () => {
  const um = grupo("g-a", "Bordas", {}, [opcao("g-a", "o-1", "Catupiry", 1500)]);
  const dois = grupo("g-b", "Bordas doces", {}, [opcao("g-b", "o-2", "catupiry ", 1500)]);
  const tres = grupo("g-c", "Adicionais", {}, [opcao("g-c", "o-3", pt("Catup[i']ry"), 900), opcao("g-c", "o-4", "Cheddar", 900)]);
  const iguais = regras.mesmaOpcaoEmGrupos("Catupiry", [um, dois, tres]);
  assert.deepEqual(
    iguais.map((item) => [item.grupo.id, item.opcao.id]),
    [
      ["g-a", "o-1"],
      ["g-b", "o-2"],
      ["g-c", "o-3"],
    ],
  );
  assert.equal(
    t("cardapio.casa.complementos.opcoes.emOutros", { nome: "Catupiry", count: 3 }),
    pt("Catupiry est[a'] em 3 grupos. Pausar s[o'] aqui ou nos 3?"),
  );
  assert.equal(t("cardapio.casa.complementos.opcoes.soAqui"), pt("S[o'] aqui"));
  assert.equal(t("cardapio.casa.complementos.opcoes.nosN", { count: 3 }), "Nos 3");
  assert.equal(t("cardapio.casa.complementos.opcoes.pausou", { nome: "Catupiry", count: 3 }), "Pausou Catupiry em 3 grupos.");
  assert.equal(t("cardapio.casa.complementos.mestre.selecionarOs", { count: 3, opcao: "Catupiry" }), "Selecionar os 3 Catupiry");
});

test("subir e descer uma opcao grava so as posicoes que mudam", () => {
  const lista = [opcao("g", "a", "A", 0, { sortOrder: 0 }), opcao("g", "b", "B", 0, { sortOrder: 1 }), opcao("g", "c", "C", 0, { sortOrder: 2 })];
  assert.deepEqual(
    regras.ordemDasOpcoes(lista, 1, -1).map((item) => [item.opcao.id, item.sortOrder]),
    [
      ["b", 0],
      ["a", 1],
    ],
  );
  assert.deepEqual(regras.ordemDasOpcoes(lista, 0, -1), []);
  assert.deepEqual(regras.ordemDasOpcoes(lista, 2, 1), []);
});

test("o bloco do produto diz as opcoes pelo nome, com 'incluso' e 'e mais 5'", () => {
  const bordasDaCasa = grupo("g-b", "Bordas", { minSelected: 1, maxSelected: 1, isRequired: true }, [
    opcao("g-b", "o-0", "Borda Tradicional", 0),
    opcao("g-b", "o-1", "Catupiry", 1500),
    ...["Cheddar", "Chocolate", "Cream cheese", "Doce de leite", "Mussarela"].map((nome, indice) => opcao("g-b", `o-${indice + 2}`, nome, 1500)),
  ]);
  assert.equal(semEspacoDuro(textos.opcoes(bordasDaCasa)), "Borda Tradicional (incluso), Catupiry + R$ 15,00 e mais 5");
  assert.equal(semEspacoDuro(textos.opcoes(bordas())), "Borda Tradicional (incluso) e Catupiry + R$ 15,00");
  // Nomes longos (os da "Massa e borda" da Caserita): um so a vista, para a
  // segunda linha do grupo caber em 2 linhas com o "tambem em 1 produto".
  const longas = grupo("g-m", "Massa e borda", { minSelected: 1, maxSelected: 1, isRequired: true }, [
    opcao("g-m", "m-0", "Massa Tradicional + Borda Tradicional", 0),
    opcao("g-m", "m-1", "Massa Tradicional + Borda Cheddar Cremoso", 1500),
    ...["Catupiry", "Cheddar", "Chocolate", "Cream cheese", "Doce de leite"].map((nome, indice) => opcao("g-m", `m-${indice + 2}`, nome, 1500)),
  ]);
  assert.equal(semEspacoDuro(textos.opcoes(longas)), "Massa Tradicional + Borda Tradicional (incluso) e mais 6");
  const duasLongas = { ...longas, modifiers: longas.modifiers.slice(0, 2) };
  assert.equal(semEspacoDuro(textos.opcoes(duasLongas)), "Massa Tradicional + Borda Tradicional (incluso) e mais 1");
  // No celular (uns 200 de texto na linha), so o nome curto cabe; senao, a contagem.
  assert.equal(textos.opcoes(longas, LETRAS_NO_CELULAR), pt("7 op[c,][o~]es"));
  assert.equal(textos.opcoes(bordasDaCasa, LETRAS_NO_CELULAR), pt("7 op[c,][o~]es"));
  const curtas = grupo("g-c", "Adicionais", { minSelected: 0, maxSelected: 3 }, [opcao("g-c", "c-0", "Bacon", 500), opcao("g-c", "c-1", "Queijo", 400), opcao("g-c", "c-2", "Ovo", 300)]);
  assert.equal(semEspacoDuro(textos.opcoes(curtas, LETRAS_NO_CELULAR)), "Bacon + R$ 5,00 e mais 2");
  assert.equal(textos.opcoes({ ...sabores(), modifiers: [...sabores().modifiers, opcao("g-sab", "o-p", "Alho", 6090, { isActive: false })] }), pt("3 sabores [.] 2 [a`] venda"));
  assert.equal(t("cardapio.casa.complementos.bloco.tambemEm", { count: 13 }), pt("tamb[e']m em 13 produtos"));
  assert.equal(t("cardapio.casa.complementos.bloco.ordem"), pt("A ordem daqui [e'] a ordem na loja e na comanda."));
  assert.equal(
    t("cardapio.casa.complementos.opcoes.mudaEm", { count: 14, grupo: "Bordas" }),
    "Mudar aqui muda nos 14 produtos que usam Bordas.",
  );
  assert.equal(
    t("cardapio.casa.complementos.bloco.sabores", {
      pizza: "Tradicional Grande",
      total: t("cardapio.casa.complementos.bloco.saboresTotal", { count: 75 }),
      aVenda: t("cardapio.casa.complementos.bloco.saboresAVenda", { count: 73 }),
    }),
    pt("Sabores [.] Tradicional Grande [.] 75 sabores [.] 73 [a`] venda"),
  );
});

test("o valor da parte Complementos: 'sabores e borda', o nome do grupo, 'N grupos' ou 'nenhuma escolha'", () => {
  const gruposPorId = new Map([sabores(), tamanho(), bordas(), grupo("g-add", "Adicionais", {}), grupo("g-beb", "Bebida", {}), { ...grupo("g-off", "Desligado", {}), isActive: false }].map((item) => [item.id, item]));
  const ctx = { data: { groupsById: gruposPorId } };
  const produto = (ids) => ({ id: "p", name: "Pizza", modifierGroups: ids.map((id) => ({ modifierGroupId: id, modifierGroup: { id } })) });
  const valor = (ids) => {
    const texto = valorComplementos(produto(ids), ctx);
    return t(texto.key, texto.params);
  };
  assert.equal(valor(["g-sab", "g-bordas"]), "sabores e borda");
  assert.equal(valor(["g-tam", "g-sab", "g-bordas"]), "sabores e borda", "o tamanho nao conta como mais um grupo");
  assert.equal(valor(["g-sab"]), "sabores");
  assert.equal(valor(["g-sab", "g-add", "g-beb"]), "sabores e mais 2 grupos");
  assert.equal(valor(["g-bordas"]), "Bordas");
  assert.equal(valor(["g-bordas", "g-add", "g-beb"]), "3 grupos");
  assert.equal(valor([]), "nenhuma escolha");
  assert.equal(valor(["g-off"]), "nenhuma escolha", "o grupo desligado some da loja");
});

test("as frases da conceito no detalhe, nos produtos e nos canais", () => {
  assert.equal(t("cardapio.casa.complementos.detalhe.mudaEm", { count: 14 }), "Mudar aqui muda nos 14 produtos.");
  assert.equal(t("cardapio.casa.complementos.detalhe.verOs", { count: 14 }), pt("Ver os 14 [<]"));
  assert.equal(t("cardapio.casa.complementos.canais.reenviar", { grupo: "Bordas" }), "Reenviar Bordas ao iFood");
  const lojas = ["Caserita", pt("Dom Vit[o']rio")].map((loja) => t("cardapio.casa.complementos.canais.daLoja", { loja }));
  assert.equal(joinList("pt-BR", lojas), pt("da Caserita e da Dom Vit[o']rio"));
  assert.equal(
    t("cardapio.casa.complementos.canais.reenviado", { lojas: joinList("pt-BR", lojas) }),
    pt("Reenviado ao iFood da Caserita e da Dom Vit[o']rio."),
  );
  assert.equal(t("cardapio.casa.complementos.canais.comErro", { loja: "Sabor que Vicia" }), pt("Sabor que Vicia: a conex[a~]o est[a'] com erro."));
  assert.equal(
    t("cardapio.casa.complementos.canais.sozinhos"),
    pt("As pausas e os pre[c,]os das op[c,][o~]es v[a~]o sozinhos aos canais que j[a'] t[e^]m este grupo."),
  );
  assert.equal(t("cardapio.casa.complementos.mestre.precosEmSabores"), pt("Os pre[c,]os dos sabores ficam em Sabores [<]"));
  assert.equal(t("cardapio.casa.complementos.estado.vazioTitulo"), "Nenhum grupo ainda.");
  assert.equal(t("cardapio.casa.complementos.estado.vazioTexto"), pt("Grupos s[a~]o as escolhas do cliente: borda, tamanho, adicionais."));
  assert.equal(t("cardapio.casa.estado.fonteFalhou.complementos"), pt("N[a~]o deu para carregar os complementos."));
  assert.equal(t("cardapio.casa.complementos.mestre.desligado"), "Desligado: some de todos os produtos que usam");
});

test("CANAIS diz o que o servidor respondeu: 'Reenviado' so com algum comando na fila", () => {
  const lojas = { publicam: ["Caserita", pt("Dom Vit[o']rio")], comErro: ["Sabor que Vicia"] };
  const reenviou = resultadoDoReenvio(t, "pt-BR", { ok: true, enviados: 5, pulados: 0 }, lojas);
  assert.equal(reenviou.tipo, "ok");
  assert.equal(reenviou.frase, pt("Reenviado ao iFood da Caserita e da Dom Vit[o']rio."));
  assert.deepEqual(reenviou.extras, []);
  assert.deepEqual(reenviou.erros, [pt("Sabor que Vicia: a conex[a~]o est[a'] com erro.")]);
  // Nada na fila (o iFood ainda sem o grupo, a gestao do cardapio desligada, tudo pulado): nunca "Reenviado".
  for (const saida of [
    { ok: true, enviados: 0, pulados: 5 },
    { ok: true, enviados: 0, pulados: 0 },
  ]) {
    const nada = resultadoDoReenvio(t, "pt-BR", saida, lojas);
    assert.equal(nada.tipo, "nada");
    assert.ok(!nada.frase.includes("Reenviado"));
    assert.equal(nada.frase, pt("Nada foi para a fila do iFood. Confira o v[i']nculo em Canais."));
  }
  // Parte na fila e parte pulada: quantos envios (opcao e conexao) ficaram de fora.
  assert.deepEqual(resultadoDoReenvio(t, "pt-BR", { ok: true, enviados: 3, pulados: 1 }, lojas).extras, [pt("1 envio n[a~]o foi para a fila.")]);
  assert.deepEqual(resultadoDoReenvio(t, "pt-BR", { ok: true, enviados: 3, pulados: 2 }, lojas).extras, [pt("2 envios n[a~]o foram para a fila.")]);
  // A falha no meio do laco diz quantos ja tinham ido.
  const falhou = resultadoDoReenvio(t, "pt-BR", { ok: false, erro: "Sem internet", enviados: 2 }, lojas);
  assert.equal(falhou.tipo, "erro");
  assert.equal(falhou.frase, "Sem internet");
  assert.deepEqual(falhou.extras, [pt("2 envios j[a'] tinham ido para a fila antes da falha.")]);
  assert.deepEqual(falhou.erros, []);
  const semMotivo = resultadoDoReenvio(t, "pt-BR", { ok: false, erro: "", enviados: 0 }, lojas);
  assert.equal(semMotivo.frase, pt("N[a~]o deu para reenviar. Confira a internet e tente de novo."));
  assert.deepEqual(semMotivo.extras, []);
});

test("plural certo nos textos que chegam a 1, e as frases sem numero do 0", () => {
  assert.equal(t("cardapio.casa.complementos.historico.pausouEmGrupos", { name: "Catupiry", count: 1 }), "Pausou Catupiry em 1 grupo");
  assert.equal(t("cardapio.casa.complementos.historico.voltouEmGrupos", { name: "Catupiry", count: 3 }), "Catupiry voltou a vender em 3 grupos");
  assert.equal(t("cardapio.casa.complementos.historico.lotePausa", { count: 1 }), pt("Pausou 1 op[c,][a~]o"));
  assert.equal(t("cardapio.casa.complementos.historico.loteVolta", { count: 1 }), pt("1 op[c,][a~]o voltou a vender"));
  assert.equal(t("cardapio.casa.complementos.historico.lotePreco", { count: 2 }), pt("Mudou o pre[c,]o de 2 op[c,][o~]es"));
  assert.equal(t("cardapio.casa.complementos.opcoes.pausou", { nome: "Catupiry", count: 1 }), "Pausou Catupiry em 1 grupo.");
  assert.equal(t("cardapio.casa.complementos.opcoes.voltou", { nome: "Catupiry", count: 2 }), "Catupiry voltou a vender em 2 grupos.");
  // Com nada marcado: nada de "0 opcao marcada", "Aplicar em 0", "Ligar em 0 produto" nem "Mudou 0 opcao.".
  assert.equal(t("cardapio.casa.complementos.opcoes.lote.nenhuma"), pt("Nenhuma op[c,][a~]o marcada"));
  assert.equal(t("cardapio.casa.complementos.opcoes.lote.aplicarSo"), "Aplicar");
  assert.equal(t("cardapio.casa.complementos.produtos.ligarSo"), "Ligar nos marcados");
  assert.equal(t("cardapio.casa.complementos.opcoes.lote.nadaMudou"), pt("Nada mudou: as marcadas j[a'] estavam assim."));
});

/* ------------------------ a chegada numa opcao ------------------------ */

/*
 * A busca do cardapio e o Inicio chegam no detalhe do grupo com o foco
 * "complementos.opcao:ID": a linha da opcao abre no bloco OPCOES (como o
 * bloco Complementos do produto ja faz); a casa foca o nome (fora daqui).
 * Montado de verdade: o BlocoOpcoes com as linhas reais (LinhaDaOpcao, a
 * chave, o dinheiro, a foto) sobre uma casa falsa com o que eles leem.
 * Prova de mutacao (rodada em 30/11; cada uma derruba o teste dito):
 *   - sem o efeito da chegada nova: "a chegada nova abre a Tradicional";
 *   - sem `lugar.area === "complementos"`: "fora da area Complementos";
 *   - o efeito sem a dependencia `chegada` (so `pedida`): "o mesmo resultado
 *     tocado de novo reabre";
 *   - sem `OPCOES_ATENDIDAS.has(chegada)` na pedida, ou sem o `add` no
 *     efeito: "voltar ao grupo nao revive a chegada" (o detalhe remonta com
 *     a mesma chegada).
 * `useState(null)` no lugar de `useState(pedida)` e mutante equivalente aqui:
 * o efeito tambem abre ao montar, e o estado inicial so poupa o quadro em que
 * a linha apareceria fechada antes de abrir (o act do jsdom nao o mostra).
 */
const i18nDaTela = { useTranslation: () => ({ t: (chave, params) => i18n.t(chave, params), i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };
let casaDaTela;
const contextoDaTela = {
  useCasa: () => casaDaTela,
  useCasaSeHouver: () => casaDaTela,
  useSegundaOnda: () => true,
  CasaProvedor: ({ children }) => children,
};
const BlocoOpcoes = loadComponent("features/cardapio/casa/areas/complementos/BlocoOpcoes.tsx", {
  "../../casa-contexto": contextoDaTela,
  "../../../../../ui/formatters": formatadores,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
  "../../../../../lib/api": { api: {}, apiFetch: async () => ({}) },
  "@tanstack/react-query": { useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: async () => undefined }) },
  "react-i18next": i18nDaTela,
}).BlocoOpcoes;

/** A casa falsa com o que o bloco OPCOES e as linhas leem; `area` e o destino de agora. */
function casaDasOpcoes(grupos, foco, area = "complementos") {
  return {
    pode: { ver: true, editar: true, marcas: true, verEstoque: true, editarEstoque: true, verConfig: true, editarConfig: true, canais: true },
    lugar: { area, pagina: null, produto: null, categoria: null, grupo: grupos[0].id },
    chegada: { veioDe: null, foco, serie: null, miniatura: null, realcar: null, termo: null, doProduto: null },
    ir: () => undefined,
    largura: "palco",
    data: {
      lens: { enabled: false, activeBrandId: null, brands: [], canManage: true },
      products: [],
      allProducts: [],
      categories: [],
      allCategories: [],
      stations: [],
      groupsById: new Map(grupos.map((item) => [item.id, item])),
      views: new Map(),
      sources: [],
      hasData: true,
    },
    actions: { setField: async () => true, errorOf: () => null, shortErrorOf: () => null, isPending: () => false },
    catalog: {
      patch: async () => true,
      patchMany: async () => ({ failed: [], reason: null }),
      errorOf: () => null,
      isPending: () => false,
      note: () => undefined,
      messageOf: () => "Sem rede agora.",
    },
    pagina: { addOption: async () => true },
    historico: { entries: [], desfazer: () => undefined },
    coluna: { marca: null, marcar: () => undefined, setRecolhida: () => undefined, visita: 1 },
    gravacao: { estado: "ok", falhas: [], registrarTentativa: () => () => undefined, registrarFalha: () => () => undefined, acompanhar: async (trabalho) => trabalho() },
    rascunhos: { registrar: () => () => undefined },
    campos: { lerRascunho: () => undefined, guardarRascunho: () => undefined, focar: () => undefined },
  };
}
const nomeDaOpcao = (raiz, id) => raiz.querySelector(`[data-opcao="${id}"] .cda-com-opcao__nome`);
const abertaNaTela = (raiz, id) => nomeDaOpcao(raiz, id)?.getAttribute("aria-expanded");

test("a busca e o Inicio chegam numa opcao (complementos.opcao:ID): a linha dela abre no detalhe do grupo, uma vez por chegada", async (t2) => {
  const doGrupo = bordas();
  const props = { grupo: doGrupo, gruposDaLoja: [doGrupo] };
  casaDaTela = casaDasOpcoes([doGrupo], "complementos.opcao:o-catu");
  let tela = await mount(BlocoOpcoes, props);
  t2.after(() => tela.unmount());
  assert.equal(abertaNaTela(tela.element, "o-catu"), "true", "chegou abre o Catupiry");
  assert.equal(abertaNaTela(tela.element, "o-trad"), "false", "so a opcao pedida");
  assert.ok(tela.element.querySelector('[data-campo="complementos.opcao:o-catu"]'), "o nome que a casa foca esta na linha");

  /* A pessoa fecha: a mesma chegada nao reabre quando a tela redesenha. */
  await click(nomeDaOpcao(tela.element, "o-catu"));
  assert.equal(abertaNaTela(tela.element, "o-catu"), "false", "fechou");
  await tela.render(props);
  assert.equal(abertaNaTela(tela.element, "o-catu"), "false", "a mesma chegada nao reabre o que a pessoa fechou");

  /* A chegada nova com o detalhe ja na tela (o grupo nao remonta): abre a pedida. */
  casaDaTela = { ...casaDaTela, chegada: { ...casaDaTela.chegada, foco: "complementos.opcao:o-trad" } };
  await tela.render(props);
  assert.equal(abertaNaTela(tela.element, "o-trad"), "true", "a chegada nova abre a Tradicional");
  assert.equal(abertaNaTela(tela.element, "o-catu"), "false");

  /* O mesmo resultado tocado de novo (outra chegada, o mesmo foco), depois de fechar: reabre. */
  await click(nomeDaOpcao(tela.element, "o-trad"));
  casaDaTela = { ...casaDaTela, chegada: { ...casaDaTela.chegada } };
  await tela.render(props);
  assert.equal(abertaNaTela(tela.element, "o-trad"), "true", "o mesmo resultado tocado de novo reabre");

  /* Tocar outro grupo e voltar: o detalhe remonta (key=grupo.id) com a MESMA chegada, porque
     `ir({ grupo })` nao manda chegada. Fechada ou aberta antes, a linha volta fechada. */
  await click(nomeDaOpcao(tela.element, "o-trad"));
  await tela.unmount();
  tela = await mount(BlocoOpcoes, props);
  assert.equal(abertaNaTela(tela.element, "o-trad"), "false", "voltar ao grupo nao revive a chegada");
  assert.equal(abertaNaTela(tela.element, "o-catu"), "false");
  /* Mesmo sem a pessoa fechar: a chegada atendida e gasta, nao o estado da linha. */
  casaDaTela = { ...casaDaTela, chegada: { ...casaDaTela.chegada, foco: "complementos.opcao:o-catu" } };
  await tela.render(props);
  assert.equal(abertaNaTela(tela.element, "o-catu"), "true", "a chegada nova abre o Catupiry");
  await tela.unmount();
  tela = await mount(BlocoOpcoes, props);
  assert.equal(abertaNaTela(tela.element, "o-catu"), "false", "aberta e deixada aberta, voltar ao grupo comeca fechado");
});

test("a chegada numa opcao de outro grupo, outro foco ou fora da area Complementos nao abre linha nenhuma", async () => {
  const doGrupo = bordas();
  const props = { grupo: doGrupo, gruposDaLoja: [doGrupo] };
  const casos = [
    ["complementos.opcao:o-cala", "complementos", "a opcao de outro grupo"],
    ["complementos.opcao:", "complementos", "o foco sem opcao"],
    ["producao.nome:o-catu", "complementos", "o foco de outra area"],
    ["complementos.opcao:o-catu", "produtos", "fora da area Complementos"],
  ];
  for (const [foco, area, rotulo] of casos) {
    casaDaTela = casaDasOpcoes([doGrupo], foco, area);
    const tela = await mount(BlocoOpcoes, props);
    assert.deepEqual(
      ["o-trad", "o-catu"].map((id) => abertaNaTela(tela.element, id)),
      ["false", "false"],
      `${rotulo}: nada abre`,
    );
    await tela.unmount();
  }
});
