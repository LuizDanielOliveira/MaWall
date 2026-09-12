import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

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

const { fitGroupRows } = await import(
  "../components/orders/orders-fit-rows.ts"
);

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
   * caber e ela aparecer cortada. `OrdersList` mede posicoes e entrega
   * deltas.
   */
  assert.match(list, /rowExtents\.push\(bottom - anterior\)/);
  assert.match(list, /headerExtent = topoDasLinhas - cursor/);
  assert.doesNotMatch(
    list,
    /getComputedStyle\([\s\S]{0,80}\)\.rowGap/,
    "voltou a adivinhar o gap pelo CSS em vez de medir a posicao",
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
  assert.match(regra, /overflow:\s*clip/, "sem clip a linha que nao cabe vaza");
  // `hidden` cria contexto de rolagem: um scrollIntoView de dentro rolaria o
  // que nao tem barra, escondendo linha sem aviso. `clip` vem depois dele.
  assert.ok(
    regra.indexOf("overflow: hidden") < regra.indexOf("overflow: clip"),
    "o fallback `hidden` tem de vir ANTES do `clip`",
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

test("a linha e MEDIDA antes de ser escondida, e o cabecalho conta o que ficou", () => {
  // Os ganchos de medicao: sem eles a conta nao tem alturas para ler.
  assert.match(list, /data-fit-group=\{group\.key\}/);
  assert.match(list, /data-fit-header=""/);
  assert.match(list, /data-fit-row=""/);
  // A linha que nao cabe e ESCONDIDA, nao desmontada: desmontar tiraria o que
  // ha para medir — e `hidden` a tira tambem do leitor de tela.
  assert.match(list, /hidden=\{index >= shown\}/);
  // E o cabecalho passa a anunciar o corte da ALTURA, nao so o da pagina.
  assert.match(list, /shown < group\.total/);
  assert.match(list, /visible: shown/);
  // A medida roda ANTES da pintura: em `useEffect` a lista pintaria inteira e
  // depois encolheria, piscando a cada refetch de 5 s.
  assert.match(list, /useLayoutEffect\(/);
  assert.doesNotMatch(list, /useEffect\(\(\) => \{[\s\S]{0,200}fitGroupRows/);
});
