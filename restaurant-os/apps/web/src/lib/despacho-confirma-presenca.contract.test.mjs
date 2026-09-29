import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import ptBRDelivery from "../i18n/locales/parts/pt-BR.delivery.ts";
import enUSDelivery from "../i18n/locales/parts/en-US.delivery.ts";
import ptBROnDemand from "../i18n/locales/parts/pt-BR.deliveryOnDemand.ts";
import enUSOnDemand from "../i18n/locales/parts/en-US.deliveryOnDemand.ts";

/*
 * O QUE SO EXISTE SOB DEMANDA NAO ENTRA NO FECHO ESTATICO DA CENTRAL
 * (Entregas V3, 5.6, 28/09/2026).
 *
 * A rota `/app/delivery` estava a 0,75 KiB do teto de 400 KiB de script
 * (check-web-bundle-budget.mjs). A confirmacao de presenca do despacho so
 * existe depois de um 409, e o painel do ensaio de rota so depois de um
 * endereco escolhido: os dois chegam por import(), com a parte
 * `deliveryOnDemand` do catalogo. Estas provas leem o CODIGO — o grafo dos
 * imports estaticos a partir de `RoutesDeliveries.tsx` — e nao dependem de
 * build; o gate de orcamento repete a pergunta sobre os chunks construidos
 * (`LAZY_ONLY_BY_SECTION`).
 */
const SRC = fileURLToPath(new URL("../", import.meta.url));
const DELIVERY = join(SRC, "components", "delivery");
const read = (file) => readFileSync(file, "utf8");
const relSrc = (file) => `src/${relative(SRC, file).split(sep).join("/")}`;

/** Os modulos que so a recusa do despacho e o ensaio de rota buscam. */
const ON_DEMAND = [
  join(DELIVERY, "CourierOperationsModal.tsx"),
  join(DELIVERY, "DispatchPresenceConfirm.tsx"),
  join(DELIVERY, "dispatch-presence.css"),
  join(DELIVERY, "RouteSimulationPanel.tsx"),
  join(SRC, "i18n", "locales", "parts", "pt-BR.deliveryOnDemand.ts"),
  join(SRC, "i18n", "locales", "parts", "en-US.deliveryOnDemand.ts"),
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

/**
 * Imports que o navegador resolve ANTES de executar o modulo: `import ...
 * from`, `import "./x.css"` e `export ... from`. `import type`/`export type`
 * somem na compilacao; `import()` e sob demanda.
 */
function staticImports(file) {
  const source = read(file);
  const found = [];
  for (const match of source.matchAll(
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

const routes = read(join(DELIVERY, "RoutesDeliveries.tsx"));

test("o fecho estatico da Central nao alcanca a recusa do despacho, o ensaio de rota nem o texto deles", () => {
  const reached = staticClosure(join(DELIVERY, "RoutesDeliveries.tsx"));
  // A prova tem dentes: o fecho anda (o cliente HTTP, o catalogo, a folha).
  for (const file of [
    join(SRC, "lib", "api.ts"),
    join(SRC, "i18n", "index.ts"),
    join(DELIVERY, "delivery-flow.css"),
    join(DELIVERY, "RouteSimulationPay.tsx"),
  ]) {
    assert.ok(reached.has(file), `o fecho deveria alcancar ${relSrc(file)}`);
  }
  for (const file of ON_DEMAND) {
    assert.ok(existsSync(file), `${relSrc(file)} sumiu`);
    assert.equal(
      reached.has(file),
      false,
      `${relSrc(file)} entrou no fecho estatico de /app/delivery`,
    );
  }
});

test("a recusa e o ensaio chegam por import(), cada um com a parte `deliveryOnDemand`", () => {
  assert.match(
    routes,
    /const loadDispatchPresence = withLocalePart\(\s*"deliveryOnDemand",\s*\(\) => import\("\.\/DispatchPresenceConfirm"\),?\s*\);/,
  );
  assert.match(
    routes,
    /const RouteSimulationPanel = retryableLazyComponent\(\s*withLocalePart\("deliveryOnDemand", \(\) =>\s*import\("\.\/RouteSimulationPanel"\)/,
  );
  // O chunk da recusa e buscado SO no caminho do erro: dentro do `onError`
  // do despacho, para os dois codigos, e em nenhum outro lugar.
  assert.equal(
    [...routes.matchAll(/loadDispatchPresence\(\)/g)].length,
    1,
    "a recusa so e buscada num lugar",
  );
  const onError = routes.slice(
    routes.indexOf("const dispatchMut = useMutation({"),
    routes.indexOf("const deliverMut = useMutation({"),
  );
  assert.match(onError, /onError: \(error, value\) => \{/);
  assert.match(onError, /DISPATCH_REFUSAL\.test\(serverErrorCode\(error\)/);
  assert.match(onError, /loadDispatchPresence\(\)\.then\(/);
  assert.match(
    routes,
    /const DISPATCH_REFUSAL = \/\^DELIVERY_COURIER_\(PRESENCE_REQUIRED\|RUN_ACTIVE\)\$\/;/,
  );
  // Fora deles mesmos (a recusa traz a propria folha), ninguem os importa
  // estaticamente — a rota so com `import type`.
  const offenders = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => !ON_DEMAND.includes(file))
    .filter((file) =>
      staticImports(file).some((target) => ON_DEMAND.includes(target)),
    )
    .map(relSrc);
  assert.deepEqual(offenders, []);
});

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

test("cadastro aguarda seu catalogo; rotulos de veiculo compartilhados continuam disponiveis na doca", () => {
  const routes = read(join(DELIVERY, "RoutesDeliveries.tsx"));
  assert.match(
    routes,
    /const CourierOperationsModal = retryableLazyComponent\(\s*withLocalePart\("deliveryOnDemand", \(\) =>\s*import\("\.\/CourierOperationsModal"\)/,
  );
  for (const [route, demand] of [
    [ptBRDelivery, ptBROnDemand],
    [enUSDelivery, enUSOnDemand],
  ]) {
    assert.deepEqual(Object.keys(route.delivery.couriers.form).sort(), [
      "vehicleBike",
      "vehicleCar",
      "vehicleMoto",
    ]);
    for (const key of ["messages", "privacy"]) {
      assert.equal(route.delivery.couriers[key], undefined);
      assert.ok(Object.keys(demand.delivery.couriers[key]).length > 0);
    }
  }
  const moved = new Set(
    keyPaths(ptBROnDemand.delivery.couriers, "delivery.couriers"),
  );
  const offenders = [];
  for (const entry of readdirSync(SRC, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue;
    const file = join(entry.parentPath ?? entry.path, entry.name);
    if (
      file === join(DELIVERY, "CourierOperationsModal.tsx") ||
      file.includes(`${sep}i18n${sep}`)
    )
      continue;
    for (const [, key] of read(file).matchAll(
      /["'](delivery\.couriers\.[\w.]+)["']/g,
    )) {
      if (moved.has(key)) offenders.push(`${relSrc(file)}: ${key}`);
    }
    for (const target of staticImports(file))
      if (target === join(DELIVERY, "CourierOperationsModal.tsx"))
        offenders.push(`${relSrc(file)}: static modal`);
  }
  assert.deepEqual(offenders, []);
});

test("a parte `deliveryOnDemand` existe nos dois idiomas, registrada, com os paineis e cadastro sem repetir a parte da rota", () => {
  const index = read(join(SRC, "i18n", "index.ts"));
  assert.match(index, /^ {2}"deliveryOnDemand",$/m);
  for (const locale of ["pt-BR", "en-US"]) {
    assert.ok(
      index.includes(
        `deliveryOnDemand: () => import("./locales/parts/${locale}.deliveryOnDemand")`,
      ),
      `loader ${locale}.deliveryOnDemand nao registrado`,
    );
  }
  for (const [locale, part, routePart] of [
    ["pt-BR", ptBROnDemand, ptBRDelivery],
    ["en-US", enUSOnDemand, enUSDelivery],
  ]) {
    assert.deepEqual(Object.keys(part), ["delivery"], locale);
    assert.deepEqual(
      Object.keys(part.delivery).sort(),
      ["couriers", "dispatchPresence", "simulation"],
      `${locale}: somente superficies sob demanda`,
    );
    // Nada duplicado: o que chega com o chunk nao repete a parte da rota.
    const routeKeys = new Set(keyPaths(routePart));
    for (const key of keyPaths(part)) {
      assert.equal(
        routeKeys.has(key),
        false,
        `${locale}: ${key} em duas partes`,
      );
    }
    assert.equal(
      "dispatchPresence" in routePart.delivery,
      false,
      `${locale}: o texto da recusa voltou para a parte da rota`,
    );
  }
  assert.deepEqual(
    keyPaths(enUSOnDemand).sort(),
    keyPaths(ptBROnDemand).sort(),
    "as chaves divergem entre os idiomas",
  );
});

test("so os modulos sob demanda leem o texto sob demanda; o que a rota le esta na parte da rota", () => {
  const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => !file.startsWith(join(SRC, "i18n") + sep));
  const onDemandKeys = keyPaths(ptBROnDemand).map((key) =>
    key.replace(/_(one|other)$/, ""),
  );
  const readers = new Map();
  for (const file of files) {
    const source = read(file);
    for (const key of onDemandKeys) {
      if (!new RegExp(`["'\`]${key.replaceAll(".", "\\.")}["'\`]`).test(source))
        continue;
      readers.set(relSrc(file), [...(readers.get(relSrc(file)) ?? []), key]);
    }
  }
  assert.deepEqual([...readers.keys()].sort(), [
    "src/components/delivery/CourierOperationsModal.tsx",
    "src/components/delivery/DispatchPresenceConfirm.tsx",
    "src/components/delivery/RouteSimulationPanel.tsx",
  ]);
  // O que os arquivos ESTATICOS leem de `delivery.simulation` chega com a
  // rota (parte `delivery`), nunca so com o chunk do ensaio.
  for (const file of ["RoutesDeliveries.tsx", "RouteSimulationPay.tsx"]) {
    const source = read(join(DELIVERY, file));
    const keys = [
      ...source.matchAll(/"delivery\.simulation\.([a-zA-Z]+)"/g),
    ].map((match) => match[1]);
    assert.ok(keys.length > 0, `${file} nao le o ensaio?`);
    for (const key of keys) {
      for (const [locale, routePart] of [
        ["pt-BR", ptBRDelivery],
        ["en-US", enUSDelivery],
      ]) {
        assert.equal(
          typeof routePart.delivery.simulation[key],
          "string",
          `${locale}: delivery.simulation.${key} e lido por ${file} e tem de chegar com a rota`,
        );
      }
    }
  }
});

test("a copia e honesta: confirmar registra so a presenca, nenhum dinheiro, o acerto continua no Recolher", () => {
  const pt = ptBROnDemand.delivery.dispatchPresence;
  assert.equal(pt.question, "{{name}} já voltou para a loja?");
  assert.equal(pt.confirm, "Confirmar presença e despachar");
  assert.equal(pt.notNow, "Agora não");
  assert.match(pt.note, /só que a pessoa está aqui na loja/);
  assert.match(pt.note, /nenhum dinheiro é recebido/);
  assert.match(pt.note, /O acerto da corrida anterior continua no Recolher\./);
  for (const form of ["runActive_one", "runActive_other"]) {
    assert.match(pt[form], /\{\{name\}\}/);
    assert.match(pt[form], /\{\{count\}\}/);
  }
  const en = enUSOnDemand.delivery.dispatchPresence;
  assert.match(en.note, /no money is collected/);
  assert.match(en.note, /stays in Collect/);
  // "Collect" e o nome do Recolher no en-US (a mesma palavra do toast do 5.1).
  assert.match(
    enUSDelivery.operatorErrors.codes.DELIVERY_COURIER_PRESENCE_REQUIRED,
    /Collect/,
  );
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
  assert.ok(block.length > 0, "o gate perdeu LAZY_ONLY_BY_SECTION");
  for (const prefix of [
    '"DispatchPresenceConfirm-"',
    '"RouteSimulationPanel-"',
    '"pt-BR.deliveryOnDemand-"',
  ]) {
    assert.ok(
      block.slice(0, block.indexOf("});")).includes(prefix),
      `o gate nao cobra ${prefix} fora do fecho de delivery`,
    );
  }
});
