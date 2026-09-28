import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import ptBRSinapse from "../i18n/locales/parts/pt-BR.sinapse.ts";
import enUSSinapse from "../i18n/locales/parts/en-US.sinapse.ts";
import ptBRDispatch from "../i18n/locales/parts/pt-BR.sinapseDispatch.ts";
import enUSDispatch from "../i18n/locales/parts/en-US.sinapseDispatch.ts";

/*
 * "DESPACHAR ESTA CORRIDA" SO EXISTE NO TOQUE (Entregas V3 8.7).
 *
 * `/app/delivery` mede 397,58 de 400 KiB, e o teto nao sobe. A confirmacao
 * da Sinapse (painel, parte pura, folha e texto) chega por `import()` quando
 * o operador toca "Despachar esta corrida" — nem a abertura da rota nem o
 * cartao da sugestao a carregam. Estas provas leem o CODIGO (o grafo dos
 * imports estaticos) e nao dependem de build; o gate de orcamento repete a
 * pergunta sobre os chunks construidos (`LAZY_ONLY_BY_SECTION`).
 *
 * E a copia e honesta: o cartao nao chama mais "Preparar despacho" (que so
 * gravava ACCEPTED): ou "Despachar esta corrida", quando o servidor diz que a
 * saida e aplicavel, ou "Ver na fila", que so leva o foco.
 */
const SRC = fileURLToPath(new URL("../", import.meta.url));
const DELIVERY = join(SRC, "components", "delivery");
const read = (file) => readFileSync(file, "utf8");
const relSrc = (file) => `src/${relative(SRC, file).split(sep).join("/")}`;

const ON_TAP = [
  join(DELIVERY, "SinapseDispatchDialog.tsx"),
  join(DELIVERY, "sinapse-dispatch.ts"),
  join(DELIVERY, "sinapse-dispatch.css"),
  join(SRC, "i18n", "locales", "parts", "pt-BR.sinapseDispatch.ts"),
  join(SRC, "i18n", "locales", "parts", "en-US.sinapseDispatch.ts"),
];

function resolveModule(from, specifier) {
  const base = resolve(dirname(from), specifier);
  return (
    [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.mjs`,
      join(base, "index.ts"),
      join(base, "index.tsx"),
    ].find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    ) ?? null
  );
}

/** `import ... from`, `import "./x.css"` e `export ... from`; nunca `import()`. */
function staticImports(file) {
  const found = [];
  for (const match of read(file).matchAll(
    /^\s*(import|export)\s+(type\s+)?(?:[^;]*?\s+from\s+)?["'](\.{1,2}\/[^"']+)["'];/gm,
  )) {
    if (match[2]) continue;
    if (match[1] === "export" && !/\bfrom\b/.test(match[0])) continue;
    const target = resolveModule(file, match[3]);
    if (target) found.push(target);
  }
  return found;
}

function staticClosure(entry) {
  const reached = new Set();
  const pending = [entry];
  while (pending.length > 0) {
    const file = pending.pop();
    if (reached.has(file)) continue;
    reached.add(file);
    if (/\.(tsx?|jsx?|mjs)$/.test(file)) pending.push(...staticImports(file));
  }
  return reached;
}

const sourceFiles = () =>
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name));

test("nem a Central nem o cartao da sugestao alcancam a confirmacao estaticamente", () => {
  const route = staticClosure(join(DELIVERY, "RoutesDeliveries.tsx"));
  const card = staticClosure(join(DELIVERY, "SinapseDepartureCard.tsx"));
  // A prova tem dentes: os dois fechos andam.
  assert.ok(route.has(join(SRC, "lib", "api.ts")));
  assert.ok(card.has(join(DELIVERY, "sinapse-departures.ts")));
  assert.ok(card.has(join(SRC, "i18n", "index.ts")));
  for (const file of ON_TAP) {
    assert.ok(existsSync(file), `${relSrc(file)} sumiu`);
    assert.equal(
      route.has(file),
      false,
      `${relSrc(file)} no fecho de /app/delivery`,
    );
    assert.equal(card.has(file), false, `${relSrc(file)} no fecho do cartao`);
  }
  // Fora deles mesmos, ninguem os importa estaticamente.
  const offenders = sourceFiles()
    .filter((file) => !ON_TAP.includes(file))
    .filter((file) =>
      staticImports(file).some((target) => ON_TAP.includes(target)),
    )
    .map(relSrc);
  assert.deepEqual(offenders, []);
});

test("o cartao busca a confirmacao por import(), com a parte `sinapseDispatch`, num lugar so: o toque", () => {
  const card = read(join(DELIVERY, "SinapseDepartureCard.tsx"));
  assert.match(
    card,
    /const loadDispatchPanel = withLocalePart\("sinapseDispatch", \(\) =>\s*import\("\.\/SinapseDispatchDialog"\)\.then\(/,
  );
  assert.equal(
    [...card.matchAll(/loadDispatchPanel\(\)/g)].length,
    1,
    "a confirmacao so e buscada num lugar",
  );
  const open = card.slice(
    card.indexOf("const openDispatch = () => {"),
    card.indexOf("const closeDispatch = ("),
  );
  assert.match(open, /loadDispatchPanel\(\)\.then\(/);
  // O botao so existe quando o servidor diz que a saida e aplicavel, e abre
  // a confirmacao — nunca envia nada direto.
  assert.match(card, /\{!reasonsOpen && card\.applicable && \(/);
  assert.match(card, /onClick=\{openDispatch\}/);
  assert.equal(/apiFetch|sinapsePlanDispatch/.test(card), false);
  // O cartao novo nao grava ACCEPTED ("Preparar despacho" saiu).
  assert.equal(/"ACCEPTED"/.test(card), false, "o cartao ainda grava ACCEPTED");
});

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

test("a parte `sinapseDispatch` existe nos dois idiomas, registrada, so com a confirmacao e sem repetir a do cartao", () => {
  const index = read(join(SRC, "i18n", "index.ts"));
  assert.match(index, /^ {2}"sinapseDispatch",$/m);
  for (const locale of ["pt-BR", "en-US"]) {
    assert.ok(
      index.includes(
        `sinapseDispatch: () => import("./locales/parts/${locale}.sinapseDispatch")`,
      ),
      `loader ${locale}.sinapseDispatch nao registrado`,
    );
  }
  for (const [locale, part, cardPart] of [
    ["pt-BR", ptBRDispatch, ptBRSinapse],
    ["en-US", enUSDispatch, enUSSinapse],
  ]) {
    assert.deepEqual(Object.keys(part), ["delivery"], locale);
    assert.deepEqual(Object.keys(part.delivery), ["sinapseDispatch"], locale);
    const cardKeys = new Set(keyPaths(cardPart));
    for (const key of keyPaths(part)) {
      assert.equal(
        cardKeys.has(key),
        false,
        `${locale}: ${key} em duas partes`,
      );
    }
    // O cartao troca "Preparar despacho" pelas duas acoes honestas.
    assert.equal("prepare" in cardPart.delivery.sinapse, false, locale);
    assert.equal("alreadyAccepted" in cardPart.delivery.sinapse, false, locale);
    assert.equal(
      typeof cardPart.delivery.sinapse.dispatchRun,
      "string",
      locale,
    );
    assert.equal(
      typeof cardPart.delivery.sinapse.viewInQueue,
      "string",
      locale,
    );
  }
  assert.deepEqual(
    keyPaths(enUSDispatch).sort(),
    keyPaths(ptBRDispatch).sort(),
  );
  assert.equal(
    ptBRSinapse.delivery.sinapse.dispatchRun,
    "Despachar esta corrida",
  );
  assert.equal(ptBRSinapse.delivery.sinapse.viewInQueue, "Ver na fila");
});

test("so a confirmacao (e a parte pura dela) le `delivery.sinapseDispatch`", () => {
  const readers = sourceFiles()
    .filter((file) => !file.startsWith(join(SRC, "i18n") + sep))
    .filter((file) => /["'`]delivery\.sinapseDispatch\./.test(read(file)))
    .map(relSrc)
    .sort();
  assert.deepEqual(readers, [
    "src/components/delivery/SinapseDispatchDialog.tsx",
    "src/components/delivery/sinapse-dispatch.ts",
  ]);
  // Cada recusa e cada conflito que a parte pura sabe dizer tem frase.
  const pure = read(join(DELIVERY, "sinapse-dispatch.ts"));
  const conflictBlock = pure.slice(
    pure.indexOf("const CONFLICT_CODES"),
    pure.indexOf("]);", pure.indexOf("const CONFLICT_CODES")),
  );
  const namedBlock = pure.slice(
    pure.indexOf("const NAMED_REFUSALS"),
    pure.indexOf("]);", pure.indexOf("const NAMED_REFUSALS")),
  );
  for (const [locale, part] of [
    ["pt-BR", ptBRDispatch],
    ["en-US", enUSDispatch],
  ]) {
    const { conflict, refusal } = part.delivery.sinapseDispatch;
    for (const [, code] of conflictBlock.matchAll(/"([A-Z_]+)"/g)) {
      assert.ok(
        conflict[code] ||
          (conflict[`${code}_one`] && conflict[`${code}_other`]),
        `${locale}: conflito ${code} sem frase`,
      );
    }
    assert.equal(
      typeof conflict.OTHER,
      "string",
      `${locale}: sem a linha generica`,
    );
    for (const [, code] of namedBlock.matchAll(/"([A-Z_]+)"/g)) {
      assert.equal(
        typeof refusal[code],
        "string",
        `${locale}: recusa ${code} sem frase`,
      );
    }
  }
});

test("a copia da confirmacao e honesta: tudo ou nada, linha reta e estimativa, recusa nomeada", () => {
  const pt = ptBRDispatch.delivery.sinapseDispatch;
  assert.match(pt.note, /tudo ou nada/);
  assert.match(pt.note, /nenhuma parada sai/);
  assert.equal(pt.leg.straight, "linha reta (estimativa)");
  assert.equal(pt.refusedTitle, "Nada foi despachado:");
  assert.match(pt.error, /Nada saiu/);
  const en = enUSDispatch.delivery.sinapseDispatch;
  assert.match(en.note, /all or nothing/i);
  assert.match(en.leg.straight, /estimate/);
});

test("o gate de orcamento repete a pergunta sobre os chunks construidos", () => {
  const gate = read(
    fileURLToPath(
      new URL(
        "../../../../scripts/check-web-bundle-budget.mjs",
        import.meta.url,
      ),
    ),
  );
  const block = gate.slice(gate.indexOf("const LAZY_ONLY_BY_SECTION"));
  const delivery = block.slice(0, block.indexOf("});"));
  for (const prefix of [
    '"SinapseDispatchDialog-"',
    '"pt-BR.sinapseDispatch-"',
  ]) {
    assert.ok(
      delivery.includes(prefix),
      `o gate nao cobra ${prefix} fora do fecho de delivery`,
    );
  }
});
