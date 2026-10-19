#!/usr/bin/env node
/**
 * D0 — Placar de adoção do design system V2 (plano: docs/plano-apex-total.md).
 *
 * Mede, por área do apps/web, o consumo de tokens V2 (`var(--ros-*)`) versus
 * tokens legados (vocabulário extraído do próprio substrato legado) e os hex
 * literais em TSX. Aplica catraca: nenhuma métrica legada pode SUBIR em
 * relação à baseline (scripts/baselines/token-adoption.json). Melhorou?
 * Rode com --update-baseline para apertar a catraca.
 *
 * Regras de gate:
 *  1. `legacyVarRefs` e `tsxHexLiterals` por área nunca podem exceder a baseline.
 *  2. Área nova (fora da baseline) nasce obrigatoriamente com zero legado.
 *  3. O substrato legado (styles.css, theme-*.css, design-system.css,
 *     design-100.css) não pode crescer em bytes NORMALIZADOS em LF
 *     (tolerância de 1 KiB) — veja `normalizedByteLength`.
 *  4. --update-baseline só aceita PIORA explícita com --allow-regression.
 */

import {
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { Buffer } from "node:buffer";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const ROOT = new URL("..", import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  "$1",
);
export const WEB_SRC = join(ROOT, "apps", "web", "src");
export const BASELINE_PATH = join(
  ROOT,
  "scripts",
  "baselines",
  "token-adoption.json",
);

const UPDATE_BASELINE = process.argv.includes("--update-baseline");
const ALLOW_REGRESSION = process.argv.includes("--allow-regression");

/** Substrato legado: gate por bytes, excluído da contagem de refs por área. */
export const SUBSTRATE_FILES = [
  "styles.css",
  "theme-command.css",
  "theme-ember.css",
  "design-system.css",
  join("design-system", "v2", "design-100.css"),
  // O substrato de cinco telas saiu do styles.css para o chunk de cada uma em
  // 19/10/2026 (lib/panel-entry-css-contract.test.mjs): mudou de folha, nao
  // de natureza, e continua contado aqui, nao como ref legada da area.
  join("components", "brain", "substrate.css"),
  join("components", "cash", "substrate.css"),
  join("components", "inventory", "substrate.css"),
  join("components", "menu", "substrate.css"),
  join("components", "modifiers", "substrate.css"),
];

/** Fontes do vocabulário legado (definições `--nome:` que não são --ros-*). */
const VOCAB_SOURCES = [
  "styles.css",
  "theme-command.css",
  "theme-ember.css",
  join("design-system", "v2", "tokens.css"), // ponte de compatibilidade
];

/** Arquivos ignorados na contagem por área (além do substrato). */
const SCAN_EXCLUDE = new Set([join("design-system", "v2", "tokens.css")]);

/**
 * Hexadecimais que são dados do próprio motor de temas, não pintura avulsa de
 * componentes. O runtime precisa serializar a preferência do usuário e o
 * painel precisa mostrar amostras light/dark independentes do tema corrente.
 */
const HEX_LITERAL_EXCLUDE = new Set([
  join("design-system", "v2", "accent-runtime.ts"),
  join("lib", "storefront-gradient-presets.ts"),
  join("design-system", "v2", "theme.ts"),
  join("components", "settings", "PersonalizationPanel.tsx"),
]);

const BYTE_TOLERANCE = 1024;

/**
 * Tamanho do arquivo em bytes com o fim de linha normalizado para LF.
 *
 * POR QUE ISTO EXISTE — não "otimize" de volta para `statSync().size`:
 * o repositório é clonado no Windows com `core.autocrlf=true`, então o MESMO
 * conteúdo ocupa um byte a mais por linha na worktree do que no objeto do git,
 * do que no checkout do Linux (CI) e do que dentro do container do gate. Só no
 * substrato legado isso vale ~17,4 KB — mais de 17× a tolerância de 1 KiB —
 * então `statSync().size` faz a catraca decidir por FIM DE LINHA em vez de por
 * CSS. Pior: a worktree fica com EOL MISTO (arquivo reescrito por editor vira
 * LF, arquivo restaurado pelo git vira CRLF), então a penalidade fantasma varia
 * sozinha, sem uma linha de CSS mudar. Em 15/08/2026 o substrato tinha
 * ENCOLHIDO 15 KB e o gate reportou crescimento por causa disso.
 *
 * Contando o texto normalizado, a mesma árvore mede igual em Windows, Linux,
 * worktree recém-criada e container — e a baseline volta a significar CSS.
 */
export function normalizedByteLength(file) {
  return Buffer.byteLength(
    canonicalSubstrateText(readFileSync(file, "utf8")),
    "utf8",
  );
}

/**
 * A UNIDADE DA TIPOGRAFIA NAO E CSS NOVO — pelo mesmo motivo do CRLF acima.
 *
 * Em 02/09/2026 o painel migrou 2.209 declaracoes `font-size`/`font` de px
 * para rem (`apps/web/src/lib/panel-typography-rem-contract.test.mjs` explica
 * por que: px e a unica unidade que o navegador NAO reescala quando a pessoa
 * aumenta a fonte padrao). A conversao e mecanica e o valor computado e
 * IDENTICO no padrao de 16px — `11px` e `0.6875rem` pintam o mesmo pixel.
 * Mas a grafia de `0.6875rem` ocupa 5 bytes a mais que a de `11px`, e so no
 * substrato legado isso somava +3.527 bytes: 3,4x a tolerancia de 1 KiB.
 *
 * Contar esses bytes faria a catraca reprovar uma migracao que nao acrescenta
 * uma regra sequer — decidindo por UNIDADE em vez de por CSS, exatamente como
 * decidia por FIM DE LINHA antes de 15/08/2026. Entao a medicao normaliza a
 * unidade de volta para px antes de contar: `1rem` conta como `16px`.
 *
 * O que isto NAO afrouxa: a catraca continua exata para toda regra, seletor,
 * declaracao e comentario. Uma regra nova em rem entra pelo seu equivalente em
 * px — que e o mesmo tamanho de antes, nem um byte de desconto. So a diferenca
 * de GRAFIA da unidade some.
 *
 * A ZONA MORTA QUE ISTO CRIA, registrada em 03/09/2026. A normalizacao do fim
 * de linha e BIJETIVA — um `\r\n` volta a um `\n` e nada mais —, esta nao:
 * `0.6875rem`, `0.68750rem` e `0.687500rem` colapsam todas em `11px`. Logo,
 * inflar as casas decimais de um rem que JA EXISTE acrescenta bytes reais ao
 * arquivo que esta contagem nao ve, sem limite. Ela nao permite esconder
 * crescimento de CSS de verdade (regra, seletor, declaracao e comentario novos
 * continuam contados byte a byte, e um valor novo paga o equivalente em px),
 * mas o precedente do CRLF nao cobre este caso — e por isso ele fica escrito
 * aqui em vez de subentendido. Se algum dia a folga for usada, o conserto e
 * canonizar o NUMERO (a menor grafia do mesmo valor) e nao deixar de
 * normalizar.
 */
export function canonicalSubstrateText(text) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(
      /((?:^|[^-\w])(?:font-size|font):)([^;{}]*)/gm,
      (_todo, cabeca, valor) =>
        cabeca +
        valor.replace(
          /(?<![\w.#-])(\d*\.?\d+)rem/g,
          (_unidade, numero) => `${Number((Number(numero) * 16).toFixed(5))}px`,
        ),
    );
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function areaOf(relPath) {
  const parts = relPath.split(sep);
  if (parts.length === 1) {
    return relPath.endsWith(".css") ? `legacy-css/${parts[0]}` : "src-root";
  }
  const [head, second] = parts;
  if ((head === "components" || head === "features") && parts.length > 2) {
    return `${head}/${second}`;
  }
  return head;
}

function extractLegacyVocabulary() {
  const vocab = new Set();
  for (const rel of VOCAB_SOURCES) {
    const file = join(WEB_SRC, rel);
    if (!existsSync(file)) continue;
    const css = readFileSync(file, "utf8");
    for (const match of css.matchAll(/(^|[{;\s])--([a-z0-9-]+)\s*:/gim)) {
      const name = match[2].toLowerCase();
      if (!name.startsWith("ros-")) vocab.add(name);
    }
  }
  return vocab;
}

const HEX_RE =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z])/g;
const VAR_RE = /var\(\s*--([a-z0-9-]+)/gi;

function countMatches(text, re) {
  let n = 0;
  re.lastIndex = 0;
  while (re.exec(text) !== null) n += 1;
  return n;
}

function stripSourceComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function main() {
  if (!existsSync(WEB_SRC)) {
    console.error(`[token-adoption] não encontrei ${WEB_SRC}`);
    process.exit(1);
  }

  const vocab = extractLegacyVocabulary();
  const substrateSet = new Set(SUBSTRATE_FILES);
  const excludeSet = new Set([...SUBSTRATE_FILES, ...SCAN_EXCLUDE]);

  // Bytes normalizados em LF: a catraca mede CSS, nunca fim de linha.
  let substrateBytes = 0;
  for (const rel of SUBSTRATE_FILES) {
    const file = join(WEB_SRC, rel);
    if (existsSync(file)) substrateBytes += normalizedByteLength(file);
  }

  /** @type {Map<string, {v2VarRefs:number, legacyVarRefs:number, tsxHexLiterals:number, cssHexLiterals:number, legacyNames:Map<string,number>}>} */
  const areas = new Map();

  for (const full of walk(WEB_SRC)) {
    const rel = relative(WEB_SRC, full);
    if (excludeSet.has(rel) || substrateSet.has(rel)) continue;
    const isCss = rel.endsWith(".css");
    const isTsx =
      /\.(tsx|ts)$/.test(rel) &&
      !/\.(test|spec)\./.test(rel) &&
      !rel.endsWith(".d.ts");
    if (!isCss && !isTsx) continue;

    const text = readFileSync(full, "utf8");
    const area = areaOf(rel);
    if (!areas.has(area)) {
      areas.set(area, {
        v2VarRefs: 0,
        legacyVarRefs: 0,
        tsxHexLiterals: 0,
        cssHexLiterals: 0,
        legacyNames: new Map(),
      });
    }
    const bucket = areas.get(area);

    VAR_RE.lastIndex = 0;
    for (const match of text.matchAll(VAR_RE)) {
      const name = match[1].toLowerCase();
      if (name.startsWith("ros-")) bucket.v2VarRefs += 1;
      else if (vocab.has(name)) {
        bucket.legacyVarRefs += 1;
        bucket.legacyNames.set(name, (bucket.legacyNames.get(name) ?? 0) + 1);
      }
    }

    const hexCount = HEX_LITERAL_EXCLUDE.has(rel)
      ? 0
      : countMatches(stripSourceComments(text), HEX_RE);
    if (isTsx) bucket.tsxHexLiterals += hexCount;
    else bucket.cssHexLiterals += hexCount;
  }

  const report = [...areas.entries()]
    .map(([area, m]) => {
      const denom = m.v2VarRefs + m.legacyVarRefs;
      const adoption =
        denom === 0 ? 100 : Math.round((m.v2VarRefs / denom) * 100);
      return { area, ...m, adoption };
    })
    .sort(
      (a, b) => a.adoption - b.adoption || b.legacyVarRefs - a.legacyVarRefs,
    );

  const totals = report.reduce(
    (acc, r) => {
      acc.v2 += r.v2VarRefs;
      acc.legacy += r.legacyVarRefs;
      acc.tsxHex += r.tsxHexLiterals;
      return acc;
    },
    { v2: 0, legacy: 0, tsxHex: 0 },
  );
  const globalAdoption =
    totals.v2 + totals.legacy === 0
      ? 100
      : Math.round((totals.v2 / (totals.v2 + totals.legacy)) * 100);

  // ---------- Saída ----------
  console.log("");
  console.log("Placar de adoção V2 (var --ros-* vs. legado) — pior primeiro");
  console.log(
    "area".padEnd(34) +
      "adoção".padStart(7) +
      "v2".padStart(7) +
      "legado".padStart(8) +
      "hexTSX".padStart(8) +
      "hexCSS".padStart(8),
  );
  for (const r of report) {
    console.log(
      r.area.padEnd(34) +
        `${r.adoption}%`.padStart(7) +
        String(r.v2VarRefs).padStart(7) +
        String(r.legacyVarRefs).padStart(8) +
        String(r.tsxHexLiterals).padStart(8) +
        String(r.cssHexLiterals).padStart(8),
    );
  }
  console.log("");
  console.log(
    `GLOBAL: adoção ${globalAdoption}% | refs v2 ${totals.v2} | refs legadas ${totals.legacy} | hex TSX ${totals.tsxHex} | substrato ${(substrateBytes / 1024).toFixed(1)} KiB | vocabulário legado ${vocab.size} vars`,
  );

  const worst = report.filter((r) => r.adoption < 100).slice(0, 5);
  for (const r of worst) {
    const top = [...r.legacyNames.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    if (top.length > 0) {
      console.log(
        `  ${r.area}: top legado → ${top.map(([n, c]) => `--${n}×${c}`).join(", ")}`,
      );
    }
  }

  // ---------- Baseline / catraca ----------
  const current = {
    generatedBy: "scripts/check-token-adoption.mjs",
    // Unidade declarada para que ninguém compare esta baseline com bytes crus
    // de disco (CRLF no Windows) — veja `normalizedByteLength`.
    substrateBytesUnit: "lf-normalized",
    substrateBytes,
    areas: Object.fromEntries(
      report.map((r) => [
        r.area,
        { legacyVarRefs: r.legacyVarRefs, tsxHexLiterals: r.tsxHexLiterals },
      ]),
    ),
  };

  if (!existsSync(BASELINE_PATH)) {
    writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + "\n");
    console.log(
      `\n[token-adoption] baseline inicial gravada em ${relative(ROOT, BASELINE_PATH)}.`,
    );
    return;
  }

  const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  const failures = [];
  const improvements = [];
  // Baseline DESATUALIZADA dentro da tolerancia: reprova o check (o CI exige a
  // baseline exata), mas nao e regressao. Ate 05/09/2026 esta linha entrava em
  // `failures`, e como `--update-baseline` recusa qualquer falha sem
  // `--allow-regression`, TODO commit que tocava o substrato — inclusive um
  // que o encolhia — so conseguia regravar a baseline com a flag de piora. A
  // flag virou rotina e perdeu o unico sinal que existe para dar: piora acima
  // da tolerancia, ou legado que SUBIU por area. Esses dois continuam em
  // `failures` e continuam exigindo a flag.
  let staleBaseline = null;

  if (substrateBytes > (baseline.substrateBytes ?? 0) + BYTE_TOLERANCE) {
    failures.push(
      `substrato legado cresceu: ${substrateBytes} bytes (normalizados em LF) > baseline ${baseline.substrateBytes} (+${BYTE_TOLERANCE} tolerância). O CSS legado só pode encolher — novo estilo pertence ao V2.`,
    );
  } else if (substrateBytes !== (baseline.substrateBytes ?? 0)) {
    // O CI (scripts/tests/token-adoption-eol.test.mjs) exige a baseline EXATA
    // na unidade LF. Ate 03/09/2026 este portao aceitava crescimento dentro da
    // tolerancia e tratava encolhimento como "melhoria" opcional — e o portao
    // local isolava o teste. Resultado: 39/39 verdes aqui, vermelho no CI.
    // Agora a regra e a mesma nos dois lugares: mudou o CSS, regrave a
    // baseline no mesmo commit (a regravacao continua recusando piora acima
    // da tolerancia sem --allow-regression).
    staleBaseline = `substrato ${substrateBytes < baseline.substrateBytes ? "encolheu" : "mudou"}: ${baseline.substrateBytes} → ${substrateBytes} bytes (LF). O CI exige a baseline exata — rode \`pnpm check:web:tokens:update\` e inclua scripts/baselines/token-adoption.json no commit.`;
  }

  for (const [area, m] of Object.entries(current.areas)) {
    const base = baseline.areas?.[area];
    if (!base) {
      if (m.legacyVarRefs > 0 || m.tsxHexLiterals > 0) {
        failures.push(
          `área nova "${area}" nasceu com legado (${m.legacyVarRefs} refs, ${m.tsxHexLiterals} hex TSX). Áreas novas usam apenas tokens --ros-*.`,
        );
      }
      continue;
    }
    if (m.legacyVarRefs > base.legacyVarRefs) {
      failures.push(
        `"${area}": refs legadas subiram ${base.legacyVarRefs} → ${m.legacyVarRefs}.`,
      );
    } else if (m.legacyVarRefs < base.legacyVarRefs) {
      improvements.push(
        `"${area}": refs legadas ${base.legacyVarRefs} → ${m.legacyVarRefs}`,
      );
    }
    if (m.tsxHexLiterals > base.tsxHexLiterals) {
      failures.push(
        `"${area}": hex literais em TSX subiram ${base.tsxHexLiterals} → ${m.tsxHexLiterals}.`,
      );
    } else if (m.tsxHexLiterals < base.tsxHexLiterals) {
      improvements.push(
        `"${area}": hex TSX ${base.tsxHexLiterals} → ${m.tsxHexLiterals}`,
      );
    }
  }

  if (UPDATE_BASELINE) {
    if (failures.length > 0 && !ALLOW_REGRESSION) {
      console.error(
        "\n[token-adoption] recuso apertar a catraca com regressões pendentes (use --allow-regression se for intencional):",
      );
      for (const f of failures) console.error(`  ✗ ${f}`);
      process.exit(1);
    }
    writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + "\n");
    if (staleBaseline) console.log(`\n[token-adoption] ${staleBaseline}`);
    console.log(
      `\n[token-adoption] baseline atualizada (${improvements.length} melhorias consolidadas).`,
    );
    return;
  }

  if (staleBaseline) failures.push(staleBaseline);

  if (improvements.length > 0) {
    console.log(
      `\n[token-adoption] ${improvements.length} melhorias vs. baseline — rode com --update-baseline para apertar a catraca:`,
    );
    for (const i of improvements.slice(0, 10)) console.log(`  ✓ ${i}`);
  }

  if (failures.length > 0) {
    console.error("\n[token-adoption] FALHA — a adoção do V2 regrediu:");
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }

  console.log("\n[token-adoption] OK — nenhuma regressão de adoção V2.");
}

// Executa só como CLI. Importado (pelo contrato em scripts/tests) o módulo
// expõe a medição sem rodar o gate nem reescrever a baseline.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main();
}
