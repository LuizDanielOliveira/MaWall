import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * A ABA DIZ "ABERTA" SO QUANDO A LOJA DIRIA "ABERTA".
 *
 * `storefront-availability.ts` e uma copia do modulo puro do servidor
 * (`services/api/src/public-store/branch-opening-hours.ts`). A loja publica
 * nao calcula: ela pergunta ao servidor. Entao a paridade que importa e com o
 * SERVIDOR, e este teste carrega os dois arquivos de verdade e compara a
 * decisao instante a instante — meia-noite, domingo, feriado fechado, dia em
 * horario especial, pausa antes e dentro da faixa, fuso com horario de verao.
 * Mudar a regra de um lado so reprova aqui, e nao no balcao.
 */
const web = loadComponent("lib/storefront-availability.ts");
const server = loadComponent(
  fileURLToPath(
    new URL(
      "../../../../services/api/src/public-store/branch-opening-hours.ts",
      import.meta.url,
    ),
  ),
);

const SCHEDULES = {
  vazia: [],
  segunda: [{ weekday: 1, opensAt: "18:00", closesAt: "23:00" }],
  bar: [
    { weekday: 5, opensAt: "18:00", closesAt: "02:00" },
    { weekday: 6, opensAt: "18:00", closesAt: "02:00" },
  ],
  duasFaixas: [1, 2, 3, 4, 5].flatMap((weekday) => [
    { weekday, opensAt: "11:00", closesAt: "15:00" },
    { weekday, opensAt: "15:00", closesAt: "23:00" },
  ]),
  domingo: [{ weekday: 0, opensAt: "10:00", closesAt: "14:00" }],
  diaInteiro: [{ weekday: 3, opensAt: "00:00", closesAt: "00:00" }],
  design: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    opensAt: weekday === 3 || weekday === 4 ? "01:00" : "11:00",
    closesAt: weekday === 3 ? "23:58" : "23:00",
  })),
};
const EXCEPTIONS = {
  nenhuma: [],
  feriado: [
    { date: "2026-10-12", closed: true, opensAt: null, closesAt: null },
  ],
  especial: [
    { date: "2026-10-09", closed: false, opensAt: "08:00", closesAt: "12:00" },
  ],
};
const ZONES = ["America/Sao_Paulo", "America/New_York", "Europe/Lisbon"];

function* instants() {
  // Nove dias em passos de 97 minutos: o passo primo com 60 faz a varredura
  // cair num minuto diferente a cada hora, perto de toda borda (abre, fecha,
  // meia-noite), sem o custo de visitar minuto a minuto.
  const start = Date.parse("2026-10-07T00:00:00.000Z");
  for (let ms = start; ms < start + 9 * 86_400_000; ms += 97 * 60_000)
    yield new Date(ms);
  // A virada do horario de verao de Nova York (01/11/2026) e de Lisboa
  // (25/10/2026), minuto a minuto ao redor.
  for (const anchor of ["2026-11-01T05:00:00.000Z", "2026-10-25T00:30:00.000Z"]) {
    const base = Date.parse(anchor);
    for (let ms = base - 3 * 3_600_000; ms < base + 3 * 3_600_000; ms += 23 * 60_000)
      yield new Date(ms);
  }
}

function plain(state) {
  return {
    open: state.open,
    reason: state.reason,
    nextOpenAt: state.nextOpenAt ? state.nextOpenAt.toISOString() : null,
  };
}

test("a decisao do painel e a mesma do servidor em todo instante medido", () => {
  let compared = 0;
  for (const timezone of ZONES)
    for (const [name, windows] of Object.entries(SCHEDULES))
      for (const [label, exceptions] of Object.entries(EXCEPTIONS))
        for (const pause of [null, "2026-10-09T23:30:00.000Z"])
          // O turno so decide alguma coisa na filial sem horario.
          for (const hasOpenShift of windows.length ? [false] : [false, true])
            for (const now of instants()) {
              const input = {
                now,
                timezone,
                windows,
                exceptions,
                pausedUntil: pause ? new Date(pause) : null,
                hasOpenShift,
              };
              assert.deepEqual(
                plain(web.decideStoreOpen(input)),
                plain(server.decideStoreOpen(input)),
                `${timezone} ${name} ${label} pausa=${pause} turno=${hasOpenShift} ${now.toISOString()}`,
              );
              compared += 1;
            }
  assert.ok(compared > 20_000, `so ${compared} comparacoes`);
});

test("a chave do dia local e a mesma do servidor", () => {
  for (const timezone of ZONES)
    for (const now of instants())
      assert.equal(
        web.localDateKey(now, timezone),
        server.localDateKey(now, timezone),
      );
});

test("o estado do painel: aberta ate, fechada com proxima abertura, pausada e sem horario", () => {
  const hours = (overrides = {}) => ({
    timezone: "America/Sao_Paulo",
    windows: SCHEDULES.duasFaixas,
    exceptions: [],
    pause: null,
    ...overrides,
  });
  // Sexta 02/10/2026 19:42 em Sao Paulo = 22:42 UTC.
  const now = new Date("2026-10-02T22:42:00.000Z");
  const open = web.adminOpenState(hours(), now);
  assert.equal(open.kind, "open");
  // As duas faixas encostadas (11-15 e 15-23) sao UMA loja aberta ate as 23h.
  assert.equal(web.wallClock(open.until, "America/Sao_Paulo"), "23:00");
  const morning = web.adminOpenState(
    hours(),
    // 12:30 em Sao Paulo, dentro da primeira das duas faixas encostadas.
    new Date("2026-10-02T15:30:00.000Z"),
  );
  assert.equal(morning.kind, "open");
  assert.equal(web.wallClock(morning.until, "America/Sao_Paulo"), "23:00");

  const closed = web.adminOpenState(hours(), new Date("2026-10-03T03:00:00.000Z"));
  assert.equal(closed.kind, "closed");
  // Sabado sem faixa: a proxima abertura e segunda as 11h.
  assert.equal(web.wallClock(closed.nextOpenAt, "America/Sao_Paulo"), "11:00");
  assert.equal(
    web.relativeDay(closed.nextOpenAt, new Date("2026-10-03T03:00:00.000Z"), "America/Sao_Paulo"),
    "later",
  );

  const paused = web.adminOpenState(
    hours({ pause: { until: "2026-10-02T23:12:00.000Z", reason: null } }),
    now,
  );
  assert.equal(paused.kind, "paused");
  assert.equal(web.wallClock(paused.until, "America/Sao_Paulo"), "20:12");

  assert.equal(web.adminOpenState(hours({ windows: [] }), now).kind, "cashier");
  assert.equal(
    web.adminOpenState(
      hours({ windows: [], pause: { until: "2026-10-02T23:12:00.000Z", reason: "gas" } }),
      now,
    ).kind,
    "paused",
  );
});
