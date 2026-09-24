import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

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
 * UI-01 cadencia de frescor (regra do print de 14/08/2026):
 *
 * Toda query que alimenta deriveRemoteDataState/deriveFloorMapAuthorityState
 * com staleAfterMs = W precisa de cadencia de atualizacao GARANTIDA menor que
 * W enquanto a aba esta visivel (padrao: refetchInterval = W/2, com
 * refetchIntervalInBackground: false). Sem isso, um recurso que raramente muda
 * (sem invalidacao realtime) envelhece alem da janela e o estado
 * "stale-refetch" — que bloqueia comandos — vira permanente. Foi exatamente o
 * que aconteceu no salao: ["floor-map","active"] sem refetchInterval contra
 * uma autoridade de 2 minutos.
 *
 * Este contrato varre TODOS os .tsx de src, casa cada derive com as queries
 * que o alimentam (arrays literais, arrays nomeados e spreads) e reprova
 * qualquer ramo de refetchInterval ausente, `false` ou >= W. Invalidacao
 * realtime NAO isenta: o ramo "socket saudavel" tambem precisa da retaguarda.
 * A consulta de relatórios é a exceção explícita: o usuário pode pausar ou
 * consultar um período encerrado. O caso montado abaixo prova que a pausa
 * remove polling, mantém atualização manual e permite retomar; o contrato
 * de autoridade continua bloqueando exportações quando o dado envelhece.
 */

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));

function walkTsx(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsx(full));
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/** Fecha o bloco iniciado em `openIndex` (que aponta para `{` ou `[`). */
function matchDelimited(text, openIndex) {
  const open = text[openIndex];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inLine = false;
  let inBlock = false;
  let inString = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLine) {
      if (ch === "\n") inLine = false;
      continue;
    }
    if (inBlock) {
      if (ch === "*" && next === "/") {
        inBlock = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLine = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlock = true;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inString = ch;
      continue;
    }
    if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") {
      depth -= 1;
      if (depth === 0 && ch === close) return i;
    }
  }
  return -1;
}

/** Avalia expressoes numericas simples: `60_000`, `2 * 60_000`, constantes. */
function evalNumeric(raw, consts, context) {
  const cleaned = raw.trim().replace(/,$/, "").trim();
  const factors = cleaned.split("*").map((part) => {
    const token = part.trim();
    if (/^[0-9][0-9_]*$/.test(token)) return Number(token.replaceAll("_", ""));
    if (Object.hasOwn(consts, token)) return consts[token];
    return NaN;
  });
  const value = factors.reduce((acc, factor) => acc * factor, 1);
  assert.ok(
    Number.isFinite(value) && factors.length > 0,
    `${context}: expressao numerica indecifravel para o contrato: "${cleaned}". ` +
      "Use literal numerico, produto de literais ou uma const local em CAIXA_ALTA.",
  );
  return value;
}

/** Extrai o valor de `prop:` dentro de um bloco, ate a virgula de nivel 0. */
function propertyExpression(block, prop) {
  const match = new RegExp(`\\b${prop}\\s*:`).exec(block);
  if (!match) return null;
  let start = match.index + match[0].length;
  let depth = 0;
  for (let i = start; i < block.length; i += 1) {
    const ch = block[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) return block.slice(start, i).trim();
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      return block.slice(start, i).trim();
    }
  }
  return block.slice(start).trim();
}

/** Ramos de valor de um refetchInterval: literal ou ternario `cond ? a : b`. */
function intervalBranches(expr) {
  if (!expr.includes("?")) return [expr.trim()];
  const tail = expr.slice(expr.indexOf("?") + 1);
  return tail.split(":").map((part) => part.trim());
}

/*
 * TETO DE HELPER (06/09/2026, #208). A previsao de ocupacao reconsulta no
 * vencimento que o servidor declara (`forecastRefetchDelayMs` em
 * lib/forecast-refresh.js), por isso o refetchInterval dela e uma FUNCAO — que
 * o contrato nao consegue reduzir a um numero. O helper impoe
 * `Math.min(fallbackMs, ...)`: o ultimo argumento e o TETO da cadencia, e e
 * ele que o contrato compara com W. O teto so vale enquanto o helper continuar
 * a impor esse `Math.min` — `assertHelperCeilingEnforced` amarra o contrato a
 * essa linha do fonte (o comportamento e provado em forecast-refresh.test.mjs).
 * Qualquer outra funcao em refetchInterval continua reprovada: o contrato
 * reconhece so esta forma, com o teto legivel no texto.
 */
const HELPER_SOURCE = path.join(SRC_DIR, "lib", "forecast-refresh.js");
const BOUNDED_HELPER_CALL =
  /^\(\s*query\s*\)\s*=>\s*forecastRefetchDelayMs\(\s*query\.state\.data\s*,\s*Date\.now\(\)\s*,\s*([^()]+?)\s*\)$/;

/** Teto textual de `(query) => forecastRefetchDelayMs(..., ..., TETO)`; null
 *  para qualquer outra expressao. */
function boundedHelperCeiling(expr) {
  const match = BOUNDED_HELPER_CALL.exec(expr.replace(/\s+/g, " ").trim());
  return match ? match[1] : null;
}

let helperCeilingChecked = false;
function assertHelperCeilingEnforced(context) {
  if (helperCeilingChecked) return;
  const source = readFileSync(HELPER_SOURCE, "utf8");
  const fn =
    /export function forecastRefetchDelayMs\(forecast, nowMs, fallbackMs\) \{([\s\S]*?)\n\}/.exec(
      source,
    );
  assert.ok(
    fn,
    `${context}: o contrato aceita o teto de forecastRefetchDelayMs, mas nao ` +
      "achou a funcao com a assinatura (forecast, nowMs, fallbackMs) em " +
      "lib/forecast-refresh.js.",
  );
  assert.match(
    fn[1],
    /return Math\.min\(\s*fallbackMs\s*,/,
    `${context}: forecastRefetchDelayMs deixou de impor Math.min(fallbackMs, ...) ` +
      "— o ultimo argumento ja nao e teto da cadencia e o contrato nao pode " +
      "mais confiar nele.",
  );
  helperCeilingChecked = true;
}

function parseFile(fullPath) {
  const text = readFileSync(fullPath, "utf8");

  const consts = {};
  for (const match of text.matchAll(
    /const\s+([A-Z][A-Z0-9_]*)\s*=\s*([0-9_]+(?:\s*\*\s*[0-9_]+)?)\s*;/g,
  )) {
    consts[match[1]] = evalNumeric(match[2], {}, fullPath);
  }

  const queries = [];
  for (const match of text.matchAll(
    /const\s+([A-Za-z_$][\w$]*)\s*=\s*useQuery\s*(?:<[^(]*>)?\s*\(\s*\{/g,
  )) {
    const openIndex = match.index + match[0].length - 1;
    const closeIndex = matchDelimited(text, openIndex);
    assert.ok(closeIndex > openIndex, `${fullPath}: useQuery sem fechamento`);
    queries.push({
      name: match[1],
      index: match.index,
      body: text.slice(openIndex, closeIndex + 1),
    });
  }

  const arrays = [];
  for (const match of text.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*\[/g)) {
    const openIndex = match.index + match[0].length - 1;
    const closeIndex = matchDelimited(text, openIndex);
    if (closeIndex < 0) continue;
    arrays.push({
      name: match[1],
      index: match.index,
      body: text.slice(openIndex, closeIndex + 1),
    });
  }

  const derives = [];
  for (const match of text.matchAll(
    /\b(deriveRemoteDataState|deriveFloorMapAuthorityState)\s*\(\s*\{/g,
  )) {
    const openIndex = match.index + match[0].length - 1;
    const closeIndex = matchDelimited(text, openIndex);
    assert.ok(closeIndex > openIndex, `${fullPath}: derive sem fechamento`);
    derives.push({
      kind: match[1],
      index: match.index,
      body: text.slice(openIndex, closeIndex + 1),
    });
  }

  return { text, consts, queries, arrays, derives };
}

function nearestPreceding(declarations, name, position) {
  let found = null;
  for (const decl of declarations) {
    if (decl.name !== name) continue;
    if (decl.index <= position && (!found || decl.index > found.index)) {
      found = decl;
    }
  }
  if (!found) {
    for (const decl of declarations) {
      if (decl.name === name) return decl;
    }
  }
  return found;
}

function signalQueryNames(file, derive, context) {
  let content = null;
  const arrayLiteral = /\bsignals\s*:\s*\[/.exec(derive.body);
  const arrayNamed = /\bsignals\s*:\s*([A-Za-z_$][\w$]*)/.exec(derive.body);
  const singular = /\bsignal\s*:\s*([A-Za-z_$][\w$]*)/.exec(derive.body);
  if (arrayLiteral) {
    const open = arrayLiteral.index + arrayLiteral[0].length - 1;
    const close = matchDelimited(derive.body, open);
    assert.ok(close > open, `${context}: signals sem fechamento`);
    content = derive.body.slice(open, close + 1);
  } else if (arrayNamed) {
    const named = nearestPreceding(file.arrays, arrayNamed[1], derive.index);
    assert.ok(
      named,
      `${context}: signals aponta para "${arrayNamed[1]}", que o contrato nao ` +
        "conseguiu resolver para um array local de queries.",
    );
    content = named.body;
  } else if (singular) {
    content = singular[1];
  }
  assert.ok(
    content,
    `${context}: derive com staleAfterMs sem signals rastreaveis pelo contrato.`,
  );

  const names = new Set();
  for (const match of content.matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (file.queries.some((query) => query.name === match[0])) {
      names.add(match[0]);
    }
  }
  return [...names];
}

test("UI-01: toda query sob staleAfterMs = W tem cadencia garantida < W", () => {
  const files = walkTsx(SRC_DIR).filter((fullPath) =>
    readFileSync(fullPath, "utf8").includes("staleAfterMs"),
  );
  assert.ok(
    files.length >= 15,
    `A varredura encontrou so ${files.length} arquivos .tsx com staleAfterMs — ` +
      "o contrato parou de enxergar as telas que deveria proteger.",
  );

  let derivesChecked = 0;
  let queriesChecked = 0;

  for (const fullPath of files) {
    const rel = path.relative(SRC_DIR, fullPath).replaceAll("\\", "/");
    const file = parseFile(fullPath);

    for (const derive of file.derives) {
      const staleExpr = propertyExpression(derive.body, "staleAfterMs");
      if (!staleExpr) continue;
      const context = `${rel}#${derive.kind}`;
      const windowMs = evalNumeric(staleExpr, file.consts, context);
      const names = signalQueryNames(file, derive, context);
      assert.ok(
        names.length > 0,
        `${context}: nenhuma query local resolvida para os signals — o ` +
          "contrato precisa acompanhar a nova forma de ligacao.",
      );
      derivesChecked += 1;

      for (const name of names) {
        const query = nearestPreceding(file.queries, name, derive.index);
        const queryContext = `${context} <- ${name}`;
        const intervalExpr = propertyExpression(query.body, "refetchInterval");
        assert.ok(
          intervalExpr,
          `${queryContext}: query alimenta autoridade com staleAfterMs=` +
            `${windowMs}ms mas nao tem refetchInterval. Sem cadencia < W o ` +
            "estado stale-refetch (comandos bloqueados) vira permanente — o " +
            "bug do salao. Adicione refetchInterval = W/2 com " +
            "refetchIntervalInBackground: false.",
        );
        const ceiling = boundedHelperCeiling(intervalExpr);
        if (ceiling !== null) assertHelperCeilingEnforced(queryContext);
        const branches =
          ceiling === null ? intervalBranches(intervalExpr) : [ceiling];
        for (const branch of branches) {
          const explicitReportPause =
            rel === "components/reports/ReportsCenter.tsx" &&
            query.name === "query" &&
            /^autoRefresh\s*\?\s*LIVE_REFRESH_MS\s*:\s*false$/.test(intervalExpr);
          if (branch === "false" && explicitReportPause) {
            assert.match(file.text, /const autoRefresh = live && openPeriod;/);
            continue;
          }
          assert.notEqual(
            branch,
            "false",
            `${queryContext}: refetchInterval tem ramo \`false\`. Invalidacao ` +
              "realtime nao isenta: silencio de eventos nao pode virar " +
              "bloqueio de comandos. Use W/2 como retaguarda nesse ramo.",
          );
          const value = evalNumeric(branch, file.consts, queryContext);
          assert.ok(
            value < windowMs,
            `${queryContext}: ramo de refetchInterval ${value}ms nao e menor ` +
              `que a janela staleAfterMs ${windowMs}ms — o dado pode ` +
              "envelhecer alem da autoridade e congelar a tela em stale.",
          );
        }
        assert.match(
          query.body,
          /refetchIntervalInBackground\s*:\s*false/,
          `${queryContext}: declare refetchIntervalInBackground: false — o ` +
            "polling pausa em aba oculta e o focus refetch cobre o retorno.",
        );
        queriesChecked += 1;
      }
    }
  }

  assert.ok(
    derivesChecked >= 25,
    `So ${derivesChecked} derives com staleAfterMs foram conferidos — a ` +
      "varredura regrediu (eram 30+ em 14/08/2026).",
  );
  assert.ok(
    queriesChecked >= 30,
    `So ${queriesChecked} pares derive/query foram conferidos — a varredura ` +
      "regrediu (eram 40+ em 14/08/2026).",
  );
});

test("Reports: explicit pause and historical periods stop polling, manual refresh works, resume restores polling", async (t) => {
  const { mountReportsCenter } = await import("./testing/reports-center-harness.mjs");
  const intervals = new Map();
  const originalSet = globalThis.setInterval;
  const originalClear = globalThis.clearInterval;
  t.mock.method(globalThis, "setInterval", (callback, delay, ...args) => {
    const handle = originalSet(callback, delay, ...args);
    intervals.set(handle, delay);
    return handle;
  });
  t.mock.method(globalThis, "clearInterval", (handle) => { intervals.delete(handle); return originalClear(handle); });
  const app = await mountReportsCenter(t);
  await app.settle(() => app.container.querySelector(".rep-ask"));
  assert.ok([...intervals.values()].includes(45_000));
  await app.click(app.container.querySelector(".rep-live"));
  assert.equal(app.container.querySelector(".rep-live").getAttribute("aria-pressed"), "false");
  assert.equal([...intervals.values()].includes(45_000), false);
  assert.equal([...intervals.values()].includes(150_000), false);
  assert.equal(app.client.getQueryCache().getAll().find((query) => query.queryKey[0] === "report").options.refetchOnWindowFocus, false);
  const count = app.calls.filter((call) => call.method === "reportOverview").length;
  await app.click(app.container.querySelector(".rep-refresh"));
  await app.settle(() => app.calls.filter((call) => call.method === "reportOverview").length > count);
  assert.equal([...intervals.values()].includes(45_000), false, "manual refresh must not resume polling");
  await app.click(app.container.querySelector(".rep-live"));
  assert.ok([...intervals.values()].includes(45_000));
  await app.click(app.button("reports.presets.yesterday"));
  await app.settle(() => app.container.querySelector(".rep-ask"));
  assert.equal([...intervals.values()].includes(45_000), false, "a historical period has explicit manual refresh");
  const historicalCount = app.calls.filter((call) => call.method === "reportOverview").length;
  await app.click(app.container.querySelector(".rep-refresh"));
  await app.settle(() => app.calls.filter((call) => call.method === "reportOverview").length > historicalCount);
});

test("Providers: focus refetch ligado e staleTime global <= 30s (premissa executada)", () => {
  // O teste principal aceita refetchIntervalInBackground: false com a
  // justificativa de que "o focus refetch cobre o retorno" — premissa que so
  // vale com o default global LIGADO. Ate 14/08/2026 ela era enunciada aqui e
  // negada em providers.tsx (refetchOnWindowFocus: false): voltar para a aba
  // deixava o salao em "Atualizacao pendente" ate o proximo poll (60s).
  const providers = readFileSync(
    path.join(SRC_DIR, "app", "providers.tsx"),
    "utf8",
  );
  assert.doesNotMatch(
    providers,
    /refetchOnWindowFocus\s*:\s*false/,
    "O default GLOBAL de refetchOnWindowFocus nao pode voltar a false — o " +
      "focus refetch e a cobertura do retorno de aba que este contrato " +
      "assume. Pins locais por query continuam permitidos; o global nao.",
  );
  // E o staleTime global nao pode passar da menor janela de autoridade do
  // app (30s): acima disso, o refetch de foco encontra dado "fresco" para o
  // cache, vira no-op, e a superficie de janela 30s regride para stale.
  const staleExpr = propertyExpression(providers, "staleTime");
  assert.ok(staleExpr, "providers.tsx sem staleTime global declarado");
  const staleMs = evalNumeric(staleExpr, {}, "app/providers.tsx#staleTime");
  assert.ok(
    staleMs <= 30_000,
    `staleTime global de ${staleMs}ms excede a menor janela de autoridade ` +
      "(30_000ms) — o focus refetch deixa de revalidar as superficies de 30s.",
  );
});

test("FloorSection: o mapa ativo poll a W/2 da autoridade de 2min (caso do print)", () => {
  // Regressao medida em producao (print do dono, 14/08/2026): a query
  // ["floor-map","active"] tinha staleTime 60s, retry:false e NENHUM
  // refetchInterval contra deriveFloorMapAuthorityState com staleAfterMs de
  // 2min. Sem invalidacao realtime do recurso, dataUpdatedAt envelhecia alem
  // da janela e a faixa "Atualizacao pendente — comandos bloqueados" ficava
  // permanente no salao; "Tentar novamente" so comprava 2 minutos.
  const floorSection = readFileSync(
    path.join(SRC_DIR, "features", "floor", "FloorSection.tsx"),
    "utf8",
  );
  assert.match(
    floorSection,
    /queryKey: \["floor-map", "active"\][\s\S]*?refetchInterval: 60_000,\s*refetchIntervalInBackground: false/,
    "A query do mapa ativo precisa de refetchInterval 60s (= W/2 de 2min) " +
      "com refetchIntervalInBackground: false.",
  );
  assert.match(floorSection, /staleAfterMs: 2 \* 60_000/);
});
