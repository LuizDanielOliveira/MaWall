import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

/*
 * O MESMO TRUQUE DE `mapa-obedece-o-relato-do-motoboy`: transpila e importa.
 * Importar o `.ts` direto morre em `ui/formatters` (import sem extensao, que o
 * type-stripping do Node nao resolve), e o Money Core nao entra na conta de
 * corrida nenhuma — por isso o formatador vira um dublê de uma linha.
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
const { compareRunStops, groupRuns, indexRunStops, leadIndexOf, runKeyOf } =
  await import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );

/**
 * A DOCA FALA "CORRIDA" — E A CONTA E FEITA, NAO FOTOGRAFADA.
 *
 * O servidor ja despachava por corrida e a doca ainda desenhava
 * `dispatched.map(activeRow)`: o operador via tres motoboys onde existe um.
 * O agrupamento entrou em `geo-sim.ts` para ser a MESMA verdade dos dois
 * mapas — `planRuns` chama daqui em vez de repetir.
 *
 * POR QUE ESTE ARQUIVO EXISTE, e nao mais um contrato de fonte. Os contratos
 * que nasceram com o lote leem o TEXTO do `.tsx` com `assert.match(tela,
 * /const countdownSec = .../)`. Isso fotografa o nome da variavel: fica
 * vermelho numa renomeacao inocente e fica VERDE se alguem reintroduzir o
 * defeito escrevendo a mesma conta com outras letras. Ja aconteceu nesta
 * base — um contrato que prendia `route.distanceMeters` reprovava a
 * renomeacao e aprovava o defeito por outro caminho.
 *
 * Aqui as funcoes sao CHAMADAS. Cada caso abaixo e um estado que a doca
 * encontra de verdade, e cada asserção fica vermelha se a regra que ela
 * guarda for desfeita — conferido por mutacao, uma por uma.
 */

/** Entrega minima: so os campos que decidem corrida. */
function entrega(over = {}) {
  return {
    id: "d1",
    status: "DISPATCHED",
    courierId: "moto-1",
    courierName: "Ana",
    dispatchedAt: "2026-09-19T18:00:00.000Z",
    routeSeq: 1,
    returnedAt: null,
    ...over,
  };
}

/*
 * A ARMADILHA DO LOTE, e a razao de ela ser o primeiro caso.
 *
 * A maioria das entregas e solo. Encher a tela de moldura para elas seria
 * piorar o comum para melhorar o raro, entao a doca so empilha com
 * `stops.length >= 2` — e o que alimenta esse `if` e o `total` daqui. Se o
 * solo passar a contar 2, a corrida de uma parada ganha cabecalho e "1/2"
 * sozinha na tela, que e uma charada.
 */
test("entrega solo conta 1 — é o que mantém a linha idêntica ao que ela sempre foi", () => {
  const posts = indexRunStops([entrega()]);

  const post = posts.get("d1");
  assert.equal(post.total, 1);
  assert.equal(post.index, 1);
  // `lead` verdadeiro: quem esta sozinho carrega a propria moto.
  assert.equal(post.lead, true);
});

test("duas corridas do mesmo entregador são duas chaves — o `dispatchedAt` separa", () => {
  const manha = entrega({ id: "a", dispatchedAt: "2026-09-19T18:00:00.000Z" });
  const tarde = entrega({ id: "b", dispatchedAt: "2026-09-19T20:30:00.000Z" });

  assert.notEqual(runKeyOf(manha), runKeyOf(tarde));

  const posts = indexRunStops([manha, tarde]);
  // Mesma moto, idas diferentes: nenhuma das duas vira "1 de 2".
  assert.equal(posts.get("a").total, 1);
  assert.equal(posts.get("b").total, 1);
});

/*
 * DISPATCHED SEM `courierId` nao pode cair num balde comum. Duas entregas
 * sem entregador nao sao uma corrida — sao duas linhas soltas que por acaso
 * compartilham a ausencia.
 */
test("entrega na rua sem entregador é solo por id, nunca agrupada com outra órfã", () => {
  const orfa1 = entrega({ id: "x", courierId: null });
  const orfa2 = entrega({ id: "y", courierId: null });

  assert.equal(runKeyOf(orfa1), "solo:x");
  assert.notEqual(runKeyOf(orfa1), runKeyOf(orfa2));

  const posts = indexRunStops([orfa1, orfa2]);
  assert.equal(posts.get("x").total, 1);
  assert.equal(posts.get("y").total, 1);
});

test("entregador retirado sai da corrida e encolhe o total das que ficaram", () => {
  const corrida = [
    entrega({ id: "a", routeSeq: 1 }),
    entrega({ id: "b", routeSeq: 2 }),
    // Retirado: a linha volta para PENDING e deixa de estar na rua.
    entrega({ id: "c", routeSeq: 3, status: "PENDING", courierId: null }),
  ];

  const posts = indexRunStops(corrida);

  assert.equal(posts.has("c"), false);
  assert.equal(posts.get("a").total, 2);
  assert.equal(posts.get("b").index, 2);
});

test("parada cancelada no meio sai, e a numeração das que ficaram continua contígua", () => {
  const corrida = [
    entrega({ id: "a", routeSeq: 1 }),
    entrega({ id: "b", routeSeq: 2, status: "CANCELLED" }),
    entrega({ id: "c", routeSeq: 3 }),
  ];

  const posts = indexRunStops(corrida);

  assert.equal(posts.has("b"), false);
  // Sem buraco: "1 de 2" e "2 de 2", nunca "1 de 2" e "3 de 2".
  assert.deepEqual(
    [posts.get("a").index, posts.get("c").index],
    [1, 2],
  );
  assert.equal(posts.get("c").total, 2);
});

test("uma parada entregue e as outras na rua: a moto está na primeira não baixada", () => {
  const corrida = [
    entrega({ id: "a", routeSeq: 1, status: "DELIVERED" }),
    entrega({ id: "b", routeSeq: 2 }),
    entrega({ id: "c", routeSeq: 3 }),
  ];

  const posts = indexRunStops(corrida);

  assert.equal(posts.get("a").lead, false);
  assert.equal(posts.get("b").lead, true);
  assert.equal(posts.get("c").lead, false);
});

/*
 * CORRIDA TODA ENTREGUE E VOLTA NAO CONFIRMADA. A moto ainda esta na rua —
 * ela so nao tem mais casa para visitar. Quem carrega a moto e a ULTIMA,
 * que e quem volta; some-la da doca antes do retorno apagaria da tela a
 * unica entrega que ainda espera uma acao do operador.
 */
test("corrida toda entregue sem volta confirmada continua na rua, com a última carregando a moto", () => {
  const corrida = [
    entrega({ id: "a", routeSeq: 1, status: "DELIVERED" }),
    entrega({ id: "b", routeSeq: 2, status: "DELIVERED" }),
  ];

  const posts = indexRunStops(corrida);

  assert.equal(posts.get("a").total, 2);
  assert.equal(leadIndexOf([...groupRuns(corrida).values()][0]), 1);
  assert.equal(posts.get("b").lead, true);
});

test("volta confirmada tira a corrida da rua — a faixa de entregues é lista solta", () => {
  const voltou = entrega({
    status: "DELIVERED",
    returnedAt: "2026-09-19T19:00:00.000Z",
  });

  assert.equal(indexRunStops([voltou]).size, 0);
});

test("a ordem da rua é `routeSeq`; sem ela, quem saiu antes; empatado, o id", () => {
  const semSeq = (id, dispatchedAt) =>
    entrega({ id, routeSeq: null, dispatchedAt });

  assert.equal(compareRunStops(entrega({ routeSeq: 1 }), entrega({ routeSeq: 2 })) < 0, true);
  assert.equal(
    compareRunStops(
      semSeq("z", "2026-09-19T18:00:00.000Z"),
      semSeq("a", "2026-09-19T18:05:00.000Z"),
    ) < 0,
    true,
  );
  // Mesmo posto e mesma saida: o id desempata, para a ordem nao tremer.
  assert.equal(compareRunStops(entrega({ id: "a" }), entrega({ id: "b" })) < 0, true);
});

/*
 * O POSTO VEM DO INSTANTANEO INTEIRO, NUNCA DA FAIXA. Com o filtro de status
 * cortando parte da corrida, "2 de 3" continua sendo 3: o operador precisa
 * saber que existe uma parada que a tela dele nao esta mostrando. Contar a
 * pagina aqui seria o mesmo erro de contar a pagina no lugar do servidor.
 */
test("filtro que corta a corrida não encolhe o total — o posto é do instantâneo", () => {
  const instantaneo = [
    entrega({ id: "a", routeSeq: 1, status: "DELIVERED" }),
    entrega({ id: "b", routeSeq: 2 }),
    entrega({ id: "c", routeSeq: 3 }),
  ];

  const posts = indexRunStops(instantaneo);
  // A faixa "Em rota" desenha so b e c; o total dos dois continua 3.
  assert.equal(posts.get("b").total, 3);
  assert.equal(posts.get("c").total, 3);
  assert.equal(posts.get("c").index, 3);
});

test("a chave da corrida é `courierId@dispatchedAt`, a mesma que os mapas leem", () => {
  assert.equal(
    runKeyOf(entrega({ courierId: "moto-7", dispatchedAt: "2026-09-19T18:00:00.000Z" })),
    "moto-7@2026-09-19T18:00:00.000Z",
  );
});
