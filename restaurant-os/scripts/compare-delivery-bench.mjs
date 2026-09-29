// Antes x depois dos benches da Central (Entregas V3, medicao final de 28/09/2026).
// Uso: node scripts/compare-delivery-bench.mjs <dir antes> <dir depois> > comparacao.md
// Cada dir tem `dock/`, `cenarios/` e, no depois, `dock-diag-on/` e `dock-diag-off/`.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [antesDir, depoisDir] = process.argv.slice(2);
const load = (dir, file) => {
  const path = join(dir, file);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
};
const num = (v) => typeof v === "number" && Number.isFinite(v);
const pct = (values, p) => {
  const v = values.filter(num).sort((a, b) => a - b);
  if (!v.length) return null;
  const rank = (p / 100) * (v.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return v[lo] + (v[hi] - v[lo]) * (rank - lo);
};
const med = (values) => pct(values, 50);
const max = (values) => {
  const v = values.filter(num);
  return v.length ? Math.max(...v) : null;
};
const ms = (v) => (num(v) ? (v >= 100 ? v.toFixed(0) : v.toFixed(1)) : "—");
const n = (v) => (num(v) ? String(Math.round(v)) : "—");
const kib = (v) => (num(v) ? `${(v / 1024).toFixed(0)} KiB` : "—");
const table = (headers, rows) =>
  [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
const pair = (a, b, f = ms) => `${f(a)} → ${f(b)}`;

const out = [];
const PROFILES = ["pequeno", "operacao", "pico", "estresse"];

// ---- doca -----------------------------------------------------------------
const dock = (dir, sub, profile) =>
  load(join(dir, sub), `dock-${profile}.json`);
const measured = (doc) => (doc ? doc.runs.filter((r) => !r.warmup) : []);
const col = (runs, f) => runs.map(f);

out.push(
  "### Doca: prontidao e quadros (mediana das 5 execucoes; antes → depois)",
  "",
);
out.push(
  table(
    [
      "perfil",
      "doca com cartoes (ms)",
      "Na rua → 1o cartao (ms)",
      "parado: rAF p95 (ms)",
      "parado: long tasks (n)",
      "gestos: rAF p95 (ms)",
      "gestos: long tasks (n)",
      "gestos: maior long task (ms)",
      "gestos: long tasks total (ms)",
    ],
    PROFILES.map((profile) => {
      const a = measured(dock(antesDir, "dock", profile));
      const b = measured(dock(depoisDir, "dock", profile));
      const m = (runs, f) => med(col(runs, f));
      return [
        profile,
        pair(
          m(a, (r) => r.readiness.dockCardsMs),
          m(b, (r) => r.readiness.dockCardsMs),
        ),
        pair(
          m(a, (r) => r.readiness.runCardsFromClickMs),
          m(b, (r) => r.readiness.runCardsFromClickMs),
        ),
        pair(
          m(a, (r) => r.idle?.raf?.p95),
          m(b, (r) => r.idle?.raf?.p95),
        ),
        pair(
          m(a, (r) => r.idle?.longtasks?.count),
          m(b, (r) => r.idle?.longtasks?.count),
          n,
        ),
        pair(
          m(a, (r) => r.gestures?.raf?.p95),
          m(b, (r) => r.gestures?.raf?.p95),
        ),
        pair(
          m(a, (r) => r.gestures?.longtasks?.count),
          m(b, (r) => r.gestures?.longtasks?.count),
          n,
        ),
        pair(
          m(a, (r) => r.gestures?.longtasks?.maxMs),
          m(b, (r) => r.gestures?.longtasks?.maxMs),
        ),
        pair(
          m(a, (r) => r.gestures?.longtasks?.totalMs),
          m(b, (r) => r.gestures?.longtasks?.totalMs),
        ),
      ];
    }),
  ),
  "",
);

out.push("### Doca: thread principal, tecla e memoria (antes → depois)", "");
out.push(
  table(
    [
      "perfil",
      "gestos: trabalho proprio por quadro, media (ms)",
      "gestos: layouts",
      "gestos: script (ms)",
      "parado: trabalho proprio por quadro (ms)",
      "tecla → quadro p50 (ms)",
      "tecla → quadro p95 (ms)",
      "tecla → quadro max (ms)",
      "heap Δ em 3 ciclos (mediana)",
      "nos DOM no fim",
    ],
    PROFILES.map((profile) => {
      const a = measured(dock(antesDir, "dock", profile));
      const b = measured(dock(depoisDir, "dock", profile));
      const m = (runs, f) => med(col(runs, f));
      const keys = (runs) => runs.flatMap((r) => r.keyPaint?.samples ?? []);
      return [
        profile,
        pair(
          m(a, (r) => r.gestures?.mainThread?.ownPerFrameMs),
          m(b, (r) => r.gestures?.mainThread?.ownPerFrameMs),
          (v) => (num(v) ? v.toFixed(2) : "—"),
        ),
        pair(
          m(a, (r) => r.gestures?.mainThread?.layouts),
          m(b, (r) => r.gestures?.mainThread?.layouts),
          n,
        ),
        pair(
          m(a, (r) => r.gestures?.mainThread?.scriptMs),
          m(b, (r) => r.gestures?.mainThread?.scriptMs),
        ),
        pair(
          m(a, (r) => r.idle?.mainThread?.ownPerFrameMs),
          m(b, (r) => r.idle?.mainThread?.ownPerFrameMs),
          (v) => (num(v) ? v.toFixed(2) : "—"),
        ),
        pair(pct(keys(a), 50), pct(keys(b), 50)),
        pair(pct(keys(a), 95), pct(keys(b), 95)),
        pair(max(keys(a)), max(keys(b))),
        pair(
          m(a, (r) => r.heap?.deltaBytes),
          m(b, (r) => r.heap?.deltaBytes),
          kib,
        ),
        pair(
          m(a, (r) => r.counts?.domNodes),
          m(b, (r) => r.counts?.domNodes),
          n,
        ),
      ];
    }),
  ),
  "",
);

// ---- diagnostico ligado x desligado (so depois) ----------------------------
const on = ["operacao", "pico"].map((p) => [
  p,
  measured(dock(depoisDir, "dock", p)),
  measured(dock(depoisDir, "dock-diag-on", p)),
  measured(dock(depoisDir, "dock-diag-off", p)),
]);
if (on.some(([, , , off]) => off.length)) {
  out.push(
    "### V2-P39: diagnostico do mapa ligado x desligado (depois; mediana das 5 execucoes)",
    "",
  );
  out.push(
    table(
      [
        "perfil",
        "medida",
        "ligado (1a rodada)",
        "desligado",
        "ligado (2a rodada)",
      ],
      on.flatMap(([profile, first, second, off]) => {
        const m = (runs, f) => med(col(runs, f));
        const row = (label, f, fmt = ms) => [
          profile,
          label,
          fmt(m(first, f)),
          fmt(m(off, f)),
          fmt(m(second, f)),
        ];
        return [
          row("parado: script (ms)", (r) => r.idle?.mainThread?.scriptMs),
          row("parado: thread ocupado (ms)", (r) => r.idle?.mainThread?.busyMs),
          row("gestos: script (ms)", (r) => r.gestures?.mainThread?.scriptMs),
          row(
            "gestos: thread ocupado (ms)",
            (r) => r.gestures?.mainThread?.busyMs,
          ),
          row("gestos: rAF p95 (ms)", (r) => r.gestures?.raf?.p95),
          row(
            "gestos: long tasks total (ms)",
            (r) => r.gestures?.longtasks?.totalMs,
          ),
          row("heap no inicio dos ciclos", (r) => r.heap?.beforeBytes, kib),
        ];
      }),
    ),
    "",
  );
}

// ---- comandos -------------------------------------------------------------
const cmd = (dir) => load(join(dir, "cenarios"), "cenario-comandos.json");
const ca = cmd(antesDir);
const cb = cmd(depoisDir);
if (ca && cb) {
  const cells = (doc) => doc.result.cells;
  out.push(
    "### Comandos no pico (mediana das 5 execucoes por celula; antes → depois)",
    "",
  );
  out.push(
    table(
      [
        "latencia",
        "mapa",
        "despachar: toque → quadro (ms)",
        "despachar: 'Despachando' (ms)",
        "despachar: concluido (ms)",
        "recolher: toque → quadro (ms)",
        "recolher: em andamento (ms)",
        "recolher: concluido (ms)",
        "abrir planejador: toque → quadro (ms)",
      ],
      cells(ca).map((cellA, i) => {
        const cellB = cells(cb)[i];
        const m = (cell, f) => med(cell.runs.map(f));
        return [
          `${cellA.latencyMs} ms`,
          cellA.moving ? "em movimento" : "parado",
          pair(
            m(cellA, (r) => r.dispatch.confirm?.interaction?.afterPaintMs),
            m(cellB, (r) => r.dispatch.confirm?.interaction?.afterPaintMs),
          ),
          pair(
            m(cellA, (r) => r.dispatch.confirm?.busyMs),
            m(cellB, (r) => r.dispatch.confirm?.busyMs),
          ),
          pair(
            m(cellA, (r) => r.dispatch.confirm?.doneMs),
            m(cellB, (r) => r.dispatch.confirm?.doneMs),
          ),
          pair(
            m(cellA, (r) => r.collect.interaction?.afterPaintMs),
            m(cellB, (r) => r.collect.interaction?.afterPaintMs),
          ),
          pair(
            m(cellA, (r) => r.collect.busyMs),
            m(cellB, (r) => r.collect.busyMs),
          ),
          pair(
            m(cellA, (r) => r.collect.doneMs),
            m(cellB, (r) => r.collect.doneMs),
          ),
          pair(
            m(cellA, (r) => r.dispatch.open?.interaction?.afterPaintMs),
            m(cellB, (r) => r.dispatch.open?.interaction?.afterPaintMs),
          ),
        ];
      }),
    ),
    "",
  );
  // Amostra agrupada: todos os toques de comando (30 por tipo), para o p95.
  const pooled = (doc, f) => cells(doc).flatMap((cell) => cell.runs.map(f));
  const kinds = [
    [
      "confirmar o despacho: toque → quadro",
      (r) => r.dispatch.confirm?.interaction?.afterPaintMs,
    ],
    [
      "confirmar o despacho: 'Despachando' na tela",
      (r) => r.dispatch.confirm?.busyMs,
    ],
    [
      "abrir o planejador: toque → quadro",
      (r) => r.dispatch.open?.interaction?.afterPaintMs,
    ],
    ["recolher: toque → quadro", (r) => r.collect.interaction?.afterPaintMs],
    ["recolher: botao em andamento", (r) => r.collect.busyMs],
    [
      "Event Timing do toque de confirmar (duracao)",
      (r) => r.dispatch.confirm?.interaction?.eventTiming?.duration,
    ],
    [
      "Event Timing do toque de recolher (duracao)",
      (r) => r.collect.interaction?.eventTiming?.duration,
    ],
  ];
  out.push(
    "### Comandos: amostra agrupada das 6 celulas (30 toques por linha; p50 / p95 / max; antes → depois)",
    "",
  );
  out.push(
    table(
      ["toque", "n", "p50 (ms)", "p95 (ms)", "max (ms)", "meta"],
      kinds.map(([label, f]) => {
        const a = pooled(ca, f);
        const b = pooled(cb, f);
        return [
          label,
          `${a.filter(num).length} → ${b.filter(num).length}`,
          pair(pct(a, 50), pct(b, 50)),
          pair(pct(a, 95), pct(b, 95)),
          pair(max(a), max(b)),
          /quadro|andamento|Despachando/.test(label)
            ? "feedback p95 ≤ 100 ms"
            : "interacao p95 ≤ 200 ms",
        ];
      }),
    ),
    "",
  );
}

// ---- inspetor, qualidade, aba oculta ---------------------------------------
const insp = (dir) => load(join(dir, "cenarios"), "cenario-inspetor.json");
const ia = insp(antesDir);
const ib = insp(depoisDir);
if (ia && ib) {
  const cyc = (doc) => doc.result.runs.flatMap((r) => r.cycles);
  const runs = (doc) => doc.result.runs;
  out.push("### Inspetor: 5 execucoes x 20 ciclos (antes → depois)", "");
  out.push(
    table(
      ["medida", "antes", "depois"],
      [
        [
          "abrir (ms, p50 / p95)",
          `${ms(
            pct(
              cyc(ia).map((c) => c.openMs),
              50,
            ),
          )} / ${ms(
            pct(
              cyc(ia).map((c) => c.openMs),
              95,
            ),
          )}`,
          `${ms(
            pct(
              cyc(ib).map((c) => c.openMs),
              50,
            ),
          )} / ${ms(
            pct(
              cyc(ib).map((c) => c.openMs),
              95,
            ),
          )}`,
        ],
        [
          "fechar (ms, p50 / p95)",
          `${ms(
            pct(
              cyc(ia).map((c) => c.closeMs),
              50,
            ),
          )} / ${ms(
            pct(
              cyc(ia).map((c) => c.closeMs),
              95,
            ),
          )}`,
          `${ms(
            pct(
              cyc(ib).map((c) => c.closeMs),
              50,
            ),
          )} / ${ms(
            pct(
              cyc(ib).map((c) => c.closeMs),
              95,
            ),
          )}`,
        ],
        [
          "layouts por ciclo (mediana das execucoes)",
          (med(runs(ia).map((r) => r.mainThread?.layouts)) / 20).toFixed(1),
          (med(runs(ib).map((r) => r.mainThread?.layouts)) / 20).toFixed(1),
        ],
        [
          "layout por ciclo (ms)",
          (med(runs(ia).map((r) => r.mainThread?.layoutMs)) / 20).toFixed(2),
          (med(runs(ib).map((r) => r.mainThread?.layoutMs)) / 20).toFixed(2),
        ],
        [
          "recalculos de estilo por ciclo",
          (med(runs(ia).map((r) => r.mainThread?.styleRecalcs)) / 20).toFixed(
            1,
          ),
          (med(runs(ib).map((r) => r.mainThread?.styleRecalcs)) / 20).toFixed(
            1,
          ),
        ],
        [
          "tela branca",
          `${cyc(ia).filter((c) => c.blank).length}/${cyc(ia).length}`,
          `${cyc(ib).filter((c) => c.blank).length}/${cyc(ib).length}`,
        ],
        [
          "foco de volta ao gatilho (dois quadros depois)",
          `${cyc(ia).filter((c) => c.focusBack).length}/${cyc(ia).length}`,
          `${cyc(ib).filter((c) => c.focusBack).length}/${cyc(ib).length}`,
        ],
        [
          "nos DOM: antes → depois dos 20 ciclos das abas (mediana)",
          `${n(med(runs(ia).map((r) => r.before.nodes)))} → ${n(med(runs(ia).map((r) => r.afterTabs.nodes)))}`,
          `${n(med(runs(ib).map((r) => r.before.nodes)))} → ${n(med(runs(ib).map((r) => r.afterTabs.nodes)))}`,
        ],
        [
          "ouvintes JS: antes → depois (mediana)",
          `${n(med(runs(ia).map((r) => r.before.jsEventListeners)))} → ${n(med(runs(ia).map((r) => r.afterTabs.jsEventListeners)))}`,
          `${n(med(runs(ib).map((r) => r.before.jsEventListeners)))} → ${n(med(runs(ib).map((r) => r.afterTabs.jsEventListeners)))}`,
        ],
        [
          "heap: antes → depois (mediana)",
          `${kib(med(runs(ia).map((r) => r.before.heapBytes)))} → ${kib(med(runs(ia).map((r) => r.afterTabs.heapBytes)))}`,
          `${kib(med(runs(ib).map((r) => r.before.heapBytes)))} → ${kib(med(runs(ib).map((r) => r.afterTabs.heapBytes)))}`,
        ],
      ],
    ),
    "",
  );
}

process.stdout.write(`${out.join("\n")}\n`);
