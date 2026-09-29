import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

/**
 * O ENSAIO DE ROTA NAO CRIA NADA, E NAO INVENTA NUMERO.
 *
 * PEDIDO DO DONO, 18/09/2026, corrigindo uma leitura errada minha: "eu disse
 * para pesquisar rotas, exemplo, quero saber como ficaria rotas, para meu
 * restaurante ate algum lugar eu faco essa pesquisa".
 *
 * Eu tinha construido a lupa como FILTRO do mapa. Era outra coisa. O que ele
 * pediu e uma pergunta hipotetica — e uma tela que responde pergunta
 * hipotetica tem dois jeitos silenciosos de trair quem a usa:
 *
 * 1. CRIANDO ALGUMA COISA. O painel do ensaio e um vidro no canto do mapa,
 *    do mesmo tamanho e na mesma posicao do painel que DESPACHA. Se um dia
 *    alguem acrescentar ali um botao que escreve, o operador do pico do
 *    jantar vai clicar nele achando que confirmou uma saida. O caso 1 nao
 *    confia em revisao humana para isso: ele recorta o corpo do componente e
 *    prova que nao ha caminho de escrita LA DENTRO.
 *
 * 2. IMPRIMINDO UM NUMERO QUE O SERVIDOR RECUSOU. O repasse do entregador ja
 *    custou um PR inteiro por causa de um "R$ 0,00" que queria dizer "ninguem
 *    sabe" e era lido como "trabalha de graca". As proibicoes daquele PR
 *    existem — mas sao aplicadas ao MODAL do entregador, nao a esta tela. Um
 *    cartao de dinheiro nascendo aqui nasceria DESCOBERTO. Os casos 2, 3 e 4
 *    fecham esse buraco para este arquivo.
 *
 * E OS CASOS 6 E 7 GUARDAM O QUE NAO PODE REGREDIR: a barra de busca continua
 * filtrando a lista (o gatilho do ensaio LE o texto e nunca o escreve), e o
 * gatilho fica FORA da pilula de busca — dentro dela, o foco acenderia o anel
 * da pilula E o do botao ao mesmo tempo, que e literalmente a reclamacao que
 * o dono ja fez com captura de tela: "duas bordas! uma fora e outra dentro.
 * muito ruim!!!".
 */

// O painel do ensaio mora no proprio arquivo desde o 5.4 (chunk buscado
// quando o endereco e escolhido). A tela e o painel sao lidos JUNTOS — o
// painel primeiro, e depois dele a marca de fim de arquivo, porque ele e o
// ultimo `function` do proprio arquivo e o recorte vai ate o proximo.
const rotas = [
  await readFile(
    new URL("../components/delivery/RouteSimulationPanel.tsx", import.meta.url),
    "utf8",
  ),
  "function __fimDoArquivoDoPainel() {}",
  await readFile(
    new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
    "utf8",
  ),
].join("\n");
const folha = await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
);
const mapbox = await readFile(
  new URL("../components/delivery/MapboxDeliveryMap.tsx", import.meta.url),
  "utf8",
);
const leaflet = await readFile(
  new URL("../components/delivery/LeafletDeliveryMap.tsx", import.meta.url),
  "utf8",
);
/*
 * O PAINEL MORA EM DOIS ARQUIVOS desde 28/09/2026 (Entregas V3, 5.6): o corpo
 * chega sob demanda (`RouteSimulationPanel.tsx`, por import()), e a linha do
 * repasse do entregador fica na rota (`RouteSimulationPay.tsx`) porque divide
 * `courier-pay-view` com a equipe. As provas abaixo valem para os DOIS: o
 * painel e a soma deles.
 */
const painelSobDemanda = await readFile(
  new URL("../components/delivery/RouteSimulationPanel.tsx", import.meta.url),
  "utf8",
);
const linhaDoRepasse = await readFile(
  new URL("../components/delivery/RouteSimulationPay.tsx", import.meta.url),
  "utf8",
);

/** O corpo do painel: o componente do ensaio e a linha do repasse que ele desenha. */
function corpoDoPainel() {
  const de = painelSobDemanda.indexOf("export function RouteSimulationPanel(");
  assert.ok(de > 0, "o painel do ensaio sumiu do arquivo");
  assert.match(
    painelSobDemanda.slice(de),
    /\{payLine\}/,
    "o painel nao desenha a linha do repasse",
  );
  const repasse = linhaDoRepasse.indexOf("export function RouteSimulationPay(");
  assert.ok(repasse > 0, "a linha do repasse sumiu do arquivo");
  assert.match(
    rotas,
    /payLine=\{\s*<RouteSimulationPay\b/,
    "a rota nao entrega a linha do repasse ao painel",
  );
  return `${painelSobDemanda.slice(de)}\n${linhaDoRepasse.slice(repasse)}`;
}

test("o painel do ensaio nao tem NENHUM caminho de escrita", () => {
  const painel = corpoDoPainel();
  /*
   * `useMutation` e a unica porta de escrita desta tela inteira, e as funcoes
   * abaixo sao as que gravam entrega. Nenhuma delas pode aparecer dentro do
   * painel — nem chamada, nem passada adiante, nem mencionada.
   */
  assert.doesNotMatch(
    painel,
    /useMutation|deliveryCreate|deliveryDispatch|deliveryAssign|mutate\(/,
    "o painel do ensaio ganhou um caminho de escrita",
  );
});

test("o dinheiro do entregador so passa pela porta de courierPayView", () => {
  // Ler `.cents` direto pula a guarda que devolve `null` quando nao ha numero.
  for (const fonte of [rotas, painelSobDemanda, linhaDoRepasse]) {
    assert.doesNotMatch(fonte, /\.courierPay\.cents/);
    assert.doesNotMatch(fonte, /\.courierPay\.centsCalculados/);
    assert.doesNotMatch(fonte, /brl\(\s*\w+\.courierPay/);
  }
  assert.match(
    corpoDoPainel(),
    /courierPayView\(/,
    "o painel precisa ler o repasse pela porta que sabe dizer que nao sabe",
  );
});

test("a guarda vem ANTES do formatador de moeda, nao depois", () => {
  const painel = corpoDoPainel();
  const guarda = painel.indexOf("view.cents == null");
  const formata = painel.indexOf("brl(view.cents)");
  assert.ok(guarda > 0, "a guarda de ausencia sumiu do painel");
  assert.ok(formata > 0, "o painel nao formata o repasse em lugar nenhum");
  assert.ok(
    guarda < formata,
    "o formatador de moeda aparece antes da guarda que o protege",
  );
});

test("o campo `base` do repasse nunca chega a tela", () => {
  /*
   * `base` e frase em pt-BR montada NO SERVIDOR e nunca passa por i18n. Pior:
   * num dos ramos ela sai como "N pontos-base de N centavos", texto de
   * desenvolvedor. Imprimi-la quebraria o idioma da tela em ingles e mostraria
   * jargao ao dono em portugues.
   */
  for (const fonte of [rotas, painelSobDemanda, linhaDoRepasse]) {
    assert.doesNotMatch(fonte, /courierPay\.base/);
  }
});

test("toda chave do ensaio existe nos DOIS catalogos", async () => {
  const usadas = [
    ...new Set(
      [rotas, painelSobDemanda, linhaDoRepasse].flatMap((fonte) =>
        [...fonte.matchAll(/"(delivery\.simulation\.[a-zA-Z.]+)"/g)].map(
          (m) => m[1],
        ),
      ),
    ),
  ];
  assert.ok(usadas.length >= 10, `poucas chaves do ensaio: ${usadas.length}`);
  for (const locale of ["pt-BR", "en-US"]) {
    // `delivery.simulation` mora na parte lazy da Central desde 27/09/2026, e
    // o que so o painel sob demanda le chega com ele, na parte
    // `deliveryOnDemand` (28/09/2026): a pergunta e feita ao catalogo que o
    // painel aberto tem em maos.
    const catalogo = await loadCatalogWithParts(locale, [
      "delivery",
      "deliveryOnDemand",
    ]);
    for (const chave of usadas) {
      assert.equal(
        typeof catalogValue(catalogo, chave),
        "string",
        `${chave} falta em ${locale}`,
      );
    }
  }
});

test("a busca acontece enquanto se digita, e os resultados ficam FORA da pilula", () => {
  // A pilula continua inteira: campo com a ref do foco e a tecla de atalho.
  const pilula = rotas.indexOf('<label className="rd-triage-search">');
  assert.ok(pilula > 0, "a pilula de busca sumiu");
  const fim = rotas.indexOf("</label>", pilula);
  const dentro = rotas.slice(pilula, fim);
  assert.match(dentro, /<input\s+ref=\{searchRef\}/);
  assert.match(dentro, /<kbd aria-hidden="true">\/<\/kbd>/);
  /*
   * O BOTAO "SIMULAR" NAO EXISTE MAIS (19/09/2026).
   *
   * O dono: "eu nao gosto de colocar o nome da rua ou comecar a colocar e ter
   * que CLICAR em simular". A busca passou a sair sozinha, atrasada em 320 ms
   * — os mesmos numeros que o `AddressPicker` ja usava no MESMO endpoint.
   *
   * O que este teste guardava antes era o gatilho fora da pilula; o que ele
   * guarda agora e a mesma REGRA aplicada a quem herdou o lugar dele: os
   * resultados. Dentro da pilula, focar um resultado acenderia o
   * `:focus-within` dela E o anel do proprio botao — as "duas bordas! uma
   * fora e outra dentro" que o dono fotografou.
   */
  assert.doesNotMatch(
    rotas,
    /rd-sim-cta/,
    "o botao Simular voltou: a busca tem de sair enquanto se digita",
  );
  const resultados = rotas.indexOf('className="rd-island-found"');
  assert.ok(resultados > 0, "a lista de resultados da Ilha sumiu");
  assert.ok(
    resultados > fim,
    "os resultados estao DENTRO da pilula de busca: dois aneis de foco",
  );
  /* E o atraso e a guarda existem, com os dois numeros escritos. */
  assert.match(rotas, /const SIM_DEBOUNCE_MS = 320;/);
  assert.match(rotas, /const SIM_MIN_CHARS = 3;/);
  assert.match(
    rotas,
    /enabled: Boolean\(token && canQuote && pareceEndereco\(queryAtrasada\)\)/,
  );
  /*
   * A GUARDA QUE ECONOMIZA A CHAMADA MAIS COMUM: geocodificar um codigo de
   * pedido e dinheiro jogado fora em toda busca por pedido — o uso mais
   * frequente deste campo. O codigo NAO e so digitos: e `#D-1042`, com uma
   * letra (Entregas V3, incremento 7, V2-U23). A guarda recusa numero,
   * o que comeca com `#` e uma ou duas letras mais numero; a prova de
   * comportamento e `digitar-na-busca-nao-mexe-no-mapa.behavior`.
   */
  assert.match(rotas, /texto\.length >= SIM_MIN_CHARS &&/);
  assert.match(rotas, /\/\\p\{L\}\/u\.test\(texto\) &&/);
  assert.match(rotas, /!\/\^#\|\^\\p\{L\}\{0,2\}\\s\*-\?\\s\*\\d\+\$\/u\.test\(texto\)/);
});

test("o filtro da lista continua com os dois donos que sempre teve", () => {
  /*
   * `setQuery` so pode ser chamado em dois lugares: o `onChange` do campo e o
   * atalho que foca uma entrega. O ensaio LE `query` e nunca a escreve — se
   * escrevesse, abrir a simulacao mexeria na lista que o operador esta olhando.
   */
  const escritas = [...rotas.matchAll(/setQuery\(/g)].length;
  assert.equal(
    escritas,
    2,
    `setQuery deveria ter 2 chamadas (campo e foco); achei ${escritas}`,
  );
});

test("o painel do ensaio obedece a gramatica de borda da casa", () => {
  const de = folha.indexOf('[data-ui-version="2"] .rd-sim-panel {');
  assert.ok(de > 0, "a regra do painel do ensaio sumiu da folha");
  const regra = folha.slice(de, folha.indexOf("}", de));
  // Borda de CIMA porque simulacao e CATEGORIA.
  assert.match(regra, /border-block-start: 3px solid var\(--ros-/);
  // NUNCA a esquerda: nesta tela a esquerda significa o ESTADO de uma entrega.
  assert.doesNotMatch(regra, /border-inline-start/);
  // Nem hex cru, nem `!important`, nem o vermelho da marca como borda.
  assert.doesNotMatch(regra, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(regra, /!important/);
  assert.doesNotMatch(regra, /border[a-z-]*:\s*[^;]*--ros-focus-color/);
});

test("os dois motores desenham o ensaio, nao so um", () => {
  for (const [nome, fonte] of [
    ["Mapbox", mapbox],
    ["Leaflet", leaflet],
  ]) {
    assert.match(fonte, /simRoute/, `${nome} nao recebe a rota ensaiada`);
    assert.match(
      fonte,
      /simTargetMarkerHtml\(/,
      `${nome} nao marca o destino ensaiado`,
    );
  }
});

test("sem traco da rua, nenhum motor liga os dois pontos com um risco reto", () => {
  /*
   * O servidor devolve `geometry: null` quando o roteirizador degradou, e se
   * recusa a inventar a linha — porque um risco reto entre loja e destino
   * diria ao dono que o motoboy corta quarteirao. A tela herda a recusa: os
   * dois motores guardam o desenho da LINHA atras da checagem de geometria, e
   * nenhum dos dois constroi polilinha a partir de origem + destino.
   */
  for (const [nome, fonte] of [
    ["Mapbox", mapbox],
    ["Leaflet", leaflet],
  ]) {
    assert.match(
      fonte,
      /if \(!simRoute\.geometry \|\| simRoute\.geometry\.length < 2\)/,
      `${nome} desenha a linha do ensaio sem checar se ha rua medida`,
    );
  }
});
