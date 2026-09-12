import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { initPtBrI18n, registerTsxHooks, staticMarkup } from "./testing/mount-tsx.mjs";

/**
 * A LISTA CLIPA E ANUNCIA — nunca rola, e nunca corta pela metade.
 *
 * O mockup aprovado nao tem barra de rolagem na fila de pedidos: o que nao
 * cabe vira "+N" / "4 de 9" no cabecalho. A onda entregou `overflow-y: auto`,
 * que e o contrario: numa tela de operacao ninguem rola a fila para conferir
 * se sobrou pedido, entao a rolagem esconde enquanto o cabecalho diz o total
 * como se tudo estivesse a vista.
 *
 * A conta e PURA e avaliada aqui; a medida (alturas reais) mora em
 * `OrdersList`. O contrato de CSS logo abaixo prende que a folha realmente
 * clipa, e nao rola.
 */
registerTsxHooks();

const { fitGroupRows, fitSignature, measureGroupExtents } = await import(
  "../components/orders/orders-fit-rows.ts"
);
const { OrdersList } = await import("../components/orders/OrdersList.tsx");
const { createElement } = await import("react");
const { configureFormatting } = await import("../ui/formatters.ts");
// A regionalizacao e da FILIAL e nunca tem padrao: sem ela o cartao levanta
// `BRANCH_REGIONALIZATION_NOT_CONFIGURED` ao formatar dinheiro.
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
await initPtBrI18n();

const pedidoFixture = (id, code) => ({
  id,
  code,
  origin: "INTERNAL",
  channel: "COUNTER",
  status: "DRAFT",
  createdAt: "2026-09-12T12:00:00.000Z",
  items: [],
  totalCents: 1000,
  delivery: null,
  channelLink: null,
});

/*
 * Sem comentarios: eles CITAM as declaracoes antigas ("era `block-size:
 * calc(...)`") e um contrato que os lesse estaria medindo a explicacao do
 * defeito em vez da regra.
 */
const css = readFileSync(
  new URL("../components/orders/orders-v3.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");
const list = readFileSync(
  new URL("../components/orders/OrdersList.tsx", import.meta.url),
  "utf8",
);

/**
 * Um grupo medido. `headerExtent` = 28 do cabecalho + 8 de espaco acima;
 * `rowExtents` = 62 da linha + 6 de gap. Sao as EXTENSOES que a tela mede, com
 * os gaps ja embutidos — do jeito que `OrdersList` as entrega.
 */
const grupo = (key, linhas, headerExtent = 36) => ({
  key,
  headerExtent,
  rowExtents: Array.from({ length: linhas }, () => 68),
});

test("cabe tudo: ninguem e cortado, e o cabecalho nao inventa corte", () => {
  const conta = fitGroupRows({
    available: 1000,
    groups: [grupo("decidir", 2), grupo("prontos", 3)],
  });
  assert.deepEqual(conta, { decidir: 2, prontos: 3 });
});

test("nao cabe tudo: corta INTEIRO, com piso de uma linha por grupo", () => {
  /*
   * 36 + 36 (os dois cabecalhos, reservados primeiro) = 72.
   * Sobram 228 para linhas de 68: cabem 3.
   *
   * A distribuicao dessas 3 nao e "tudo para o primeiro". O PISO vem antes:
   * uma linha para cada grupo com pedido (136), e so o resto (92) vai para o
   * mais urgente. Dar as tres ao primeiro deixava "Pronto para sair" com
   * cabecalho e ZERO linhas — comida pronta esperando saida, invisivel.
   */
  const conta = fitGroupRows({
    available: 300,
    groups: [grupo("decidir", 5), grupo("prontos", 5)],
  });
  assert.equal(conta.decidir, 2, "o grupo urgente leva o que sobra do piso");
  assert.equal(conta.prontos, 1, "todo grupo com pedido mostra ao menos um");
  // O que sobra e ANUNCIADO pelo cabecalho, que continua na tela: a soma das
  // linhas mostradas e menor que o total, e e isso que vira "2 de 5".
  assert.ok(conta.decidir < 5);
  assert.ok(conta.prontos < 5);
});

test("meia linha nunca aparece: ou a linha inteira cabe, ou ela some", () => {
  // Espaco para exatamente 1,5 linha depois do cabecalho.
  const conta = fitGroupRows({
    available: 36 + 68 + 34,
    groups: [grupo("prontos", 4)],
  });
  assert.equal(conta.prontos, 1, "a linha cortada ao meio e uma mentira visual");
});

test("o cabecalho de todo grupo e RESERVADO antes das linhas", () => {
  /*
   * O mockup esconde o grupo inteiro quando ele nao cabe — corte silencioso no
   * nivel do grupo. Aqui nao: o ultimo grupo aparece com zero linhas dizendo
   * "0 de 9", porque o cabecalho e justamente quem anuncia o corte.
   */
  const conta = fitGroupRows({
    available: 6 * 36,
    groups: [
      grupo("decidir", 9),
      grupo("prontos", 9),
      grupo("producao", 9),
      grupo("rota", 9),
      grupo("agendados", 9),
      grupo("concluidos", 9),
    ],
  });
  assert.deepEqual(Object.keys(conta).sort(), [
    "agendados",
    "concluidos",
    "decidir",
    "producao",
    "prontos",
    "rota",
  ]);
  for (const key of Object.keys(conta)) assert.equal(conta[key], 0);
});

test("sem medida nao ha corte: a lista mostra tudo em vez de esconder no escuro", () => {
  // Antes da primeira passada de layout, ou com altura nao mensuravel.
  assert.equal(fitGroupRows({ available: 0, groups: [grupo("prontos", 3)] }), null);
  assert.equal(fitGroupRows({ available: NaN, groups: [grupo("prontos", 3)] }), null);
  assert.equal(fitGroupRows({ available: 900, groups: [] }), null);
  assert.equal(
    fitGroupRows({
      available: 900,
      groups: [{ key: "prontos", headerExtent: NaN, rowExtents: [68] }],
    }),
    null,
    "cabecalho sem medida: a conta seria chute",
  );
});

test("a medida da tela entrega EXTENSOES, nao alturas mais um gap adivinhado", () => {
  /*
   * Ha tres gaps em jogo (entre secoes, entre cabecalho e linhas, entre
   * linhas). Reconstruir a soma a partir de `height` + um gap lido do CSS erra
   * por alguns pixels — e alguns pixels sao a diferenca entre a ultima linha
   * caber e ela aparecer cortada.
   *
   * Esta prova ja foi um regex sobre o nome de duas variaveis LOCAIS do efeito
   * ("`rowExtents.push(bottom - anterior)`"): quebrava por renomeacao e
   * passava com o defeito de volta. Agora a conta e uma funcao, e sao os
   * NUMEROS que respondem.
   */
  const medido = measureGroupExtents({
    contentTop: 100,
    sections: [
      {
        key: "decidir",
        bottom: 240,
        // Cabecalho de 28 + 8 de espaco acima; linhas de 62 com 6 de gap.
        rows: [
          { top: 136, bottom: 198 },
          { top: 204, bottom: 266 },
        ],
      },
      {
        key: "prontos",
        bottom: 360,
        rows: [{ top: 312, bottom: 374 }],
      },
    ],
  });

  assert.deepEqual(medido[0], {
    key: "decidir",
    headerExtent: 36,
    rowExtents: [62, 68],
  });
  // O cabecalho do SEGUNDO grupo mede a partir do fim do primeiro: o espaco
  // entre secoes entra nele, e nao some da conta.
  assert.deepEqual(medido[1], {
    key: "prontos",
    headerExtent: 46,
    rowExtents: [62],
  });

  // A soma das extensoes tem de fechar com a distancia REAL percorrida — e
  // esta e a pergunta que o regex nunca fez.
  const percorrido = medido
    .flatMap((grupo) => [grupo.headerExtent, ...grupo.rowExtents])
    .reduce((soma, parte) => soma + parte, 0);
  assert.equal(percorrido, 374 - 100);
});

test("grupo sem linha nenhuma ainda consome o proprio cabecalho", () => {
  // O grupo recolhido ("Concluidos hoje") nao tem linha: sem o `bottom` da
  // secao a conta perderia o espaco que ele ocupa e o grupo seguinte pensaria
  // caber mais do que cabe.
  const medido = measureGroupExtents({
    contentTop: 0,
    sections: [
      { key: "concluidos", bottom: 40, rows: [] },
      { key: "decidir", bottom: 150, rows: [{ top: 80, bottom: 142 }] },
    ],
  });
  assert.deepEqual(medido[0], {
    key: "concluidos",
    headerExtent: 40,
    rowExtents: [],
  });
  assert.equal(medido[1].headerExtent, 40);
});

test("a conta so e refeita quando algo que a muda mudou", () => {
  /*
   * O efeito de medicao rodava a cada render — e a Central re-renderiza uma
   * vez por segundo, por causa do relogio de cada linha. Era `hidden` ligado e
   * desligado em todas as linhas mais um layout sincrono forcado, sessenta
   * vezes por minuto, na tela que precisa responder ao toque.
   */
  const base = {
    groups: [{ key: "decidir", total: 9, orderIds: ["a", "b"] }],
    now: Date.parse("2026-09-12T12:00:10.000Z"),
    doneExpanded: false,
    openGroup: null,
  };
  const assinatura = fitSignature(base);

  // O relogio anda dentro do mesmo minuto: nada a remedir.
  assert.equal(
    fitSignature({ ...base, now: base.now + 49_000 }),
    assinatura,
    "a medida voltou a ser refeita a cada batida do relogio",
  );

  // O que REALMENTE muda a conta, muda a assinatura.
  const muda = [
    { ...base, now: base.now + 60_000 },
    { ...base, doneExpanded: true },
    { ...base, openGroup: "prontos" },
    { ...base, groups: [{ key: "decidir", total: 10, orderIds: ["a", "b"] }] },
    { ...base, groups: [{ key: "decidir", total: 9, orderIds: ["a", "c"] }] },
    { ...base, groups: [{ key: "decidir", total: 9, orderIds: ["a"] }] },
    { ...base, groups: [] },
  ];
  for (const entrada of muda) {
    assert.notEqual(
      fitSignature(entrada),
      assinatura,
      `mudanca que afeta a conta nao dispara nova medida: ${JSON.stringify(entrada)}`,
    );
  }
});

test("o efeito de medicao DECLARA do que depende", () => {
  /*
   * A regra acima nao vale nada se o efeito ignorar a assinatura. Aqui a
   * pergunta e sobre a FORMA da chamada — `useLayoutEffect` com dois
   * argumentos —, lida por balanceamento de parenteses: renomear qualquer
   * variavel nao quebra; tirar a lista de dependencias quebra.
   */
  const at = list.indexOf("useLayoutEffect(");
  assert.notEqual(at, -1, "a medida deixou de rodar antes da pintura");
  const open = at + "useLayoutEffect".length;
  let depth = 0;
  let end = open;
  for (; end < list.length; end += 1) {
    if (list[end] === "(") depth += 1;
    else if (list[end] === ")") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  const args = list.slice(open + 1, end);
  // O segundo argumento do efeito, no nivel de topo da chamada.
  let nivel = 0;
  let virgula = -1;
  for (let i = 0; i < args.length; i += 1) {
    const c = args[i];
    if (c === "(" || c === "[" || c === "{") nivel += 1;
    else if (c === ")" || c === "]" || c === "}") nivel -= 1;
    else if (c === "," && nivel === 0) virgula = i;
  }
  assert.notEqual(
    virgula,
    -1,
    "o efeito de medicao voltou a rodar a CADA render: sem lista de dependencias",
  );
  assert.match(
    args.slice(virgula + 1).trim(),
    /^\[.*\]$/s,
    "a lista de dependencias do efeito de medicao nao e uma lista",
  );
});

test("a folha CLIPA a lista, e nao rola", () => {
  const bloco = /\.orders-center \.orders-list \{([^}]*)\}/.exec(css);
  assert.ok(bloco, "a regra da lista sumiu");
  const regra = bloco[1];
  assert.doesNotMatch(
    regra,
    /overflow(-y)?:\s*(auto|scroll)/,
    "a lista voltou a rolar: o mockup clipa e ANUNCIA, e rolagem em tela de operacao e esconderijo",
  );
  /*
   * `hidden` cria contexto de rolagem: um `scrollIntoView` de dentro rolaria o
   * que nao tem barra, escondendo linha sem aviso. Por isso ele e so o
   * fallback de quem nao tem `clip`, e `clip` vem DEPOIS dele.
   *
   * A versao anterior comparava `indexOf` direto: com o `hidden` ausente, o
   * -1 era menor que qualquer posicao e o teste ficava verde com o defeito de
   * volta. Agora as duas posicoes sao exigidas antes de serem comparadas.
   */
  const posHidden = regra.indexOf("overflow: hidden");
  const posClip = regra.indexOf("overflow: clip");
  assert.notEqual(posClip, -1, "sem clip a linha que nao cabe vaza");
  assert.notEqual(
    posHidden,
    -1,
    "sumiu o fallback `hidden`: em navegador sem `clip` a lista volta a vazar",
  );
  assert.ok(posHidden < posClip, "o fallback `hidden` tem de vir ANTES do `clip`");
});

test("o cartao contem o que esta dentro dele — e a regra vale na Conta tambem", () => {
  /*
   * O `overflow: hidden` caiu do cartao no meio do redesenho da Central. O
   * seletor nao e so dela: `:where(.order-card, .bill-card)` atinge a tela de
   * CONTA, que nem estava sendo mexida. Sem a contencao, filho posicionado
   * (borda de estado, selo, nome comprido) escapa do canto arredondado e vaza
   * por cima do vizinho.
   */
  const commerce = readFileSync(
    new URL("../features/commerce/commerce-v2.css", import.meta.url),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const bloco =
    /\.commerce-v2 :where\(\.order-card, \.bill-card\) \{([^}]*)\}/.exec(commerce);
  assert.ok(bloco, "a regra base do cartao sumiu");
  assert.match(
    bloco[1],
    /overflow:\s*(hidden|clip)/,
    "o cartao voltou a deixar vazar — e leva a tela de Conta junto",
  );
});

test("o shell fica com o que SOBRA da tela: faixa que abre nao devolve rolagem a pagina", () => {
  const shell = /\.orders-center \.orders-shell \{([^}]*)\}/.exec(css);
  assert.ok(shell, "a regra do shell sumiu");
  assert.doesNotMatch(
    shell[1],
    /block-size:\s*calc\(/,
    "o shell voltou a ter altura FIXA: qualquer faixa acima empurra a pagina para fora da tela",
  );
  assert.match(shell[1], /flex:\s*1/);

  // Quem mede a tela e a section — e ela precisa ser uma coluna de verdade,
  // nao um bloco com `gap` inerte (que foi o estado anterior).
  const section = /\.commerce-v2\.orders-center \{([^}]*)\}/.exec(css);
  assert.ok(section, "a regra da section sumiu");
  assert.match(section[1], /display:\s*flex/);
  assert.match(section[1], /flex-direction:\s*column/);
  assert.match(section[1], /block-size:\s*calc\(\s*\n?\s*100dvh/);
});

test("a lista publica os ganchos de medida, e o cabecalho conta o que ficou", async () => {
  /*
   * Antes isto era um punhado de regexes sobre o JSX (`hidden={index >=
   * shown}`, `visible: shown`): nomes de variaveis locais, que quebram por
   * renomeacao e passam com o defeito de volta. Agora a lista e RENDERIZADA e
   * as assercoes leem o markup — que e o que o navegador e o leitor de tela
   * recebem.
   */
  const markup = await staticMarkup(
    createElement(OrdersList, {
      groups: [
        {
          key: "decidir",
          total: 9,
          orders: [pedidoFixture("a", "1001"), pedidoFixture("b", "1002")],
        },
      ],
      selectedOrderId: null,
      now: Date.parse("2026-09-12T12:30:00.000Z"),
      loading: false,
      doneExpanded: false,
      onToggleDone: () => {},
      onSelect: () => {},
      openGroup: null,
      onOpenGroup: () => {},
    }),
  );

  // Sem estes ganchos a conta nao tem o que medir.
  assert.match(markup, /data-fit-group="decidir"/);
  assert.match(markup, /data-fit-header=""/);
  assert.equal(
    (markup.match(/data-fit-row=""/g) ?? []).length,
    2,
    "cada linha precisa ser mensuravel, uma a uma",
  );

  // E o cabecalho ANUNCIA o corte: a pagina trouxe 2 de 9.
  assert.match(markup, />2 de 9</, "o cabecalho parou de anunciar o que faltou");
});
