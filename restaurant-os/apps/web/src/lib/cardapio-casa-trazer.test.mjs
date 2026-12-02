import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, deferred, flush, input, loadComponent, mount } from "./test-support/component-harness.mjs";
import { readImportJournal } from "./marketing-import-journal.js";

/**
 * TRAZER CARDAPIO (pacote P8; conceito 4.2; INVENTARIO 12, P1 e V7).
 *
 * As contas da pagina (`importacao.ts`) por cima das do importador de hoje
 * (`marketing-import.js`, de verdade): o nome que ja existe, desligados e
 * recibos inclusos; a categoria so entre as do cardapio (a da lente
 * primeiro); a prontidao (1 a 30 marcados, conferidos, sem erro, em reais);
 * mudar o que foi conferido desmarca o "Conferi".
 *
 * E a pagina montada de verdade (jsdom), com o catalogo pt-BR de verdade:
 *   - os tres passos ("1 Trazer", "2 Conferir os itens", "3 Cadastrar
 *     desligados") com o texto colado; o rascunho entra na casa;
 *   - a categoria de cada item e lista fechada que se nomeia pelo rotulo e
 *     pelo valor (`aria-labelledby`, a costura i);
 *   - o cadastro le o cardapio de agora, grava o recibo de cada item ANTES de
 *     ele sair deste aparelho, passa pela casa (`acompanhar`) e chega em
 *     Produtos com os criados primeiro (`?filtro=fora&ordem=novos`); depois
 *     dele os desmarcados nao sao rascunho, e "Conferir em Produtos" segue
 *     sem a pergunta de saida (o `ir` do teste passa pela guarda da casa,
 *     `idaPassaPelaGuarda`, e conta as perguntas);
 *   - o envio que nao confirmou fica no recibo e na casa ("Nao foi salvo",
 *     `registrarFalha`), e "Tentar confirmar de novo" manda o mesmo item com o
 *     mesmo recibo e solta a casa;
 *   - as paredes: sem permissao de mudar o cardapio, so a frase; moeda que
 *     nao e real barra; a conta que muda encerra a sessao;
 *   - com a guarda de verdade da casa (revisao D: `useGravacaoDaCasa` e o
 *     `ir` de `useIrPelaGuarda`): a pergunta de saida por rascunho mora no
 *     rodape do Trazer, com o foco em "Continuar editando" (no celular, como
 *     o produto, fica com a casa); e o cadastro que passa de 2 s nao se perde:
 *     o que ele manda nao e rascunho, sair do Cardapio espera
 *     ("Terminando de salvar...") e segue sem perguntar "Descartar", sair da
 *     pagina nao o interrompe (os dois itens saem, os recibos e a lista de
 *     produtos chegam), e a pagina que abre de novo diz o andamento e le os
 *     recibos quando ele acaba;
 *   - com a pagina fora, nada se perde: o envio sem confirmacao e o que
 *     faltava mandar (que ganha o recibo) ficam na casa, com os nomes na
 *     pergunta de saida, e o "Tentar de novo" dela manda de novo com o mesmo
 *     recibo; o cardapio de agora que nao veio deixa os itens na casa, e o
 *     "Tentar de novo" le o cardapio de novo e cadastra; a troca de conta para
 *     o cadastro (o pedido no ar e abortado), nada mais sai nem grava, e nada
 *     fica na casa.
 * So texto, numero e booleano nos asserts. Arquivo so em ASCII (catraca de
 * i18n): a frase lida da tela e dobrada antes de comparar.
 */

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;
const catalogoEn = loadComponent("i18n/locales/parts/en-US.cardapio.ts").default;

function ler(raiz, caminho) {
  return caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), raiz);
}
function t(chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(catalogo, `${chave}_${opcoes.count === 1 || opcoes.count === 0 ? "one" : "other"}`);
  if (typeof texto !== "string") texto = ler(catalogo, chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
const ESPACOS = new RegExp("[\\s" + String.fromCharCode(0xa0) + String.fromCharCode(0x202f) + "]+", "g");
const TROCAS = [
  [0xb7, "-"],
  [0x203a, ">"],
  [0x2039, "<"],
  [0x2026, "..."],
];
const dobrar = (texto) =>
  TROCAS.reduce((atual, [codigo, troca]) => atual.split(String.fromCharCode(codigo)).join(troca), String(texto ?? "").normalize("NFD").replace(MARCAS, ""))
    .replace(ESPACOS, " ")
    .trim();
function textoDe(elemento) {
  if (!elemento) return "";
  const pedacos = [];
  const andar = elemento.ownerDocument.createTreeWalker(elemento, 4);
  for (let no = andar.nextNode(); no; no = andar.nextNode()) pedacos.push(no.nodeValue);
  return dobrar(pedacos.join(" "));
}

const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

const PASTA = "features/cardapio/casa/areas/trazer/";
const regras = loadComponent(`${PASTA}importacao.ts`);
const { marketingImportScope } = loadComponent("lib/marketing-import-scope.ts");
/* A regra de verdade da casa: a ida que troca a pagina passa pela guarda (que pergunta com rascunho registrado). */
const { LUGAR_PADRAO, idaPassaPelaGuarda, lugarDoDestino, useIrPelaGuarda } = loadComponent("features/cardapio/casa/casa-rota.ts");

/* ------------------------------- as contas ---------------------------------- */

const linha = (extra = {}) => ({ id: "row-0", name: "Pizza Calabresa", price: "49,90", category: "", description: "", selected: true, reviewed: false, ...extra });
const NAO_EXISTE = "nao existe";

test("o nome que ja existe barra, desligados e recibos da sessao inclusos; a categoria so entre as do cardapio", () => {
  const recibo = { key: "k", startedAt: 1, status: "created", payload: { name: "Guarana lata", priceCents: 600 } };
  const conhecidos = regras.nomesConhecidos([{ name: "Coca-Cola 2 litros" }], [recibo]);
  assert.deepEqual(conhecidos, [{ name: "Coca-Cola 2 litros" }, { name: "Guarana lata" }]);
  const categorias = [
    { id: "cat-piz", name: "Pizzas Tradicionais" },
    { id: "cat-beb", name: "Bebidas" },
  ];
  assert.deepEqual(regras.errosDoItem(linha(), conhecidos, [linha()], categorias, NAO_EXISTE), []);
  /* Sem acento e sem caixa: "coca cola 2 litros" e o mesmo nome. */
  const repetido = regras.errosDoItem(linha({ name: "coca cola 2 litros" }), conhecidos, [], categorias, NAO_EXISTE);
  assert.equal(repetido.length, 1);
  assert.match(dobrar(repetido[0]), /Ja existe um produto com este nome, inclusive entre os desativados\./);
  assert.equal(regras.errosDoItem(linha({ name: "Guarana Lata" }), conhecidos, [], categorias, NAO_EXISTE).length, 1, "o recibo desta sessao tambem barra");
  assert.deepEqual(regras.errosDoItem(linha({ category: "Sucos" }), conhecidos, [], categorias, NAO_EXISTE), [NAO_EXISTE], "a importacao nunca cria categoria");
  assert.equal(regras.categoriaDoItem(linha({ category: "pizzas tradicionais" }), categorias)?.id, "cat-piz");
  assert.equal(regras.categoriaDoItem(linha({ category: "" }), categorias), null);
});

test("numa marca, a categoria de mesmo nome da lente vem primeiro, sem repetir", () => {
  const daLente = [{ id: "dom-beb", name: "Bebidas" }];
  const todas = [
    { id: "cas-beb", name: "Bebidas" },
    { id: "dom-beb", name: "Bebidas" },
    { id: "cas-piz", name: "Pizzas" },
  ];
  const ordem = regras.categoriasNaOrdem(daLente, todas);
  assert.deepEqual(
    ordem.map((categoria) => categoria.id),
    ["dom-beb", "cas-beb", "cas-piz"],
  );
  assert.equal(regras.categoriaDoItem(linha({ category: "Bebidas" }), ordem)?.id, "dom-beb");
});

test("a prontidao: 1 a 30 marcados, todos conferidos, sem erro, em reais, com os recibos lidos", () => {
  const semErro = () => [];
  const livre = { moedaEmReais: true, recibosLidos: true, podeCriar: true, ocupado: false };
  assert.equal(regras.prontidaoDaImportacao([], semErro, livre).pronto, false, "nada marcado");
  const conferidos = [linha({ reviewed: true }), linha({ id: "row-1", name: "Guarana", reviewed: true })];
  assert.equal(regras.prontidaoDaImportacao(conferidos, semErro, livre).pronto, true);
  const umSemConferir = [conferidos[0], { ...conferidos[1], reviewed: false }];
  assert.deepEqual(
    (({ semConferir, comErro, pronto }) => [semConferir, comErro, pronto])(regras.prontidaoDaImportacao(umSemConferir, semErro, livre)),
    [1, 0, false],
  );
  const comErro = regras.prontidaoDaImportacao(conferidos, (item) => (item.id === "row-1" ? ["erro"] : []), livre);
  assert.deepEqual([comErro.comErro, comErro.pronto], [1, false]);
  const trinta = Array.from({ length: 31 }, (_vazio, indice) => linha({ id: `row-${indice}`, name: `Item ${indice}`, reviewed: true }));
  assert.deepEqual(
    (({ demais, pronto }) => [demais, pronto])(regras.prontidaoDaImportacao(trinta, semErro, livre)),
    [true, false],
  );
  assert.equal(regras.prontidaoDaImportacao(conferidos, semErro, { ...livre, moedaEmReais: false }).pronto, false, "moeda que nao e real");
  assert.equal(regras.prontidaoDaImportacao(conferidos, semErro, { ...livre, recibosLidos: false }).pronto, false, "recibos nao lidos");
  assert.equal(regras.prontidaoDaImportacao(conferidos, semErro, { ...livre, ocupado: true }).pronto, false, "lendo ou cadastrando");
  const desmarcado = [conferidos[0], { ...conferidos[1], selected: false, reviewed: false }];
  assert.equal(regras.prontidaoDaImportacao(desmarcado, semErro, livre).pronto, true, "o desmarcado nao precisa ser conferido");
});

test("o rascunho do importador: o que foi trazido; depois do cadastro, so o que continua marcado; nada enquanto o cadastro corre", () => {
  const sem = { sessaoMudou: false, cadastrando: false, feitos: null, itens: [], fonte: "" };
  assert.equal(regras.temRascunhoDoImportador(sem), false, "nada trazido");
  assert.equal(regras.temRascunhoDoImportador({ ...sem, fonte: "Pizza 49,90" }), true, "o texto colado");
  assert.equal(regras.temRascunhoDoImportador({ ...sem, itens: [linha({ selected: false })] }), true, "os itens lidos, antes de cadastrar");
  assert.equal(
    regras.temRascunhoDoImportador({ ...sem, cadastrando: true, fonte: "Pizza 49,90", itens: [linha()] }),
    false,
    "o que o cadastro manda esta sendo salvo: a saida espera por ele, nao pergunta Descartar",
  );
  const depois = { ...sem, feitos: 2, fonte: "Pizza 49,90\nCoca 14,00", itens: [linha({ selected: false }), linha({ id: "row-1", selected: false })] };
  assert.equal(regras.temRascunhoDoImportador(depois), false, "cadastrou: os desmarcados a pessoa deixou de fora");
  assert.equal(regras.temRascunhoDoImportador({ ...depois, itens: [linha({ selected: true })] }), true, "o que ainda esta marcado (o envio parou no meio) segura");
  assert.equal(regras.temRascunhoDoImportador({ ...sem, sessaoMudou: true, fonte: "Pizza 49,90" }), false, "a sessao acabou");
});

test("mudar o que foi conferido desmarca o Conferi; marcar e conferir nao; o numero e o recibo vencido", () => {
  const conferido = linha({ reviewed: true });
  assert.equal(regras.mudarItem(conferido, { price: "45,90" }).reviewed, false);
  assert.equal(regras.mudarItem(conferido, { selected: false }).reviewed, true);
  assert.equal(regras.mudarItem(linha(), { reviewed: true }).reviewed, true);
  assert.equal(regras.precoDoItem(linha({ price: "R$ 1.234,50" })), 123450);
  assert.equal(regras.precoDoItem(linha({ price: "a partir de 30" })), null);
  assert.deepEqual([regras.numeroDoItem(0), regras.numeroDoItem(11)], ["01", "12"]);
  const incerto = { key: "k", startedAt: 1, status: "uncertain", payload: { name: "X", priceCents: 1 } };
  assert.equal(regras.reciboVencido(incerto, () => false), true);
  assert.equal(regras.reciboVencido(incerto, () => true), false);
  assert.equal(regras.reciboVencido({ ...incerto, status: "created" }, () => false), false);
});

test("os textos da pagina estao exatos e os dois idiomas tem as mesmas chaves", () => {
  const exatos = [
    ["cardapio.casa.trazer.passo.trazer", "Trazer"],
    ["cardapio.casa.trazer.passo.conferir", "Conferir os itens"],
    ["cardapio.casa.trazer.passo.cadastrar", "Cadastrar desligados"],
    ["cardapio.casa.trazer.conferir.conferi", "Conferi com o original"],
  ];
  for (const [chave, frase] of exatos) assert.equal(t(chave), frase, chave);
  assert.equal(dobrar(t("cardapio.casa.trazer.titulo")), "Trazer cardapio");
  assert.equal(dobrar(t("cardapio.casa.trazer.frase")), "Foto, planilha ou texto colado. Ate 100 itens, que chegam desligados.");
  assert.equal(dobrar(t("cardapio.casa.trazer.cadastrar.verEmProdutos")), "Conferir em Produtos >");
  const folhas = (raiz, prefixo = "") =>
    Object.entries(raiz).flatMap(([chave, valor]) => (valor && typeof valor === "object" ? folhas(valor, `${prefixo}${chave}.`) : [`${prefixo}${chave}`]));
  const doPt = folhas(catalogo.cardapio.casa.trazer).sort();
  assert.ok(doPt.length > 60, "o ramo inteiro foi lido");
  assert.deepEqual(doPt, folhas(catalogoEn.cardapio.casa.trazer).sort());
});

/* ---------------------------- montado de verdade ---------------------------- */

const CATEGORIAS = [
  { id: "cat-piz", name: "Pizzas Tradicionais" },
  { id: "cat-beb", name: "Bebidas" },
];

function novaCasa() {
  const casa = {
    pode: { ver: true, editar: true, verEstoque: true, editarEstoque: true, marcas: true, verConfig: true, editarConfig: true, canais: true },
    usuario: { id: "u1", tenantId: "t", branchId: "f1", roles: ["MANAGER"], permissions: ["product.manage"] },
    moeda: "BRL",
    data: { categories: CATEGORIAS, allCategories: [...CATEGORIAS, { id: "dom-beb", name: "Bebidas" }], allProducts: [{ name: "Coca-Cola 2 litros" }] },
    agora: { produtos: [{ name: "Coca-Cola 2 litros" }], categorias: CATEGORIAS },
    chegada: { veioDe: "produtos", miniatura: null, serie: null, foco: null },
    lugar: { ...LUGAR_PADRAO, area: "produtos", pagina: "trazer" },
    largura: "larga",
    idas: [],
    /* As listas que a tela pediu de novo ao servidor (`invalidateQueries`). */
    invalidados: [],
    /* As vezes em que a casa de verdade perguntaria "Descartar as alteracoes...?" numa ida. */
    perguntas: 0,
    registrados: [],
    acompanhados: 0,
    pedidos: [],
    criados: [],
    criar: null,
    /* A leitura de /products de agora (null: responde na hora com `agora.produtos`). */
    lerProdutos: null,
    pendente: false,
    digital: null,
    /* Os ouvintes da troca de conta, como os do evento da janela: o da pagina e o do cadastro em curso. */
    ouvintes: new Set(),
    transicao: () => {
      for (const ouvinte of [...casa.ouvintes]) ouvinte();
    },
    /* As falhas que a casa mostraria no selo ("Nao foi salvo"): [chave, nome] de cada registro vivo. */
    falhas: [],
    gravacao: {
      acompanhar: async (trabalho) => {
        casa.acompanhados += 1;
        return trabalho();
      },
      saidaNoLugar: null,
      receberSaida: () => () => undefined,
      registrarFalha: (chave, nome) => {
        const registro = [chave, nome];
        casa.falhas.push(registro);
        return () => {
          casa.falhas = casa.falhas.filter((outro) => outro !== registro);
        };
      },
    },
    rascunhos: {
      registrar: (id, rotulo) => {
        casa.registrados.push([id, rotulo.key]);
        return () => {
          casa.registrados = casa.registrados.filter(([outro]) => outro !== id);
        };
      },
    },
    /* Como a casa (CardapioCasa): a ida que troca a pagina passa pela guarda, e a guarda pergunta com rascunho registrado. */
    ir: (destino, opcoes) => {
      casa.idas.push([destino, opcoes ?? null]);
      if (idaPassaPelaGuarda(casa.lugar, destino, opcoes) && casa.registrados.length > 0) casa.perguntas += 1;
    },
  };
  return casa;
}
let casa = novaCasa();
const escopo = () => marketingImportScope(casa.usuario);
const digitalDe = (usuario) => JSON.stringify([usuario.id, usuario.tenantId, usuario.branchId]);

const STUBS = {
  "../../casa-contexto": { useCasa: () => casa, useCasaSeHouver: () => casa, CasaProvedor: ({ children }) => children },
  "../../casa-registro": { areaDe: () => ({ rotulo: "cardapio.casa.produtos.rotulo" }) },
  "react-i18next": i18nFalso,
  "@tanstack/react-query": {
    useQueryClient: () => ({
      invalidateQueries: async (filtro) => {
        casa.invalidados.push(JSON.stringify(filtro?.queryKey ?? null));
      },
    }),
  },
  "../../../../../ui/formatters": formatadores,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk", user: casa.usuario }) },
  "../../../../../app/use-branch-settings-context": { useBranchSettingsContext: () => ({ regionalization: { currency: casa.moeda } }) },
  "../../../../../lib/api": {
    apiFetch: async (caminho, opcoes) => {
      casa.pedidos.push([caminho, opcoes?.cache ?? null]);
      if (caminho === "/products") return casa.lerProdutos ? casa.lerProdutos() : casa.agora.produtos;
      if (caminho === "/categories") return casa.agora.categorias;
      throw new Error(`rota fora do teste: ${caminho}`);
    },
  },
  "../../../../../lib/authorization-session": {
    authenticationTransitionPending: () => casa.pendente,
    authorizationFingerprint: digitalDe,
    readAuthenticationTransition: () => [casa.pendente ? 1 : 0, casa.digital ?? digitalDe(casa.usuario), 1],
    onAuthenticationTransition: (ouvinte) => {
      const ouvintes = casa.ouvintes;
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
  },
  "../../../../../lib/marketing-import-api": {
    createImportedProduct: async (_token, payload, chave, sinal) => {
      /* O recibo ja estava guardado neste aparelho quando o item saiu? */
      const noDiario = readImportJournal(window.sessionStorage, escopo()).find((recibo) => recibo.key === chave);
      casa.criados.push({ payload, chave, recibo: noDiario?.status ?? null });
      if (casa.criar) return casa.criar(payload, chave, sinal);
      return { id: `novo-${casa.criados.length}` };
    },
  },
};
const PaginaTrazerCardapio = loadComponent(`${PASTA}PaginaTrazerCardapio.tsx`, STUBS).default;

async function montar(t2) {
  window.sessionStorage.clear();
  const montagem = await mount(PaginaTrazerCardapio, {});
  t2.after(() => montagem.unmount());
  return montagem;
}
const botaoCom = (raiz, texto) => [...raiz.querySelectorAll("button")].find((botao) => textoDe(botao).startsWith(texto)) ?? null;
const cartoes = (raiz) => [...raiz.querySelectorAll("li.cda-tra-item")];
const marcarDoCartao = (cartao) => cartao.querySelector("label.cda-tra-marca:not(.cda-tra-marca--conferi) input");
const conferiDoCartao = (cartao) => cartao.querySelector("label.cda-tra-marca--conferi input");
const recibosGuardados = () => readImportJournal(window.sessionStorage, escopo()).map((recibo) => [recibo.payload.name, recibo.status]);

const TEXTO = ["Pizza Calabresa;49,90;Pizzas Tradicionais;Calabresa e cebola", "Guarana lata;6,00;bebidas;", "Coca-Cola 2 litros;14,00;Bebidas;", "Suco natural;9,00;Sucos;"].join("\n");

test("os tres passos com o texto colado: conferir, marcar, cadastrar desligados e chegar em Produtos com os criados primeiro", async (t2) => {
  casa = novaCasa();
  const { element } = await montar(t2);
  assert.ok(
    textoDe(element).startsWith(
      "< Produtos Trazer cardapio Foto, planilha ou texto colado. Ate 100 itens, que chegam desligados. 1 Trazer 2 Conferir os itens 3 Cadastrar desligados",
    ),
  );
  assert.equal(textoDe(element.querySelector('[aria-current="step"]')), "1 Trazer");
  assert.ok(element.querySelector("[data-inv~='12.importar'][data-inv~='P1'][data-inv~='V7.importar']"), "as portas do inventario");
  await input(element.querySelector("textarea.cda-tra-fonte-texto"), TEXTO);
  assert.deepEqual(casa.registrados, [["trazer:cardapio", "cardapio.casa.trazer.rascunho"]], "o que foi trazido e rascunho: sair pergunta");
  /* A prova de que o ir do teste pergunta: "< Produtos" com o rascunho registrado passaria pela pergunta da casa. */
  await click(botaoCom(element, "< Produtos"));
  assert.equal(casa.perguntas, 1, "com rascunho, sair pergunta");

  await click(botaoCom(element, "Conferir os itens"));
  assert.equal(textoDe(element.querySelector('[aria-current="step"]')), "2 Conferir os itens");
  assert.ok(element.ownerDocument.activeElement === element.querySelector(".cda-tra-passo-titulo"), "o foco vai ao titulo do passo");
  /* A costura i: a categoria de cada item e lista fechada nomeada pelo rotulo e pelo valor, nao so "Categoria". */
  const categorias = [...element.querySelectorAll("li.cda-tra-item button[aria-haspopup]")];
  assert.equal(categorias.length, 4, "uma lista de categoria por item marcado");
  for (const botao of categorias) {
    const rotulo = [...element.querySelectorAll("label")].find((no) => no.htmlFor === botao.id) ?? null;
    assert.ok(rotulo, "a lista fechada tem rotulo");
    const ids = (botao.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
    assert.deepEqual(ids, [rotulo.id, botao.id], "nomeada pelo rotulo e pelo proprio texto");
    assert.ok(
      ids.every((id) => element.ownerDocument.getElementById(id) !== null),
      "todo id do nome existe",
    );
  }
  const nomeDe = (botao) =>
    (botao.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .map((id) => textoDe(element.ownerDocument.getElementById(id)))
      .join(" ");
  assert.equal(nomeDe(categorias[0]), "Categoria Pizzas Tradicionais", "o leitor ouve a categoria escolhida");
  assert.equal(nomeDe(categorias[3]), "Categoria Sucos (nao existe)", "e a escrita que nao existe");
  let texto = textoDe(element);
  assert.match(texto, /4 itens achados\. Confira nome e preco com o original\. 4 marcados - ate 30 por vez/);
  assert.match(texto, /Ja existe um produto com este nome, inclusive entre os desativados\./);
  assert.match(texto, /Escolha uma categoria do cardapio ou deixe sem categoria\./);
  assert.match(texto, /Corrija 2 itens marcados\. Seguir para cadastrar$/);
  const seguir = () => botaoCom(element, "Seguir para cadastrar");
  assert.equal(seguir().getAttribute("aria-disabled"), "true", "com erro nao segue (e o botao nunca e desligado de verdade)");
  await click(seguir());
  assert.equal(textoDe(element.querySelector('[aria-current="step"]')), "2 Conferir os itens", "nada andou");

  /* Desmarca o que ja existe e o que pede categoria que nao ha. */
  await click(marcarDoCartao(cartoes(element)[2]));
  await click(marcarDoCartao(cartoes(element)[3]));
  assert.equal(element.querySelectorAll("li.cda-tra-item--fora").length, 2, "o desmarcado encolhe");
  texto = textoDe(element);
  assert.match(texto, /2 marcados - ate 30 por vez/);
  assert.match(texto, /Falta conferir 2 itens marcados\. Seguir para cadastrar$/);
  for (const cartao of cartoes(element).slice(0, 2)) await click(conferiDoCartao(cartao));
  assert.equal(seguir().getAttribute("aria-disabled"), null, "tudo conferido: segue");
  await click(seguir());

  assert.equal(textoDe(element.querySelector('[aria-current="step"]')), "3 Cadastrar desligados");
  texto = textoDe(element);
  assert.match(
    texto,
    /2 produtos novos, desligados: Pizza Calabresa R\$ 49,90 - Pizzas Tradicionais Guarana lata R\$ 6,00 - Bebidas Nada muda nos produtos que ja existem\. Os novos chegam fora do cardapio\./,
  );
  await click(botaoCom(element, "Cadastrar 2 desligados"));
  await flush();

  assert.equal(casa.acompanhados, 1, "o cadastro passa pela casa (o selo e a saida esperam)");
  assert.deepEqual(casa.pedidos, [
    ["/products", "no-store"],
    ["/categories", "no-store"],
  ]);
  assert.deepEqual(
    casa.criados.map(({ payload, recibo }) => [payload, recibo]),
    [
      [{ name: "Pizza Calabresa", priceCents: 4990, description: "Calabresa e cebola", categoryId: "cat-piz", type: "SIMPLE", isActive: false, isAvailable: false }, "uncertain"],
      [{ name: "Guarana lata", priceCents: 600, categoryId: "cat-beb", type: "SIMPLE", isActive: false, isAvailable: false }, "uncertain"],
    ],
    "nasce desligado, e o recibo de cada um ja estava guardado quando ele saiu",
  );
  assert.deepEqual(recibosGuardados(), [
    ["Pizza Calabresa", "created"],
    ["Guarana lata", "created"],
  ]);
  texto = textoDe(element);
  assert.match(texto, /Cadastrou 2 produtos, desligados\./);
  assert.match(texto, /Recibos desta sessao Pizza Calabresa Cadastrado, desligado Guarana lata Cadastrado, desligado/, "sem o que repetir, sem a frase de repetir");
  assert.deepEqual(casa.registrados, [], "cadastrou: os desmarcados (o que ja existe, a categoria que nao ha) nao sao rascunho");

  await click(botaoCom(element, "Conferir em Produtos"));
  assert.deepEqual(casa.idas.at(-1), [{ area: "produtos", filtro: "fora", ordem: "novos" }, { modo: "push" }], "Produtos, fora do cardapio, os novos primeiro");
  assert.equal(casa.perguntas, 1, "a ida depois do sucesso nao pergunta Descartar (so o < Produtos com rascunho perguntou)");
});

test("o envio que nao confirmou fica no recibo e na casa; Tentar confirmar de novo manda o mesmo item com o mesmo recibo e solta a casa", async (t2) => {
  casa = novaCasa();
  let falhar = true;
  casa.criar = (payload) => {
    if (falhar && payload.name === "Pizza Calabresa") {
      falhar = false;
      throw new Error("a rede caiu");
    }
    return { id: "novo" };
  };
  const { element } = await montar(t2);
  await input(element.querySelector("textarea.cda-tra-fonte-texto"), "Pizza Calabresa;49,90;Pizzas Tradicionais;\nGuarana lata;6,00;Bebidas;");
  await click(botaoCom(element, "Conferir os itens"));
  for (const cartao of cartoes(element)) await click(conferiDoCartao(cartao));
  await click(botaoCom(element, "Seguir para cadastrar"));
  await click(botaoCom(element, "Cadastrar 2 desligados"));
  await flush();

  assert.equal(casa.criados.length, 1, "parou no que nao confirmou: o seguinte nao saiu");
  assert.deepEqual(recibosGuardados(), [["Pizza Calabresa", "uncertain"]]);
  let texto = textoDe(element);
  assert.match(texto, /O envio de Pizza Calabresa nao foi confirmado\. Os proximos nao foram\./);
  assert.match(texto, /Recibos desta sessao Tentar de novo manda o mesmo item com o mesmo recibo\. Pizza Calabresa Envio sem confirmacao Tentar confirmar de novo/);
  assert.ok(!/Cadastrou/.test(texto), "o resultado so conta o que o servidor confirmou");
  /* A casa sabe (o selo diz Nao foi salvo, nunca Tudo salvo ao lado da recusa); o que nao saiu continua marcado, e e rascunho. */
  assert.deepEqual(casa.falhas, [[`trazer:${casa.criados[0].chave}`, "Pizza Calabresa"]], "so o envio sem confirmacao vai a casa");
  assert.deepEqual(casa.registrados, [["trazer:cardapio", "cardapio.casa.trazer.rascunho"]]);

  await click(botaoCom(element, "Tentar confirmar de novo"));
  await flush();
  assert.equal(casa.criados.length, 2);
  assert.ok(casa.criados[1].chave === casa.criados[0].chave, "o mesmo recibo (o servidor que ja gravou devolve o mesmo produto)");
  assert.deepEqual(recibosGuardados(), [["Pizza Calabresa", "created"]]);
  assert.deepEqual(casa.falhas, [], "passou: a casa solta");
  texto = textoDe(element);
  assert.match(texto, /Cadastrou 1 produto, desligado\./);
  assert.match(texto, /Cadastrar 1 desligado$/, "o que ficou marcado continua para cadastrar");
});

test("as paredes: sem permissao so a frase; moeda que nao e real barra; a conta que muda encerra a sessao", async (t2) => {
  casa = novaCasa();
  casa.pode = { ...casa.pode, editar: false };
  const soLeitura = await montar(t2);
  assert.equal(
    textoDe(soLeitura.element),
    "< Produtos Trazer cardapio Foto, planilha ou texto colado. Ate 100 itens, que chegam desligados. So leitura: seu perfil nao muda o cardapio.",
  );
  assert.ok(soLeitura.element.querySelector("textarea, input") === null);
  await click(botaoCom(soLeitura.element, "< Produtos"));
  assert.deepEqual(casa.idas, [[{ pagina: null }, { modo: "push" }]], "voltar leva de volta a Produtos");

  casa = novaCasa();
  casa.moeda = "USD";
  const outraMoeda = await montar(t2);
  await input(outraMoeda.element.querySelector("textarea.cda-tra-fonte-texto"), "Pizza Calabresa;49,90;Pizzas Tradicionais;");
  await click(botaoCom(outraMoeda.element, "Conferir os itens"));
  await click(conferiDoCartao(cartoes(outraMoeda.element)[0]));
  assert.match(textoDe(outraMoeda.element), /Este importador so aceita precos em reais\. A moeda desta filial e outra\./);
  assert.equal(botaoCom(outraMoeda.element, "Seguir para cadastrar").getAttribute("aria-disabled"), "true");

  casa = novaCasa();
  const troca = await montar(t2);
  await input(troca.element.querySelector("textarea.cda-tra-fonte-texto"), "Pizza Calabresa 49,90");
  assert.equal(casa.registrados.length, 1);
  casa.digital = "outra pessoa";
  await act(async () => {
    casa.transicao();
  });
  await flush();
  assert.match(textoDe(troca.element), /A conta ou a filial mudou\. Abra de novo para continuar\.$/);
  assert.ok(troca.element.querySelector("textarea") === null, "nada do que estava na tela vale para a outra conta");
  assert.deepEqual(casa.registrados, [], "sem rascunho para perguntar");
});

/* ------------------------ com a guarda de verdade da casa ------------------------ */

const gravacaoDaCasa = loadComponent("features/cardapio/casa/casa-gravacao-resumo.ts", { "../../../ui/formatters": formatadores });
const { requestWorkspaceNavigation } = loadComponent("ui/workspace-navigation.ts");
const PARADAS = Object.freeze({ saving: false, errorKeys: [], hasErrors: false, clearErrors: () => undefined });
const LOTE_PARADO = Object.freeze({ busy: null, errorKeys: [], hasErrors: false, clearErrors: () => undefined });
const PAGINA_PARADA = Object.freeze({ saving: false, errorKeys: [], hasErrors: false, nameOf: () => null, clearError: () => undefined });
const SEM_ENTRADAS = Object.freeze([]);
const SEM_NOMES = Object.freeze({ produtos: [], categorias: [], pracas: [], grupos: new Map() });

/**
 * A casa com a guarda de verdade: a gravacao (`useGravacaoDaCasa`: os
 * rascunhos, `acompanhar`, a guarda de saida e `receberSaida`) e o `ir` que a
 * casa monta (`useIrPelaGuarda`); o resto e o duble de sempre. A pagina so
 * fica na tela enquanto o lugar e o dela, como na casa: sair a desmonta.
 */
function CasaComAGuarda() {
  const [tentativas] = React.useState(gravacaoDaCasa.criarTentativas);
  const raiz = React.useRef(null);
  const real = gravacaoDaCasa.useGravacaoDaCasa({
    pode: { editar: true },
    actions: PARADAS,
    catalog: PARADAS,
    bulk: LOTE_PARADO,
    pagina: PAGINA_PARADA,
    entradas: SEM_ENTRADAS,
    raiz,
    lente: null,
    tentativas,
    desfazer: async () => true,
    nomes: SEM_NOMES,
  });
  const [lugar, setLugar] = React.useState(casa.lugar);
  const lugarAgora = React.useRef(lugar);
  const irAgora = React.useCallback((destino, opcoes) => {
    casa.idas.push([destino, opcoes ?? null]);
    const depois = lugarDoDestino(lugarAgora.current, destino);
    lugarAgora.current = depois;
    setLugar(depois);
  }, []);
  const ir = useIrPelaGuarda(lugarAgora, irAgora, real.gravacao.andar);
  casa.gravacao = real.gravacao;
  casa.rascunhos = real.rascunhos;
  casa.ir = ir;
  casa.lugar = lugar;
  return lugar.pagina === "trazer" ? React.createElement(PaginaTrazerCardapio) : null;
}

/** O relogio da janela nas maos do teste (os 2 s da saida, os 400 ms do selo, os passos da espera); o do Node segue. */
function relogioDaJanela(t2) {
  const janela = globalThis.window;
  const antes = { marcar: janela.setTimeout, desmarcar: janela.clearTimeout };
  let agora = 0;
  let proximo = 0;
  const prazos = new Map();
  janela.setTimeout = (funcao, ms = 0, ...argumentos) => {
    proximo += 1;
    prazos.set(proximo, { funcao: () => funcao(...argumentos), quando: agora + Number(ms) });
    return proximo;
  };
  janela.clearTimeout = (id) => {
    prazos.delete(id);
  };
  t2.after(() => {
    janela.setTimeout = antes.marcar;
    janela.clearTimeout = antes.desmarcar;
  });
  return async function avancar(ms) {
    const alvo = agora + ms;
    for (;;) {
      const vencidos = [...prazos.entries()].filter(([, prazo]) => prazo.quando <= alvo).sort((a, b) => a[1].quando - b[1].quando);
      if (!vencidos.length) break;
      const [id, prazo] = vencidos[0];
      prazos.delete(id);
      agora = prazo.quando;
      await act(async () => prazo.funcao());
    }
    agora = alvo;
    await flush();
  };
}

const semPergunta = () => casa.gravacao.saida === null && casa.gravacao.saidaNoLugar === null;

test("a pergunta de saida por rascunho mora no rodape do Trazer, com o foco em Continuar editando; no celular, como o produto, fica com a casa", async (t2) => {
  casa = novaCasa();
  window.sessionStorage.clear();
  const tela = await mount(CasaComAGuarda, {});
  t2.after(() => tela.unmount());
  await input(tela.element.querySelector("textarea.cda-tra-fonte-texto"), "Pizza Calabresa 49,90");
  assert.equal(casa.rascunhos.ler().size, 1, "o texto trazido e rascunho");

  /* O "< Produtos" daqui com o rascunho: a guarda da casa pergunta no rodape da pagina. */
  await click(botaoCom(tela.element, "< Produtos"));
  let pergunta = tela.element.querySelector(".cdk-foot--pergunta");
  assert.ok(pergunta, "a pergunta toma o rodape do Trazer (GUIA 5.2)");
  assert.ok(casa.gravacao.saida === null, "o selo do resumo nao a desenha");
  assert.equal(casa.gravacao.saidaNoLugar?.motivo, "rascunho");
  assert.equal(textoDe(pergunta.querySelector(".cdk-ask__pergunta")), "Descartar as alteracoes que nao foram salvas?");
  assert.equal(textoDe(pergunta.querySelector("[data-manter]")), "Continuar editando");
  assert.ok(document.activeElement === pergunta.querySelector("[data-manter]"), "o foco nasce em Continuar editando");
  assert.equal(casa.lugar.pagina, "trazer", "a pergunta vem antes: a pagina fica");

  await click(pergunta.querySelector("[data-manter]"));
  assert.ok(!tela.element.querySelector(".cdk-foot--pergunta"), "Continuar editando fecha a pergunta");
  assert.ok(semPergunta());
  assert.equal(tela.element.querySelector("textarea.cda-tra-fonte-texto").value, "Pizza Calabresa 49,90", "e o texto fica");

  /* O trilho do Cardapio (outro destino) pergunta no mesmo lugar; Descartar segue a ida pedida. */
  await act(async () => casa.ir({ area: "sabores" }));
  await flush();
  pergunta = tela.element.querySelector(".cdk-foot--pergunta");
  assert.ok(pergunta, "a pergunta do trilho tambem mora no rodape");
  await click(botaoCom(pergunta, "Descartar"));
  assert.equal(casa.lugar.area, "sabores", "Descartar segue");
  assert.ok(!tela.element.querySelector(".cda-tra"), "a pagina saiu");
  assert.equal(casa.rascunhos.ler().size, 0);
  await tela.unmount();

  /* No celular, como o produto aberto: o rodape nao se registra, e a pergunta fica com a casa (o topo do palco). */
  casa = novaCasa();
  casa.largura = "celular";
  window.sessionStorage.clear();
  const celular = await mount(CasaComAGuarda, {});
  t2.after(() => celular.unmount());
  await input(celular.element.querySelector("textarea.cda-tra-fonte-texto"), "Pizza Calabresa 49,90");
  await click(botaoCom(celular.element, "< Produtos"));
  assert.equal(casa.gravacao.saida?.motivo, "rascunho", "a pergunta e a da casa");
  assert.ok(casa.gravacao.saidaNoLugar === null);
  assert.ok(!celular.element.querySelector(".cdk-foot--pergunta"), "o rodape do Trazer nao a desenha");
  await act(async () => casa.gravacao.saida.ficar());
});

test("o cadastro que passa de 2 s nao se perde: sair espera sem perguntar Descartar, a pagina que sai nao o interrompe e a que abre de novo diz o andamento", async (t2) => {
  casa = novaCasa();
  window.sessionStorage.clear();
  const avancar = relogioDaJanela(t2);
  /* O servidor lento: cada item fica sem resposta ate o teste responder. */
  const respostas = [];
  casa.criar = () => new Promise((responder) => respostas.push(responder));
  const tela = await mount(CasaComAGuarda, {});
  t2.after(() => tela.unmount());
  await input(tela.element.querySelector("textarea.cda-tra-fonte-texto"), "Pizza Calabresa;49,90;Pizzas Tradicionais;\nGuarana lata;6,00;Bebidas;");
  assert.equal(casa.rascunhos.ler().size, 1, "o texto trazido e rascunho");
  await click(botaoCom(tela.element, "Conferir os itens"));
  for (const cartao of cartoes(tela.element)) await click(conferiDoCartao(cartao));
  await click(botaoCom(tela.element, "Seguir para cadastrar"));
  await click(botaoCom(tela.element, "Cadastrar 2 desligados"));
  await flush();
  assert.equal(casa.criados.length, 1, "o primeiro item saiu e o servidor ainda nao respondeu");
  assert.equal(casa.rascunhos.ler().size, 0, "o que esta sendo salvo nao e rascunho");
  assert.match(textoDe(tela.element), /Cadastrando 0 de 2\.\.\./);

  /* Sair do Cardapio (o trilho do app) no meio: a casa espera ("Terminando de salvar..."), sem pergunta. */
  let saiu = 0;
  await act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(casa.gravacao.terminando, true, "Terminando de salvar...");
  assert.equal(casa.gravacao.estado, "busy");
  assert.ok(semPergunta(), "nenhuma pergunta enquanto salva");
  assert.equal(saiu, 0);
  await avancar(gravacaoDaCasa.ESPERA_DA_SAIDA_MS + 100);
  assert.equal(saiu, 1, "passados os 2 s, a saida segue (a gravacao continua)");
  assert.ok(semPergunta(), "e nunca perguntou Descartar sobre o que esta sendo salvo");
  assert.equal(casa.criados.length, 1, "o servidor ainda nao respondeu: o cadastro passou dos 2 s");

  /* Andar dentro (o "< Produtos" daqui) no meio: segue na hora, sem pergunta, e a pagina sai. */
  await click(botaoCom(tela.element, "< Produtos"));
  assert.ok(semPergunta(), "sem Descartar");
  assert.ok(!tela.element.querySelector(".cda-tra"), "a pagina saiu");

  /* A pagina abre de novo com o cadastro ainda correndo: diz o andamento e nao comeca outro por cima. */
  await act(async () => casa.ir({ area: "produtos", pagina: "trazer" }));
  await flush();
  assert.match(textoDe(tela.element), /Cadastrando 0 de 2\.\.\./, "o andamento do cadastro da visita de antes");
  assert.equal(botaoCom(tela.element, "Conferir os itens").getAttribute("aria-disabled"), "true", "nada comeca enquanto ele corre");

  /* O servidor responde: o cadastro segue ate o fim, com a pagina que o pediu fora da tela. */
  await act(async () => respostas.shift()({ id: "novo-1" }));
  await flush();
  assert.equal(casa.criados.length, 2, "o segundo item saiu depois de a pagina sair");
  assert.match(textoDe(tela.element), /Cadastrando 1 de 2\.\.\./);
  await act(async () => respostas.shift()({ id: "novo-2" }));
  await flush();
  assert.deepEqual(
    recibosGuardados(),
    [
      ["Pizza Calabresa", "created"],
      ["Guarana lata", "created"],
    ],
    "os dois recibos gravados",
  );
  assert.deepEqual(casa.invalidados, ['["products"]'], "a lista de produtos e pedida de novo, tambem com a pagina fora");
  assert.equal(casa.gravacao.estado, "ok", "e o selo volta a Tudo salvo");
  const texto = textoDe(tela.element);
  assert.ok(!/Cadastrando/.test(texto), "o andamento sai quando ele acaba");
  assert.match(texto, /Recibos desta sessao Pizza Calabresa Cadastrado, desligado Guarana lata Cadastrado, desligado/, "a pagina nova le os recibos de novo");
  assert.equal(botaoCom(tela.element, "Conferir os itens").getAttribute("aria-disabled"), null, "e fica livre");
});

/** Monta a casa com a guarda, traz o texto, confere cada item e toca "Cadastrar N desligados". */
async function cadastrarComAGuarda(t2, texto, quantos) {
  const tela = await mount(CasaComAGuarda, {});
  t2.after(() => tela.unmount());
  await input(tela.element.querySelector("textarea.cda-tra-fonte-texto"), texto);
  await click(botaoCom(tela.element, "Conferir os itens"));
  for (const cartao of cartoes(tela.element)) await click(conferiDoCartao(cartao));
  await click(botaoCom(tela.element, "Seguir para cadastrar"));
  await click(botaoCom(tela.element, `Cadastrar ${quantos} desligados`));
  await flush();
  return tela;
}
const PIZZA_E_GUARANA = "Pizza Calabresa;49,90;Pizzas Tradicionais;\nGuarana lata;6,00;Bebidas;";

test("com a pagina fora, o envio sem confirmacao nao se perde: o que faltava ganha o recibo, a casa diz Nao foi salvo com os nomes e o Tentar de novo da pergunta manda de novo com o mesmo recibo", async (t2) => {
  casa = novaCasa();
  window.sessionStorage.clear();
  relogioDaJanela(t2);
  /* O servidor lento: cada envio fica no ar ate o teste responder ou recusar. */
  const noAr = [];
  casa.criar = () => new Promise((responder, recusar) => noAr.push({ responder, recusar }));
  const tela = await cadastrarComAGuarda(t2, `${PIZZA_E_GUARANA}\nSuco de uva;9,00;Bebidas;`, 3);
  assert.equal(casa.criados.length, 1, "o primeiro esta no ar");
  /* A pagina sai no meio (andar dentro do Cardapio nao espera: o que esta sendo salvo nao e rascunho). */
  await click(botaoCom(tela.element, "< Produtos"));
  assert.ok(!tela.element.querySelector(".cda-tra"), "a pagina saiu");
  await act(async () => noAr.shift().responder({ id: "novo-1" }));
  await flush();
  assert.equal(casa.criados.length, 2, "o segundo saiu com a pagina fora");
  await act(async () => noAr.shift().recusar(new Error("a rede caiu")));
  await flush();
  assert.equal(casa.criados.length, 2, "parou no envio sem confirmacao: o terceiro nao saiu");
  assert.deepEqual(
    recibosGuardados(),
    [
      ["Pizza Calabresa", "created"],
      ["Guarana lata", "uncertain"],
      ["Suco de uva", "uncertain"],
    ],
    "o que faltava mandar ganhou o recibo: nada do que foi pedido some",
  );
  assert.equal(casa.gravacao.falhas.length, 2, "o envio sem confirmacao e o que faltava ficam na casa");
  assert.equal(casa.gravacao.estado, "bad", "o selo diz Nao foi salvo, nunca Tudo salvo depois de uma falha");

  /* Sair do Cardapio pergunta, presa ao selo, com os nomes do que nao foi salvo. */
  let saiu = 0;
  await act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(casa.gravacao.saida?.motivo, "falha");
  assert.deepEqual([...casa.gravacao.saida.nomes], ["Guarana lata", "Suco de uva"]);
  assert.equal(saiu, 0, "a pergunta vem antes de sair");

  /* "Tentar de novo": cada um com o seu recibo, na ordem; tudo passa, a casa solta e a saida segue. */
  casa.criar = null;
  await act(async () => casa.gravacao.saida.tentarDeNovo());
  await flush();
  assert.equal(casa.criados.length, 4);
  assert.ok(casa.criados[2].chave === casa.criados[1].chave, "o Guarana vai de novo com o mesmo recibo (o servidor que ja gravou devolve o mesmo produto)");
  assert.deepEqual([casa.criados[3].payload.name, casa.criados[3].recibo], ["Suco de uva", "uncertain"], "o que faltava sai com o recibo ja guardado");
  assert.deepEqual(recibosGuardados(), [
    ["Pizza Calabresa", "created"],
    ["Guarana lata", "created"],
    ["Suco de uva", "created"],
  ]);
  assert.deepEqual([...casa.gravacao.falhas], [], "passou: a casa solta");
  assert.equal(casa.gravacao.estado, "ok");
  assert.equal(saiu, 1, "e a saida segue");
});

test("a troca de conta para o cadastro tambem com a pagina fora: o pedido no ar e abortado, nada mais sai nem grava, e nada fica na casa", async (t2) => {
  casa = novaCasa();
  window.sessionStorage.clear();
  relogioDaJanela(t2);
  /* O servidor lento que respeita o aborto: o pedido no ar cai quando o sinal aborta. */
  let abortados = 0;
  casa.criar = (_payload, _chave, sinal) =>
    new Promise((_responder, recusar) => {
      sinal.addEventListener("abort", () => {
        abortados += 1;
        recusar(new Error("abortado"));
      });
    });
  const tela = await cadastrarComAGuarda(t2, PIZZA_E_GUARANA, 2);
  assert.equal(casa.criados.length, 1, "o primeiro esta no ar");
  await click(botaoCom(tela.element, "< Produtos"));
  assert.ok(!tela.element.querySelector(".cda-tra"), "a pagina saiu (e o ouvinte da troca que ela tinha)");

  /* Outra pessoa ou outra filial entra com o cadastro no meio. */
  casa.digital = "outra pessoa";
  await act(async () => casa.transicao());
  await flush();
  assert.equal(abortados, 1, "o pedido no ar e abortado, com a pagina fora");
  assert.equal(casa.criados.length, 1, "o segundo nunca sai");
  assert.deepEqual(recibosGuardados(), [["Pizza Calabresa", "uncertain"]], "so o recibo do primeiro, gravado antes de ele sair: nada mais grava");
  assert.deepEqual([...casa.gravacao.falhas], [], "nada fica na casa para a outra conta");

  /* O cadastro acabou de vez: a pagina que abre de novo esta livre. */
  casa.digital = null;
  await act(async () => casa.ir({ area: "produtos", pagina: "trazer" }));
  await flush();
  assert.ok(tela.element.querySelector(".cda-tra"), "a pagina abriu de novo");
  assert.ok(!/Cadastrando/.test(textoDe(tela.element)), "nenhum andamento");
  assert.equal(botaoCom(tela.element, "Conferir os itens").getAttribute("aria-disabled"), null, "e nada segura a pagina");
});

test("com a pagina fora, o cardapio de agora que nao veio deixa os itens na casa; o Tentar de novo le o cardapio de novo e cadastra", async (t2) => {
  casa = novaCasa();
  window.sessionStorage.clear();
  relogioDaJanela(t2);
  const leitura = deferred();
  casa.lerProdutos = () => leitura.promise;
  const tela = await cadastrarComAGuarda(t2, PIZZA_E_GUARANA, 2);
  assert.equal(casa.criados.length, 0, "o cardapio de agora e lido antes de mandar");
  await click(botaoCom(tela.element, "< Produtos"));
  assert.ok(!tela.element.querySelector(".cda-tra"), "a pagina saiu");
  await act(async () => leitura.reject(new Error("a rede caiu")));
  await flush();
  assert.deepEqual(recibosGuardados(), [], "nada saiu deste aparelho");
  assert.equal(casa.gravacao.falhas.length, 2, "os dois itens ficam na casa (sem a pagina, eles se perderiam)");
  assert.equal(casa.gravacao.estado, "bad");

  casa.lerProdutos = null;
  let saiu = 0;
  await act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.deepEqual([...casa.gravacao.saida.nomes], ["Pizza Calabresa", "Guarana lata"]);
  const lidas = casa.pedidos.length;
  await act(async () => casa.gravacao.saida.tentarDeNovo());
  await flush();
  assert.deepEqual(
    casa.pedidos.slice(lidas).map(([caminho]) => caminho),
    ["/products", "/categories"],
    "o cardapio de agora e lido de novo antes de mandar",
  );
  assert.deepEqual(
    casa.criados.map(({ payload, recibo }) => [payload.name, recibo]),
    [
      ["Pizza Calabresa", "uncertain"],
      ["Guarana lata", "uncertain"],
    ],
    "cada um sai com o recibo ja guardado",
  );
  assert.deepEqual(recibosGuardados(), [
    ["Pizza Calabresa", "created"],
    ["Guarana lata", "created"],
  ]);
  assert.deepEqual([...casa.gravacao.falhas], [], "passou: a casa solta");
  assert.equal(saiu, 1, "e a saida segue");
});
