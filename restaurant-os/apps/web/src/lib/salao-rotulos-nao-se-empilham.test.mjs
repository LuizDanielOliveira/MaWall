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
  assert.match(cena, /appearance\.kind === 'table' && !suppressed && <Html/);
  assert.match(cena, /hasStationLabel\(object, selected, editing, stationSignal\) && !suppressed && !\(moving && !selected\) && <Html/);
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
 * A LARGURA ESTIMADA PARA DE MENTIR.
 *
 * O teto de 260px aprovava como "sem conflito" dois rotulos que o CSS desenha
 * com ate ~340px (170px de nome + 150px de detalhe + a moldura). Ou seja: a
 * camada reintroduzia em silencio, justo nos rotulos mais compridos, o
 * problema que ela foi escrita para resolver.
 */
const NOME_LONGO = "Cozinha de pizzaria";
const DETALHE_LONGO = "1 · 1 em preparo, 0 pronto(s)";

test("o rotulo da captura do dono nao cabe mais em 260px", () => {
  const largura = estimateLabelWidth(NOME_LONGO, DETALHE_LONGO);
  assert.ok(largura > 260, `estimou ${largura}px, e o CSS desenha bem mais que 260`);
  assert.ok(largura <= 340, `estimou ${largura}px, acima do que o CSS consegue desenhar`);
});

test("o teto acompanha o CSS: ~340px, nao 260", () => {
  assert.equal(estimateLabelWidth("x".repeat(400), "y".repeat(400)), 340);
});

test("nome e detalhe tem metricas diferentes: <strong> de 12px e <small> de 10px", () => {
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
  assert.equal(estimateLabelWidth("A"), 46);
  assert.equal(estimateLabelWidth(""), 46);
});

test("a estimativa erra para MAIS: esconder demais e mais seguro que cobrir a cena", () => {
  // 19 glifos de nome no CSS real dao ~131px; a conta nao pode ficar ABAIXO
  // disso, ou a camada aprovaria uma sobreposicao que o operador enxerga.
  assert.ok(estimateLabelWidth(NOME_LONGO) >= NOME_LONGO.length * 6.6);
});
