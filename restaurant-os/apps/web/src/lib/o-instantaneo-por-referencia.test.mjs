import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import {
  geometryRef,
  geometryServer,
  toGeometryRefs,
} from "./testing/geometry-refs.mjs";

registerTsxHooks();

const { mapSnapshotReader } =
  await import("../components/delivery/snapshot-geometry.ts");
const { replaceEqualDeep } = await import("@tanstack/react-query");

/*
 * V2-P23 — A CENTRAL LE O INSTANTANEO POR REFERENCIA E HIDRATA ANTES DA TELA
 * (Entregas V3).
 *
 * `snapshot-geometry.ts` pede `map-snapshot?geometry=ref`, busca so as
 * referencias que ainda nao tem (`map-geometry`, ate 100 por leitura) e poe as
 * coordenadas de volta no proprio campo. O que estes testes prendem:
 *  - o que sai daqui e o instantaneo inteiro, campo a campo e byte a byte
 *    (os motores, a doca e o ajuste do GPS recebem a forma de sempre);
 *  - a releitura sem perna nova nao pede geometria, e cada perna e o MESMO
 *    array da leitura anterior (o structural sharing nao percorre vertice);
 *  - so a perna nova e pedida; o cache e o ultimo conjunto de pernas;
 *  - API antiga, referencia que sumiu e falha da leitura da geometria caem
 *    no instantaneo inteiro — nunca numa perna faltando no mapa.
 */

const NOW = "2026-09-26T23:00:00.000Z";
const LATER = "2026-09-26T23:00:30.000Z";

function inteiro(profile, now = NOW) {
  return filterSnapshotForRequest(
    generateDeliverySnapshot(profile, 11, { now }),
    false,
  );
}

/** A API do modo por referencia: o instantaneo da vez e as pernas da filial. */
function api(initial) {
  const state = { whole: initial, reads: [] };
  const view = () => toGeometryRefs(state.whole);
  const calls = [];
  const lines = async (refs) => {
    // A filial acha as pernas do instantaneo da HORA da leitura.
    calls.push([...refs]);
    if (refs.length > 100) throw new Error("mais de 100 referencias");
    const { lines: current } = view();
    return JSON.parse(
      JSON.stringify(
        Object.fromEntries(
          refs
            .filter((ref) => ref in current)
            .map((ref) => [ref, current[ref]]),
        ),
      ),
    );
  };
  const read = async (mode) => {
    state.reads.push(mode ?? "inteiro");
    const body = mode === "ref" ? view().snapshot : state.whole;
    return JSON.parse(JSON.stringify(body));
  };
  return { state, read, lines, calls };
}

const legs = (snapshot) =>
  snapshot.deliveries.flatMap((delivery) =>
    [delivery.routeGeometry, delivery.returnGeometry].filter(
      (line) => line && line.length > 2,
    ),
  );

test("V2-P23: a referencia e a do servidor (o mesmo valor fixado na API)", () => {
  assert.equal(
    geometryRef([
      [-46.63, -23.55],
      [-46.631, -23.551],
      [-46.632, -23.552],
    ]),
    "0b81bed088c45658",
  );
});

test("V2-P23: por referencia e hidratado, o instantaneo e o inteiro byte a byte — e a releitura nao pede geometria", async () => {
  const whole = inteiro("operacao");
  const server = api(whole);
  const readMapSnapshot = mapSnapshotReader();

  const first = await readMapSnapshot(server.read, server.lines);
  assert.equal(JSON.stringify(first), JSON.stringify(whole));
  assert.deepEqual(server.state.reads, ["ref"]);
  const refs = Object.keys(toGeometryRefs(whole).lines);
  assert.ok(refs.length > 50, `poucas pernas no perfil: ${refs.length}`);
  assert.deepEqual(server.calls.flat().sort(), [...refs].sort());

  // 30 s depois, a mesma rua: uma leitura, nenhuma geometria.
  server.state.whole = inteiro("operacao", LATER);
  const second = await readMapSnapshot(server.read, server.lines);
  assert.equal(JSON.stringify(second), JSON.stringify(server.state.whole));
  assert.deepEqual(server.state.reads, ["ref", "ref"]);
  assert.equal(server.calls.length, 1, "a releitura pediu geometria");

  // A MESMA perna e o MESMO array: o structural sharing do TanStack devolve
  // a referencia antiga sem percorrer os vertices.
  const a = legs(first);
  const b = legs(second);
  assert.equal(b.length, a.length);
  assert.ok(b.every((line, i) => line === a[i]));
  const shared = replaceEqualDeep(first, second);
  assert.ok(legs(shared).every((line, i) => line === a[i]));
});

test("V2-P23: so a perna nova e pedida, e o cache e o ultimo conjunto de pernas", async () => {
  const whole = inteiro("pequeno");
  const server = api(whole);
  const readMapSnapshot = mapSnapshotReader();
  await readMapSnapshot(server.read, server.lines);
  const before = toGeometryRefs(whole).lines;

  // Uma parada replanejada: perna nova, as outras iguais.
  const moved = structuredClone(whole);
  const target = moved.deliveries.find(
    (delivery) => delivery.routeGeometry?.length > 2,
  );
  target.routeGeometry = target.routeGeometry.map(([lng, lat]) => [
    Math.round((lng + 0.0005) * 1e6) / 1e6,
    lat,
  ]);
  server.state.whole = moved;
  server.calls.length = 0;
  const after = await readMapSnapshot(server.read, server.lines);
  assert.deepEqual(server.calls, [[geometryRef(target.routeGeometry)]]);
  assert.equal(JSON.stringify(after), JSON.stringify(moved));

  // A perna antiga saiu do cache junto com o instantaneo: se ela voltar, e
  // pedida de novo (o cache nao guarda o que a rua nao tem mais).
  server.state.whole = whole;
  server.calls.length = 0;
  await readMapSnapshot(server.read, server.lines);
  const oldRef = Object.keys(before).find(
    (ref) => !(ref in toGeometryRefs(moved).lines),
  );
  assert.deepEqual(server.calls, [[oldRef]]);
});

test("V2-P23: no pico a primeira leitura pede a geometria em lotes de ate 100, em paralelo", async () => {
  const whole = inteiro("pico");
  const server = api(whole);
  const readMapSnapshot = mapSnapshotReader();
  let inFlight = 0;
  let most = 0;
  const lines = async (refs) => {
    most = Math.max(most, ++inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
    return server.lines(refs);
  };
  const first = await readMapSnapshot(server.read, lines);
  const refs = Object.keys(toGeometryRefs(whole).lines);
  assert.ok(refs.length > 200);
  assert.equal(most, server.calls.length, "os lotes foram um depois do outro");
  assert.equal(server.calls.length, Math.ceil(refs.length / 100));
  assert.ok(server.calls.every((batch) => batch.length <= 100));
  assert.equal(new Set(server.calls.flat()).size, refs.length);
  assert.equal(JSON.stringify(first), JSON.stringify(whole));
});

test("V2-P23: API antiga (o parametro e 400) — o instantaneo inteiro, e a aba nao pergunta de novo", async () => {
  const whole = inteiro("pequeno");
  const reads = [];
  const read = async (mode) => {
    reads.push(mode ?? "inteiro");
    if (mode === "ref")
      throw Object.assign(new Error("property geometry should not exist"), {
        status: 400,
      });
    return structuredClone(whole);
  };
  const lines = async () => assert.fail("a API antiga nao tem map-geometry");
  const readMapSnapshot = mapSnapshotReader();
  assert.deepEqual(await readMapSnapshot(read, lines), whole);
  assert.deepEqual(await readMapSnapshot(read, lines), whole);
  assert.deepEqual(reads, ["ref", "inteiro", "inteiro"]);
});

test("V2-P23: resposta sem referencia (quem ignora o parametro, ou ninguem na rua) passa como chegou", async () => {
  const whole = inteiro("operacao");
  const lines = async () => assert.fail("nada a pedir");
  const readMapSnapshot = mapSnapshotReader();
  const arrived = structuredClone(whole);
  const out = await readMapSnapshot(async () => arrived, lines);
  assert.equal(out, arrived);
  assert.deepEqual(out, whole);
});

test("V2-P23: a referencia que a leitura da geometria nao acha cai no instantaneo inteiro", async () => {
  const whole = inteiro("pequeno");
  const { snapshot } = toGeometryRefs(whole);
  const reads = [];
  const read = async (mode) => {
    reads.push(mode ?? "inteiro");
    return structuredClone(mode === "ref" ? snapshot : whole);
  };
  // A perna mudou entre o instantaneo e esta leitura: a filial nao a acha.
  const lines = async () => ({});
  const readMapSnapshot = mapSnapshotReader();
  const out = await readMapSnapshot(read, lines);
  assert.deepEqual(reads, ["ref", "inteiro"]);
  assert.equal(JSON.stringify(out), JSON.stringify(whole));
  assert.ok(!JSON.stringify(out).includes("GeometryRef"));
});

test("V2-P23: a leitura da geometria que falha cai no instantaneo inteiro; o erro do instantaneo sobe", async () => {
  const whole = inteiro("pequeno");
  const { snapshot } = toGeometryRefs(whole);
  const reads = [];
  const read = async (mode) => {
    reads.push(mode ?? "inteiro");
    return structuredClone(mode === "ref" ? snapshot : whole);
  };
  const readMapSnapshot = mapSnapshotReader();
  const out = await readMapSnapshot(read, async () => {
    throw Object.assign(new Error("fora"), { status: 503 });
  });
  assert.deepEqual(reads, ["ref", "inteiro"]);
  assert.deepEqual(out, whole);

  // Erro no proprio instantaneo (nao 400): sobe para o TanStack, e o modo
  // por referencia continua valendo na proxima leitura.
  const unavailable = Object.assign(new Error("fora"), { status: 503 });
  await assert.rejects(
    readMapSnapshot(async () => {
      throw unavailable;
    }, assert.fail),
    (error) => error === unavailable,
  );
  reads.length = 0;
  await readMapSnapshot(read, geometryServer(toGeometryRefs(whole).lines).read);
  assert.deepEqual(reads, ["ref"]);
});

// A revisao operacional e reconciliada na Central. Aqui a propriedade e do
// cache: uma leitura velha nunca retira as pernas da leitura nova, nem uma
// sessao encerrada pode publicar coordenadas que chegaram depois do logout.
const geometrySnapshot = (...refs) => ({
  deliveries: refs.map((ref) => ({
    id: ref,
    routeGeometry: null,
    returnGeometry: null,
    routeGeometryRef: ref,
  })),
});
const lineA = [
  [1, 1],
  [2, 2],
  [3, 3],
];
const lineB = [
  [4, 4],
  [5, 5],
  [6, 6],
];
const lineC = [
  [7, 7],
  [8, 8],
  [9, 9],
];
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("V4: hidratacao atrasada preserva suas pernas e nao expulsa a geometria mais nova", async () => {
  const reader = mapSnapshotReader();
  const first = await reader(
    async () => geometrySnapshot("a"),
    async () => ({ a: lineA }),
  );
  const entered = deferred();
  const release = deferred();
  const old = reader(
    async (mode) => {
      assert.equal(
        mode,
        "ref",
        "eviccao concorrente nao exige instantaneo inteiro",
      );
      return geometrySnapshot("a", "b");
    },
    async (refs) => {
      assert.deepEqual(refs, ["b"]);
      entered.resolve();
      await release.promise;
      return { b: lineB };
    },
  );
  await entered.promise;
  const newer = await reader(
    async () => geometrySnapshot("c"),
    async () => ({ c: lineC }),
  );
  release.resolve();
  const previous = await old;
  assert.equal(
    previous.deliveries[0].routeGeometry,
    first.deliveries[0].routeGeometry,
  );
  assert.equal(previous.deliveries[1].routeGeometry, lineB);
  const latest = await reader(
    async () => geometrySnapshot("c"),
    async () => assert.fail("a resposta antiga expulsou c"),
  );
  assert.equal(
    latest.deliveries[0].routeGeometry,
    newer.deliveries[0].routeGeometry,
  );
});

test("V4: encerrar sessao limpa o cache e recusa hidratacao que chega atrasada", async () => {
  const reader = mapSnapshotReader();
  await reader(
    async () => geometrySnapshot("a"),
    async () => ({ a: lineA }),
  );
  const entered = deferred();
  const release = deferred();
  const pending = reader(
    async () => geometrySnapshot("a", "b"),
    async () => {
      entered.resolve();
      await release.promise;
      return { b: lineB };
    },
  );
  await entered.promise;
  const rejected = assert.rejects(pending, { name: "AbortError" });
  reader.clear();
  release.resolve();
  await rejected;
  const requests = [];
  await reader(
    async () => geometrySnapshot("a"),
    async (refs) => {
      requests.push(...refs);
      return { a: lineA };
    },
  );
  assert.deepEqual(
    requests,
    ["a"],
    "a credencial nova precisa hidratar seu proprio cache",
  );
});

test("V4: aborto durante geometria nao inicia leitura integral nem publica cache", async () => {
  const reader = mapSnapshotReader();
  const controller = new AbortController();
  let reads = 0;
  await assert.rejects(
    reader(
      async () => {
        reads += 1;
        return geometrySnapshot("a");
      },
      async () => {
        controller.abort();
        throw new DOMException("aborted", "AbortError");
      },
      controller.signal,
    ),
    { name: "AbortError" },
  );
  assert.equal(reads, 1);
  let fetches = 0;
  await reader(
    async () => geometrySnapshot("a"),
    async () => {
      fetches += 1;
      return { a: lineA };
    },
  );
  assert.equal(fetches, 1);
});

test("V4: sessao nova testa capacidade de referencia novamente apos API antiga", async () => {
  const reader = mapSnapshotReader();
  await reader(async (mode) => {
    if (mode === "ref")
      throw Object.assign(new Error("old API"), { status: 400 });
    return { deliveries: [] };
  }, assert.fail);
  reader.clear();
  const modes = [];
  await reader(
    async (mode) => {
      modes.push(mode);
      return geometrySnapshot("a");
    },
    async () => ({ a: lineA }),
  );
  assert.deepEqual(modes, ["ref"]);
});
