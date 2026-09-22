import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const fonte = join(aqui, "..", "components", "floor-map", "studio-label-layout.ts");
const ts = createRequire(import.meta.url)("typescript");
const { hiddenLabelIds, estimateLabelWidth, stationLabelLift, tableLabelLift } = await import(
  "data:text/javascript;base64," +
    Buffer.from(
      ts.transpileModule(readFileSync(fonte, "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText,
    ).toString("base64")
);

const caixa = (id, x, y, extra = {}) => ({
  id, x, y, width: 120, height: 26, priority: 0, depth: 0, ...extra,
});

test("dois rotulos no mesmo ponto: um fica, o outro some", () => {
  // O caso do Luiz: "Totem de atendimento" e "Totem de atendimento copia"
  // ocupando o mesmo pixel. Antes os dois desenhavam, um por cima do outro.
  const escondidos = hiddenLabelIds([caixa("totem", 400, 300), caixa("totem-copia", 404, 302)]);
  assert.equal(escondidos.size, 1, "exatamente um dos dois some");
});

test("quem tem mais o que dizer fica: selecionado > mesa > estacao", () => {
  const escondidos = hiddenLabelIds([
    caixa("estacao", 400, 300, { priority: 0 }),
    caixa("mesa", 405, 300, { priority: 1 }),
    caixa("selecionado", 410, 300, { priority: 2 }),
  ]);
  assert.ok(!escondidos.has("selecionado"), "o selecionado nunca cede");
  assert.ok(escondidos.has("mesa") && escondidos.has("estacao"));
});

test("empate de prioridade vai para quem esta mais perto da camera", () => {
  const escondidos = hiddenLabelIds([
    caixa("longe", 400, 300, { depth: .9 }),
    caixa("perto", 403, 300, { depth: .1 }),
  ]);
  assert.ok(escondidos.has("longe") && !escondidos.has("perto"));
});

test("rotulos afastados convivem: a regra nao esconde por esconder", () => {
  const escondidos = hiddenLabelIds([
    caixa("a", 100, 100), caixa("b", 400, 100), caixa("c", 100, 300), caixa("d", 400, 300),
  ]);
  assert.equal(escondidos.size, 0);
});

test("encostar de raspao ainda conta como conflito: 6px de folga entre vizinhos", () => {
  // 120 de largura => 60 de meia-largura de cada lado. A 124px de distancia os
  // dois se encostam; a folga exige 126.
  assert.equal(hiddenLabelIds([caixa("a", 0, 0), caixa("b", 124, 0)]).size, 1);
  assert.equal(hiddenLabelIds([caixa("a", 0, 0), caixa("b", 132, 0)]).size, 0);
});

test("fora da tela some e nao rouba o lugar de quem esta dentro", () => {
  const escondidos = hiddenLabelIds([
    caixa("atras", 400, 300, { priority: 2, offscreen: true }),
    caixa("visivel", 400, 300, { priority: 0 }),
  ]);
  assert.ok(escondidos.has("atras"), "quem esta fora do tronco de visao nao desenha");
  assert.ok(!escondidos.has("visivel"), "e nao pode derrubar quem esta na tela");
});

test("a ordem da entrada nao muda o resultado: a decisao e estavel", () => {
  const entradas = [
    caixa("a", 400, 300, { priority: 1, depth: .2 }),
    caixa("b", 404, 300, { priority: 1, depth: .5 }),
    caixa("c", 700, 300, { priority: 0 }),
  ];
  const direto = [...hiddenLabelIds(entradas)].sort();
  const invertido = [...hiddenLabelIds([...entradas].reverse())].sort();
  assert.deepEqual(direto, invertido);
  assert.deepEqual(direto, ["b"]);
});

test("nao muta a lista que recebeu", () => {
  const entradas = [caixa("z", 0, 0, { priority: 0 }), caixa("a", 500, 0, { priority: 1 })];
  const copia = entradas.map((c) => ({ ...c }));
  hiddenLabelIds(entradas);
  assert.deepEqual(entradas, copia, "ordenar precisa ser sobre uma copia");
});

/*
 * A FIACAO: o rotulo e a sua ancora precisam concordar sobre onde ele esta.
 * Estes sao os pontos que o TypeScript nao enxerga e que, se soltarem, fazem
 * um rotulo sumir sem nada por perto — o sintoma mais confuso possivel.
 */
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//") && !linha.trimStart().startsWith("*"))
    .join("\n");
const cena = semComentarios(
  readFileSync(join(aqui, "..", "components", "floor-map", "SalonStudioScene.tsx"), "utf8"),
);

test("rotulo e ancora leem a MESMA funcao de altura", () => {
  // Duas copias da formula divergiriam calada: a camada decidiria sobre uma
  // tela diferente da que o operador ve.
  assert.match(cena, /<Html position=\{\[0, tableLabelLift\(appearance\), 0\]\}/);
  assert.match(cena, /<Html position=\{\[0, stationLabelLift\(appearance\), 0\]\}/);
  assert.match(cena, /\(appearance\.elevation \?\? 0\) \+ tableLabelLift\(appearance\)/);
  assert.match(cena, /\(appearance\.elevation \?\? 0\) \+ stationLabelLift\(appearance\)/);
  assert.ok(
    !/Math\.max\(1\.12, appearance\.height \+ \.48\)/.test(cena),
    "a formula da mesa voltou a ser copiada em vez de chamada",
  );
});

test("os dois rotulos obedecem a camada, e o de estacao some em movimento", () => {
  const folha = cena.slice(cena.indexOf('const SceneObjectLabel ='), cena.indexOf('const SceneObject ='));
  assert.match(folha, /if \(suppressed\) return null;[\s\S]*if \(appearance\.kind === 'table'\) return <Html/);
  assert.match(folha, /if \(moving && !selected\) return null;[\s\S]*return <Html/);
  assert.match(cena, /labels && \(appearance\.kind === 'table' \|\| hasStationLabel\(object, selected, editing, stationSignal\)\) && <SceneObjectLabel/);
});

test("a camada recebe a chave de camera: zoom por botao nao emite evento de controle", () => {
  assert.match(cena, /<StudioLabelLayer anchors=\{labelAnchors\} cameraKey=\{cameraKey\}>/);
  assert.match(cena, /const cameraKey = `\$\{props\.zoom\}:\$\{props\.fitKey\}/);
});

test("quem desenha e quem mede usam o mesmo criterio de 'tem rotulo'", () => {
  // `hasStationLabel` nos dois lados: se a ancora existisse sem rotulo, a
  // camada reservaria espaco para um fantasma e esconderia um rotulo real.
  assert.equal((cena.match(/hasStationLabel\(/g) ?? []).length, 3, "a definicao e os dois usos");
});

/*
 * O ROTULO DA ESTACAO PARA DE VOAR.
 *
 * A cozinha de pizzaria tem 1,82 m. Enquanto a conta era `height * 2.5`, o
 * rotulo nascia a 4,55 m do chao — e numa projecao isometrica um ponto a 4,55 m
 * atravessa o salao e pousa em cima das mesas 02 e 04. Nenhuma camada de
 * anti-colisao conserta isso, porque a ORIGEM ja esta no lugar errado.
 */
const pizzaria = { kind: "kitchen", height: 1.82 };

test("o rotulo pousa no topo do movel, nao no ceu", () => {
  assert.equal(stationLabelLift(pizzaria), 2.12);
  assert.ok(
    stationLabelLift(pizzaria) < pizzaria.height + 1,
    "acima do topo, e a uma folga que cabe na sala",
  );
});

test("a mesma conta para todo movel: nenhuma familia voa mais que a outra", () => {
  // Antes, `bar` e `kitchen` SEM variante usavam uma formula propria; a peca
  // com variante usava outra. Duas contas sobre o mesmo movel e um rotulo que
  // muda de lugar quando o dono troca a variante no inspetor.
  for (const height of [0.8, 1, 1.12, 1.82, 2.2]) {
    const esperado = height + 0.3;
    for (const kind of ["bar", "kitchen", "cashier", "door"]) {
      assert.equal(stationLabelLift({ kind, height }), esperado, `${kind} @ ${height}`);
      assert.equal(stationLabelLift({ kind, height, variant: "kitchen-pizzeria" }), esperado);
    }
  }
});

test("a mesa continua com o seu piso de 1,12 m: a conta dela nao foi alterada", () => {
  assert.equal(tableLabelLift({ kind: "table", height: 0.5 }), 1.12, "o piso segura a mesa baixa");
  assert.equal(tableLabelLift({ kind: "table", height: 0.76 }), 1.24, "a mesa padrao passa do piso");
  assert.equal(tableLabelLift({ kind: "table", height: 1.4 }), 1.88);
});

/*
 * A LARGURA ESTIMADA PARA DE MENTIR — E MEDE A FOLHA QUE O OPERADOR RECEBE.
 *
 * O teto de 260px aprovava como "sem conflito" dois rotulos que o CSS desenha
 * bem mais largos. A correcao seguinte subiu o teto para 340px, mas tirou esse
 * numero de `salon-studio.css` — a folha do EDITOR, que so entra na pagina
 * junto com o pedaco preguicoso de `SalonStudio`. Na tela de OPERACAO, a da
 * captura do dono, quem governa e `salon-studio-operation.css`: a regra de la
 * vem prefixada por `.studio-operational-map` (especificidade 0,2,0, que ganha
 * de 0,1,0), poe o nome em 11px semibold, o sinal em 10px, separa os dois por
 * 2px de margem, nao tem `display:flex` nem `gap` e nao poe teto de largura no
 * `<strong>`. Um operador que nunca abre o editor nao recebe os 170px de teto
 * do nome: o rotulo dele passava de 340px enquanto a estimativa ficava travada
 * em 340 — a falha exata que o conserto dizia fechar.
 *
 * Por isso este contrato LE AS DUAS FOLHAS. Guardar so a do editor e guardar
 * uma tela que o operador nunca ve.
 */
const folhaDe = (nome) =>
  readFileSync(join(aqui, "..", "components", "floor-map", nome), "utf8");
const operacao = folhaDe("salon-studio-operation.css");
const editor = folhaDe("salon-studio.css");
const regra = (texto, seletor) =>
  new RegExp(`${seletor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\{([^}]*)\\}`).exec(texto)?.[1];

const ROTULO_OPERACAO = regra(operacao, ".studio-operational-map .studio-object-label");
const NOME_OPERACAO = regra(operacao, ".studio-operational-map .studio-object-label strong");
const SINAL_OPERACAO = regra(operacao, ".studio-operational-map .studio-station-signal");
const fonteModulo = readFileSync(fonte, "utf8");
const constante = (nome) =>
  Number(new RegExp(`const ${nome} = ([0-9.]+);`).exec(fonteModulo)?.[1]);

const NOME_LONGO = "Cozinha de pizzaria";
const DETALHE_LONGO = "1 · 1 em preparo, 0 pronto(s)";
/* Glifo medio de uma sans de interface, em fracao do corpo: piso e teto. */
const SEMIBOLD = [0.55, 0.62];
const REGULAR = [0.52, 0.6];

test("a tela de OPERACAO tem folha propria, e e ELA que desenha o rotulo do operador", () => {
  assert.ok(ROTULO_OPERACAO, ".studio-operational-map .studio-object-label sumiu da folha de operacao");
  assert.match(ROTULO_OPERACAO, /font:600 0\.6875rem/, "nome em 11px semibold");
  assert.match(ROTULO_OPERACAO, /padding:6px 9px/);
  assert.match(ROTULO_OPERACAO, /border:1px/);
  assert.ok(!/display:flex/.test(ROTULO_OPERACAO), "sem flex nesta tela");
  assert.ok(!/gap:/.test(ROTULO_OPERACAO), "sem flex nao ha gap entre nome e sinal");
  assert.equal(NOME_OPERACAO, "font:inherit", "o nome herda os 11px semibold da moldura");
  assert.ok(!/max-width/.test(NOME_OPERACAO), "aqui o nome NAO tem teto de largura");
  assert.match(SINAL_OPERACAO, /font-size:0\.625rem/);
  assert.match(SINAL_OPERACAO, /margin:0 0 0 2px/);

  // A folha do editor continua existindo, com OUTRA moldura: e dela que vem o
  // flex, a letra maior e os tetos. So nao e a folha do operador.
  assert.match(regra(editor, ".studio-object-label"), /display:flex!important/);
  assert.match(regra(editor, ".studio-object-label"), /gap:7px/);
  assert.match(regra(editor, ".studio-object-label strong"), /max-width:170px/);
  assert.ok(
    !/salon-studio\.css/.test(
      readFileSync(join(aqui, "..", "components", "floor-map", "SalonStudioOperational.tsx"), "utf8"),
    ),
    "a tela de operacao nao importa a folha do editor: calibrar por ela e medir outra tela",
  );
});

test("as constantes do modulo saem da folha de OPERACAO, nao da do editor", () => {
  const corpo = (bloco, chave) =>
    Number(new RegExp(`${chave}([0-9.]+)rem`).exec(bloco)[1]) * 16;
  const nomePx = corpo(ROTULO_OPERACAO, "font:600 ");
  const sinalPx = corpo(SINAL_OPERACAO, "font-size:");
  assert.equal(nomePx, 11, "o nome do operador tem 11px, nao os 12px do editor");
  assert.equal(sinalPx, 10);

  // Moldura: padding horizontal (9px x2) mais a borda (1px x2).
  const padding = Number(/padding:\d+px (\d+)px/.exec(ROTULO_OPERACAO)[1]);
  const borda = Number(/border:(\d+)px/.exec(ROTULO_OPERACAO)[1]);
  assert.equal(constante("LABEL_CHROME"), padding * 2 + borda * 2);

  // O respiro entre nome e sinal e SO a margem do <small>: sem flex nao ha gap.
  const margem = Number(/margin:0 0 0 (\d+)px/.exec(SINAL_OPERACAO)[1]);
  assert.equal(
    constante("DETAIL_GAP"),
    margem,
    "os 7px de gap do flex sao do editor; nesta tela existe so a margem",
  );

  const nome = constante("NAME_GLYPH");
  assert.ok(
    nome >= nomePx * SEMIBOLD[0] && nome <= nomePx * SEMIBOLD[1],
    `NAME_GLYPH ${nome} nao cabe num glifo de ${nomePx}px semibold (${(nomePx * SEMIBOLD[0]).toFixed(2)}..${(nomePx * SEMIBOLD[1]).toFixed(2)})`,
  );
  const detalhe = constante("DETAIL_GLYPH");
  assert.ok(
    detalhe >= sinalPx * REGULAR[0] && detalhe <= sinalPx * REGULAR[1],
    `DETAIL_GLYPH ${detalhe} nao cabe num glifo de ${sinalPx}px regular`,
  );
});

test("na operacao nada corta o rotulo, entao a estimativa tambem nao pode cortar em 340", () => {
  // 340px era a soma dos tetos do EDITOR (170 + 150 + moldura). Travar nela
  // fazia a camada aprovar como "sem conflito" dois nomes compridos que na
  // tela do operador se cobrem, porque la o <strong> cresce com o texto.
  const gigante = estimateLabelWidth("x".repeat(400), "y".repeat(400));
  assert.ok(
    gigante > 340,
    `estimou ${gigante}px: o teto de 340 e a moldura do editor, e o operador nao a recebe`,
  );
});

test("o rotulo da captura do dono e medido pela moldura que o operador ve", () => {
  const largura = estimateLabelWidth(NOME_LONGO, DETALHE_LONGO);
  const moldura = constante("LABEL_CHROME") + constante("DETAIL_GAP");
  const piso = Math.round(NOME_LONGO.length * 11 * SEMIBOLD[0] + DETALHE_LONGO.length * 10 * REGULAR[0]) + moldura;
  const teto = Math.round(NOME_LONGO.length * 11 * SEMIBOLD[1] + DETALHE_LONGO.length * 10 * REGULAR[1]) + moldura;
  assert.ok(largura > 260, `estimou ${largura}px, e o CSS desenha bem mais que 260`);
  assert.ok(largura >= piso, `estimou ${largura}px, abaixo dos ${piso}px que a folha de operacao desenha`);
  assert.ok(largura <= teto, `estimou ${largura}px, acima dos ${teto}px que essa moldura consegue desenhar`);
});

test("nome e detalhe tem metricas diferentes: <strong> de 11px e <small> de 10px", () => {
  // Trocar 10 glifos do nome por 10 glifos do detalhe precisa ENCOLHER a
  // estimativa; com um unico peso de glifo os dois davam o mesmo numero.
  const nomeGordo = estimateLabelWidth("A".repeat(20), "B".repeat(10));
  const detalheGordo = estimateLabelWidth("A".repeat(10), "B".repeat(20));
  assert.ok(nomeGordo > detalheGordo, `${nomeGordo} precisa ser maior que ${detalheGordo}`);
});

test("sem detalhe nao se paga o espaco entre nome e detalhe", () => {
  assert.ok(estimateLabelWidth("Balcao", "") < estimateLabelWidth("Balcao", "0"));
});

test("piso de 46px: um rotulo de uma letra ainda ocupa area", () => {
  // Nao vem do CSS: a folha de operacao nao tem min-width. E um piso proposital
  // da disputa, e ele so empurra a decisao para o lado cauteloso.
  assert.equal(estimateLabelWidth("A"), 46);
  assert.equal(estimateLabelWidth(""), 46);
});

test("a estimativa erra para MAIS: esconder demais e mais seguro que cobrir a cena", () => {
  // 19 glifos de 11px semibold desenham ~116px de nome; com a moldura, ~136px.
  // A conta nao pode ficar ABAIXO disso, ou a camada aprovaria uma
  // sobreposicao que o operador enxerga.
  const piso = NOME_LONGO.length * 11 * SEMIBOLD[0] + constante("LABEL_CHROME");
  assert.ok(estimateLabelWidth(NOME_LONGO) >= piso);
});
