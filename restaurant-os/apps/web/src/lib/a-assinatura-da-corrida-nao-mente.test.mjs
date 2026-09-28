import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";
import ts from "typescript";
import { serverRunsOf } from "./testing/server-runs.mjs";

/**
 * A ASSINATURA DA CORRIDA NAO MENTE (26/09/2026) — executado.
 *
 * `routeGeometrySignature` deixou de serializar cada vertice em texto e
 * passou a ser um hash exato de 64 bits sobre os bits das coordenadas: o
 * benchmark media a string em ~60% do `planRuns` frio. Barato so vale se
 * continuar VERDADEIRO, e e isso que se prova aqui, com o geo-sim real:
 *
 *  1. a mesma geometria em arrays NOVOS (refetch) da a MESMA assinatura;
 *  2. QUALQUER vertice alterado — um so, em qualquer posicao, em qualquer
 *     das duas coordenadas — muda a assinatura (nao ha amostragem: uma
 *     mudanca perdida deixaria a moto andando num traco velho);
 *  3. um vertice a mais ou a menos, e a ordem trocada, mudam;
 *  4. fonte (`routeSource`) muda o TRACO da corrida e a duracao da perna muda
 *     a MOTO (desde o 5.4 sao duas assinaturas: `pathSignature` para o que a
 *     linha desenha, `motionSignature` para o que o veiculo faz);
 *  5. a quente (mesma referencia) nao ha recomputo: o `WeakMap` responde;
 *  6. ida e volta continuam separadas, e o vazio continua sendo vazio.
 */

const dir = new URL("../components/delivery/", import.meta.url);
const geoSimSource = await readFile(new URL("geo-sim.ts", dir), "utf8");

async function importarTs(source) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
}
const geoSim = await importarTs(
  geoSimSource.replace(
    'import { formatCurrency } from "../../ui/formatters";',
    "const formatCurrency = (cents) => String(cents);",
  ),
);
const { routeGeometrySignature } = geoSim;
/*
 * Desde o 5.4 (Entregas V3) a corrida e a do SERVIDOR (`runs[]`, com a
 * referencia operacional); o cenario continua descrito por fatos e as
 * corridas saem da MESMA funcao do servidor (`testing/server-runs.mjs`).
 */
const planRuns = (lista, loja) =>
  geoSim.planRuns(lista, loja, serverRunsOf(lista));

const T0 = Date.parse("2026-09-26T12:00:00.000Z");
const LOJA = { lat: -23.55, lng: -46.63 };

/** Uma perna sintetica de `n` vertices em [lng, lat], deterministica. */
function perna(n, seed = 0) {
  const pts = [];
  for (let i = 0; i < n; i += 1) {
    const t = i / Math.max(1, n - 1);
    pts.push([
      -46.63 - t * 0.02 + Math.sin(i * 0.37 + seed) * 0.0004,
      -23.55 - t * 0.015 + Math.cos(i * 0.53 + seed) * 0.0003,
    ]);
  }
  return pts;
}
const clonar = (pts) => pts.map((p) => [p[0], p[1]]);

function entrega(over = {}) {
  return {
    id: "d-1",
    status: "DISPATCHED",
    dispatchedAt: new Date(T0).toISOString(),
    deliveredAt: null,
    returnedAt: null,
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    routeGeometry: perna(400),
    returnGeometry: null,
    routeDurationSec: 600,
    returnRouteDurationSec: null,
    routeSeq: 1,
    routeSource: "mapbox",
    lat: -23.565,
    lng: -46.65,
    etaMinutes: 10,
    courierId: "c-1",
    ...over,
  };
}
/** O que a LINHA da corrida desenha. */
const tracoDaCorrida = (d) => planRuns([d], LOJA).runs[0].pathSignature;
/** O que a MOTO da corrida faz. */
const motoDaCorrida = (d) => planRuns([d], LOJA).runs[0].motionSignature;

test("a mesma geometria em arrays novos da a mesma assinatura, curta e independente do tamanho", () => {
  const original = perna(400);
  const a = routeGeometrySignature(entrega({ routeGeometry: original }));
  const b = routeGeometrySignature(
    entrega({ routeGeometry: clonar(original) }),
  );
  const c = routeGeometrySignature(
    entrega({ routeGeometry: structuredClone(original) }),
  );
  assert.equal(a, b, "arrays novos com o mesmo conteudo");
  assert.equal(a, c, "structuredClone (o que um refetch entrega)");
  // Um hash de 64 bits em hex + contagem, nao a lista de vertices.
  assert.match(a, /^[0-9a-f]{16}:400~$/);
  assert.ok(a.length < 64, `a assinatura tem ${a.length} chars`);
  // E as assinaturas da CORRIDA — traco e moto — tambem nao veem diferenca.
  assert.equal(
    tracoDaCorrida(entrega({ routeGeometry: original })),
    tracoDaCorrida(entrega({ routeGeometry: clonar(original) })),
  );
  assert.equal(
    motoDaCorrida(entrega({ routeGeometry: original })),
    motoDaCorrida(entrega({ routeGeometry: clonar(original) })),
  );
  // -0 e 0 ja eram iguais na string de antes ("0"); continuam iguais.
  assert.equal(
    routeGeometrySignature(
      entrega({
        routeGeometry: [
          [0, 0],
          [1, 1],
        ],
      }),
    ),
    routeGeometrySignature(
      entrega({
        routeGeometry: [
          [-0, -0],
          [1, 1],
        ],
      }),
    ),
  );
});

test("um unico vertice alterado — em QUALQUER posicao e coordenada — muda a assinatura", () => {
  const original = perna(400);
  const base = routeGeometrySignature(entrega({ routeGeometry: original }));
  // O caso do enunciado: um vertice no meio, alterado num ultimo digito.
  const meio = clonar(original);
  meio[200][0] += 1e-9;
  assert.notEqual(
    routeGeometrySignature(entrega({ routeGeometry: meio })),
    base,
    "vertice 200, lng, +1e-9",
  );
  // E TODOS os outros: sem amostragem, nenhuma posicao escapa.
  const vistas = new Set([base]);
  for (let i = 0; i < original.length; i += 1) {
    for (const eixo of [0, 1]) {
      const alterada = clonar(original);
      alterada[i][eixo] += 1e-9;
      const assinatura = routeGeometrySignature(
        entrega({ routeGeometry: alterada }),
      );
      assert.ok(
        !vistas.has(assinatura),
        `vertice ${i}, eixo ${eixo}: assinatura repetida (${assinatura})`,
      );
      vistas.add(assinatura);
    }
  }
  assert.equal(vistas.size, 1 + original.length * 2);
});

test("um vertice a mais ou a menos, e a ordem trocada, mudam a assinatura", () => {
  const original = perna(400);
  const base = routeGeometrySignature(entrega({ routeGeometry: original }));
  const menos = original.slice(0, -1);
  const mais = [...original, [-46.6501, -23.5651]];
  const repetido = [...original, original[original.length - 1]];
  const trocada = clonar(original);
  [trocada[120], trocada[121]] = [trocada[121], trocada[120]];
  const invertida = [...original].reverse();
  const assinaturas = [menos, mais, repetido, trocada, invertida].map((g) =>
    routeGeometrySignature(entrega({ routeGeometry: g })),
  );
  for (const [i, nome] of [
    "menos",
    "mais",
    "repetido",
    "trocada",
    "invertida",
  ].entries()) {
    assert.notEqual(assinaturas[i], base, nome);
  }
  assert.equal(
    new Set([base, ...assinaturas]).size,
    6,
    "todas distintas entre si",
  );
  // A contagem de vertices e legivel no fim da assinatura.
  assert.match(assinaturas[0], /:399~$/);
  assert.match(assinaturas[1], /:401~$/);
});

test("fonte e duracao da perna mudam a assinatura da corrida; ida e volta nao se confundem", () => {
  // A duracao e o relogio da MOTO: muda o movimento, nao o desenho.
  assert.notEqual(
    motoDaCorrida(entrega({ routeDurationSec: 900 })),
    motoDaCorrida(entrega()),
    "duracao da perna",
  );
  // Dois pontos com selo "straight" sao um "nao sei" que a corrida redesenha
  // (pontilhado, a partir da ancora); os mesmos dois pontos medidos sao a
  // perna de rua. Muda o TRACO e muda a MOTO (a reta nao anda, D5).
  const doisPontos = [
    [-46.63, -23.55],
    [-46.65, -23.565],
  ];
  assert.notEqual(
    tracoDaCorrida(
      entrega({ routeGeometry: doisPontos, routeSource: "straight" }),
    ),
    tracoDaCorrida(
      entrega({ routeGeometry: doisPontos, routeSource: "mapbox" }),
    ),
    "fonte",
  );
  assert.notEqual(
    motoDaCorrida(
      entrega({ routeGeometry: doisPontos, routeSource: "straight" }),
    ),
    motoDaCorrida(
      entrega({ routeGeometry: doisPontos, routeSource: "mapbox" }),
    ),
    "fonte na moto",
  );
  // A volta entra na assinatura da entrega, separada da ida.
  const ida = perna(50);
  const volta = perna(50, 3);
  const soIda = routeGeometrySignature(
    entrega({ routeGeometry: ida, returnGeometry: null }),
  );
  const soVolta = routeGeometrySignature(
    entrega({ routeGeometry: null, returnGeometry: ida }),
  );
  const ambas = routeGeometrySignature(
    entrega({ routeGeometry: ida, returnGeometry: volta }),
  );
  assert.notEqual(soIda, soVolta, "ida X + volta vazia != ida vazia + volta X");
  assert.notEqual(ambas, soIda);
  assert.match(soIda, /^[0-9a-f]{16}:50~$/);
  assert.match(soVolta, /^~[0-9a-f]{16}:50$/);
  // Vazio continua vazio: sem geometria nao ha hash que colida com geometria.
  assert.equal(
    routeGeometrySignature(
      entrega({ routeGeometry: null, returnGeometry: null }),
    ),
    "~",
  );
  assert.equal(
    routeGeometrySignature(entrega({ routeGeometry: [], returnGeometry: [] })),
    "~",
  );
});

test("a casa da parada (lat/lng) entra na assinatura da corrida: a perna reta muda de lugar sem mudar vertice assinado (B3, 26/09/2026)", () => {
  // Sem geometria a perna e um risco reto que ESTA TELA desenha a partir de
  // `lat`/`lng` da parada. Um endereco corrigido movia a casa e nenhum
  // vertice assinado mudava: o traco e a moto ficavam na casa antiga.
  const reta = entrega({ routeGeometry: null });
  const base = tracoDaCorrida(reta);
  assert.notEqual(
    tracoDaCorrida(entrega({ routeGeometry: null, lat: -23.566 })),
    base,
    "lat",
  );
  assert.notEqual(
    tracoDaCorrida(entrega({ routeGeometry: null, lng: -46.651 })),
    base,
    "lng",
  );
  // A mesma casa em outro objeto: mesma assinatura (nao e a referencia).
  assert.equal(tracoDaCorrida({ ...reta }), base);
  // Com geometria medida a casa continua entrando — e a perna seguinte, em
  // risco reto, nasce dela.
  const p1 = entrega({ id: "d-1", routeSeq: 1 });
  const p2 = entrega({
    id: "d-2",
    routeSeq: 2,
    routeGeometry: null,
    lat: -23.58,
    lng: -46.66,
    etaMinutes: 16,
    routeDurationSec: 360,
  });
  const antes = planRuns([p1, p2], LOJA).runs[0].pathSignature;
  const depois = planRuns([{ ...p1, lat: -23.5651 }, p2], LOJA).runs[0]
    .pathSignature;
  assert.notEqual(antes, depois, "a casa de p1 e a origem da perna reta de p2");
});

test("a quente (mesma referencia) nao recomputa: o cache por referencia responde", () => {
  const geometria = perna(200_000);
  const d = entrega({ routeGeometry: geometria });
  const fria = routeGeometrySignature(d);
  // Prova DETERMINISTICA de que nao houve recomputo: mudando o array por
  // dentro (o que a API nunca faz), a assinatura em cache continua a mesma —
  // se o hash fosse refeito, ele mudaria.
  geometria[100_000][0] += 1;
  assert.equal(routeGeometrySignature(d), fria, "cache por referencia");
  // E a mesma geometria num array novo, ja com o vertice alterado, difere.
  assert.notEqual(
    routeGeometrySignature(entrega({ routeGeometry: clonar(geometria) })),
    fria,
  );

  // Medida: a segunda chamada e pelo menos 20x mais barata que a primeira.
  // Varias amostras, o melhor de cada lado, para a CPU compartilhada nao
  // decidir o teste.
  let frio = Number.POSITIVE_INFINITY;
  let quente = Number.POSITIVE_INFINITY;
  for (let amostra = 0; amostra < 5; amostra += 1) {
    const nova = entrega({ routeGeometry: clonar(geometria) });
    const t0 = performance.now();
    routeGeometrySignature(nova);
    frio = Math.min(frio, performance.now() - t0);
    for (let repeticao = 0; repeticao < 5; repeticao += 1) {
      const t1 = performance.now();
      routeGeometrySignature(nova);
      quente = Math.min(quente, performance.now() - t1);
    }
  }
  assert.ok(
    frio >= quente * 20,
    `frio ${frio.toFixed(3)} ms vs quente ${quente.toFixed(4)} ms`,
  );
});

test("o traco da corrida (run.path) tem os mesmos valores das pernas, sem copia por vertice", () => {
  const p1 = entrega({ id: "d-1", routeSeq: 1 });
  const p2 = entrega({
    id: "d-2",
    routeSeq: 2,
    routeGeometry: [p1.routeGeometry[399], ...perna(100, 7).slice(1)],
    lat: -23.58,
    lng: -46.66,
    etaMinutes: 16,
    routeDurationSec: 360,
  });
  const { runs } = planRuns([p1, p2], LOJA);
  assert.equal(runs.length, 1);
  const [run] = runs;
  // 400 + 100 - 1 (a emenda nao repete).
  assert.equal(run.path.length, 499);
  assert.deepEqual(run.junctions, [399, 498]);
  assert.deepEqual(run.path.slice(0, 400), p1.routeGeometry);
  assert.deepEqual(run.path.slice(399), p2.routeGeometry);
  // O vertice e o MESMO par que veio na perna: valor igual, sem alocar outro.
  assert.equal(run.path[10], p1.routeGeometry[10]);
  assert.equal(run.path[450], p2.routeGeometry[51]);
});
