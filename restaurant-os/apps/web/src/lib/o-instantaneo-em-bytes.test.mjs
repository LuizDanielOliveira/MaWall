import assert from "node:assert/strict";
import test from "node:test";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
  snapshotSummary,
} from "./testing/delivery-fixtures.mjs";
import { toGeometryRefs } from "./testing/geometry-refs.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

const { mapSnapshotReader } = await import(
  "../components/delivery/snapshot-geometry.ts"
);

/*
 * V2-P23 — O INSTANTANEO EM BYTES, E A DECISAO SOBRE A GEOMETRIA (Entregas V3,
 * incremento 7).
 *
 * "Historico e geometria estavel nao sao repetidos desnecessariamente; bytes
 * medidos." O historico ja nao se repete (so entra com `includeReturned`, e a
 * retornada vem sem geometria — provado no servidor, RUN09). Faltava MEDIR a
 * geometria. Aqui, sobre as fixtures no formato exato de `GET
 * /delivery/map-snapshot` (coordenadas com 6 casas, como o roteirizador as
 * grava), em cada perfil: bytes crus, gzip (o `compression()` da API, nivel
 * padrao) e brotli qualidade 4 (o padrao do mesmo middleware), e quanto disso
 * e `routeGeometry` + `returnGeometry`.
 *
 * O que a medida mostra, e o teste fixa:
 *  - a geometria e ESTAVEL: duas releituras com 30 s de diferenca e nada
 *    mudado na rua trazem os MESMOS vertices, byte a byte — o que a releitura
 *    repete e isto;
 *  - a geometria e o GROSSO do instantaneo comprimido (mais de tres quartos
 *    em todo perfil com gente na rua; 81% a 91% neste SHA);
 *  - o historico nao entra sem pedir, e a retornada nunca traz geometria;
 *  - o custo por releitura fica dentro de um teto por perfil. O teto e a
 *    medida deste SHA com folga pequena: se o contrato engordar (o servidor
 *    deixar de afinar a perna, a precisao subir), o teste quebra e a decisao
 *    abaixo tem de ser refeita com numero novo.
 *
 * A DECISAO DO INCREMENTO 7 (em `performance.md`) foi manter o instantaneo
 * inteiro, com estes numeros como gatilho. O gatilho disparou (V2-P23
 * reprovado), e a geometria passou a viajar por referencia: a Central pede
 * `map-snapshot?geometry=ref`, cada perna gravada vem como a referencia do
 * seu conteudo, e as coordenadas vem uma vez de `GET /delivery/map-geometry`
 * (`components/delivery/snapshot-geometry.ts`). Os tres primeiros testes
 * abaixo continuam medindo o MODO INTEIRO — o que o cliente antigo (sem o
 * parametro) ainda recebe, igual a antes; o quarto mede o que a Central de
 * agora baixa na primeira leitura e em cada releitura, pelo leitor de
 * verdade, e fixa o teto que prova que a geometria nao volta.
 */
const NOW = "2026-09-26T23:00:00.000Z";
const LATER = "2026-09-26T23:00:30.000Z";
const KiB = 1024;
const gzip = (text) => gzipSync(Buffer.from(text)).length;
const brotli = (text) =>
  brotliCompressSync(Buffer.from(text), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
  }).length;

function withoutGeometry(snapshot) {
  return {
    ...snapshot,
    deliveries: snapshot.deliveries.map((delivery) => ({
      ...delivery,
      routeGeometry: null,
      returnGeometry: null,
    })),
  };
}

function measure(profile, includeReturned = false, now = NOW) {
  const snapshot = filterSnapshotForRequest(
    generateDeliverySnapshot(profile, 11, { now }),
    includeReturned,
  );
  const full = JSON.stringify(snapshot);
  const bare = JSON.stringify(withoutGeometry(snapshot));
  const bytes = { raw: full.length, gzip: gzip(full), br: brotli(full) };
  const without = { raw: bare.length, gzip: gzip(bare), br: brotli(bare) };
  return {
    snapshot,
    vertices: snapshotSummary(snapshot).vertices,
    deliveries: snapshot.deliveries.length,
    bytes,
    geometry: {
      raw: bytes.raw - without.raw,
      gzip: bytes.gzip - without.gzip,
      br: bytes.br - without.br,
    },
  };
}

// O teto por releitura (gzip e brotli), com folga sobre a medida deste SHA.
const CEILING = { pequeno: 20 * KiB, operacao: 116 * KiB, pico: 470 * KiB };

test("V2-P23: bytes do instantaneo por perfil — a geometria e o grosso e tem teto por releitura", () => {
  const rows = [];
  for (const profile of Object.keys(CEILING)) {
    const m = measure(profile);
    const share = {
      raw: m.geometry.raw / m.bytes.raw,
      gzip: m.geometry.gzip / m.bytes.gzip,
      br: m.geometry.br / m.bytes.br,
    };
    rows.push({
      profile,
      deliveries: m.deliveries,
      vertices: m.vertices,
      ...m.bytes,
      geometryRaw: m.geometry.raw,
      geometryGzip: m.geometry.gzip,
      geometryBr: m.geometry.br,
      shareGzip: Math.round(share.gzip * 1000) / 10,
      shareBr: Math.round(share.br * 1000) / 10,
      // O poll de 30 s com o realtime ligado, sem evento nenhum: 120 por hora.
      pollPerHourGzipKiB: Math.round((120 * m.bytes.gzip) / KiB),
    });
    assert.ok(m.vertices > 0, `${profile}: sem geometria para medir`);
    assert.ok(share.gzip > 0.75 && share.br > 0.75,`${profile}: a geometria deixou de ser o grosso (${JSON.stringify(share)})`);
    assert.ok(m.bytes.gzip <= CEILING[profile], `${profile}: gzip ${m.bytes.gzip} B passou do teto ${CEILING[profile]} B`);
    assert.ok(m.bytes.br <= CEILING[profile], `${profile}: brotli ${m.bytes.br} B passou do teto ${CEILING[profile]} B`);
  }
  console.log(`[V2-P23] ${JSON.stringify(rows)}`);
});

test("V2-P23: a geometria e estavel — duas releituras 30 s depois trazem os mesmos vertices, byte a byte", () => {
  for (const profile of ["operacao", "pico"]) {
    const before = measure(profile, false, NOW);
    const after = measure(profile, false, LATER);
    const legs = (snapshot) =>
      snapshot.deliveries
        .filter((delivery) => delivery.routeGeometry || delivery.returnGeometry)
        .map((delivery) => [delivery.id, JSON.stringify(delivery.routeGeometry), JSON.stringify(delivery.returnGeometry)]);
    const a = legs(before.snapshot);
    const b = legs(after.snapshot);
    assert.ok(a.length > 0);
    // O que a segunda releitura repete: toda perna, igual.
    assert.deepEqual(b, a, `${profile}: a geometria mudou sem nada mudar na rua`);
    assert.equal(after.geometry.raw, before.geometry.raw);
  }
});

test("V2-P23: o historico nao entra sem pedir, e a retornada nunca traz geometria", () => {
  const lean = measure("historico", false);
  const full = measure("historico", true);
  const returned = full.snapshot.deliveries.filter(
    (delivery) => delivery.status === "DELIVERED" && delivery.returnedAt,
  );
  assert.ok(returned.length >= 10_000, "o perfil historico nao tem retornadas");
  assert.equal(
    lean.snapshot.deliveries.some((delivery) => delivery.returnedAt),
    false,
    "retornada no instantaneo sem includeReturned",
  );
  assert.equal(
    returned.filter((delivery) => delivery.routeGeometry || delivery.returnGeometry).length,
    0,
    "retornada com geometria",
  );
  // As dez mil retornadas nao acrescentam um vertice: a geometria e a mesma.
  assert.equal(full.vertices, lean.vertices);
  console.log(
    `[V2-P23] historico: sem includeReturned ${lean.deliveries} entregas, ${lean.bytes.gzip} B gzip; com includeReturned ${full.deliveries} entregas, ${full.bytes.gzip} B gzip`,
  );
});

/*
 * O teto da RELEITURA por referencia (gzip e brotli q4), com folga pequena
 * sobre a medida deste SHA: pequeno 3.468 B, operacao 12.595 B, pico 43.875 B
 * (gzip). Com a geometria de volta ele estoura por uma ordem de grandeza
 * (13,4 KiB, 91,7 KiB e 387 KiB so de pernas).
 */
const REREAD_CEILING = { pequeno: 4 * KiB, operacao: 14 * KiB, pico: 48 * KiB };

test("V2-P23: por referencia — a primeira leitura traz a geometria uma vez; a releitura, com a geometria em cache, nao a traz", async () => {
  const rows = [];
  for (const profile of Object.keys(REREAD_CEILING)) {
    // O servidor por referencia, com cada corpo gravado como sai no fio.
    let whole = measure(profile, false, NOW).snapshot;
    const bodies = [];
    const wire = (value) => {
      const text = JSON.stringify(value);
      bodies.push(text);
      return JSON.parse(text);
    };
    const read = async (mode) =>
      wire(mode === "ref" ? toGeometryRefs(whole).snapshot : whole);
    const lines = async (refs) => {
      const known = toGeometryRefs(whole).lines;
      return wire(Object.fromEntries(refs.map((ref) => [ref, known[ref]])));
    };
    const size = (list) => ({
      responses: list.length,
      raw: list.reduce((sum, text) => sum + text.length, 0),
      gzip: list.reduce((sum, text) => sum + gzip(text), 0),
      br: list.reduce((sum, text) => sum + brotli(text), 0),
    });
    const readMapSnapshot = mapSnapshotReader();

    // Primeira leitura: o instantaneo por referencia e as pernas, em lotes.
    const first = await readMapSnapshot(read, lines);
    assert.equal(JSON.stringify(first), JSON.stringify(whole));
    const firstBytes = size(bodies.splice(0));

    // 30 s depois, a mesma rua: so o instantaneo por referencia.
    whole = measure(profile, false, LATER).snapshot;
    const again = await readMapSnapshot(read, lines);
    assert.equal(JSON.stringify(again), JSON.stringify(whole));
    const rereadBodies = bodies.splice(0);
    const reread = size(rereadBodies);

    const legacy = measure(profile, false, LATER);
    const bare = {
      gzip: legacy.bytes.gzip - legacy.geometry.gzip,
      br: legacy.bytes.br - legacy.geometry.br,
    };
    rows.push({
      profile,
      deliveries: legacy.deliveries,
      refs: Object.keys(toGeometryRefs(whole).lines).length,
      inteiroGzip: legacy.bytes.gzip,
      inteiroBr: legacy.bytes.br,
      primeiraRespostas: firstBytes.responses,
      primeiraGzip: firstBytes.gzip,
      primeiraBr: firstBytes.br,
      releituraGzip: reread.gzip,
      releituraBr: reread.br,
      economiaGzip: `${Math.round((1 - reread.gzip / legacy.bytes.gzip) * 1000) / 10}%`,
      // O poll de 30 s com o realtime ligado, sem evento nenhum: 120 por hora.
      pollPorHoraKiB: {
        inteiro: Math.round((120 * legacy.bytes.gzip) / KiB),
        referencia: Math.round((120 * reread.gzip) / KiB),
      },
    });

    // A releitura e UMA resposta, sem um vertice de perna gravada.
    assert.equal(reread.responses, 1);
    const text = rereadBodies[0];
    for (const line of Object.values(toGeometryRefs(whole).lines))
      assert.ok(
        !text.includes(JSON.stringify(line.slice(1, 3)).slice(1, -1)),
        `${profile}: vertice de perna na releitura`,
      );
    // O teto: e ele que prova que a geometria nao volta.
    assert.ok(reread.gzip <= REREAD_CEILING[profile], `${profile}: releitura gzip ${reread.gzip} B passou do teto ${REREAD_CEILING[profile]} B`);
    assert.ok(reread.br <= REREAD_CEILING[profile], `${profile}: releitura brotli ${reread.br} B passou do teto ${REREAD_CEILING[profile]} B`);
    // E a releitura e o instantaneo SEM a geometria mais as referencias (16
    // hex por perna, ~8 B comprimidos): no maximo 12% acima dele.
    assert.ok(reread.gzip <= bare.gzip * 1.12, `${profile}: releitura gzip ${reread.gzip} B longe do instantaneo sem geometria (${bare.gzip} B)`);
    assert.ok(reread.br <= bare.br * 1.12, `${profile}: releitura brotli ${reread.br} B longe do instantaneo sem geometria (${bare.br} B)`);
    // A primeira leitura nao custa mais que o instantaneo inteiro de antes.
    assert.ok(firstBytes.gzip <= legacy.bytes.gzip * 1.02, `${profile}: primeira leitura gzip ${firstBytes.gzip} B > inteiro ${legacy.bytes.gzip} B`);
    assert.ok(firstBytes.br <= legacy.bytes.br * 1.02, `${profile}: primeira leitura brotli ${firstBytes.br} B > inteiro ${legacy.bytes.br} B`);
  }
  console.log(`[V2-P23] por referencia: ${JSON.stringify(rows)}`);
});
