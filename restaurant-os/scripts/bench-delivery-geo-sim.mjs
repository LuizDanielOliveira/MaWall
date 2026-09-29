#!/usr/bin/env node
/**
 * BENCHMARK DO GEO-SIM (26/09/2026): quanto custa montar as corridas de um
 * instantaneo, em Node, sem navegador.
 *
 * O QUE MEDE. Para cada perfil de `delivery-fixtures.mjs` (mesma semente,
 * mesmo JSON a cada execucao), o codigo de PRODUCAO de
 * `apps/web/src/components/delivery/geo-sim.ts` — carregado via
 * `ts.transpileModule`, a mesma tecnica de
 * `mapa-obedece-o-relato-do-motoboy.test.mjs`, entao o que roda aqui e o
 * arquivo que vai para o painel, nao uma copia:
 *
 *  - `planRuns` A FRIO: a primeira montagem de um instantaneo recem-chegado,
 *    com as assinaturas de geometria ainda nao calculadas (o cache e um
 *    `WeakMap` por referencia; um refetch traz referencias novas);
 *  - `planRuns` QUENTE: a remontagem sobre o MESMO instantaneo (troca de
 *    filtro, selecao, tema), com as assinaturas em cache;
 *  - `indexRunStops`: o que a doca consome por linha;
 *  - `movementStart` de TODAS as paradas, com a parada da corrida;
 *  - a ASSINATURA da geometria (`routeGeometrySignature`) de todas as
 *    paradas, a frio (referencias novas) e quente (cache).
 *
 * COMO MEDE. `performance.now()` em volta de cada chamada; `--warmup`
 * execucoes descartadas (JIT) e `--runs` medidas; p50/p95/max por
 * `scripts/lib/bench-report.mjs`. Cada execucao usa um `structuredClone` das
 * entregas, feito FORA do cronometro, para o "frio" ser frio de verdade.
 *
 * O QUE NAO IMPRIME: nome, telefone, endereco. So contagens, bytes e tempos.
 *
 * Saida: docs/reviews/entregas-v2-2026-09-26/bench/geo-sim.json e geo-sim.md
 * (ou `--out=<dir>`). Flags: --profiles=a,b --runs=N --warmup=N --seed=N.
 */
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  PROFILE_NAMES,
  generateDeliverySnapshot,
  snapshotSummary,
} from "../apps/web/src/lib/testing/delivery-fixtures.mjs";
import {
  environmentInfo,
  environmentLines,
  formatBytes,
  formatMs,
  markdownTable,
  parseFlags,
  parseInteger,
  parseList,
  percentiles,
  writeJsonReport,
  writeMarkdownReport,
} from "./lib/bench-report.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_OUT = "docs/reviews/entregas-v2-2026-09-26/bench";
const GEO_SIM_PATH = "apps/web/src/components/delivery/geo-sim.ts";

const METRICS = Object.freeze([
  ["planRunsCold", "planRuns (frio)"],
  ["planRunsWarm", "planRuns (quente)"],
  ["indexRunStops", "indexRunStops"],
  ["movementStartAll", "movementStart (todas)"],
  ["signatureCold", "assinatura (frio)"],
  ["signatureWarm", "assinatura (quente)"],
]);

async function loadGeoSim() {
  const source = (await readFile(resolve(root, GEO_SIM_PATH), "utf8")).replace(
    /\r\n/g,
    "\n",
  );
  // So o Money Core formata dinheiro; aqui ele nao entra na conta de nada.
  const patched = source.replace(
    'import { formatCurrency } from "../../ui/formatters";',
    "const formatCurrency = (cents) => String(cents);",
  );
  if (patched === source) {
    throw new Error(
      "GEO_SIM_IMPORT_NOT_FOUND: o import de formatCurrency mudou de lugar",
    );
  }
  const { outputText } = ts.transpileModule(patched, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
}

/** Uma execucao completa sobre clones frescos; devolve ms por metrica. */
function measureOnce(geoSim, snapshot) {
  const deliveries = structuredClone(snapshot.deliveries);
  const forSignature = structuredClone(snapshot.deliveries);
  // Desde o 5.4 (Entregas V3) o geo-sim le as corridas do servidor.
  const runs = structuredClone(snapshot.runs);
  const origin = snapshot.origin;
  const sample = {};

  let t0 = performance.now();
  const plan = geoSim.planRuns(deliveries, origin, runs);
  sample.planRunsCold = performance.now() - t0;

  t0 = performance.now();
  geoSim.planRuns(deliveries, origin, runs);
  sample.planRunsWarm = performance.now() - t0;

  t0 = performance.now();
  const posts = geoSim.indexRunStops(runs, deliveries);
  sample.indexRunStops = performance.now() - t0;

  t0 = performance.now();
  let movements = 0;
  for (const delivery of deliveries) {
    const placed = plan.byDelivery.get(delivery.id) ?? null;
    if (geoSim.movementStart(delivery, placed ? placed.stop : null))
      movements += 1;
  }
  sample.movementStartAll = performance.now() - t0;

  t0 = performance.now();
  let signatureBytes = 0;
  for (const delivery of deliveries) {
    signatureBytes += geoSim.routeGeometrySignature(delivery).length;
  }
  sample.signatureWarm = performance.now() - t0;

  t0 = performance.now();
  for (const delivery of forSignature) geoSim.routeGeometrySignature(delivery);
  sample.signatureCold = performance.now() - t0;

  return {
    sample,
    facts: {
      runs: plan.runs.length,
      pathVertices: plan.runs.reduce((sum, run) => sum + run.path.length, 0),
      posts: posts.size,
      movements,
      signatureChars: signatureBytes,
    },
  };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), [
    "profiles",
    "runs",
    "warmup",
    "seed",
    "out",
  ]);
  const profiles = parseList(flags.profiles) ?? PROFILE_NAMES;
  for (const profile of profiles) {
    if (!PROFILE_NAMES.includes(profile)) {
      throw new Error(
        `BENCH_UNKNOWN_PROFILE: ${profile} (use ${PROFILE_NAMES.join(", ")})`,
      );
    }
  }
  const runs = parseInteger(flags.runs, 5, "runs");
  const warmup = parseInteger(flags.warmup, 2, "warmup");
  const seed = parseInteger(flags.seed, 1, "seed");
  const outDir = resolve(
    root,
    typeof flags.out === "string" ? flags.out : DEFAULT_OUT,
  );
  if (runs < 1)
    throw new Error("BENCH_INVALID_INTEGER: --runs precisa ser >= 1");

  const geoSim = await loadGeoSim();
  const environment = environmentInfo(root);
  const results = [];
  for (const profile of profiles) {
    const generatedAt = performance.now();
    const snapshot = generateDeliverySnapshot(profile, seed);
    const generationMs = performance.now() - generatedAt;
    const summary = snapshotSummary(snapshot);
    const t0 = performance.now();
    const json = JSON.stringify(snapshot);
    const stringifyMs = performance.now() - t0;
    const t1 = performance.now();
    JSON.parse(json);
    const parseMs = performance.now() - t1;

    for (let i = 0; i < warmup; i += 1) measureOnce(geoSim, snapshot);
    const samples = [];
    let facts = null;
    for (let i = 0; i < runs; i += 1) {
      const measured = measureOnce(geoSim, snapshot);
      samples.push(measured.sample);
      facts = measured.facts;
    }
    const metrics = {};
    for (const [key] of METRICS) {
      metrics[key] = percentiles(samples.map((sample) => sample[key]));
    }
    results.push({
      profile,
      seed,
      snapshot: {
        ...summary,
        generationMs,
        stringifyMs,
        parseMs,
      },
      facts,
      metrics,
      samples,
    });
    process.stdout.write(
      `${profile.padEnd(10)} entregas=${String(summary.deliveries).padStart(5)} corridas=${String(summary.runs).padStart(3)} vertices=${String(summary.vertices).padStart(6)} bytes=${formatBytes(summary.bytes).padStart(9)} | ` +
        METRICS.map(
          ([key, label]) => `${label} p50=${formatMs(metrics[key].p50)}ms`,
        ).join(" · ") +
        "\n",
    );
  }

  const report = {
    bench: "delivery-geo-sim",
    version: 1,
    source: GEO_SIM_PATH,
    settings: { runs, warmup, seed, profiles },
    environment,
    results,
  };
  const jsonPath = await writeJsonReport(
    resolve(outDir, "geo-sim.json"),
    report,
  );
  const markdownPath = await writeMarkdownReport(
    resolve(outDir, "geo-sim.md"),
    renderMarkdown(report),
  );
  process.stdout.write(
    `\nrelatorios: ${jsonPath}\n            ${markdownPath}\n`,
  );
}

function renderMarkdown(report) {
  const { results, settings, environment } = report;
  const sizeRows = results.map((result) => [
    result.profile,
    result.snapshot.deliveries,
    result.snapshot.onRoad,
    result.snapshot.returned,
    result.snapshot.runs,
    result.snapshot.vertices,
    formatBytes(result.snapshot.bytes),
    formatMs(result.snapshot.stringifyMs),
    formatMs(result.snapshot.parseMs),
  ]);
  const metricTables = METRICS.map(([key, label]) => {
    const rows = results.map((result) => {
      const metric = result.metrics[key];
      return [
        result.profile,
        formatMs(metric.p50),
        formatMs(metric.p95),
        formatMs(metric.max),
        metric.n,
      ];
    });
    return `### ${label}\n\n${markdownTable(["perfil", "p50 (ms)", "p95 (ms)", "max (ms)", "n"], rows)}`;
  });
  const factRows = results.map((result) => [
    result.profile,
    result.facts?.runs ?? null,
    result.facts?.pathVertices ?? null,
    result.facts?.posts ?? null,
    result.facts?.movements ?? null,
  ]);
  return [
    "# Benchmark do geo-sim (montagem das corridas em Node)",
    "",
    `Codigo medido: \`${report.source}\` (transpilado com \`ts.transpileModule\`, sem alteracao).`,
    `Fixtures: \`apps/web/src/lib/testing/delivery-fixtures.mjs\`, semente ${settings.seed}; ${settings.warmup} execucoes de aquecimento descartadas e ${settings.runs} medidas por perfil.`,
    "",
    "## Ambiente",
    "",
    environmentLines(environment),
    "",
    "## Instantaneos",
    "",
    markdownTable(
      [
        "perfil",
        "entregas",
        "na rua",
        "retornadas",
        "corridas (runs[])",
        "vertices",
        "JSON",
        "stringify (ms)",
        "parse (ms)",
      ],
      sizeRows,
    ),
    "",
    "## O que o geo-sim montou",
    "",
    markdownTable(
      [
        "perfil",
        "corridas (planRuns)",
        "vertices do traco",
        "postos (indexRunStops)",
        "motos (movementStart != null)",
      ],
      factRows,
    ),
    "",
    "## Tempos",
    "",
    "`planRuns (frio)` e o instantaneo recem-chegado (assinaturas de geometria ainda nao calculadas); `quente` e a remontagem sobre as mesmas referencias, como acontece ao trocar filtro ou selecao. `assinatura` e `routeGeometrySignature` de todas as paradas.",
    "",
    ...metricTables.flatMap((table) => [table, ""]),
    "## Limitacoes",
    "",
    "- Mede JavaScript puro em Node: nao inclui React, DOM, Leaflet nem a serializacao pela rede.",
    "- A geometria e sintetica (grade + ruido, 100-400 vertices por perna); ruas reais do OSRM podem ter mais vertices por perna e menos curvas.",
    "- CPU compartilhada: p95 e max sofrem com contencao; compare p50 entre execucoes e trate um p95 isolado com cautela.",
    '- O perfil `historico` mede sobretudo o filtro `onTheRoad` sobre 10.000 retornadas — e o caminho que precisa continuar barato quando o operador liga "Entregues".',
  ].join("\n");
}

main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});
