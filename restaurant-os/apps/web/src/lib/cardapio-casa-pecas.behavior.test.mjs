import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { React, act, click, deferred, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * AS PECAS, OS CAMPOS, O ENVIO DA FOTO E O TRILHO DA CASA (Cardapio "Prato",
 * pacote P1), montados de verdade (jsdom) com o catalogo pt-BR real: o teste
 * afirma a frase que o dono le, e nao a chave.
 *  - a chave de venda: o nome acessivel estavel, a palavra (que tambem troca
 *    a chave), "Nao vende" sem chave, e nunca desligada enquanto grava;
 *  - a pergunta no lugar nasce com o foco em "Manter", o Esc mantem, e ao
 *    sumir devolve o foco (ao gatilho que nasce no lugar dela, ou a quem o
 *    tinha antes); sem perigo, o confirmar e tonal (o dourado e so do lider
 *    da vista, conceito 4.0);
 *  - o painel preso mora num portal da casa, anda pelas setas, fecha no Esc
 *    devolvendo o foco ao botao, fecha ao tocar fora, sai pelo botao no Tab,
 *    devolve o foco quando fecha com ele dentro, e so fecha na rolagem que
 *    mexe o botao;
 *  - a linha (o risco que se desenha so no nome de uma linha, o lote seco),
 *    as partes, as pilulas, o sem foto, a foto pequena e a 2a onda (que no ar
 *    nunca aparece: so a bandeira true da bancada a liga);
 *  - o Desfazer no lugar so desfaz depois da guarda do polegar (300 ms), e o
 *    pavio conta da gravacao, nao da montagem;
 *  - "Falta isto" leva o foco (pelo foco de verdade da casa) ao campo que
 *    ainda chega, e a caixa dele acende o anel ambar por 1100 ms;
 *  - o dinheiro compacto anda pelo vizinho no Enter e nas setas, recusa o
 *    zero, le "49.90", nao grava o mesmo valor escrito de outro jeito, e o
 *    rascunho e o foco sobrevivem a linha remontar;
 *  - o texto que sai sem mexer nao grava, e o rascunho (e o erro) de um
 *    produto nao passam ao seguinte na mesma montagem;
 *  - o passo digitavel prende nos limites; a foto mostra as fases, o
 *    "Cancelar envio" arma depois de 300 ms em cada envio e some quando o
 *    PATCH sai, e a remocao pergunta no lugar;
 *  - o envio da foto: as tres fases, o alvo preso ao produto em que comecou
 *    (a pagina que vira sem desmontar), o PATCH recusado a vista na montagem
 *    nova com o "Tentar de novo" que refaz so o PATCH, o cancelar enquanto o
 *    PATCH espera, o retrato velho das acoes que nao segura a foto, o
 *    cancelar (que nao vira falha) e o erro curto de cada caso;
 *  - a falha por fora (`useFalhaPorFora`, o gancho da casa em
 *    use-gravacao.ts, sobre os registros de verdade da casa): registrar poe a
 *    falha ou troca a que estava (chamando antes o descadastro dela), soltar
 *    tira uma vez so, trocar de chave e desmontar soltam, e o registrar que
 *    chega depois de desmontado nao registra; o "Tentar de novo" do campo
 *    devolve a promessa do reenvio, e a pergunta de saida espera por ela;
 *  - o trilho: os destinos com os contadores e o title, a busca, os tons pela
 *    cor da lente que chega depois, o selo nos cinco estados, "Mudancas desta
 *    visita" com o Desfazer e o pe, "Cardapio de antes" pela guarda de saida e
 *    a pergunta de saida, que diz no maximo 2 nomes (o segundo so quando a
 *    frase cabe, o primeiro sempre inteiro) e o resto em "e mais N", com a
 *    contagem de todas as falhas.
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)` (memoria assert-com-elemento-react).
 */

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;

function ler(caminho) {
  return caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), catalogo);
}

/** O t do app sobre o catalogo real: plural por `count` e {{valores}}. */
function t(chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(`${chave}_${opcoes.count === 1 ? "one" : "other"}`);
  if (typeof texto !== "string") texto = ler(chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
/* O `initReactI18next` fica para o `src/i18n` que o formatador da casa importa. */
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

function novaCasa() {
  const rascunhos = new Map();
  const casa = {
    segundaOnda: true,
    desfeitas: [],
    focados: [],
    idas: [],
    buscas: 0,
    historico: { entries: [], desfazer: (entrada) => casa.desfeitas.push(entrada.id), desfazerVarios: async () => ({ desfeitas: 0, recusadas: [], falharam: [] }) },
    campos: {
      rascunhos,
      lerRascunho: (chave) => rascunhos.get(chave),
      guardarRascunho: (chave, valor) => (valor === undefined ? rascunhos.delete(chave) : rascunhos.set(chave, valor)),
      focar: (chave) => {
        casa.focados.push(chave);
        document.querySelector(`[data-campo="${chave}"]`)?.focus();
      },
    },
    gravacao: { estado: "ok", hora: "19:41", falhas: [], terminando: false, saida: null, registrarTentativa: () => () => undefined },
    lojaDaLente: { id: null, nome: "Caserita", todas: false, cor: null },
    lugar: { area: "produtos", pagina: null, produto: null, bloco: null, agrupar: null, filtro: null, ordem: "loja", lista: null, grupo: null, categoria: null, conexao: null },
    ir: (destino) => casa.idas.push(destino),
    largura: "larga",
    prontidao: { contadores: { inicio: { fracao: [58, 61] }, produtos: { n: 3, tom: "warn" }, sabores: null, complementos: null, categorias: null, producao: null, canais: null } },
    busca: { aberta: false, abrir: () => (casa.buscas += 1), fechar: () => undefined },
    catalog: null,
  };
  return casa;
}
let casa = novaCasa();
const contextoFalso = {
  useCasa: () => casa,
  useSegundaOnda: () => casa.segundaOnda === true,
  CasaProvedor: ({ children }) => children,
};

/* O formatador da casa configurado como o painel faz (moeda e hora da filial):
   o mesmo modulo entra em cada grafo carregado abaixo. */
const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

const pecas = loadComponent("features/cardapio/casa/pecas/index.ts", {
  "../casa-contexto": contextoFalso,
  "../../../../ui/formatters": formatadores,
  "react-i18next": i18nFalso,
});
const campos = loadComponent("features/cardapio/casa/casa-campos.tsx", {
  "./casa-contexto": contextoFalso,
  "../../../ui/formatters": formatadores,
  "react-i18next": i18nFalso,
});

const h = React.createElement;
const dormir = (ms) => act(async () => new Promise((fim) => setTimeout(fim, ms)));
const tecla = (elemento, key, extra = {}) =>
  act(async () => {
    elemento.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
  });
const focar = (elemento) =>
  act(async () => {
    elemento.focus();
  });
/*
 * O teste fica so em ASCII (catraca de i18n): a frase lida da tela e dobrada
 * antes de comparar (sem acento, o ponto do meio vira "-" e as reticencias
 * viram "..."). A frase continua exata em tudo o mais.
 */
const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
const PONTO_DO_MEIO = String.fromCharCode(0xb7);
const RETICENCIAS = String.fromCharCode(0x2026);
const dobrar = (texto) => String(texto ?? "").normalize("NFD").replace(MARCAS, "").split(PONTO_DO_MEIO).join("-").split(RETICENCIAS).join("...");
const textoDe = (elemento) => dobrar((elemento?.textContent ?? "").replace(/\s+/g, " ").trim());

async function montar(t2, componente, props = {}) {
  const montagem = await mount(componente, props);
  t2.after(() => montagem.unmount());
  return montagem;
}

const ROTULOS_DA_CHAVE = { vendendo: "Vendendo", pausado: "Pausado", naoVende: "Nao vende", vender: "Vender Kuat 2 litros" };

test("chave de venda: nome acessivel estavel, a palavra, e gravando nunca fica desligada", async (t2) => {
  casa = novaCasa();
  const trocas = [];
  const { element, render } = await montar(t2, pecas.ChaveDeVenda, {
    nome: "Kuat 2 litros",
    ligado: true,
    modo: "lista",
    aoTrocar: (valor) => trocas.push(valor),
    rotulos: ROTULOS_DA_CHAVE,
  });
  const chave = element.querySelector('input[role="switch"]');
  assert.ok(chave, "a chave existe");
  assert.equal(chave.getAttribute("aria-label"), "Vender Kuat 2 litros");
  assert.equal(textoDe(element.querySelector(".cdk-sale__palavra")), "Vendendo");
  assert.ok(element.querySelector(".cdk-sale").classList.contains("is-on"));
  await click(chave);
  assert.deepEqual(trocas, [false]);
  /* A peca inteira (136 x 44) aceita o toque: a palavra mora no rotulo da chave. */
  const palavra = element.querySelector(".cdk-sale__palavra");
  assert.ok(palavra.closest("label.ds-toggle") !== null, "a palavra mora no rotulo da chave");
  assert.equal(palavra.getAttribute("aria-hidden"), "true", "o leitor de tela ouve o nome estavel, nao a palavra");
  await click(palavra);
  assert.deepEqual(trocas, [false, false], "tocar na palavra tambem troca a chave");

  await render({ nome: "Kuat 2 litros", ligado: false, modo: "lista", gravacao: { estado: "gravando" }, aoTrocar: () => undefined, rotulos: ROTULOS_DA_CHAVE });
  const ocupada = element.querySelector(".cdk-sale");
  assert.equal(ocupada.getAttribute("aria-busy"), "true");
  assert.equal(element.querySelector('input[role="switch"]').disabled, false, "gravando, a chave nunca fica desligada");
  assert.equal(textoDe(element.querySelector(".cdk-sale__palavra")), "Pausado");
  assert.equal(element.querySelector('input[role="switch"]').getAttribute("aria-label"), "Vender Kuat 2 litros", "o nome nao muda com o estado");

  await render({ nome: "Kuat 2 litros", ligado: true, modo: "lista", bloqueio: "falta preco", aoTrocar: () => undefined, rotulos: ROTULOS_DA_CHAVE });
  assert.ok(element.querySelector('input[role="switch"]') === null, "bloqueada nao tem chave");
  assert.ok(element.querySelector(".cdk-sale.is-blocked svg"), "o triangulo");
  assert.match(textoDe(element), /Nao vende/);
  assert.match(textoDe(element.querySelector(".ros-sr-only")), /falta preco/);
});

test("pergunta no lugar: o foco nasce em Manter, o Esc mantem e confirmar confirma", async (t2) => {
  casa = novaCasa();
  const feito = [];
  const { element } = await montar(t2, pecas.PerguntaNoLugar, {
    pergunta: "Tirar Calzone do cardapio?",
    consequencia: "Ele some da loja.",
    manter: "Manter no cardapio",
    confirmar: "Sim, tirar",
    perigo: true,
    aoManter: () => feito.push("manter"),
    aoConfirmar: () => feito.push("confirmar"),
  });
  const caixa = element.querySelector(".cdk-ask");
  assert.ok(caixa.classList.contains("cdk-ask--perigo"));
  const manter = element.querySelector("[data-manter]");
  assert.ok(document.activeElement === manter, "o foco esta em Manter");
  assert.equal(textoDe(manter), "Manter no cardapio");
  await tecla(manter, "Escape");
  assert.deepEqual(feito, ["manter"]);
  const botoes = [...element.querySelectorAll("button")];
  await click(botoes[1]);
  assert.deepEqual(feito, ["manter", "confirmar"]);
  assert.ok(botoes[1].className.includes("ds-btn-danger"), "a de perigo e o botao de perigo do sistema");
});

test("pergunta no lugar sem perigo: o confirmar e tonal (um dourado por vista) e o foco continua em Manter", async (t2) => {
  casa = novaCasa();
  const feito = [];
  const { element } = await montar(t2, pecas.PerguntaNoLugar, {
    pergunta: "Mudar a praca padrao?",
    consequencia: "Os 2 sem praca propria vao para a Chapa.",
    manter: "Manter",
    confirmar: "Sim, mudar",
    aoManter: () => feito.push("manter"),
    aoConfirmar: () => feito.push("confirmar"),
  });
  assert.ok(!element.querySelector(".cdk-ask").classList.contains("cdk-ask--perigo"), "sem perigo, a caixa nao e a de perigo");
  const manter = element.querySelector("[data-manter]");
  assert.ok(document.activeElement === manter, "o foco nasce em Manter, nunca no confirmar");
  const confirmar = [...element.querySelectorAll("button")].find((botao) => textoDe(botao) === "Sim, mudar");
  assert.ok(confirmar, "o confirmar mora na caixa");
  assert.ok(confirmar.classList.contains("ds-btn-secondary"), "o confirmar sem perigo e tonal");
  assert.equal(element.querySelectorAll(".ds-btn-primary").length, 0, "a pergunta nunca pinta um segundo fundo dourado: o lider da vista continua o unico");
  assert.equal(element.querySelectorAll(".ds-btn-danger").length, 0, "nem o de perigo");
  await click(confirmar);
  assert.deepEqual(feito, ["confirmar"]);
});

test("painel preso: portal da casa, setas, Esc devolve o foco ao botao e tocar fora fecha", async (t2) => {
  casa = novaCasa();
  const gatilho = document.createElement("button");
  gatilho.textContent = "Ordem";
  document.body.append(gatilho);
  t2.after(() => gatilho.remove());
  let fechou = 0;
  function Painel({ aberto }) {
    return h(
      pecas.PainelPreso,
      { ancora: gatilho, aberto, aoFechar: () => (fechou += 1), rotulo: "Ordem dos produtos" },
      h(pecas.ItemDoPainel, { escolhido: false, aoEscolher: () => undefined }, "Como na loja"),
      h(pecas.ItemDoPainel, { escolhido: true, aoEscolher: () => undefined }, "Nome"),
      h(pecas.ItemDoPainel, { escolhido: false, aoEscolher: () => undefined }, "Maior preco"),
    );
  }
  const { render } = await montar(t2, Painel, { aberto: true });
  const painel = document.body.querySelector(".cdk-pop");
  assert.ok(painel, "o painel mora no portal");
  assert.ok(painel.parentElement === document.body);
  assert.equal(painel.getAttribute("data-ui-version"), "2");
  assert.equal(painel.getAttribute("data-ui-scope"), "portal");
  assert.equal(painel.getAttribute("role"), "menu");
  assert.equal(painel.getAttribute("aria-label"), "Ordem dos produtos");
  assert.equal(painel.style.zIndex, "120");
  const itens = [...painel.querySelectorAll('[role="menuitemradio"]')];
  assert.equal(itens.length, 3);
  await waitFor(() => document.activeElement === itens[1], "o foco vai ao item escolhido");
  assert.equal(itens[1].getAttribute("aria-checked"), "true");
  await tecla(itens[1], "ArrowDown");
  assert.ok(document.activeElement === itens[2], "a seta desce");
  await tecla(itens[2], "ArrowDown");
  assert.ok(document.activeElement === itens[0], "e volta ao primeiro");
  await tecla(itens[0], "Escape");
  assert.equal(fechou, 1);
  assert.ok(document.activeElement === gatilho, "o Esc devolve o foco ao botao");

  await render({ aberto: false });
  await render({ aberto: true });
  await act(async () => {
    document.body.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true }));
  });
  assert.equal(fechou, 2, "tocar fora fecha");
});

test("painel preso: o Tab sai pelo botao, fechar com o foco dentro devolve o foco, e so a rolagem que mexe o botao fecha", async (t2) => {
  casa = novaCasa();
  const conteiner = document.createElement("div");
  const gatilho = document.createElement("button");
  gatilho.textContent = "Ordem";
  conteiner.append(gatilho);
  const celular = document.createElement("div");
  document.body.append(conteiner, celular);
  t2.after(() => {
    conteiner.remove();
    celular.remove();
  });
  let fechou = 0;
  function Painel({ aberto, papel = "menu" }) {
    const filhos =
      papel === "dialog"
        ? [h("button", { key: "a", type: "button", className: "primeiro" }, "Um"), h("button", { key: "b", type: "button", className: "ultimo" }, "Dois")]
        : [
            h(pecas.ItemDoPainel, { key: "a", escolhido: true, aoEscolher: () => undefined }, "Como na loja"),
            h(pecas.ItemDoPainel, { key: "b", escolhido: false, aoEscolher: () => undefined }, "Nome"),
          ];
    return h(pecas.PainelPreso, { ancora: gatilho, aberto, aoFechar: () => (fechou += 1), rotulo: "Ordem dos produtos", papel, variante: papel === "dialog" ? "cartao" : "lista" }, ...filhos);
  }
  const { render } = await montar(t2, Painel, { aberto: true });
  const itens = () => [...document.body.querySelectorAll('.cdk-pop [role="menuitemradio"]')];
  await waitFor(() => document.activeElement === itens()[0], "o foco entra no item escolhido");
  await tecla(itens()[0], "Tab");
  assert.equal(fechou, 1, "o Tab fecha a lista");
  assert.ok(document.activeElement === gatilho, "e o foco sai pelo botao (o navegador segue a ordem dali)");

  /* Escolher um item fecha com o foco dentro: o foco volta ao botao, nunca ao body. */
  await focar(itens()[1]);
  await render({ aberto: false });
  assert.ok(document.activeElement === gatilho, "fechou com o foco dentro: o foco volta ao botao");

  /* A rolagem de outra caixa (o celular que segue a lista) nao fecha; a do conteiner do botao fecha. */
  await render({ aberto: true });
  const antes = fechou;
  await act(async () => {
    celular.dispatchEvent(new window.Event("scroll"));
  });
  assert.equal(fechou, antes, "o celular rolou sozinho: o painel fica");
  await act(async () => {
    conteiner.dispatchEvent(new window.Event("scroll"));
  });
  assert.equal(fechou, antes + 1, "o conteiner do botao rolou: o painel fecha");

  /* O cartao: o Tab depois do ultimo controle e o Shift+Tab antes do primeiro saem pelo botao. */
  await render({ aberto: true, papel: "dialog" });
  const ultimo = document.body.querySelector(".cdk-pop .ultimo");
  await focar(ultimo);
  await tecla(ultimo, "Tab");
  assert.equal(fechou, antes + 2, "o Tab no ultimo controle fecha o cartao");
  assert.ok(document.activeElement === gatilho, "e o foco sai pelo botao");
  const primeiro = document.body.querySelector(".cdk-pop .primeiro");
  await focar(primeiro);
  await tecla(primeiro, "Tab", { shiftKey: true });
  assert.equal(fechou, antes + 3, "o Shift+Tab no primeiro controle fecha o cartao");
  assert.ok(document.activeElement === gatilho, "e volta ao botao");
});

test("linha, partes, pilulas, sem foto e a 2a onda", async (t2) => {
  casa = novaCasa();
  const linha = await montar(t2, pecas.LinhaDaCasa, { foto: "f", nome: "Kuat 2 litros", estado: "pausado", atual: true, produto: "p1", acoes: "e" });
  const raiz = linha.element.querySelector(".cdk-prow");
  assert.ok(raiz.classList.contains("cdk-prow--pausado"));
  assert.ok(raiz.classList.contains("cdk-prow--atual"));
  assert.equal(raiz.getAttribute("data-produto"), "p1");
  assert.equal(raiz.getAttribute("data-flip-id"), "p1");

  const idas = [];
  const partes = await montar(t2, pecas.PartesDoProduto, {
    itens: [
      { id: "nome", nome: "Nome e preco", valor: "R$ 60,90" },
      { id: "complementos", nome: "Complementos", estado: "naoVende" },
      { id: "custo", nome: "Custo e nota fiscal", estado: "rascunho" },
    ],
    atual: "nome",
    aoIr: (id) => idas.push(id),
    rotulo: "Partes deste produto",
    naoSalvo: "nao salvo",
  });
  const botoes = [...partes.element.querySelectorAll(".cdk-parts__item")];
  assert.equal(botoes[0].getAttribute("aria-current"), "true");
  assert.equal(botoes[1].getAttribute("aria-current"), null);
  assert.ok(botoes[1].querySelector(".cdk-parts__aviso"), "a parte que impede vender leva o triangulo");
  assert.equal(textoDe(botoes[2].querySelector(".cdk-parts__rascunho")), "nao salvo");
  await click(botoes[2]);
  assert.deepEqual(idas, ["custo"]);

  const escolhas = [];
  const pilulas = await montar(t2, pecas.Pilulas, {
    itens: [
      { id: "tudo", rotulo: "Tudo", contagem: 61 },
      { id: "pausados", rotulo: "Pausados", contagem: 3 },
    ],
    ativo: "tudo",
    aoEscolher: (id) => escolhas.push(id),
    rotulo: "Filtros",
  });
  const [tudo, pausados] = pilulas.element.querySelectorAll("button");
  assert.equal(tudo.getAttribute("aria-pressed"), "true");
  assert.equal(pausados.getAttribute("aria-pressed"), "false");
  assert.equal(textoDe(pausados.querySelector(".cdk-pills__conta")), "3");
  await click(pausados);
  assert.deepEqual(escolhas, ["pausados"]);

  const sem = await montar(t2, pecas.SemFoto, { nome: "  kuat 2 litros", tamanho: 56 });
  const desenho = sem.element.querySelector(".cdk-nophoto");
  assert.equal(desenho.getAttribute("data-inicial"), "K");
  assert.equal(desenho.getAttribute("aria-hidden"), "true");
  assert.equal(textoDe(desenho), "", "a inicial e desenho, nao texto");

  const onda = await montar(t2, pecas.SegundaOnda, { rotulo: "Pausar so no iFood", selo: "2a onda" });
  assert.equal(onda.element.querySelector(".cdk-wave2").getAttribute("aria-disabled"), "true");
  casa.segundaOnda = false;
  await onda.render({ rotulo: "Pausar so no iFood", selo: "2a onda" });
  assert.ok(onda.element.querySelector(".cdk-wave2") === null, "sem a 2a onda na casa, a peca nao aparece");
});

test("linha pausada: o nome de uma linha desenha o risco; o de duas linhas so ganha o risco de cada linha; o lote troca seco", async (t2) => {
  casa = novaCasa();
  /* O jsdom nao faz layout: o nome mede o que o teste disser (entrelinha 19). */
  const prototipo = window.HTMLElement.prototype;
  const tinhaMedida = Object.prototype.hasOwnProperty.call(prototipo, "getBoundingClientRect");
  const medidaDeAntes = prototipo.getBoundingClientRect;
  let alturaDoNome = 19;
  prototipo.getBoundingClientRect = function medida() {
    if (this.classList.contains("cdk-prow__nome")) return { x: 0, y: 0, left: 0, top: 0, right: 200, bottom: alturaDoNome, width: 200, height: alturaDoNome };
    return medidaDeAntes.call(this);
  };
  const estiloDeAntes = window.getComputedStyle;
  window.getComputedStyle = (alvo, pseudo) => (alvo && alvo.classList && alvo.classList.contains("cdk-prow__nome") ? { lineHeight: "19px" } : estiloDeAntes.call(window, alvo, pseudo));
  t2.after(() => {
    if (tinhaMedida) prototipo.getBoundingClientRect = medidaDeAntes;
    else delete prototipo.getBoundingClientRect;
    window.getComputedStyle = estiloDeAntes;
  });
  const linhaDe = (estado, extra = {}) => ({ foto: "f", nome: "Kuat 2 litros", estado, produto: "p1", ...extra });
  const uma = await montar(t2, pecas.LinhaDaCasa, linhaDe("pausado"));
  assert.equal(uma.element.querySelector(".cdk-prow__nome").getAttribute("data-linhas"), "1", "nome de uma linha: o risco se desenha");
  alturaDoNome = 38;
  const duas = await montar(t2, pecas.LinhaDaCasa, linhaDe("pausado", { nome: "Pizza Tradicional Grande com borda recheada" }));
  assert.equal(duas.element.querySelector(".cdk-prow__nome").getAttribute("data-linhas"), "2", "nome de duas linhas: o risco so aparece");
  const normal = await montar(t2, pecas.LinhaDaCasa, linhaDe("normal"));
  assert.ok(normal.element.querySelector(".cdk-prow__nome").getAttribute("data-linhas") === null, "fora do pausado a linha nao mede o nome");
  const lote = await montar(t2, pecas.LinhaDaCasa, linhaDe("pausado", { trocaSeca: true }));
  assert.ok(lote.element.querySelector(".cdk-prow").classList.contains("cdk-prow--seco"), "a linha que trocou num lote troca seca");
});

test("foto pequena: so leitura sem controle; com envio, ocupada e com a fase escrita", async (t2) => {
  casa = novaCasa();
  const leitura = await montar(t2, pecas.FotoMini, { tamanho: 56, url: null, nome: "Calzone", rotulo: "Calzone" });
  assert.ok(leitura.element.querySelector("button") === null, "sem quem receba o arquivo, nao ha controle");
  const recebidos = [];
  const viva = await montar(t2, pecas.FotoMini, {
    tamanho: 56,
    url: "https://bancada.test/f/x.webp",
    nome: "Calzone",
    rotulo: "Trocar a foto de Calzone",
    aoArquivo: (arquivo) => recebidos.push(arquivo.name),
    envio: { fase: "Enviando 42%", porcento: 42 },
  });
  const botao = viva.element.querySelector(".cdk-ph__botao");
  assert.equal(botao.getAttribute("aria-label"), "Trocar a foto de Calzone");
  assert.equal(botao.getAttribute("aria-busy"), "true");
  assert.equal(botao.disabled, false, "enviando, o botao nunca fica desligado");
  assert.equal(textoDe(viva.element.querySelector('[role="status"]')), "Enviando 42%");
  assert.equal(viva.element.querySelector(".cdk-ph__subiu").style.inlineSize, "42%");
  assert.ok(viva.element.querySelector(".cdk-ph__camera svg"), "a camera fica a vista");
  assert.deepEqual(recebidos, []);
});

test("desfazer no lugar: armado so depois da guarda do polegar, e desfaz pela casa", async (t2) => {
  casa = novaCasa();
  const entrada = { id: 7, at: Date.now(), kind: "price", productId: "p1", productName: "Kuat 2 litros", before: { priceCents: 900 }, after: { priceCents: 1000 }, status: "open" };
  const textos = { salvoAs: (hora) => `Salvo as ${hora}`, desfazer: "Desfazer", desfazerEm: (s) => `Desfazer (${s}s)`, separador: "-" };
  const { element } = await montar(t2, pecas.DesfazerNoLugar, { entrada, hora: "19:41", textos });
  assert.equal(textoDe(element.querySelector(".cdk-undo__quando")), "Salvo as 19:41");
  const botao = element.querySelector(".cdk-undo__botao");
  assert.equal(botao.getAttribute("aria-disabled"), "true", "antes de 300 ms o Desfazer nao arma");
  await click(botao);
  assert.deepEqual(casa.desfeitas, [], "o toque no pixel do botao que agiu nao desfaz");
  await dormir(360);
  assert.equal(element.querySelector(".cdk-undo__botao").getAttribute("aria-disabled"), null);
  assert.ok(element.querySelector(".cdk-undo__fuse.cdk-pavio"), "o pavio corre");
  await click(element.querySelector(".cdk-undo__botao"));
  assert.deepEqual(casa.desfeitas, [7]);
});

test("desfazer no lugar: o pavio conta da gravacao, e nao da montagem (a linha que remonta)", async (t2) => {
  casa = novaCasa();
  const textos = { salvoAs: (hora) => `Salvo as ${hora}`, desfazer: "Desfazer", desfazerEm: (s) => `Desfazer (${s}s)`, separador: "-" };
  const gravacaoDe = (id, haMs) => ({ id, at: Date.now() - haMs, kind: "price", productId: "p1", productName: "Kuat 2 litros", before: { priceCents: 900 }, after: { priceCents: 1000 }, status: "open" });
  const velha = await montar(t2, pecas.DesfazerNoLugar, { entrada: gravacaoDe(8, 6000), hora: "19:41", textos });
  assert.ok(velha.element.querySelector(".cdk-undo__botao") === null, "a gravacao de 6 s atras remonta sem Desfazer");
  assert.equal(textoDe(velha.element.querySelector(".cdk-undo__quando")), "Salvo as 19:41", "fica so o selo");

  const meia = await montar(t2, pecas.DesfazerNoLugar, { entrada: gravacaoDe(9, 4500), hora: "19:41", textos });
  assert.ok(meia.element.querySelector(".cdk-undo__botao") !== null, "a de 4,5 s atras ainda tem o que resta do Desfazer");
  await flush();
  assert.ok(meia.element.querySelector(".cdk-undo__botao").getAttribute("aria-disabled") === null, "ja passou da guarda: armado na hora");
  const atraso = Number.parseFloat(meia.element.querySelector(".cdk-undo__fuse").style.getPropertyValue("--cdk-pavio-atraso"));
  assert.ok(atraso <= -4100 && atraso >= -4400, `o atraso negativo desconta o que ja passou (${atraso} ms)`);
  await dormir(1000);
  assert.ok(meia.element.querySelector(".cdk-undo__botao") === null, "e some quando acaba o que restava, nao 5 s depois de montar");
});

/* O foco da casa de verdade (`focarCampo`, o que `useCasa().campos.focar` usa): procura na raiz e espera o pedaco chegar. */
const resumoDaGravacao = loadComponent("features/cardapio/casa/casa-gravacao-resumo.ts", { "../../../ui/formatters": formatadores });

test("falta isto: leva o foco ao campo que ainda chega, e a caixa dele acende o anel ambar por 1100 ms", async (t2) => {
  casa = novaCasa();
  const raiz = document.createElement("div");
  document.body.append(raiz);
  t2.after(() => raiz.remove());
  casa.campos.focar = (chave) => {
    casa.focados.push(chave);
    resumoDaGravacao.focarCampo(raiz, chave);
  };
  const { element } = await montar(t2, pecas.FaltaIsto, { rotulo: "Falta: categoria", campo: "produto.categoria:p1" });
  await click(element.querySelector(".cdk-missing"));
  assert.deepEqual(casa.focados, ["produto.categoria:p1"]);
  /* O pedaco da pagina chega 100 ms depois do toque, com o campo dentro da caixa dele. */
  await dormir(100);
  const caixa = document.createElement("span");
  caixa.className = "cdf-ctl";
  const campo = document.createElement("input");
  campo.setAttribute("data-campo", "produto.categoria:p1");
  caixa.append(campo);
  await act(async () => {
    raiz.append(caixa);
  });
  await waitFor(() => document.activeElement === campo, "o foco chega ao campo que acabou de aparecer");
  assert.ok(caixa.classList.contains("cdk-falta-acesa"), "a caixa do campo acende o anel ambar");
  assert.equal(caixa.style.getPropertyValue("--cdk-falta"), "1100ms");
  await dormir(1150);
  assert.ok(!caixa.classList.contains("cdk-falta-acesa"), "e apaga passados os 1100 ms");
});

const TEXTOS_DO_CAMPO = { sujo: "Nao salvo", gravando: "Salvando", salvo: "Salvo", salvoAs: (hora) => `Salvo as ${hora}`, naoSalvo: "Nao foi salvo", tentar: "Tentar de novo" };
const erroDe = (codigo) => (codigo === "ZERO" ? "Preco zero nao vale aqui." : `erro ${codigo}`);

test("dinheiro compacto: Enter grava e desce ao vizinho da coluna, as setas andam, zero e recusado", async (t2) => {
  casa = novaCasa();
  const gravados = [];
  function Coluna() {
    return h(
      "div",
      null,
      h(campos.CasaCampoDinheiro, { variante: "compacto", rotuloAcessivel: "Preco de Kuat", centavos: 900, textos: TEXTOS_DO_CAMPO, erroDe, vizinho: "precos", onGravar: (c) => gravados.push(["kuat", c]) }),
      h(campos.CasaCampoDinheiro, { variante: "compacto", rotuloAcessivel: "Preco de Calzone", centavos: 4200, textos: TEXTOS_DO_CAMPO, erroDe, vizinho: "precos", onGravar: (c) => gravados.push(["calzone", c]) }),
    );
  }
  const { element } = await montar(t2, Coluna);
  const [kuat, calzone] = element.querySelectorAll("input");
  assert.equal(kuat.getAttribute("aria-label"), "Preco de Kuat");
  assert.equal(kuat.getAttribute("data-vizinho"), "precos");
  assert.ok(element.querySelector(".cdf-money--compacto .cdf-ctl--compacto"), "o compacto de 148 x 44");
  await focar(kuat);
  await input(kuat, "49.90");
  await tecla(kuat, "Enter");
  assert.ok(document.activeElement === calzone, "o Enter desce ao vizinho da mesma coluna");
  await waitFor(() => gravados.length === 1, "o campo que saiu gravou");
  assert.deepEqual(gravados, [["kuat", 4990]], '"49.90" e lido como R$ 49,90');
  await tecla(calzone, "ArrowUp");
  assert.ok(document.activeElement === kuat, "a seta para cima sobe");
  await input(kuat, "0");
  await focar(calzone);
  await waitFor(() => textoDe(element.querySelector(".cdf-money__erro")) !== "", "o erro do zero aparece");
  assert.equal(textoDe(element.querySelector(".cdf-money__erro")), "Preco zero nao vale aqui.");
  assert.equal(gravados.length, 1, "zero nao grava");
  assert.equal(kuat.getAttribute("aria-invalid"), "true");
});

test("o rascunho e o foco do campo sobrevivem a linha remontar (mudar a largura)", async (t2) => {
  casa = novaCasa();
  function Linha({ andares }) {
    return h(
      "div",
      { key: andares },
      h(campos.CasaCampoDinheiro, {
        variante: "compacto",
        rotuloAcessivel: "Preco de Kuat",
        centavos: 900,
        textos: TEXTOS_DO_CAMPO,
        erroDe,
        chave: "produtos.preco:p1",
        onGravar: () => undefined,
      }),
    );
  }
  const { element, render } = await montar(t2, Linha, { andares: 1 });
  const antes = element.querySelector("input");
  assert.equal(antes.getAttribute("data-campo"), "produtos.preco:p1");
  await focar(antes);
  await input(antes, "12,3");
  assert.equal(casa.campos.rascunhos.get("produtos.preco:p1"), "12,3", "o rascunho mora na casa");
  await render({ andares: 2 });
  const depois = element.querySelector("input");
  assert.ok(depois !== antes, "a linha remontou");
  assert.equal(depois.value, "12,3", "o texto digitado continua");
  assert.ok(document.activeElement === depois, "o foco continua");
});

test("texto: sair sem mexer nao grava, e o rascunho nao passa de um produto ao outro na mesma montagem", async (t2) => {
  casa = novaCasa();
  const gravados = [];
  const DUPLO = "Kuat  2 litros";
  const props = (chave, valor, linhas = 1) => ({ rotulo: "Nome", valor, max: 120, linhas, textos: TEXTOS_DO_CAMPO, chave, onGravar: (v) => gravados.push([chave, v]) });
  const { element, render } = await montar(t2, campos.CasaCampoTexto, props("produto.nome:p1", DUPLO));
  const area = () => element.querySelector("textarea");
  await focar(area());
  await act(async () => area().blur());
  assert.deepEqual(gravados, [], "focar e sair sem mexer nao grava o espaco duplo importado");

  await focar(area());
  await input(area(), "Calzone grande");
  assert.equal(casa.campos.rascunhos.get("produto.nome:p1"), "Calzone grande", "o rascunho do p1 mora na casa");
  /* "Proximo" sem desmontar: o mesmo campo passa ao p2, com o mesmo valor de fora. */
  await render(props("produto.nome:p2", DUPLO));
  assert.equal(area().value, DUPLO, "o texto do p1 nao vai para o p2");
  await act(async () => area().blur());
  assert.deepEqual(gravados, [], "e sair do campo do p2 nao grava o texto do p1 no p2");
  /* "Anterior": o campo volta ao p1, e o rascunho guardado para ele volta junto. */
  await render(props("produto.nome:p1", DUPLO));
  assert.equal(area().value, "Calzone grande", "o rascunho do p1 volta com ele");

  /* Descricao de varias linhas: a quebra de linha importada fica, e sair sem mexer nao grava. */
  const descricao = "Molho de tomate\nMussarela  e oregano";
  await render(props("produto.descricao:p3", descricao, 3));
  await focar(area());
  await act(async () => area().blur());
  assert.deepEqual(gravados, [], "a descricao com quebra de linha nao grava sozinha");
  await focar(area());
  await input(area(), "Molho de tomate\nMussarela e oregano ");
  await act(async () => area().blur());
  assert.deepEqual(gravados, [["produto.descricao:p3", "Molho de tomate\nMussarela e oregano"]], "quem mexe grava o texto limpo, com a quebra de linha");
});

test("dinheiro: o mesmo valor escrito de outro jeito nao grava, e o erro e o rascunho de um produto nao passam ao outro", async (t2) => {
  casa = novaCasa();
  const gravados = [];
  const props = (chave) => ({ variante: "compacto", rotuloAcessivel: "Preco", centavos: 4990, textos: TEXTOS_DO_CAMPO, erroDe, chave, onGravar: (c) => gravados.push([chave, c]) });
  const { element, render } = await montar(t2, campos.CasaCampoDinheiro, props("produtos.preco:p1"));
  const campo = () => element.querySelector("input");
  await focar(campo());
  await input(campo(), "49.90");
  await act(async () => campo().blur());
  assert.deepEqual(gravados, [], '"49.90" sobre R$ 49,90 nao grava nada');
  await focar(campo());
  await input(campo(), "abc");
  await act(async () => campo().blur());
  assert.ok(element.querySelector(".cdf-money__erro") !== null, "o formato invalido mostra o erro no campo");
  /* "Proximo" sem desmontar, para um produto com o mesmo preco. */
  await render(props("produtos.preco:p2"));
  assert.ok(element.querySelector(".cdf-money__erro") === null, "o erro do p1 nao passa ao p2");
  assert.notEqual(campo().value, "abc", "nem o texto do p1");
  assert.deepEqual(gravados, []);
});

test("selo do campo: Salvando so depois de 400 ms; sujo nao esconde a recusa do servidor", async (t2) => {
  casa = novaCasa();
  const { element, render } = await montar(t2, campos.SeloGravacao, { gravacao: { estado: "salvo", quando: "19:40" }, textos: TEXTOS_DO_CAMPO });
  assert.equal(textoDe(element), "Salvo as 19:40");
  await render({ gravacao: { estado: "gravando" }, textos: TEXTOS_DO_CAMPO });
  assert.equal(textoDe(element), "Salvo as 19:40", "nos primeiros 400 ms o selo guarda o que estava");
  await dormir(450);
  assert.equal(textoDe(element), "Salvando");

  const texto = await montar(t2, campos.CasaCampoTexto, { rotulo: "Nome", valor: "Kuat", max: 120, textos: TEXTOS_DO_CAMPO, onGravar: () => undefined, gravacao: { estado: "erro", mensagem: "O nome ja existe." } });
  const area = texto.element.querySelector("textarea");
  await input(area, "Kuat 2");
  assert.match(textoDe(texto.element.querySelector(".cdf-field__error")), /O nome ja existe\./, "com rascunho, a recusa continua a vista");
});

test("passo digitavel: aceita digitar, prende nos limites e as setas andam um passo", async (t2) => {
  casa = novaCasa();
  const mudancas = [];
  const props = { rotulo: "Tempo de preparo", valor: 25, min: 1, max: 240, passo: 5, mostrar: String, menos: "Diminuir", mais: "Aumentar", digitavel: true, compacto: true, sufixo: "min", onMudar: (v) => mudancas.push(v) };
  const { element } = await montar(t2, campos.CasaPasso, props);
  const valor = element.querySelector(".cdf-stepper__valor");
  assert.equal(valor.tagName, "INPUT");
  assert.ok(element.querySelector(".cdf-stepper--compacto"));
  assert.equal(textoDe(element.querySelector(".cdf-passo__sufixo")), "min");
  await focar(valor);
  await input(valor, "300");
  await act(async () => valor.blur());
  assert.deepEqual(mudancas, [240], "fora do limite, fica no limite");
  await tecla(valor, "ArrowUp");
  assert.deepEqual(mudancas, [240, 30]);
  const [menos] = element.querySelectorAll("button");
  assert.equal(menos.getAttribute("aria-label"), "Diminuir");
  assert.equal(menos.disabled, false, "o limite nunca desliga o botao");
});

test("foto do produto: as fases no botao, Cancelar envio arma em 300 ms, remover pergunta no lugar", async (t2) => {
  casa = novaCasa();
  const feito = [];
  const textos = {
    rotulo: "Foto",
    por: "Por foto",
    trocar: "Trocar foto",
    remover: "Remover",
    cancelar: "Cancelar envio",
    fase: (envio) => (envio.fase === "enviando" ? `Enviando ${envio.porcento}%` : envio.fase),
    demorando: "O envio esta demorando.",
    cancelado: "Envio cancelado. A foto de antes continua.",
    perguntaRemover: "Remover a foto?",
    consequenciaRemover: "O cliente passa a ver as iniciais.",
    manter: "Manter a foto",
    simRemover: "Sim, remover",
    moldura: "Trocar a foto de Calzone",
    erro: (codigo) => `erro ${codigo}`,
  };
  const base = {
    fotoUrl: "https://bancada.test/f/x.webp",
    nome: "Calzone",
    textos,
    textosCampo: TEXTOS_DO_CAMPO,
    onEscolher: () => feito.push("escolher"),
    onCancelar: () => feito.push("cancelar"),
    onRemover: () => feito.push("remover"),
    onTentar: () => feito.push("tentar"),
  };
  const { element, render } = await montar(t2, campos.CasaCampoFoto, { ...base, envio: { fase: "enviando", porcento: 42, lento: true } });
  const trocar = element.querySelector(".cdf-photo__trocar");
  assert.equal(textoDe(trocar), "Enviando 42%");
  assert.equal(trocar.getAttribute("aria-busy"), "true");
  assert.ok(trocar.className.includes("ds-btn-primary"), "Trocar foto e o lider dourado");
  assert.ok(element.querySelector(".cdf-photo__remover") === null, "enviando, Remover sai e Cancelar envio entra ao lado");
  const cancelar = element.querySelector(".cdf-photo__cancelar");
  assert.equal(textoDe(cancelar), "Cancelar envio");
  assert.equal(cancelar.getAttribute("aria-disabled"), "true");
  await click(cancelar);
  assert.deepEqual(feito, [], "antes de 300 ms, nao cancela");
  await dormir(360);
  await click(element.querySelector(".cdf-photo__cancelar"));
  assert.deepEqual(feito, ["cancelar"]);
  assert.equal(textoDe(element.querySelector(".cdf-photo__aviso")), "O envio esta demorando.");

  /* O segundo envio do mesmo campo: a guarda segura os 300 ms de novo. */
  await render({ ...base, envio: null, erroDoEnvio: null });
  await render({ ...base, envio: { fase: "enviando", porcento: 5, lento: false } });
  const deNovo = element.querySelector(".cdf-photo__cancelar");
  assert.equal(deNovo.getAttribute("aria-disabled"), "true", "o Cancelar envio do segundo envio nasce desarmado");
  await click(deNovo);
  assert.deepEqual(feito, ["cancelar"], "o toque antes de 300 ms no segundo envio nao cancela");
  await dormir(360);
  assert.ok(element.querySelector(".cdf-photo__cancelar").getAttribute("aria-disabled") === null, "e arma depois da guarda");

  /* O PATCH da foto saiu: cancelar nao desfaz mais nada, o botao sai. */
  await render({ ...base, envio: { fase: "conferindo", porcento: 100, lento: false, gravando: true } });
  assert.ok(element.querySelector(".cdf-photo__cancelar") === null, "gravando, nao ha Cancelar envio");
  assert.equal(textoDe(element.querySelector(".cdf-photo__trocar")), "conferindo");

  await render({ ...base, envio: null, erroDoEnvio: "rede" });
  const erro = element.querySelector(".cdf-photo .cdf-field__error");
  assert.match(textoDe(erro), /erro rede/);
  await click(erro.querySelector(".cdf-field__retry"));
  assert.deepEqual(feito, ["cancelar", "tentar"]);

  await render({ ...base, envio: null, erroDoEnvio: null });
  await click(element.querySelector(".cdf-photo__remover"));
  const pergunta = element.querySelector(".cdk-ask");
  assert.ok(pergunta, "remover pergunta no lugar");
  assert.equal(textoDe(pergunta.querySelector(".cdk-ask__pergunta")), "Remover a foto?");
  assert.ok(document.activeElement === pergunta.querySelector("[data-manter]"), "o foco esta em Manter a foto");
  await tecla(pergunta.querySelector("[data-manter]"), "Escape");
  await flush();
  assert.ok(element.querySelector(".cdk-ask") === null, "o Esc mantem");
  assert.ok(document.activeElement === element.querySelector(".cdf-photo__remover"), "o foco volta ao Remover (nunca ao body)");
  await click(element.querySelector(".cdf-photo__remover"));
  await click(element.querySelector(".cdk-ask .ds-btn-danger"));
  await flush();
  assert.deepEqual(feito, ["cancelar", "tentar", "remover"]);
  assert.ok(document.activeElement === element.querySelector(".cdf-photo__trocar"), "removeu: o foco vai a Trocar foto, que vira Por foto");

  /* Outro produto na mesma montagem: a pergunta aberta do produto de antes fecha. */
  await click(element.querySelector(".cdf-photo__remover"));
  assert.ok(element.querySelector(".cdk-ask") !== null, "a pergunta abriu");
  await render({ ...base, envio: null, erroDoEnvio: null, chave: "produto.foto:p2" });
  assert.ok(element.querySelector(".cdk-ask") === null, "a troca de produto fecha a pergunta");
});

test("pergunta no lugar: sem quem devolver, o foco volta a quem o tinha antes de ela abrir", async (t2) => {
  casa = novaCasa();
  function ComGatilho({ aberta }) {
    return h(
      "div",
      null,
      h("button", { type: "button", className: "gatilho" }, "Tirar do cardapio"),
      aberta
        ? h(pecas.PerguntaNoLugar, { pergunta: "Tirar?", manter: "Manter", confirmar: "Sim, tirar", aoManter: () => undefined, aoConfirmar: () => undefined })
        : null,
    );
  }
  const { element, render } = await montar(t2, ComGatilho, { aberta: false });
  const gatilho = element.querySelector(".gatilho");
  await focar(gatilho);
  await render({ aberta: true });
  assert.ok(document.activeElement === element.querySelector("[data-manter]"), "o foco nasce em Manter");
  await render({ aberta: false });
  await flush();
  assert.ok(document.activeElement === gatilho, "a pergunta sumiu e o foco voltou ao gatilho");
});

/* ---------- o envio da foto, fora do componente ---------- */

function enviosFalsos() {
  const estado = { passos: [], soltar: null, erro: null, validar: null };
  return {
    estado,
    modulo: {
      PRODUCT_PHOTO_ACCEPT: "image/jpeg",
      validateProductMediaFile: () => {
        if (estado.validar) throw estado.validar;
      },
      productUploadErrorKey: (falha) => falha?.code ?? "upload",
      uploadProductMedia: (arquivo, tipo, { signal, onProgress }) =>
        new Promise((resolver, recusar) => {
          onProgress("preparing", 0);
          signal.addEventListener("abort", () => recusar(new DOMException("Upload cancelled", "AbortError")));
          estado.soltar = (etapa) => {
            if (etapa === "uploading") onProgress("uploading", 42);
            else if (etapa === "erro") recusar(estado.erro);
            else {
              onProgress("confirming", 100);
              resolver("https://bancada.test/f/nova.webp");
            }
          };
        }),
    },
  };
}

function produtoFalso(id = "p1", name = "Calzone") {
  return { id, name, imageUrl: null };
}

/* As acoes de produto de mentira: `ocupado(id)` e o retrato do `isPending`,
   `aceita()` e a resposta do servidor ao PATCH da foto. */
function acoesFalsas({ ocupado = () => false, aceita = () => true } = {}) {
  const feito = [];
  return {
    feito,
    isPending: (id) => ocupado(id),
    errorOf: () => null,
    setImage: async (produto, url) => {
      feito.push(["imagem", produto.id, url]);
      return aceita();
    },
    setField: async () => true,
  };
}

/* Um grafo novo de use-gravacao por teste: o registro dos envios nasce vazio. */
function carregarGravacao(falsos) {
  return loadComponent("features/cardapio/casa/use-gravacao.ts", {
    "./casa-contexto": contextoFalso,
    "react-i18next": i18nFalso,
    "../../../lib/product-media-upload": falsos.modulo,
    "../../../ui/formatters": formatadores,
  });
}

const ROTULO_DA_REMOCAO = { key: "cardapio.history.image", params: { name: "Calzone" } };
const FOTO_NOVA = "https://bancada.test/f/nova.webp";
const arquivoDeFoto = () => new window.File(["x"], "foto.jpg", { type: "image/jpeg" });

test("envio da foto: as tres fases, e a pagina que vira sem desmontar grava a foto no produto em que o envio comecou", async (t2) => {
  casa = novaCasa();
  const falsos = enviosFalsos();
  const gravacao = carregarGravacao(falsos);
  const acoes = acoesFalsas();
  const sonda = { atual: null };
  function Sonda({ produto }) {
    sonda.atual = gravacao.useFotoDoProduto(produto, acoes, ROTULO_DA_REMOCAO);
    return null;
  }
  const montagem = await mount(Sonda, { produto: produtoFalso("p1", "Calzone") });
  t2.after(() => montagem.unmount());
  await act(async () => {
    void sonda.atual.enviar(arquivoDeFoto());
  });
  assert.equal(sonda.atual.envio.fase, "preparando");
  await act(async () => falsos.estado.soltar("uploading"));
  assert.deepEqual([sonda.atual.envio.fase, sonda.atual.envio.porcento], ["enviando", 42]);

  /* "Proximo": a MESMA pagina passa ao Kuat sem desmontar (a pagina que vira). */
  await montagem.render({ produto: produtoFalso("p2", "Kuat 2 litros") });
  assert.ok(sonda.atual.envio === null, "o Kuat nao tem foto subindo");
  await act(async () => falsos.estado.soltar("confirming"));
  await waitFor(() => acoes.feito.length === 1, "a foto que subiu foi gravada");
  assert.deepEqual(acoes.feito, [["imagem", "p1", FOTO_NOVA]], "no Calzone, onde o envio comecou, e nunca no Kuat");
  await flush();
  assert.ok(sonda.atual.gravacao === null, "o selo do Kuat nao pinta o envio do Calzone");

  /* "Anterior": a pagina volta ao Calzone; o envio terminou e gravou, nada a mostrar. */
  await montagem.render({ produto: produtoFalso("p1", "Calzone") });
  assert.ok(sonda.atual.envio === null, "o envio do Calzone terminou");
  assert.ok(sonda.atual.gravacao === null, "e gravou: nenhuma falha a vista");
});

test("envio da foto: sair do produto com a foto subindo; o PATCH recusado fica a vista na montagem nova e o Tentar de novo refaz so o PATCH", async (t2) => {
  casa = novaCasa();
  const falsos = enviosFalsos();
  const gravacao = carregarGravacao(falsos);
  let servidorAceita = false;
  const acoes = acoesFalsas({ aceita: () => servidorAceita });
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = gravacao.useFotoDoProduto(produtoFalso(), acoes, ROTULO_DA_REMOCAO);
    return null;
  }
  const primeira = await mount(Sonda);
  await act(async () => {
    void sonda.atual.enviar(arquivoDeFoto());
  });
  await act(async () => falsos.estado.soltar("uploading"));

  /* A pagina sai e outra monta para o mesmo produto: o envio continua. */
  await primeira.unmount();
  const segunda = await mount(Sonda);
  t2.after(() => segunda.unmount());
  assert.deepEqual([sonda.atual.envio.fase, sonda.atual.envio.porcento], ["enviando", 42], "a pagina nova ve o envio em andamento");
  await act(async () => falsos.estado.soltar("confirming"));
  await waitFor(() => sonda.atual.envio === null, "o envio termina");
  assert.deepEqual(acoes.feito, [["imagem", "p1", FOTO_NOVA]], "a foto que subiu foi mandada ao produto");
  assert.equal(sonda.atual.gravacao?.estado, "erro", "o servidor recusou: a montagem nova diz Nao foi salvo");
  assert.ok(sonda.atual.erroDoEnvio === null, "nao e erro do envio: a foto subiu");

  servidorAceita = true;
  await act(async () => {
    sonda.atual.tentar();
  });
  await waitFor(() => acoes.feito.length === 2, "o Tentar de novo refaz o PATCH");
  assert.deepEqual(acoes.feito[1], ["imagem", "p1", FOTO_NOVA], "com o mesmo endereco, sem subir a foto de novo");
  await waitFor(() => sonda.atual.gravacao?.estado === "salvo", "e o campo diz Salvo");
});

test("envio da foto: cancelar enquanto o PATCH espera a vez nao grava nada", async (t2) => {
  casa = novaCasa();
  const falsos = enviosFalsos();
  const gravacao = carregarGravacao(falsos);
  let ocupado = true;
  const acoes = acoesFalsas({ ocupado: () => ocupado });
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = gravacao.useFotoDoProduto(produtoFalso(), acoes, ROTULO_DA_REMOCAO);
    return null;
  }
  const montagem = await mount(Sonda);
  t2.after(() => montagem.unmount());
  await act(async () => {
    void sonda.atual.enviar(arquivoDeFoto());
  });
  await act(async () => falsos.estado.soltar("confirming"));
  await dormir(200);
  assert.equal(sonda.atual.envio?.fase, "conferindo", "a foto subiu e o PATCH espera o produto ficar livre");
  assert.ok(sonda.atual.envio.gravando !== true, "o PATCH ainda nao saiu: cancelar ainda vale");
  await act(async () => sonda.atual.cancelar());
  await waitFor(() => sonda.atual.envio === null, "o cancelar para o envio");
  assert.equal(sonda.atual.cancelado, true, "Envio cancelado: a foto de antes continua");
  assert.deepEqual(acoes.feito, [], "nada foi gravado");
  assert.ok(sonda.atual.gravacao === null, "cancelar nao e falha");
  ocupado = false;
});

test("envio da foto: o retrato velho das acoes (o campo saiu da tela) nao segura a foto; passada a espera, a acao decide", async () => {
  casa = novaCasa();
  const falsos = enviosFalsos();
  const gravacao = carregarGravacao(falsos);
  /* O isPending da ultima renderizacao diz "ocupado" para sempre: o campo
     desmontou com o preco ainda gravando e o retrato parou ali. */
  const acoes = acoesFalsas({ ocupado: () => true });
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = gravacao.useFotoDoProduto(produtoFalso(), acoes, ROTULO_DA_REMOCAO);
    return null;
  }
  const montagem = await mount(Sonda);
  await act(async () => {
    void sonda.atual.enviar(arquivoDeFoto());
  });
  await act(async () => falsos.estado.soltar("uploading"));
  await montagem.unmount();
  await act(async () => falsos.estado.soltar("confirming"));
  await dormir(3300);
  await waitFor(() => acoes.feito.length === 1, "depois dos 3 s de espera a foto vai ao produto");
  assert.deepEqual(acoes.feito, [["imagem", "p1", FOTO_NOVA]], "a acao (que confere a vez de verdade) gravou a foto");
});

test("envio da foto: cancelar nao vira falha; cada erro tem a sua frase curta", async (t2) => {
  casa = novaCasa();
  const falsos = enviosFalsos();
  const gravacao = carregarGravacao(falsos);
  const acoes = acoesFalsas();
  const sonda = { atual: null, textos: null };
  function Sonda() {
    sonda.atual = gravacao.useFotoDoProduto(produtoFalso(), acoes, { key: "cardapio.history.image", params: { name: "Calzone" } });
    sonda.textos = gravacao.useTextosDaFoto("Calzone", false);
    return null;
  }
  const montagem = await mount(Sonda);
  t2.after(() => montagem.unmount());
  const arquivo = new window.File(["x"], "foto.jpg", { type: "image/jpeg" });

  await act(async () => {
    void sonda.atual.enviar(arquivo);
  });
  await act(async () => sonda.atual.cancelar());
  await waitFor(() => sonda.atual.envio === null, "o cancelar para o envio");
  assert.equal(sonda.atual.cancelado, true);
  assert.equal(sonda.atual.erroDoEnvio, null, "cancelar nao e falha");
  assert.equal(sonda.atual.gravacao, null, "o selo nao diz Nao foi salvo");
  assert.equal(sonda.textos.cancelado, "Envio cancelado. A foto de antes continua.");
  assert.deepEqual(acoes.feito, []);

  falsos.estado.erro = { code: "rate" };
  await act(async () => {
    void sonda.atual.enviar(arquivo);
  });
  await act(async () => falsos.estado.soltar("erro"));
  await waitFor(() => sonda.atual.erroDoEnvio !== null, "o erro do envio chega");
  assert.equal(sonda.atual.erroDoEnvio, "muitos");
  assert.equal(sonda.textos.erro("muitos"), "Muitos envios seguidos. Espere um minuto e tente de novo.");

  falsos.estado.validar = { code: "size" };
  await act(async () => {
    await sonda.atual.enviar(arquivo);
  });
  assert.equal(sonda.atual.erroDoEnvio, "grande");
  assert.equal(sonda.textos.erro("grande"), "Esta foto passa de 20 MB. Escolha uma menor.");
  falsos.estado.validar = { code: "type" };
  await act(async () => {
    await sonda.atual.enviar(arquivo);
  });
  assert.equal(sonda.atual.erroDoEnvio, "tipo");
  assert.equal(dobrar(sonda.textos.erro("tipo")), "Este arquivo nao e uma foto. Use JPG, PNG, WebP ou AVIF.");
  assert.equal(sonda.textos.fase({ fase: "enviando", porcento: 42, lento: false }), "Enviando 42%");
  assert.equal(dobrar(sonda.textos.fase({ fase: "preparando", porcento: 0, lento: false })), "Preparando...");
  assert.equal(dobrar(sonda.textos.fase({ fase: "conferindo", porcento: 100, lento: false })), "Conferindo...");
  assert.equal(dobrar(sonda.textos.moldura), "Por foto em Calzone");
});

/* ---------- a falha por fora e o tentar que espera ---------- */

/*
 * Os registros de verdade da casa (`criarTentativas` e `criarRegistroDeFalhas`,
 * de casa-gravacao-resumo.ts) compostos como `useGravacaoDaCasa` compoe: a
 * falha leva junto a tentativa dela, pela mesma chave. Liga na casa falsa a
 * `registrarTentativa` e a `registrarFalha` deles.
 */
function registrosDaCasa() {
  const tentativas = resumoDaGravacao.criarTentativas();
  const falhasDeFora = resumoDaGravacao.criarRegistroDeFalhas();
  const registrarFalha = (chave, nome, tentar) => falhasDeFora.registrar(chave, nome, tentativas.registrar(chave, tentar));
  casa.gravacao = {
    ...casa.gravacao,
    registrarTentativa: (chave, tentar) => tentativas.registrar(chave, tentar),
    registrarFalha,
    acompanhar: async (trabalho) => trabalho(),
  };
  return {
    tentativas,
    registrarFalha,
    /** As chaves das falhas a vista e os nomes que a pergunta de saida diz delas. */
    falhas: () => [...falhasDeFora.ler().keys()],
    nomes: () => [...falhasDeFora.ler().values()].map((falha) => falha.nome),
    /** O "Tentar de novo" da pergunta de saida: roda as tentativas destas chaves, uma de cada vez. */
    tentarDaSaida: async (chaves) => {
      await act(async () => {
        await tentativas.rodar(chaves);
      });
      await flush();
    },
  };
}

test("falha por fora: o gancho da casa poe ou troca a falha, soltar tira, trocar de chave e desmontar soltam, e o registrar tardio nao registra", async () => {
  casa = novaCasa();
  const registros = registrosDaCasa();
  const gravacao = carregarGravacao(enviosFalsos());
  const sonda = { atual: null };
  function Sonda({ chave }) {
    sonda.atual = gravacao.useFalhaPorFora(chave);
    return null;
  }
  const vista = await mount(Sonda, { chave: "custo:fiscal:p1" });
  let montada = true;
  try {
    const feitos = [];

    /* Registrar: a falha entra com o nome, e o Tentar de novo da pergunta roda o tentar dela. */
    await act(async () => sonda.atual.registrar("Kuat 2 litros", () => feitos.push("primeiro")));
    assert.deepEqual(registros.falhas(), ["custo:fiscal:p1"]);
    assert.deepEqual(registros.nomes(), ["Kuat 2 litros"]);
    await registros.tentarDaSaida(["custo:fiscal:p1"]);
    assert.deepEqual(feitos, ["primeiro"]);

    /* Registrar de novo troca: uma falha so, com o nome e o tentar de agora. */
    await act(async () => sonda.atual.registrar("Kuat 2 litros (codigos)", () => feitos.push("segundo")));
    assert.deepEqual(registros.falhas(), ["custo:fiscal:p1"], "a mesma chave nao vira duas falhas");
    assert.deepEqual(registros.nomes(), ["Kuat 2 litros (codigos)"]);
    await registros.tentarDaSaida(["custo:fiscal:p1"]);
    assert.deepEqual(feitos, ["primeiro", "segundo"], "so o tentar de agora roda");

    /* Soltar tira a falha, e o tentar sai junto. */
    await act(async () => sonda.atual.soltar());
    assert.deepEqual(registros.falhas(), [], "soltar tira a falha");
    assert.ok(registros.tentativas.rodar(["custo:fiscal:p1"]) === null, "o tentar saiu junto com a falha");

    /* Trocar de chave solta a falha da chave velha; o registro seguinte vai para a nova. */
    await act(async () => sonda.atual.registrar("Kuat 2 litros", () => feitos.push("velha")));
    assert.deepEqual(registros.falhas(), ["custo:fiscal:p1"]);
    await vista.render({ chave: "custo:fiscal:p2" });
    assert.deepEqual(registros.falhas(), [], "a falha da chave velha saiu com a troca");
    await act(async () => sonda.atual.registrar("Coca-Cola 2 litros", () => feitos.push("nova")));
    assert.deepEqual(registros.falhas(), ["custo:fiscal:p2"]);
    assert.deepEqual(registros.nomes(), ["Coca-Cola 2 litros"]);

    /* Desmontar solta: o selo nao segue em "Nao foi salvo" sem a recusa na tela. */
    const tardio = sonda.atual.registrar;
    await vista.unmount();
    montada = false;
    assert.deepEqual(registros.falhas(), [], "desmontar solta a falha");
    assert.ok(registros.tentativas.rodar(["custo:fiscal:p2"]) === null, "e o tentar dela");

    /* A resposta que chega depois de desmontado nao registra: a falha ficaria sem dono. */
    await act(async () => tardio("Tardio", () => feitos.push("tardio")));
    assert.deepEqual(registros.falhas(), [], "o registrar tardio nao registra nada");
    assert.deepEqual(registros.nomes(), []);
    assert.deepEqual(feitos, ["primeiro", "segundo"], "nenhum tentar velho rodou");
  } finally {
    if (montada) await vista.unmount();
  }
});

test("falha por fora: registrar de novo chama antes o descadastro da falha que estava, e soltar duas vezes descadastra uma so", async () => {
  casa = novaCasa();
  const registros = registrosDaCasa();
  /* O registro da casa embrulhado: conta cada descadastro que o gancho chama (pelo nome da falha). */
  const descadastros = [];
  casa.gravacao = {
    ...casa.gravacao,
    registrarFalha: (chave, nome, tentar) => {
      const soltar = registros.registrarFalha(chave, nome, tentar);
      return () => {
        descadastros.push(nome);
        soltar();
      };
    },
  };
  const gravacao = carregarGravacao(enviosFalsos());
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = gravacao.useFalhaPorFora("praca:nova");
    return null;
  }
  const vista = await mount(Sonda);
  try {
    await act(async () => sonda.atual.registrar("Forno", () => undefined));
    assert.deepEqual(descadastros, []);
    await act(async () => sonda.atual.registrar("Forno a lenha", () => undefined));
    assert.deepEqual(descadastros, ["Forno"], "o registrar seguinte chama o descadastro do anterior");
    assert.deepEqual(registros.nomes(), ["Forno a lenha"]);
    await act(async () => sonda.atual.soltar());
    await act(async () => sonda.atual.soltar());
    assert.deepEqual(descadastros, ["Forno", "Forno a lenha"], "soltar de novo nao chama o descadastro outra vez");
    assert.deepEqual(registros.falhas(), []);
  } finally {
    await vista.unmount();
  }
  assert.deepEqual(descadastros, ["Forno", "Forno a lenha"], "desmontar sem falha registrada nao chama descadastro nenhum");
});

test("tentar do campo: devolve a promessa do reenvio, e a pergunta de saida (tentativas.rodar) espera o campo gravar de novo", async () => {
  casa = novaCasa();
  const registros = registrosDaCasa();
  const gravacao = carregarGravacao(enviosFalsos());
  const CHAVE = "produto:p1:price";
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = gravacao.useGravacao("Sem rede agora.", CHAVE);
    return null;
  }
  const vista = await mount(Sonda);
  try {
    const reenvio = deferred();
    let chamadas = 0;
    /* O primeiro envio o servidor recusa; o reenvio fica no caminho ate o teste soltar. */
    const fazer = () => {
      chamadas += 1;
      return chamadas === 1 ? Promise.resolve(false) : reenvio.promise;
    };
    await act(async () => {
      await sonda.atual.gravar(fazer);
    });
    await flush();
    assert.equal(sonda.atual.gravacao?.estado, "erro");

    /* A pergunta de saida tenta de novo pela chave da falha (o que o campo registrou). */
    let terminou = false;
    let rodada = null;
    await act(async () => {
      rodada = registros.tentativas.rodar([CHAVE]);
      if (rodada) void rodada.then(() => (terminou = true));
    });
    await flush();
    assert.ok(rodada !== null, "o campo recusado registrou o Tentar de novo pela chave da falha");
    assert.equal(chamadas, 2, "a pergunta de saida mandou o mesmo envio de novo");
    assert.equal(sonda.atual.gravacao?.estado, "gravando");
    assert.equal(terminou, false, "a pergunta de saida espera o reenvio do campo terminar");

    await act(async () => {
      reenvio.resolve(true);
      await rodada;
    });
    await flush();
    assert.equal(terminou, true, "o reenvio terminou: a pergunta de saida segue");
    assert.equal(sonda.atual.gravacao?.estado, "salvo");

    /* Sem envio a repetir (o campo limpo), o tentar nao devolve promessa nenhuma. */
    await act(async () => sonda.atual.limpar());
    assert.ok(sonda.atual.tentar() === undefined, "nada a repetir, nada a esperar");
  } finally {
    await vista.unmount();
  }
});

/* ---------- o trilho ---------- */

const trilho = loadComponent("features/cardapio/casa/trilho/TrilhoDaCasa.tsx", {
  "../casa-contexto": contextoFalso,
  "../casa-dados": { useConfigDaLoja: () => null },
  "../../../../ui/formatters": formatadores,
  "react-i18next": i18nFalso,
});
const resumo = loadComponent("features/cardapio/casa/trilho/ResumoDoTrilho.tsx", {
  "../casa-contexto": contextoFalso,
  "../casa-dados": { useConfigDaLoja: () => null },
  "../../../../ui/formatters": formatadores,
  "react-i18next": i18nFalso,
});
/* O nome do pedido de navegacao do painel (o mesmo que a guarda de saida escuta). */
const navegacaoDoPainel = loadComponent("ui/workspace-navigation.ts");

test("trilho: os 7 destinos com o atual marcado, os contadores so de problema e a busca", async (t2) => {
  casa = novaCasa();
  const { element } = await montar(t2, trilho.TrilhoDaCasa);
  const destinos = [...element.querySelectorAll(".cdk-navi")];
  assert.equal(destinos.length, 7);
  assert.ok(destinos.every((destino) => destino.getAttribute("data-inv") === "0.abas"));
  const atuais = destinos.filter((destino) => destino.getAttribute("aria-current") === "page");
  assert.equal(atuais.length, 1);
  assert.equal(textoDe(atuais[0].querySelector(".cdk-navi__t")), "Produtos");
  assert.equal(atuais[0].getAttribute("title"), "Produtos", "o trilho de icones (abaixo de 1120) leva o nome no title");
  const inicio = destinos[0];
  assert.equal(textoDe(inicio.querySelector('.cdk-count--fracao [aria-hidden="true"]')), "58/61");
  assert.equal(textoDe(inicio.querySelector(".cdk-count--fracao .ros-sr-only")), "58 de 61 prontos");
  const produtos = destinos[1];
  assert.ok(produtos.querySelector(".cdk-count--warn svg"), "o contador de problema leva o triangulo");
  assert.equal(textoDe(produtos.querySelector('.cdk-count--warn [aria-hidden="true"]:not(svg)')), "3");
  assert.ok(destinos[2].querySelector(".cdk-count") === null, "o que esta normal nao tem contador");
  assert.equal(textoDe(element.querySelector(".cdk-nav__label")), "O que voce vende");
  await click(destinos[2]);
  assert.equal(casa.idas.length, 1);
  assert.equal(casa.idas[0].area, "sabores");
  const busca = element.querySelector('[data-barra="trilho"]');
  assert.equal(textoDe(busca.querySelector(".cdk-busca__t")), "Buscar no cardapio");
  assert.equal(textoDe(busca.querySelector(".cdk-kbd")), "/");
  await click(busca);
  assert.equal(casa.buscas, 1);
  assert.equal(element.querySelector(".cdk-summary").getAttribute("data-inv"), "0.cabecalho");

  casa.prontidao = { contadores: { ...casa.prontidao.contadores, inicio: { fracao: [61, 61] } } };
  const outra = await montar(t2, trilho.TrilhoDaCasa);
  assert.ok(outra.element.querySelector(".cdk-navi .cdk-okmark"), "com tudo pronto, o visto");
  assert.equal(textoDe(outra.element.querySelector(".cdk-okmark .ros-sr-only")), "Tudo pronto");
});

test("resumo: a loja da lente e o selo nos cinco estados, com os textos da conceito", async (t2) => {
  casa = novaCasa();
  const { element, render } = await montar(t2, resumo.ResumoDoTrilho, { perguntaAqui: true });
  const loja = element.querySelector('[data-inv="S2"]');
  assert.equal(textoDe(loja.querySelector(".cdk-summary__loja")), "Caserita");
  assert.equal(textoDe(loja.querySelector(".cdk-summary__disco")), "C");
  assert.equal(loja.querySelector(".cdk-summary__disco").getAttribute("data-espelho"), "", "o disco e espelho da loja");
  const selo = () => element.querySelector(".cdk-savesum");
  assert.equal(selo().getAttribute("data-inv"), "N.salva-sozinho");
  const casos = [
    [{ estado: "ok", hora: "19:41" }, "Tudo salvo - 19:41"],
    [{ estado: "ok", hora: null }, "Tudo salvo"],
    [{ estado: "busy", hora: "19:41" }, "Salvando..."],
    [{ estado: "busy", hora: "19:41", terminando: true }, "Terminando de salvar..."],
    [{ estado: "warn", hora: "19:41" }, "Alteracao nao salva"],
    [{ estado: "bad", hora: "19:41" }, "Nao foi salvo - confira"],
    [{ estado: "muted", hora: null }, "So leitura"],
  ];
  for (const [gravacao, esperado] of casos) {
    casa.gravacao = { ...casa.gravacao, terminando: false, ...gravacao };
    await render({ perguntaAqui: true });
    assert.equal(textoDe(selo()), esperado, `selo ${gravacao.estado}`);
    assert.ok(selo().classList.contains(`cdk-savesum--${gravacao.estado}`));
  }
  const antes = element.querySelector('[data-inv="0.rota N.volta"]');
  assert.equal(dobrar(antes.getAttribute("aria-label")), "Voltar ao Cardapio de antes");
  assert.equal(textoDe(antes), "Cardapio de antes");
  /* A guarda de saida da casa segura o pedido (rascunho ou falha a vista): a preferencia so muda quando ela libera. */
  window.localStorage.removeItem("mawall.cardapio.experience");
  let pedido = null;
  const segurar = (evento) => {
    evento.preventDefault();
    pedido = evento.detail;
  };
  window.addEventListener(navegacaoDoPainel.WORKSPACE_NAVIGATION_REQUEST, segurar);
  t2.after(() => {
    window.removeEventListener(navegacaoDoPainel.WORKSPACE_NAVIGATION_REQUEST, segurar);
    window.localStorage.removeItem("mawall.cardapio.experience");
  });
  await click(antes);
  assert.ok(pedido !== null, "o botao pede a troca de tela pela guarda de saida");
  assert.ok(window.localStorage.getItem("mawall.cardapio.experience") !== "antigo", "enquanto a guarda segura, nada muda");
  await act(async () => pedido.proceed());
  assert.equal(window.localStorage.getItem("mawall.cardapio.experience"), "antigo", "a guarda liberou: grava a preferencia de sempre e troca de tela");

  casa.lojaDaLente = { id: null, nome: "Todas as marcas", todas: true, cor: null };
  await render({ perguntaAqui: true });
  assert.ok(element.querySelector(".cdk-summary__disco svg"), "em Todas as marcas, o simbolo da casa");
  assert.equal(textoDe(element.querySelector(".cdk-summary__loja")), "Todas as marcas");
});

const entrada = (id, extra = {}) => ({
  id,
  at: Date.now(),
  kind: "availability",
  productId: "p1",
  productName: "Kuat 2 litros",
  before: { isAvailable: true },
  after: { isAvailable: false },
  status: "open",
  ...extra,
});

test("mudancas desta visita: so com o que desfazer; uma linha por mudanca, o Desfazer da casa e o pe", async (t2) => {
  casa = novaCasa();
  const { element, render } = await montar(t2, resumo.ResumoDoTrilho, { perguntaAqui: true });
  assert.ok(element.querySelector(".cdk-summary__mudancas") === null, "sem mudanca, sem botao");
  casa.historico = { ...casa.historico, entries: [entrada(3), entrada(2, { status: "done" }), entrada(1, { status: "refused" })] };
  await render({ perguntaAqui: true });
  const botao = element.querySelector(".cdk-summary__mudancas");
  assert.equal(textoDe(botao), "Mudancas desta visita (3)");
  assert.equal(botao.getAttribute("data-inv"), "K.desfazer 12.desfazer N.desfazer");
  await click(botao);
  const painel = document.body.querySelector('.cdk-pop[role="dialog"]');
  assert.ok(painel, "o painel preso abre");
  assert.equal(dobrar(painel.getAttribute("aria-label")), "Mudancas desta visita");
  const linhas = [...painel.querySelectorAll(".cdk-mud__linha")];
  assert.equal(linhas.length, 3);
  assert.match(textoDe(linhas[0].querySelector(".cdk-mud__frase")), /^Pausou Kuat 2 litros - \d{2}:\d{2}$/);
  assert.equal(textoDe(linhas[1].querySelector(".cdk-mud__estado")), "Desfeito");
  assert.equal(textoDe(linhas[2].querySelector(".cdk-mud__recusa")), "Nao deu para desfazer: Kuat 2 litros mudou depois. Confira e mude de novo.");
  assert.ok(linhas[1].querySelector(".cdk-mud__desfazer") === null, "a mudanca desfeita nao tem Desfazer");
  await click(linhas[0].querySelector(".cdk-mud__desfazer"));
  assert.deepEqual(casa.desfeitas, [3], "o Desfazer da linha e o da casa");
  assert.equal(textoDe(painel.querySelector(".cdk-mud__pe")), "Vale enquanto esta tela estiver aberta.");

  casa.historico = { ...casa.historico, entries: [entrada(31), entrada(30)] };
  await render({ perguntaAqui: true });
  assert.match(textoDe(document.body.querySelector(".cdk-mud__pe")), /Mostrando as 30 ultimas\.$/, "com mais de 30, o pe diz que mostra as ultimas");
});

test("pergunta de saida presa ao selo: Tentar de novo com o foco, Sair sem salvar, e o Esc fica", async (t2) => {
  casa = novaCasa();
  const feito = [];
  casa.gravacao = {
    ...casa.gravacao,
    estado: "bad",
    saida: {
      motivo: "falha",
      falhas: ["produto:p1:price"],
      nomes: ["Kuat 2 litros"],
      rascunhos: [],
      tentarDeNovo: () => feito.push("tentar"),
      sair: () => feito.push("sair"),
      ficar: () => feito.push("ficar"),
    },
  };
  const { element } = await montar(t2, resumo.ResumoDoTrilho, { perguntaAqui: true });
  const pergunta = element.querySelector(".cdk-ask");
  assert.equal(textoDe(pergunta.querySelector(".cdk-ask__pergunta")), "1 mudanca nao foi salva: Kuat 2 litros.");
  const manter = pergunta.querySelector("[data-manter]");
  assert.equal(textoDe(manter), "Tentar de novo");
  assert.ok(document.activeElement === manter);
  await tecla(manter, "Escape");
  assert.deepEqual(feito, ["ficar"], "o Esc fica sem tentar de novo");
  await click(pergunta.querySelector(".ds-btn-danger"));
  assert.deepEqual(feito, ["ficar", "sair"]);
  const sem = await montar(t2, resumo.ResumoDoTrilho, { perguntaAqui: false });
  assert.ok(sem.element.querySelector(".cdk-ask") === null, "fora do resumo a pergunta mora no palco");
  await flush();
});

/** A saida por falha com estes nomes; `falhas` diz quantas chaves (o mesmo nome pode ter mais de uma). */
function saidaComFalha(nomes, falhas = nomes.length) {
  return {
    motivo: "falha",
    falhas: Array.from({ length: falhas }, (_, posicao) => `lote:pause:p${posicao + 1}`),
    nomes,
    rascunhos: [],
    tentarDeNovo: () => undefined,
    sair: () => undefined,
    ficar: () => undefined,
  };
}
/* Um nome no teto de 59 letras, diferente por `n` (de 1 a 9). */
const nomeLongo = (n) => `Pizza grande de calabresa com catupiry e borda de cheddar ${n}`;

/** Monta a pergunta de saida com esta saida; `com(saida)` troca a saida e devolve a frase lida da tela. */
async function perguntaDeSaida(t2, saida) {
  casa = novaCasa();
  casa.gravacao = { ...casa.gravacao, estado: "bad", saida };
  const { element, render } = await montar(t2, resumo.PerguntaDeSaida);
  const frase = () => textoDe(element.querySelector(".cdk-ask__pergunta"));
  const com = async (outra) => {
    casa.gravacao = { ...casa.gravacao, saida: outra };
    await render({});
    return frase();
  };
  return { frase, com };
}

test("pergunta de saida: ate 2 nomes por extenso e o resto em 'e mais N' (1, 2, 3 e 30 nomes); a contagem e a de todas as falhas", async (t2) => {
  const { frase, com } = await perguntaDeSaida(t2, saidaComFalha(["Kuat 2 litros"]));
  assert.equal(frase(), "1 mudanca nao foi salva: Kuat 2 litros.");
  assert.equal(await com(saidaComFalha(["Kuat 2 litros", "Coca-Cola 2 litros"])), "2 mudancas nao foram salvas: Kuat 2 litros e Coca-Cola 2 litros.");
  assert.equal(await com(saidaComFalha(["Kuat 2 litros", "Coca-Cola", "Agua sem gas"])), "3 mudancas nao foram salvas: Kuat 2 litros, Coca-Cola e mais 1.");
  const trinta = Array.from({ length: 30 }, (_, posicao) => `Pizza ${posicao + 1}`);
  assert.equal(await com(saidaComFalha(trinta)), "30 mudancas nao foram salvas: Pizza 1, Pizza 2 e mais 28.");
  /* O mesmo nome em duas falhas: a contagem e a das falhas, o "e mais" e o dos nomes. */
  assert.equal(await com(saidaComFalha(["Kuat 2 litros", "Coca-Cola", "Agua sem gas"], 4)), "4 mudancas nao foram salvas: Kuat 2 litros, Coca-Cola e mais 1.");
});

test("pergunta de saida: o segundo nome so entra quando a frase cabe em 72 letras; com nomes longos, so o primeiro, inteiro, e o resto em 'e mais N'", async (t2) => {
  assert.equal(nomeLongo(1).length, 59, "o nome no teto");
  const { frase, com } = await perguntaDeSaida(t2, saidaComFalha([nomeLongo(1), nomeLongo(2)]));
  assert.equal(frase(), `2 mudancas nao foram salvas: ${nomeLongo(1)} e mais 1.`);
  const trinta = [nomeLongo(1), nomeLongo(2), ...Array.from({ length: 28 }, (_, posicao) => `Pizza ${posicao + 3}`)];
  assert.equal(await com(saidaComFalha(trinta)), `30 mudancas nao foram salvas: ${nomeLongo(1)} e mais 29.`, "o primeiro vai inteiro, nunca cortado");
  /* Um longo e um curto: o curto nao cabe com o longo. */
  assert.equal(await com(saidaComFalha([nomeLongo(1), "Kuat"])), `2 mudancas nao foram salvas: ${nomeLongo(1)} e mais 1.`);
  /* O mesmo nome em mais de uma falha: a contagem e a das falhas, o "e mais" e o dos nomes. */
  assert.equal(await com(saidaComFalha([nomeLongo(1), nomeLongo(2)], 5)), `5 mudancas nao foram salvas: ${nomeLongo(1)} e mais 1.`);
  /* Um nome so, mesmo no teto: vai inteiro, sem "e mais". */
  assert.equal(await com(saidaComFalha([nomeLongo(1)])), `1 mudanca nao foi salva: ${nomeLongo(1)}.`);

  /* A beira da conta, medida na frase do catalogo (com acento): 72 letras levam o segundo nome; 73, nao. */
  const cheia = (lista) => t("cardapio.casa.estado.saidaComFalha", { count: 2, lista });
  assert.equal(cheia("Kuat 2 litros e Coca-Cola 2 litros geladas").length, 72);
  assert.equal(await com(saidaComFalha(["Kuat 2 litros", "Coca-Cola 2 litros geladas"])), dobrar(cheia("Kuat 2 litros e Coca-Cola 2 litros geladas")));
  assert.equal(cheia("Kuat 2 litros e Coca-Cola 2,5 litros gelada").length, 73);
  assert.equal(await com(saidaComFalha(["Kuat 2 litros", "Coca-Cola 2,5 litros gelada"])), "2 mudancas nao foram salvas: Kuat 2 litros e mais 1.");
});

test("pergunta de saida: as chaves da lista curta existem nos dois idiomas, com as duas formas do plural", () => {
  const catalogoEn = loadComponent("i18n/locales/parts/en-US.cardapio.ts").default;
  const lerEm = (raiz, caminho) => caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), raiz);
  for (const [idioma, raiz] of [
    ["pt-BR", catalogo],
    ["en-US", catalogoEn],
  ]) {
    for (const forma of ["one", "other"]) {
      const dois = lerEm(raiz, `cardapio.casa.estado.listaEMais_${forma}`);
      assert.ok(typeof dois === "string" && dois.includes("{{a}}") && dois.includes("{{b}}") && dois.includes("{{count}}"), `${idioma} listaEMais_${forma}`);
      const um = lerEm(raiz, `cardapio.casa.estado.nomeEMais_${forma}`);
      assert.ok(typeof um === "string" && um.includes("{{a}}") && !um.includes("{{b}}") && um.includes("{{count}}"), `${idioma} nomeEMais_${forma}`);
    }
  }
  const em = (chave, valores) => lerEm(catalogoEn, chave).replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(valores[nome]));
  assert.equal(em("cardapio.casa.estado.listaEMais_other", { a: "Kuat", b: "Coke", count: 28 }), "Kuat, Coke and 28 more");
  assert.equal(em("cardapio.casa.estado.nomeEMais_other", { a: "Kuat", count: 29 }), "Kuat and 29 more");
});

const tons = loadComponent("features/cardapio/casa/trilho/tons.ts");

test("tons do trilho: o tom a menos de 20 graus da cor da lente vira muted", () => {
  const ouro = tons.matizDe(tons.lerCor("#ce9531"));
  const azul = tons.matizDe(tons.lerCor("rgb(37, 99, 168)"));
  const matiz = (cor) => tons.matizDe(tons.lerCor(cor));
  // O dourado da conta no escuro (#ce9531): o cat1 (ambar) cai; o cat3 (coral) e o cat2 (verde) ficam.
  assert.equal(tons.tomSeguro("cat1", matiz("#e0a35c"), ouro), "muted");
  assert.equal(tons.tomSeguro("cat3", matiz("#dd7f6b"), ouro), "cat3");
  assert.equal(tons.tomSeguro("cat2", matiz("#7fb98a"), ouro), "cat2");
  // Uma marca azul na lente: o cat5 (azul) cai.
  assert.equal(tons.tomSeguro("cat5", matiz("#8fb0ff"), azul), "muted");
  // O brand e o muted ficam; cor sem matiz nunca cai.
  assert.equal(tons.tomSeguro("brand", ouro, ouro), "brand");
  assert.equal(tons.tomSeguro("muted", ouro, ouro), "muted");
  assert.equal(tons.matizDe(tons.lerCor("rgb(128, 128, 128)")), null);
  assert.equal(tons.tomSeguro("cat4", matiz("#c97f9e"), null), "cat4");
  assert.equal(tons.distanciaDeMatiz(350, 10), 20);
  assert.equal(tons.lerCor("color(srgb 1 0 0)").r, 255);
  assert.equal(tons.lerCor("oklch(0.7 0.1 40)"), null);
});

test("tons do trilho: a cor da lente que chega depois do trilho, e a folha da cor no <head>, refazem a conta dos 20 graus", async (t2) => {
  casa = novaCasa();
  /* O jsdom nao resolve var(): a sonda le a cor de um mapa que o teste muda. */
  const OURO = "rgb(206, 149, 49)";
  const CORAL = "rgb(221, 127, 107)";
  const cores = { "--ros-brand-action": OURO, "--ros-cat-3": CORAL };
  const estiloDeAntes = window.getComputedStyle;
  window.getComputedStyle = (alvo, pseudo) => {
    const achou = /^var\((--[\w-]+)\)$/.exec((alvo && alvo.style && alvo.style.color) || "");
    if (achou && cores[achou[1]]) return { color: cores[achou[1]] };
    return estiloDeAntes.call(window, alvo, pseudo);
  };
  const folha = document.createElement("style");
  t2.after(() => {
    window.getComputedStyle = estiloDeAntes;
    folha.remove();
  });
  /* Como no painel: o provedor da lente (ancestral) pinta a cor no efeito
     dele, que roda DEPOIS do efeito do trilho (filho). */
  function ComLente({ cor }) {
    React.useLayoutEffect(() => {
      cores["--ros-brand-action"] = cor;
    }, [cor]);
    return h(trilho.TrilhoDaCasa);
  }
  const { element, render } = await montar(t2, ComLente, { cor: OURO });
  const produtos = () => element.querySelectorAll(".cdk-navi")[1];
  assert.ok(produtos().classList.contains("cdk-tone--cat3"), "com o dourado, Produtos fica no coral (28 graus longe)");

  casa.lojaDaLente = { ...casa.lojaDaLente, id: "b-sab", nome: "Sabor" };
  await render({ cor: CORAL });
  await waitFor(() => produtos().classList.contains("cdk-tone--muted"), "a lente coral pinta depois do trilho, e Produtos vira muted no quadro seguinte");

  /* A cor da filial so troca a folha do <head>: nem a lente nem o tema mudam. */
  cores["--ros-brand-action"] = OURO;
  folha.textContent = ":root { --ros-brand-action: #ce9531; }";
  await act(async () => {
    document.head.append(folha);
  });
  await waitFor(() => produtos().classList.contains("cdk-tone--cat3"), "a folha da cor mudou no <head>: a conta roda de novo");
});

/* A 2a onda: a casa a liga so com a bandeira `true` da bancada (CardapioCasa.tsx, que nao e deste pacote). */
const ts = createRequire(import.meta.url)("typescript");
const raizDoSrc = fileURLToPath(new URL("../", import.meta.url));

function arquivosDeCodigo(pasta, saida = []) {
  for (const nome of readdirSync(pasta)) {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) arquivosDeCodigo(caminho, saida);
    else if (/\.(ts|tsx)$/.test(nome)) saida.push(caminho);
  }
  return saida;
}

test("2a onda: no ar ela nunca aparece; so a bandeira true da bancada a liga, e so a casa a le", () => {
  const BANDEIRA = "__casa" + "SegundaOnda";
  const fonte = readFileSync(join(raizDoSrc, "features/cardapio/casa/CardapioCasa.tsx"), "utf8");
  const funcao = /function lerSegundaOnda\(\): boolean \{[\s\S]*?\n\}/.exec(fonte);
  assert.ok(funcao !== null, "a casa le a 2a onda numa funcao so (lerSegundaOnda)");
  assert.ok(/useState\(lerSegundaOnda\)/.test(fonte), "e o contexto da casa nasce dela");
  const js = ts.transpileModule(funcao[0], { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const ler = (janela) => vm.runInNewContext(`${js}\nlerSegundaOnda();`, janela === undefined ? {} : { window: janela });
  assert.equal(ler(undefined), false, "fora do navegador, desligada");
  assert.equal(ler({}), false, "sem a bandeira (no ar), desligada");
  assert.equal(ler({ [BANDEIRA]: "true" }), false, "o texto 'true' nao liga");
  assert.equal(ler({ [BANDEIRA]: 1 }), false, "o numero 1 nao liga");
  assert.equal(ler({ [BANDEIRA]: true }), true, "so o true da bancada liga");
  const quemLe = arquivosDeCodigo(raizDoSrc)
    .filter((arquivo) => readFileSync(arquivo, "utf8").includes(BANDEIRA))
    .map((arquivo) => relative(raizDoSrc, arquivo).split("\\").join("/"));
  assert.deepEqual(quemLe, ["features/cardapio/casa/CardapioCasa.tsx"], "nenhum outro codigo do painel le ou escreve a bandeira");
});
