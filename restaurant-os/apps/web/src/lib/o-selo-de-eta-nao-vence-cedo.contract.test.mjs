import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { serverRunsOf } from "./testing/server-runs.mjs";

/**
 * O SELO DE ETA VENCE CONTRA A PROMESSA, E SO QUANDO ELA VENCE.
 *
 * O cronometro da linha ativa tem tres leituras — "em N min", "passou da hora"
 * e "chegou ao destino" — e quem decide a do meio e `simulationArrived`, contra
 * o tempo que `promisedFromStoreSec` devolve. O par ja tinha um caso preso em
 * `uma-moto-por-corrida` (a parada 2 nao vence com a moto na casa 1). O que
 * faltava era a BORDA: o instante exato do vencimento, a promessa que nao
 * existe, o acelerador, a volta e a parada que nem tem moto.
 *
 * POR QUE ISTO IMPORTA TANTO: "passou da hora" e o selo que faz o operador
 * pegar o telefone. Vencer um minuto cedo e mandar o operador cobrar alguem
 * que esta no prazo; vencer tarde e deixar o cliente esperando sem ninguem
 * olhar. As duas direcoes custam, entao o contrato e a igualdade, nao uma
 * folga.
 *
 * As funcoes sao CHAMADAS, nao lidas por regex — o `entregas-nao-falham-em-
 * silencio` ja prende o TEXTO da fiacao no `.tsx`, e um contrato de fonte fica
 * verde se alguem reescrever a mesma conta com outras letras.
 */

/*
 * O MESMO TRUQUE DOS VIZINHOS: transpila e importa. Importar o `.ts` direto
 * morre em `ui/formatters` (import sem extensao, que o type-stripping do Node
 * nao resolve), e o Money Core nao entra na conta de ETA nenhuma — por isso o
 * formatador vira um dublê de uma linha.
 */
const geoSimSource = await readFile(
  new URL("../components/delivery/geo-sim.ts", import.meta.url),
  "utf8",
);
const { outputText } = ts.transpileModule(
  geoSimSource.replace(
    'import { formatCurrency } from "../../ui/formatters";',
    "const formatCurrency = (cents) => String(cents);",
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  },
);
const geoSim = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);
const { promisedFromStoreSec, simulationArrived } = geoSim;
/*
 * Desde o 5.4 (Entregas V3) os mapas recebem as corridas do SERVIDOR
 * (`runs[]` com a referencia operacional). As desta fixture saem da MESMA
 * funcao do servidor (`testing/server-runs.mjs`).
 */
const planRuns = (lista, loja) =>
  geoSim.planRuns(lista, loja, serverRunsOf(lista));

const T0 = Date.parse("2026-09-19T18:00:00.000Z");
const MIN = 60_000;
const LOJA = { lat: -23.55, lng: -46.63 };
const P1 = { lat: -23.56, lng: -46.64 };
const P2 = { lat: -23.57, lng: -46.65 };

/** Perna medida pelo roteirizador, em [lng, lat] como o servidor manda. */
const perna = (de, para) => [
  [de.lng, de.lat],
  [(de.lng + para.lng) / 2, (de.lat + para.lat) / 2],
  [para.lng, para.lat],
];

function parada(over = {}) {
  return {
    id: "d-1",
    status: "DISPATCHED",
    courierId: "c-1",
    courierName: "Ana Paula",
    customerName: "Dona Rita",
    routeSeq: 1,
    lat: P1.lat,
    lng: P1.lng,
    dispatchedAt: new Date(T0).toISOString(),
    deliveredAt: null,
    settledAt: null,
    returnedAt: null,
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    courierReportedReturnAt: null,
    routeGeometry: perna(LOJA, P1),
    returnGeometry: null,
    routeDurationSec: 600,
    returnRouteDurationSec: null,
    etaMinutes: 10,
    ...over,
  };
}

/** A corrida de sempre: duas paradas do mesmo despacho, 10 min e 15 min. */
function corrida(over1 = {}, over2 = {}) {
  return [
    parada(over1),
    parada({
      id: "d-2",
      routeSeq: 2,
      lat: P2.lat,
      lng: P2.lng,
      customerName: "Seu Joao",
      routeGeometry: perna(P1, P2),
      routeDurationSec: 300,
      etaMinutes: 15,
      ...over2,
    }),
  ];
}

/** A parada dentro do plano, que e o que os dois motores passam adiante. */
const posto = (entregas, id) =>
  planRuns(entregas, LOJA).byDelivery.get(id)?.stop ?? null;

/*
 * A DOCA CHAMA SEM PARADA, OS MAPAS CHAMAM COM ELA. `ActiveRow` nao monta
 * `planRuns` (nao tem origem nem geometria a mao) e passa so a entrega: ali a
 * corrida vira uma parada so, e a promessa cumulativa do servidor e tudo o que
 * o cronometro tem. Os dois motores passam a parada do plano. Os casos abaixo
 * dizem, em cada um, qual dos dois caminhos esta sendo medido.
 */

/* ==================================================================== */
/* A PROMESSA                                                            */
/* ==================================================================== */

test("a promessa e o `etaMinutes` cumulativo, em segundos", () => {
  assert.equal(promisedFromStoreSec(parada({ etaMinutes: 25 })), 1500);
  // O servidor manda inteiro hoje, mas a conversao nao depende disso: quem
  // arredondasse aqui contaria uma historia diferente do cronometro, que
  // trabalha em segundos.
  assert.equal(promisedFromStoreSec(parada({ etaMinutes: 12.5 })), 750);
});

/**
 * PROMESSA QUE NAO EXISTE NAO E PROMESSA DE ZERO.
 *
 * Esta e a guarda mais cara do par. Sem o `eta > 0`, um `etaMinutes` de zero
 * viraria uma promessa de zero segundo, e `simulationArrived` responde `true`
 * para qualquer promessa nao positiva: o cartao nasceria "passou da hora" no
 * mesmo toque do despacho, com a moto ainda na calcada da loja. O `null` e o
 * que faz o cronometro cair na perna medida (`routeDurationSec`), que e a
 * unica outra coisa que ele sabe.
 */
test("promessa ausente, zerada ou impossivel devolve `null`", () => {
  for (const etaMinutes of [
    null,
    undefined,
    0,
    -5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ]) {
    assert.equal(
      promisedFromStoreSec(parada({ etaMinutes })),
      null,
      `${String(etaMinutes)} virou promessa`,
    );
  }
});

test("a promessa zerada nao acende o selo no instante do despacho", () => {
  const [solo] = corrida({ etaMinutes: 0 });
  // A perna medida continua de pe: 600 s. Aos 9 min ainda esta no prazo, e e
  // isso que o operador precisa ler enquanto o `etaMinutes` nao chega.
  assert.equal(simulationArrived(solo, T0, 1, posto([solo], "d-1")), false);
  assert.equal(
    simulationArrived(solo, T0 + 9 * MIN, 1, posto([solo], "d-1")),
    false,
  );
  assert.equal(
    simulationArrived(solo, T0 + 10 * MIN, 1, posto([solo], "d-1")),
    true,
  );
});

/* ==================================================================== */
/* O INSTANTE DO VENCIMENTO                                              */
/* ==================================================================== */

/*
 * A BORDA E FECHADA NO VENCIMENTO. `>= 1`, nao `> 1`: no segundo exato em que
 * a promessa acaba, ela acabou. Um segundo antes ela nao acabou — e o `<= 0.2`
 * do cartao ja cobre o arredondamento da frase, entao nao ha motivo para esta
 * conta ter folga propria.
 */
test("o selo vence NO segundo da promessa, e nao um segundo antes", () => {
  const [solo] = corrida();
  const stop = posto([solo], "d-1");
  assert.equal(simulationArrived(solo, T0 + 10 * MIN - 1000, 1, stop), false);
  assert.equal(simulationArrived(solo, T0 + 10 * MIN, 1, stop), true);
});

/**
 * O ACELERADOR ANDA O RELOGIO, NAO A PROMESSA.
 *
 * A lupa da doca roda a simulacao a 10x e 60x, e o selo tem de acompanhar o
 * marcador: se ele lesse o tempo real enquanto a moto desenhada ja chegou, a
 * mesma tela mostraria a moto parada na porta com "em 9 min" ao lado.
 * Multiplicar a promessa em vez do decorrido daria o contrario, e o selo nunca
 * mais venceria na lupa.
 */
test("o acelerador vence o selo mais cedo no relogio de parede", () => {
  const [solo] = corrida();
  const stop = posto([solo], "d-1");
  for (const [simSpeed, segundosReais] of [
    [1, 600],
    [10, 60],
    [60, 10],
  ]) {
    assert.equal(
      simulationArrived(solo, T0 + (segundosReais - 1) * 1000, simSpeed, stop),
      false,
      `${simSpeed}x venceu antes de ${segundosReais}s`,
    );
    assert.equal(
      simulationArrived(solo, T0 + segundosReais * 1000, simSpeed, stop),
      true,
      `${simSpeed}x nao venceu em ${segundosReais}s`,
    );
  }
});

/**
 * A PROMESSA MANDA, MESMO QUANDO AS PERNAS SOMAM OUTRA COISA.
 *
 * O servidor pode prometer mais do que as pernas medem (fila na loja, folga do
 * roteirizador) e pode prometer menos. O cliente ouviu a PROMESSA, e e contra
 * ela que o selo vence. Somar as pernas aqui seria remontar por conta propria
 * um numero que o servidor ja mandou — e discordar dele na tela do operador.
 */
test("o selo mede a promessa do servidor, nao a soma das pernas", () => {
  // Caminho da DOCA (sem parada): o cumulativo do servidor e a promessa.
  // Pernas de 10 + 5 = 15 min; o servidor prometeu 25.
  const folgada = corrida({}, { etaMinutes: 25 });
  assert.equal(simulationArrived(folgada[1], T0 + 16 * MIN, 1), false);
  assert.equal(simulationArrived(folgada[1], T0 + 25 * MIN - 1000, 1), false);
  assert.equal(simulationArrived(folgada[1], T0 + 25 * MIN, 1), true);

  // E o contrario: prometeu 12, as pernas medem 15. O selo vence aos 12.
  const apertada = corrida({}, { etaMinutes: 12 });
  assert.equal(simulationArrived(apertada[1], T0 + 11 * MIN, 1), false);
  assert.equal(simulationArrived(apertada[1], T0 + 12 * MIN, 1), true);
});

/*
 * SEM PROMESSA, A CORRIDA INTEIRA ATE AQUI — nunca so esta perna. Este e o
 * defeito de 19/09 pela porta dos fundos: com `etaMinutes` ausente, medir a
 * perna a partir do inicio DELA daria a parada 2 um prazo que comeca quando a
 * moto sai da casa 1, e o selo venceria com ela ainda parada la.
 */
test("sem promessa, o selo conta a saida da loja mais as pernas anteriores", () => {
  // Caminho dos MAPAS (com parada). A primeira ja foi baixada, entao a moto —
  // e o selo — sao da segunda.
  /*
   * A primeira foi baixada NO MINUTO 10 — exatamente o fim da perna dela. Ate
   * o 5.4 a fixture nao carimbava a baixa e o relogio da perna 2 vinha do
   * PLANO (saida + perna 1); desde a referencia operacional do servidor ele
   * vem do FATO que conclui a 1, e uma baixa sem carimbo nao abre perna
   * nenhuma (`a-perna-seguinte-nasce-do-fato`, B2). O cenario medido aqui e o
   * mesmo: a perna 2 comeca aos 10 min da loja.
   */
  const [p1, p2] = corrida(
    {
      status: "DELIVERED",
      etaMinutes: null,
      deliveredAt: new Date(T0 + 10 * MIN).toISOString(),
    },
    { etaMinutes: null },
  );
  const stop = posto([p1, p2], "d-2");
  // 600 s de offset + 300 s de perna: quinze minutos desde a LOJA.
  assert.equal(stop.offsetSec, 600);
  assert.equal(simulationArrived(p2, T0 + 5 * MIN, 1, stop), false);
  assert.equal(simulationArrived(p2, T0 + 14 * MIN, 1, stop), false);
  assert.equal(simulationArrived(p2, T0 + 15 * MIN, 1, stop), true);
});

/* ==================================================================== */
/* QUANDO NAO HA SELO                                                    */
/* ==================================================================== */

/**
 * SEM MOTO NAO HA SELO. `simulationArrived` responde `false` — nunca `true` —
 * quando nao ha movimento: a parada que ainda nao saiu, a que nao e a da vez,
 * a que perdeu a linha ou a duracao. O `false` e a resposta certa porque o
 * cartao le este valor como "o ETA venceu?", e um `true` por ausencia de dado
 * pintaria de "passou da hora" uma entrega que nem despachou.
 */
test("parada sem moto nunca acende o selo", () => {
  const pendente = parada({ status: "PENDING", dispatchedAt: null });
  assert.equal(simulationArrived(pendente, T0 + 99 * MIN, 1, null), false);

  /*
   * Sem geometria E sem ponto da loja nao ha de onde sair: a perna fica vazia,
   * e uma moto sem linha nao pode ter chegado. (Com a loja conhecida o plano
   * desenha o risco reto, e ai ha perna — este caso e o do mapa sem origem.)
   */
  const semLinha = parada({ routeGeometry: null });
  const semLoja = planRuns([semLinha], null).byDelivery.get("d-1").stop;
  assert.deepEqual(semLoja.leg, []);
  assert.equal(simulationArrived(semLinha, T0 + 99 * MIN, 1, semLoja), false);

  const semDuracao = parada({ routeDurationSec: null, etaMinutes: null });
  assert.equal(
    simulationArrived(semDuracao, T0 + 99 * MIN, 1, posto([semDuracao], "d-1")),
    false,
  );

  // A parada 2 com a 1 ainda na rua: a moto e da 1, e o selo da 2 e da moto.
  const [p1, p2] = corrida();
  assert.equal(
    simulationArrived(p2, T0 + 99 * MIN, 1, posto([p1, p2], "d-2")),
    false,
  );
});

/* ==================================================================== */
/* A VOLTA                                                               */
/* ==================================================================== */

/**
 * NA VOLTA O SELO MUDA DE RELOGIO INTEIRO.
 *
 * O cronometro do retorno conta `returnRouteDurationSec` desde a BAIXA, e o
 * `etaMinutes` da ida nao tem nada a ver com ele. Ler a promessa da ida aqui
 * diria "passou da hora" no instante em que a moto saiu da porta do cliente,
 * porque a ida ja tinha vencido havia muito.
 */
test("na volta o selo conta o tempo da volta, contado da baixa", () => {
  const volta = parada({
    status: "DELIVERED",
    deliveredAt: new Date(T0 + 20 * MIN).toISOString(),
    settledAt: new Date(T0 + 20 * MIN).toISOString(),
    returnGeometry: perna(P1, LOJA),
    returnRouteDurationSec: 300,
  });
  const stop = posto([volta], "d-1");
  assert.equal(stop.returnLeg.length, 3);
  // A ida prometia 10 min e venceu ha muito; a volta comeca do zero na baixa.
  assert.equal(simulationArrived(volta, T0 + 21 * MIN, 1, stop), false);
  assert.equal(simulationArrived(volta, T0 + 24 * MIN, 1, stop), false);
  assert.equal(simulationArrived(volta, T0 + 25 * MIN, 1, stop), true);
});

/*
 * CONFIRMADA A VOLTA, NAO HA MAIS MOVIMENTO — e portanto nao ha selo. Quem
 * fala depois de `returnedAt` e o servidor, e o cartao ja saiu da lista ativa.
 */
test("volta confirmada nao deixa selo para tras", () => {
  const voltou = parada({
    status: "DELIVERED",
    deliveredAt: new Date(T0 + 20 * MIN).toISOString(),
    settledAt: new Date(T0 + 20 * MIN).toISOString(),
    returnedAt: new Date(T0 + 25 * MIN).toISOString(),
    returnGeometry: perna(P1, LOJA),
    returnRouteDurationSec: 300,
  });
  assert.equal(simulationArrived(voltou, T0 + 99 * MIN, 1, null), false);
});
