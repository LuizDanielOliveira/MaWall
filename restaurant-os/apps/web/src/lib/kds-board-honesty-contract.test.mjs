import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import {
  EMPTY_KDS_SNAPSHOT,
  resolvePinnedStation,
} from "../kds/kds-station-pin.ts";
import ptBRCore from "../i18n/locales/pt-BR.ts";
import enUSCore from "../i18n/locales/en-US.ts";
import ptBRKds from "../i18n/locales/parts/pt-BR.kds.ts";
import enUSKds from "../i18n/locales/parts/en-US.kds.ts";

const ptBR = { ...ptBRCore, kds: { ...ptBRCore.kds, ...ptBRKds.kds } };
const enUS = { ...enUSCore, kds: { ...enUSCore.kds, ...enUSKds.kds } };

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * Tres modos de falha do KDS levantados na auditoria de tenant novo:
 *
 *  1. mensagem de bloqueio com chave i18n inexistente e defaultValue com os
 *     acentos corrompidos (o cozinheiro lia "produ" + lixo + "o");
 *  2. monitor pinado (?station=) numa praca que nao existe: fila vazia, som
 *     calado e "Limpar filtros" que nao limpa — beco sem saida sem aviso;
 *  3. sessao sem filial ativa (branchId null) derrubando o board inteiro,
 *     porque getActiveFormatting() lancava no corpo do render.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const board = read("../kds/KdsBoard.tsx");

const catalogs = [
  ["pt-BR", ptBR],
  ["en-US", enUS],
];

const lookup = (catalog, path) =>
  path.split(".").reduce((node, part) => node?.[part], catalog);

/** i18next resolve plural pelo sufixo: `pending` mora como pending_one/_other. */
const hasPhrase = (catalog, path) =>
  typeof lookup(catalog, path) === "string" ||
  typeof lookup(catalog, `${path}_one`) === "string";

/** Codigo sem comentario: mencionar uma funcao em prosa nao e chama-la. */
const withoutComments = (source) =>
  source.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/\/\/[^\n]*/g, "");

/**
 * Assinatura de UTF-8 lido como latin-1: o primeiro byte ("Ã"/"Â")
 * seguido de um byte de continuacao (U+0080..U+00BF). Foi assim que a cedilha
 * e o til viraram lixo na tela. Texto portugues legitimo nunca encosta os
 * dois — em "CAMARA"/"IRMAO" acentuados vem letra ASCII depois.
 */
const MOJIBAKE = /[\u00C3\u00C2][\u0080-\u00BF]/;

test("every KDS message key the board renders exists in BOTH catalogs", () => {
  const used = [...board.matchAll(/\bt\(\s*"(kds\.[a-zA-Z0-9._]+)"/g)].map(
    (match) => match[1],
  );
  assert.ok(used.length > 0, "the board must translate its own messages");

  for (const [name, catalog] of catalogs) {
    for (const key of new Set(used)) {
      assert.ok(
        hasPhrase(catalog, key),
        `${name} is missing "${key}" — i18next would print the raw key`,
      );
    }
  }
});

test("authority-blocked commands stop using a key that exists in no catalog", () => {
  // A chave generica `remoteData.authorityRequired` nunca foi para catalogo
  // nenhum: quem a usava so exibia o defaultValue do proprio componente. O KDS
  // agora fala pelas proprias chaves, e o catalogo e a unica fonte da frase.
  assert.doesNotMatch(board, /remoteData\.authorityRequired/);
  assert.doesNotMatch(board, /defaultValue/);
  for (const [name, catalog] of catalogs) {
    assert.equal(lookup(catalog, "remoteData.authorityRequired"), undefined);
    assert.equal(
      typeof lookup(catalog, "kds.board.authorityQueue"),
      "string",
      name,
    );
    assert.equal(
      typeof lookup(catalog, "kds.board.authorityChannel"),
      "string",
      name,
    );
  }
  // Bloqueio de comanda e bloqueio de aviso ao canal continuam DISTINTOS: a
  // chave unica com defaultValue diferente por chamada apagava essa diferenca.
  assert.notEqual(
    ptBR.kds.board.authorityQueue,
    ptBR.kds.board.authorityChannel,
  );
  assert.notEqual(
    enUS.kds.board.authorityQueue,
    enUS.kds.board.authorityChannel,
  );
});

test("no mojibake survives in the KDS board or in the KDS catalog entries", () => {
  // Guarda de regressao da propria guarda: a assinatura precisa reconhecer o
  // literal exato que estava no fonte antes da correcao.
  assert.match("produ\u00C3\u00A7\u00C3\u00A3o", MOJIBAKE);
  assert.doesNotMatch("produ\u00E7\u00E3o", MOJIBAKE);

  assert.doesNotMatch(board, MOJIBAKE);
  for (const [name, catalog] of catalogs) {
    assert.doesNotMatch(
      JSON.stringify(catalog.kds),
      MOJIBAKE,
      `${name} kds catalog carries mojibake`,
    );
  }
  // A frase restaurada tem a cedilha e o til de verdade.
  assert.match(ptBR.kds.board.authorityQueue, /produ\u00E7\u00E3o/);
});

test("a pinned station that no ticket uses is reported, never silently empty", () => {
  const stations = [
    { id: "st-grill", name: "Grelha" },
    { id: "st-fry", name: "Fritadeira" },
  ];

  // Casa por id e por nome (case-insensitive), como a URL promete.
  assert.deepEqual(resolvePinnedStation("st-grill", stations), {
    stationId: "st-grill",
    known: true,
  });
  assert.deepEqual(resolvePinnedStation("  GRELHA ", stations), {
    stationId: "st-grill",
    known: true,
  });

  // Praca renomeada/recriada: o filtro CONTINUA travado (o monitor da grelha
  // nao pode passar a mostrar comida da fritadeira), mas `known: false` obriga
  // a tela a avisar em vez de exibir "sem resultados".
  assert.deepEqual(resolvePinnedStation("grelha-antiga", stations), {
    stationId: "grelha-antiga",
    known: false,
  });

  // Sem pin nao ha praca em vigor — e nao ha aviso a dar.
  assert.deepEqual(resolvePinnedStation(null, stations), {
    stationId: null,
    known: false,
  });
  assert.deepEqual(resolvePinnedStation("", stations), {
    stationId: null,
    known: false,
  });

  // Fila vazia nao tem praca alguma: resolver contra lista vazia devolve
  // `known: false`, e por isso o aviso da tela exige ticket ativo.
  assert.equal(resolvePinnedStation("st-grill", []).known, false);
});

test("the board only warns about the pinned station when tickets are running", () => {
  assert.match(
    board,
    /const pinnedStationUnknown =\s*\n?\s*pinnedStationLocked && !pinResolution\.known && snapshot\.tickets\.length > 0;/,
  );
  // A saida existe e devolve a fila inteira ao operador.
  assert.match(board, /t\("kds\.board\.pinnedStationMissing"/);
  assert.match(board, /onClick=\{releasePinnedStation\}/);
  assert.match(
    board,
    /const releasePinnedStation = useCallback\(\(\) => \{\s*setPinReleased\(true\);\s*setStationId\("ALL"\);/,
  );
  // "Limpar filtros" nao mente mais: com a praca travada, ele diz que a praca
  // fica de fora em vez de fingir que limpou.
  assert.match(board, /if \(!pinnedStationLocked\) setStationId\("ALL"\);/);
  assert.match(board, /t\("kds\.board\.pinnedStationLocked"\)/);
  assert.doesNotMatch(board, /if \(!pinnedStation\) setStationId\("ALL"\)/);
});

test("a session without an active branch gets an honest board, not a crash", () => {
  // getActiveFormatting() lanca FormattingNotConfiguredError quando a filial
  // nao configurou regionalizacao. No corpo do componente isso derrubava a
  // superficie inteira; o locale agora vem do contexto e pode ser null.
  const componentBody = board.slice(
    board.indexOf("export function KdsBoard("),
    board.indexOf("// ---- Colunas"),
  );
  assert.doesNotMatch(withoutComments(componentBody), /getActiveFormatting\(/);
  assert.match(
    componentBody,
    /const \{ settings, regionalization \} = useBranchSettingsContext\(\);/,
  );
  assert.match(
    componentBody,
    /const locale = regionalization\?\.locale \?\? null;/,
  );
  assert.match(componentBody, /locale === null\s*\n?\s*\? EMPTY_KDS_SNAPSHOT/);

  // O early-return honesto vem ANTES do de permissao e antes de qualquer
  // subcomponente que leia formatters sem fallback (KdsColumns, KdsTicketCard,
  // KdsHistory) — e a razao de eles poderem seguir sem guarda propria.
  const noBranchAt = componentBody.indexOf("if (!regionalization) {");
  const forbiddenAt = componentBody.indexOf("if (!permissions.canView) {");
  assert.ok(noBranchAt > 0, "board must guard the branch-less session");
  assert.ok(forbiddenAt > 0);
  assert.ok(noBranchAt < forbiddenAt);
  assert.match(componentBody, /data-kds-empty="no-branch"/);

  for (const [name, catalog] of catalogs) {
    assert.equal(
      typeof lookup(catalog, "kds.empty.noBranchTitle"),
      "string",
      name,
    );
    assert.equal(
      typeof lookup(catalog, "kds.empty.noBranchBody"),
      "string",
      name,
    );
  }
});

test("the branch-less snapshot is empty without inventing a locale", () => {
  // buildSnapshot exige um locale (ordena as pracas com localeCompare). Sem
  // filial ativa nao existe locale nenhum, entao o board devolve ESTE valor em
  // vez de chutar um idioma — e a fila some junto com o aviso, nunca sozinha.
  assert.deepEqual(EMPTY_KDS_SNAPSHOT.tickets, []);
  assert.deepEqual(EMPTY_KDS_SNAPSHOT.stations, []);
  assert.deepEqual(EMPTY_KDS_SNAPSHOT.passOrders, []);
  assert.deepEqual(EMPTY_KDS_SNAPSHOT.counts, {
    open: 0,
    preparing: 0,
    ready: 0,
    late: 0,
    nearLate: 0,
    activeItems: 0,
    averageMinutes: 0,
  });
  assert.deepEqual(EMPTY_KDS_SNAPSHOT.pressure, {
    level: "low",
    score: 0,
    detailParts: [],
    stations: [],
  });
  assert.deepEqual(Object.keys(EMPTY_KDS_SNAPSHOT).sort(), [
    "counts",
    "passOrders",
    "pressure",
    "stations",
    "tickets",
  ]);
});
