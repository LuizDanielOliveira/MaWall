import assert from "node:assert/strict";
import test from "node:test";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
  snapshotSummary,
} from "./testing/delivery-fixtures.mjs";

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
 * A DECISAO (registrada em `performance.md`, incremento 7): o instantaneo
 * continua inteiro neste incremento. Depois de V3-PER02 a batida de GPS nao
 * rele mais o instantaneo (ajusta o cache), entao a geometria so viaja na
 * releitura por evento de entrega e no poll de 30 s. Separar a geometria
 * (chave por hash + recurso imutavel no cache) e mudanca de contrato na API e
 * nos dois motores, com o chunk da Central a 3 KiB do teto — fica como proximo
 * passo, com estes numeros como gatilho.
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
