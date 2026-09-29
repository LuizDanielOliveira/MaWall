/**
 * PECAS COMUNS DOS BENCHMARKS DE ENTREGAS (26/09/2026): percentis, tabela em
 * markdown, ambiente da maquina e escrita atomica dos relatorios.
 *
 * POR QUE EXISTE. Dois benchmarks (geo-sim puro em Node e a doca em Chromium
 * real) precisam dizer "p50/p95/max" da MESMA maneira e carimbar o MESMO
 * ambiente (SHA, node, CPU, memoria) — senao dois relatorios no mesmo diretorio
 * nao se comparam. Este modulo e puro no que calcula (`percentiles`,
 * `markdownTable`, `parseFlags`) e isola o I/O em duas funcoes pequenas.
 *
 * Percentil por interpolacao linear sobre a amostra ORDENADA (a definicao do
 * `numpy.percentile` padrao): com 5 amostras, p50 e a mediana e p95 fica entre
 * a quarta e a quinta. Com uma amostra so, tudo e ela. Sem amostra, `null` —
 * nunca zero: "nao medido" e "zero milissegundos" sao respostas diferentes.
 */
import { execFileSync } from "node:child_process";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { cpus, totalmem, platform, release, arch } from "node:os";
import { dirname, resolve } from "node:path";

const isFiniteNumber = (value) =>
  typeof value === "number" && Number.isFinite(value);

/** Percentil `p` (0-100) por interpolacao linear; `null` sem amostra valida. */
export function percentile(samples, p) {
  const sorted = samples.filter(isFiniteNumber).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const rank = (Math.min(100, Math.max(0, p)) / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sorted[low];
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

/** O resumo padrao de uma amostra: n, min, p50, p95, max e media. */
export function percentiles(samples) {
  const valid = samples.filter(isFiniteNumber);
  if (valid.length === 0) {
    return { n: 0, min: null, p50: null, p95: null, max: null, mean: null };
  }
  return {
    n: valid.length,
    min: Math.min(...valid),
    p50: percentile(valid, 50),
    p95: percentile(valid, 95),
    max: Math.max(...valid),
    mean: valid.reduce((sum, value) => sum + value, 0) / valid.length,
  };
}

/** Milissegundos com duas casas; `null` vira um traco, nunca "0.00". */
export function formatMs(value) {
  if (!isFiniteNumber(value)) return "—";
  return value >= 100 ? value.toFixed(0) : value.toFixed(2);
}

/** Bytes legiveis (B, KiB, MiB) com uma casa; negativo (heap que encolheu) mantem o sinal. */
export function formatBytes(bytes) {
  if (!isFiniteNumber(bytes)) return "—";
  const sign = bytes < 0 ? "-" : "";
  const magnitude = Math.abs(bytes);
  if (magnitude < 1024) return `${sign}${magnitude} B`;
  if (magnitude < 1024 * 1024)
    return `${sign}${(magnitude / 1024).toFixed(1)} KiB`;
  return `${sign}${(magnitude / (1024 * 1024)).toFixed(1)} MiB`;
}

/** Inteiro ou traco. */
export function formatCount(value) {
  return isFiniteNumber(value) ? String(Math.round(value)) : "—";
}

/**
 * Tabela markdown. Celulas sao escapadas para o `|` nao quebrar a coluna;
 * `null`/`undefined` viram traco.
 */
export function markdownTable(headers, rows) {
  const cell = (value) =>
    value === null || value === undefined
      ? "—"
      : String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
  const lines = [
    `| ${headers.map(cell).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
  ];
  for (const row of rows) lines.push(`| ${row.map(cell).join(" | ")} |`);
  return lines.join("\n");
}

/**
 * `--nome=valor` e `--flag` em um objeto; `--nome` sem valor vale `true`.
 * Nao conhece as opcoes: quem chama valida contra a lista dele e recusa o
 * que nao conhece — uma flag com erro de digitacao nao pode virar padrao.
 */
export function parseFlags(argv, known) {
  const flags = {};
  const unknown = [];
  for (const argument of argv) {
    if (!argument.startsWith("--")) continue;
    const body = argument.slice(2);
    const eq = body.indexOf("=");
    const name = eq === -1 ? body : body.slice(0, eq);
    const value = eq === -1 ? true : body.slice(eq + 1);
    if (known && !known.includes(name)) unknown.push(name);
    flags[name] = value;
  }
  if (unknown.length > 0) {
    throw new Error(
      `BENCH_UNKNOWN_FLAG: ${unknown.map((name) => `--${name}`).join(", ")} (conhecidas: ${known.map((name) => `--${name}`).join(", ")})`,
    );
  }
  return flags;
}

/** Lista separada por virgula, sem vazios e sem repeticao; `null` sem valor. */
export function parseList(value) {
  if (value === undefined || value === true || value === null) return null;
  const items = String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set(items)];
}

/** Inteiro positivo, com padrao; recusa lixo em vez de virar NaN silencioso. */
export function parseInteger(value, fallback, name) {
  if (value === undefined || value === true) return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`BENCH_INVALID_INTEGER: --${name}=${String(value)}`);
  }
  return parsed;
}

function git(root, args) {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/**
 * O ambiente que carimba o relatorio: SHA do git (e se a arvore tem mudancas
 * nao commitadas — um benchmark sobre arvore suja e legitimo, mas precisa
 * dizer isso), node, SO, CPU e memoria. Somente leitura (`git rev-parse`,
 * `git status --porcelain`).
 */
export function environmentInfo(root) {
  const cpuList = cpus();
  const status = git(root, ["status", "--porcelain"]);
  return {
    capturedAt: new Date().toISOString(),
    gitSha: git(root, ["rev-parse", "HEAD"]),
    gitDirty: status === null ? null : status.length > 0,
    node: process.version,
    platform: `${platform()} ${release()} ${arch()}`,
    cpuModel: cpuList[0]?.model?.trim() ?? null,
    cpuCount: cpuList.length,
    memoryTotalBytes: totalmem(),
  };
}

/** Linhas markdown do ambiente, na ordem em que se le um relatorio. */
export function environmentLines(environment, extra = {}) {
  const entries = [
    [
      "Commit",
      environment.gitSha
        ? `${environment.gitSha}${environment.gitDirty ? " (arvore com mudancas nao commitadas)" : ""}`
        : "indisponivel",
    ],
    ["Node", environment.node],
    ["Sistema", environment.platform],
    [
      "CPU",
      `${environment.cpuModel ?? "desconhecida"} × ${environment.cpuCount}`,
    ],
    ["Memoria", formatBytes(environment.memoryTotalBytes)],
    ...Object.entries(extra),
    ["Capturado em", environment.capturedAt],
  ];
  return entries.map(([label, value]) => `- **${label}**: ${value}`).join("\n");
}

/** Escreve por arquivo temporario + rename: o relatorio nunca fica pela metade. */
async function writeAtomic(path, content) {
  const absolute = resolve(path);
  await mkdir(dirname(absolute), { recursive: true });
  const temporary = `${absolute}.tmp-${process.pid}`;
  await writeFile(temporary, content, "utf8");
  await rename(temporary, absolute);
  return absolute;
}

export async function writeJsonReport(path, value) {
  return writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function writeMarkdownReport(path, markdown) {
  return writeAtomic(
    path,
    markdown.endsWith("\n") ? markdown : `${markdown}\n`,
  );
}
