import assert from "node:assert/strict";
import test from "node:test";
import {
  json,
  loadCentralWithEngines,
  text,
} from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V3-PER03 — MIL PARADAS: CONTADORES COMPLETOS E BUSCA CORRETA
 * (Entregas V3, incremento 7).
 *
 * O custo visual com mil paradas ja foi medido no navegador (performance.md,
 * "Medicao final de tempo": nos, marcadores limitados no mapa e o desvio de
 * quadro documentado). Faltava a outra metade do criterio: com mil paradas a
 * DOCA ainda diz a verdade. Aqui, na Central de verdade com o motor Mapbox de
 * verdade (SDK dublado), sobre o perfil `estresse` (1000 paradas, 200
 * entregadores):
 *
 *  (a) o numero de cada aba (Saidas, Na rua, Recolher) e a unidade do nome
 *      acessivel batem com o instantaneo;
 *  (b) cada aba permite percorrer TODOS os itens que conta, mantendo no
 *      maximo 25 cartoes visiveis (pool de busca limitado a 50); o limite da pagina nunca trunca o dominio;
 *  (c) a busca pelo codigo de um pedido acha exatamente ele entre os mil, em
 *      cada etapa, e a busca por digitos de telefone filtra na memoria sem
 *      chamar a busca de endereco (`POST /delivery/address/search`).
 *
 * A CONTA ESPERADA E INDEPENDENTE DA TELA. Nada aqui importa
 * `projectDockRuns`, `viewOf`, `countRuns`, `dockRunMatches` nem
 * `matchesDeliverySearch`: se a projecao da tela errar, a conta que a
 * confere nao pode errar junto. A corrida e reconstruida pelos campos das
 * paradas (a saida de um entregador: `courierId@dispatchedAt`), e a etapa sai
 * da regra de negocio escrita sobre o que a parada diz:
 *  - "Recolher": o motoboy disse que voltou (`courierReportedReturnAt`), OU o
 *    servidor disse que o retorno atrasou (`returnLate`), OU nada mais depende
 *    da rua — toda parada entregue e nenhum codigo de porta por conferir;
 *  - "Na rua": o resto do que esta na rua (DISPATCHED, ou DELIVERED sem
 *    `returnedAt`).
 * A conta so confia no agrupamento do servidor (`runs[].stopIds`) depois de
 * conferir que ele e o mesmo agrupamento que os campos das paradas dao.
 */
const { openSession } = await loadCentralWithEngines();

const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
  // Com `delivery.create` a Ilha PODE chamar a busca de endereco (paga): so
  // assim "a busca por telefone nao a chamou" prova alguma coisa.
  "delivery.create",
];
const SEED = 7;

const fold = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
const digits = (value) => String(value ?? "").replace(/\D+/g, "");

/** A conta esperada, so com os campos do instantaneo. */
function expectedFromSnapshot(snapshot) {
  const deliveries = snapshot.deliveries;
  const departures = deliveries
    .filter((d) => d.status === "PENDING" || d.status === "ASSIGNED")
    .map((d) => d.id);
  const onStreet = deliveries.filter(
    (d) =>
      d.courierId &&
      (d.status === "DISPATCHED" ||
        (d.status === "DELIVERED" && !d.returnedAt)),
  );
  // A corrida pelos campos da parada: a mesma saida do mesmo entregador.
  const groups = new Map();
  for (const stop of onStreet) {
    const key = `${stop.courierId}@${stop.dispatchedAt}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(stop);
  }
  // O agrupamento do servidor e o mesmo (senao a conta abaixo compararia
  // corridas diferentes das que a tela recebe).
  const byId = new Map(deliveries.map((d) => [d.id, d]));
  const sortedIds = (ids) => [...ids].sort().join(",");
  const ourGroups = new Set(
    [...groups.values()].map((g) => sortedIds(g.map((s) => s.id))),
  );
  const serverGroups = new Set(
    snapshot.runs.map((run) => sortedIds(run.stopIds)),
  );
  assert.deepEqual(
    serverGroups,
    ourGroups,
    "a fixture agrupa corridas diferente dos campos das paradas",
  );
  const runIdOf = new Map();
  for (const run of snapshot.runs) runIdOf.set(sortedIds(run.stopIds), run.id);

  const views = { onRoad: [], collect: [] };
  for (const stops of groups.values()) {
    const reported = stops.some((s) => s.courierReportedReturnAt);
    const late = stops.some((s) => s.returnLate === true);
    const nothingOnStreet = stops.every(
      (s) => s.status === "DELIVERED" && !s.requiresCode,
    );
    const view = reported || late || nothingOnStreet ? "collect" : "onRoad";
    views[view].push({
      id: runIdOf.get(sortedIds(stops.map((s) => s.id))),
      stopIds: stops.map((s) => s.id),
    });
  }
  // Atraso na rua: parada DISPATCHED passada do previsto + 5 min
  // (`lateDeliveries`); atraso de retorno: o servidor marcou `returnLate`.
  const lateOnRoad = deliveries.filter(
    (d) =>
      d.status === "DISPATCHED" &&
      d.minutesOut != null &&
      d.minutesOut > (d.etaMinutes ?? 45) + 5,
  );
  const lateReturn = deliveries.filter((d) => d.returnLate === true);
  const stopsOf = (runs) => runs.flatMap((run) => run.stopIds);
  return {
    byId,
    departures,
    onRoad: { runs: views.onRoad, stops: stopsOf(views.onRoad) },
    collect: { runs: views.collect, stops: stopsOf(views.collect) },
    lateOnRoad: lateOnRoad.map((d) => d.id),
    lateReturn: lateReturn.length,
  };
}

const plural = (count, one, other) => `${count} ${count === 1 ? one : other}`;
const lateSuffix = (count) =>
  count > 0 ? ` · ${plural(count, "atrasado", "atrasados")}` : "";

test("V4-PER: mil paradas — paginas limitam DOM, todas as corridas sao acessiveis e busca global encontra o ultimo pedido", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const snapshot = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("estresse", SEED, {
        now: new Date(T0).toISOString(),
      }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  const expected = expectedFromSnapshot(snapshot);
  const total = snapshot.deliveries.length;
  assert.equal(total, 1000, "o perfil estresse tem mil paradas");
  // Toda parada viva cai numa etapa so: Saidas + Na rua + Recolher = mil.
  assert.equal(
    expected.departures.length +
      expected.onRoad.stops.length +
      expected.collect.stops.length,
    total,
    "a conta esperada perdeu parada",
  );
  assert.ok(
    expected.onRoad.runs.length > 0 && expected.collect.runs.length > 0,
  );
  // O atraso na rua e de corrida que esta em "Na rua" (o selo e dela).
  const onRoadStops = new Set(expected.onRoad.stops);
  for (const id of expected.lateOnRoad)
    assert.ok(onRoadStops.has(id), `parada atrasada ${id} fora de "Na rua"`);

  const session = await openSession(t, {
    snapshot,
    route: (request) =>
      request.method === "POST" && request.path === "/delivery/address/search"
        ? json({ candidates: [] })
        : null,
  });
  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  session.window.mapboxgl = fake.gl;
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map", 20_000);
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  await session.fireTimers((entry) => entry.kind === "timeout");

  const tab = (tone) => session.$(`.rd-tabs .rd-tab[data-tone="${tone}"]`);
  const band = (name) => session.$(`.rd-list[data-band="${name}"]`);
  const idsIn = (root, selector, attribute) =>
    [...(root?.querySelectorAll(selector) ?? [])]
      .filter((node) => !node.closest("[hidden]"))
      .map((node) => node.getAttribute(attribute));
  const sameSet = (actual, wanted, label) => {
    assert.equal(
      new Set(actual).size,
      actual.length,
      `${label}: item repetido`,
    );
    assert.deepEqual([...actual].sort(), [...wanted].sort(), label);
  };
  const openTab = async (tone, bandName) => {
    if (tab(tone).getAttribute("aria-pressed") !== "true")
      await session.click(tab(tone));
    // O cartao de corrida e um chunk: espera a faixa sair do esqueleto (para
    // os cartoes, ou para o vazio dito em palavras quando a busca recorta).
    await session.until(
      () =>
        band(bandName) &&
        (bandName === "queue" ||
          band(bandName).querySelector("[data-run-id], .rd-empty")),
      `a faixa ${bandName}`,
      20_000,
    );
  };

  // ---- (a) os numeros das abas e a unidade do nome acessivel -------------
  const report = {};
  const tabs = [
    {
      tone: "pending",
      label: "Saídas",
      count: expected.departures.length,
      unit: plural(expected.departures.length, "saída", "saídas"),
    },
    {
      tone: "dispatched",
      label: "Na rua",
      count: expected.onRoad.runs.length,
      unit:
        `${plural(expected.onRoad.runs.length, "corrida", "corridas")} · ` +
        `${plural(expected.onRoad.stops.length, "parada", "paradas")}` +
        lateSuffix(expected.lateOnRoad.length),
    },
    {
      tone: "collect",
      label: "Recolher",
      count: expected.collect.runs.length,
      unit:
        `${plural(expected.collect.runs.length, "corrida", "corridas")} · ` +
        `${plural(expected.collect.stops.length, "parada", "paradas")}` +
        lateSuffix(expected.lateReturn),
    },
  ];
  for (const entry of tabs) {
    const button = tab(entry.tone);
    assert.ok(button, `aba ${entry.label} ausente`);
    const shown = Number(text(button.querySelector("b")));
    const aria = button.getAttribute("aria-label");
    report[entry.tone] = { shown, aria };
    assert.equal(shown, entry.count, `${entry.label}: o numero da aba`);
    assert.equal(
      aria,
      `${entry.label} · ${entry.unit}`,
      `${entry.label}: a unidade da aba`,
    );
  }

  const readAllPages = async (bandName, selector, attribute) => {
    const ids = [];
    const stops = [];
    let lastMulti = null;
    let pages = 0;
    while (true) {
      const root = band(bandName);
      const rows = [...root.querySelectorAll(":scope > article")];
      assert.ok(
        rows.length <= 25,
        `${bandName}: ${rows.length} cartoes montados`,
      );
      ids.push(...idsIn(root, selector, attribute));
      stops.push(
        ...idsIn(root, "article[data-run-id] [data-stop-id]", "data-stop-id"),
      );
      for (const row of rows) {
        const own = idsIn(row, "[data-stop-id]", "data-stop-id");
        if (own.length > 1) lastMulti = own;
      }
      pages += 1;
      assert.ok(pages <= 50, "paginacao termina");
      const next = root.querySelector(".rd-dock-pages button:last-child");
      if (!next || next.disabled) break;
      await session.click(next);
    }
    return { ids, stops, lastMulti, pages };
  };

  // ---- (b) todas as paginas cobrem exatamente o conjunto contado ----------
  // `deepest`: o pedido do fundo de cada lista desenhada — o alvo da busca.
  const deepest = {};
  await openTab("pending", "queue");
  const queuePages = await readAllPages(
    "queue",
    "[data-delivery-id]",
    "data-delivery-id",
  );
  const queueIds = queuePages.ids;
  sameSet(
    queueIds,
    expected.departures,
    "Saidas: as linhas nao sao as saidas do instantaneo",
  );
  report.queueRows = queueIds.length;
  deepest.queue = queueIds.at(-1);

  for (const [tone, bandName, view] of [
    ["dispatched", "dispatched", expected.onRoad],
    ["collect", "collect", expected.collect],
  ]) {
    await openTab(tone, bandName);
    const root = band(bandName);
    const pages = await readAllPages(
      bandName,
      "article[data-run-id]",
      "data-run-id",
    );
    const cards = pages.ids;
    const stops = pages.stops;
    sameSet(
      cards,
      view.runs.map((run) => run.id),
      `${bandName}: os cartoes nao sao as corridas`,
    );
    sameSet(stops, view.stops, `${bandName}: as paradas dos cartoes`);
    // O ultimo cartao com mais de uma parada: a busca por UMA delas tem de
    // trazer a corrida inteira, e so ela.
    assert.ok(pages.lastMulti, `${bandName}: nenhuma corrida com duas paradas`);
    deepest[bandName] = pages.lastMulti.at(-1);
    // O fio da faixa diz a mesma conta, com a unidade.
    assert.equal(
      text(root.querySelector(".rd-band-head b")),
      `${plural(view.runs.length, "corrida", "corridas")} · ${plural(view.stops.length, "parada", "paradas")}`,
      `${bandName}: o fio da faixa`,
    );
    report[`${bandName}Cards`] = cards.length;
    report[`${bandName}Stops`] = stops.length;
    report[`${bandName}Pages`] = pages.pages;
  }

  // O mapa revela um pedido fora da pagina e muda para a vista correta.
  const remoteId = queueIds.at(-1);
  assert.equal(session.$(`[data-delivery-id="${remoteId}"]`) === null, true, "the remote delivery is not mounted before map navigation");
  map.queryHits = [{ properties: { id: remoteId } }];
  await session.React.act(async () =>
    map.fire("click", { type: "click", point: { x: 10, y: 10 } }),
  );
  await session.until(
    () =>
      session.$(`[data-delivery-id="${remoteId}"]`) ===
      session.document.activeElement,
    "mapa revela pagina remota",
  );
  const key = async (value) => {
    await session.React.act(async () =>
      session.document.activeElement.dispatchEvent(
        new session.window.KeyboardEvent("keydown", {
          key: value,
          bubbles: true,
        }),
      ),
    );
    await session.flush();
  };
  await key("Home");
  assert.equal(session.document.activeElement.dataset.deliveryId, queueIds[0]);
  const firstPage = [...band("queue").querySelectorAll(":scope > article")];
  await session.React.act(async () => firstPage.at(-1).focus());
  await key("ArrowDown");
  assert.equal(
    session.document.activeElement.dataset.deliveryId,
    queueIds[25],
    "seta atravessa pagina",
  );
  await key("ArrowUp");
  assert.equal(session.document.activeElement.dataset.deliveryId, queueIds[24]);
  await key("End");
  assert.equal(
    session.document.activeElement.dataset.deliveryId,
    remoteId,
    "End alcanca ultimo resultado global",
  );
  assert.ok(band("queue").querySelectorAll(":scope > article").length <= 25);

  // ---- (c) a busca --------------------------------------------------------
  const search = session.$(".rd-island .rd-triage-search input");
  assert.ok(search, "a busca da Ilha");
  const setter = Object.getOwnPropertyDescriptor(
    session.window.HTMLInputElement.prototype,
    "value",
  ).set;
  const type = async (value) => {
    await session.React.act(async () => {
      setter.call(search, value);
      search.dispatchEvent(
        new session.window.Event("input", { bubbles: true }),
      );
    });
    // O atraso de 320 ms da busca de endereco vence AGORA: se o texto fosse
    // para o geocodificador, a requisicao sairia aqui.
    await session.fireTimers((entry) => entry.kind === "timeout");
    await session.flush();
  };
  const offMapSnapshot = (from) =>
    session.requests
      .slice(from)
      .filter((request) => request.path !== "/delivery/map-snapshot")
      .map((request) => `${request.method} ${request.path}`);
  const codes = new Map();
  for (const d of snapshot.deliveries)
    codes.set(d.code, (codes.get(d.code) ?? 0) + 1);
  assert.equal(codes.size, total, "codigo de pedido repetido na fixture");

  // Um pedido do fundo de cada etapa, pelo codigo.
  const targets = [
    ["pending", "queue"],
    ["dispatched", "dispatched"],
    ["collect", "collect"],
  ].map(([tone, bandName]) => ({
    tone,
    bandName,
    delivery: expected.byId.get(deepest[bandName]),
  }));
  const requestsBefore = session.requests.length;
  report.search = [];
  for (const { tone, bandName, delivery } of targets) {
    await openTab(tone, bandName);
    await type(delivery.code);
    const root = band(bandName);
    if (bandName === "queue") {
      assert.deepEqual(
        idsIn(root, "[data-delivery-id]", "data-delivery-id"),
        [delivery.id],
        `busca "${delivery.code}" em Saidas`,
      );
      report.search.push({ tab: tone, code: delivery.code, rows: 1 });
    } else {
      assert.ok(
        root.querySelectorAll("article[data-run-id]").length <= 50,
        "o pool nao ultrapassa duas paginas, mesmo com resultado remoto",
      );
      assert.equal(
        root.querySelectorAll("article[data-run-id]:not([hidden])").length,
        1,
        "so o resultado permanece acessivel",
      );
      const view =
        bandName === "dispatched" ? expected.onRoad : expected.collect;
      const run = view.runs.find((entry) =>
        entry.stopIds.includes(delivery.id),
      );
      assert.deepEqual(
        idsIn(root, "article[data-run-id]:not([hidden])", "data-run-id"),
        [run.id],
        `busca "${delivery.code}" em ${bandName}: o cartao da corrida dele`,
      );
      assert.ok(
        idsIn(root, "[data-stop-id]", "data-stop-id").includes(delivery.id),
        `busca "${delivery.code}": a parada no cartao`,
      );
      // Com filtro a faixa diz quantos mostra DE quantos ha.
      assert.equal(
        text(root.querySelector(".rd-band-head b")),
        `1 de ${plural(view.runs.length, "corrida", "corridas")} · ${plural(run.stopIds.length, "parada", "paradas")}`,
        `busca "${delivery.code}" em ${bandName}: o fio da faixa`,
      );
      report.search.push({
        tab: tone,
        code: delivery.code,
        cards: 1,
        runStops: run.stopIds.length,
      });
    }
    // O numero da aba nao encolhe com a busca: e o do instantaneo.
    assert.equal(
      Number(text(tab(tone).querySelector("b"))),
      tabs.find((entry) => entry.tone === tone).count,
      `a aba ${tone} mudou de numero com a busca`,
    );
  }
  assert.deepEqual(
    offMapSnapshot(requestsBefore),
    [],
    "a busca por codigo saiu para a rede",
  );

  // Consultas consecutivas nao guardam uma pagina para cada texto. Somente
  // a pagina-base e a pagina atual existem, mesmo encontrando corridas novas.
  await openTab("dispatched", "dispatched");
  await type("");
  for (const run of expected.onRoad.runs.slice(-20)) {
    await type(expected.byId.get(run.stopIds[0]).code);
    assert.ok(band("dispatched").querySelectorAll("article").length <= 50);
    assert.deepEqual(
      idsIn(band("dispatched"), "article:not([hidden])", "data-run-id"),
      [run.id],
    );
  }
  await type("");
  assert.equal(band("dispatched").querySelectorAll("article").length, 25);

  // Telefone, como o cliente dita: "(00) 0000-0137". So os digitos casam —
  // nenhum texto da parada contem a frase digitada —, entao achar o pedido e
  // prova de que a comparacao por digitos funciona com mil paradas.
  await openTab("pending", "queue");
  const withPhone = expected.departures
    .map((id) => expected.byId.get(id))
    .filter((d) => d.phone);
  const phoneTarget = withPhone.at(-1);
  // "+55 00 0000-0137" -> "(00) 0000-0137": sem o DDI, com a mascara local.
  const phoneQuery = phoneTarget.phone.replace(/^\+55 (\d\d) /, "($1) ");
  assert.notEqual(
    phoneQuery,
    phoneTarget.phone,
    "telefone fora do formato da fixture",
  );
  const wanted = expected.departures.filter((id) =>
    digits(expected.byId.get(id).phone).includes(digits(phoneQuery)),
  );
  assert.deepEqual(
    wanted,
    [phoneTarget.id],
    `a fixture tem mais de um telefone com ${phoneQuery}`,
  );
  for (const field of [
    "code",
    "customerName",
    "neighborhood",
    "addressLine",
    "courierName",
  ])
    assert.ok(
      !fold(phoneTarget[field]).includes(fold(phoneQuery)),
      `"${phoneQuery}" casaria por ${field}, nao por telefone`,
    );
  const beforePhone = session.requests.length;
  await type(phoneQuery);
  assert.deepEqual(
    idsIn(band("queue"), "[data-delivery-id]", "data-delivery-id"),
    wanted,
    `busca por telefone "${phoneQuery}"`,
  );
  assert.deepEqual(
    offMapSnapshot(beforePhone),
    [],
    "a busca por telefone chamou a rede (busca de endereco)",
  );
  report.phone = { query: phoneQuery, rows: wanted.length };

  // CONTROLE: o espiao ve a busca de endereco quando o texto e endereco.
  const beforeAddress = session.requests.length;
  await type("Rua Sintetica 12");
  assert.deepEqual(
    offMapSnapshot(beforeAddress),
    ["POST /delivery/address/search"],
    "o controle nao viu a busca de endereco",
  );
  console.log(`[V3-PER03] ${JSON.stringify(report)}`);
});
