import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";

import ptBRCore from "../i18n/locales/pt-BR.ts";
import enUSCore from "../i18n/locales/en-US.ts";
import ptBRCash from "../i18n/locales/parts/pt-BR.cash.ts";
import enUSCash from "../i18n/locales/parts/en-US.cash.ts";
import ptBRCustomers from "../i18n/locales/parts/pt-BR.customers.ts";
import enUSCustomers from "../i18n/locales/parts/en-US.customers.ts";
import ptBRSettings from "../i18n/locales/parts/pt-BR.settings.ts";
import enUSSettings from "../i18n/locales/parts/en-US.settings.ts";
import ptBRReservations from "../i18n/locales/parts/pt-BR.reservations.ts";
import enUSReservations from "../i18n/locales/parts/en-US.reservations.ts";
import ptBRMenu from "../i18n/locales/parts/pt-BR.menu.ts";
import enUSMenu from "../i18n/locales/parts/en-US.menu.ts";
import ptBRInventory from "../i18n/locales/parts/pt-BR.inventory.ts";
import enUSInventory from "../i18n/locales/parts/en-US.inventory.ts";
import ptBROnboarding from "../i18n/locales/parts/pt-BR.onboarding.ts";
import enUSOnboarding from "../i18n/locales/parts/en-US.onboarding.ts";
import ptBRDelivery from "../i18n/locales/parts/pt-BR.delivery.ts";
import enUSDelivery from "../i18n/locales/parts/en-US.delivery.ts";
import ptBRDeliveryRun from "../i18n/locales/parts/pt-BR.deliveryRun.ts";
import enUSDeliveryRun from "../i18n/locales/parts/en-US.deliveryRun.ts";
import ptBROnDemand from "../i18n/locales/parts/pt-BR.deliveryOnDemand.ts";
import enUSOnDemand from "../i18n/locales/parts/en-US.deliveryOnDemand.ts";
import ptBRIfoodDriver from "../i18n/locales/parts/pt-BR.ifoodDriver.ts";
import enUSIfoodDriver from "../i18n/locales/parts/en-US.ifoodDriver.ts";

/*
 * O NUCLEO DO CATALOGO E O CHUNK MAIS PERTO DO TETO DO GATE DE BUNDLE.
 *
 * Em 03/09/2026 ele passou dos 70 KiB gzip (71,12) quando #190 levou os 73
 * textos JSX crus para o catalogo. `cash`, `customers` e `admin` sairam do
 * nucleo: os dois primeiros viram partes lazy proprias, o terceiro foi para a
 * parte de Configuracoes (AdminCenter e importado por SettingsCenter). Esta
 * prova prende (1) que os tres nao voltam ao nucleo, (2) que cada parte
 * existe nos dois idiomas com as MESMAS chaves, e (3) que as rotas que leem
 * as partes as carregam junto com o chunk - senao o operador ve chave crua.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

test("cash, customers, admin e reservations nao moram mais no nucleo", () => {
  for (const [name, core] of [
    ["pt-BR", ptBRCore],
    ["en-US", enUSCore],
  ]) {
    for (const ns of [
      "cash",
      "customers",
      "admin",
      "reservations",
      "menu",
      "inventory",
      "onboarding",
    ]) {
      assert.equal(ns in core, false, `${name}: ${ns} voltou ao nucleo`);
    }
  }
});

test("cada parte existe nos dois idiomas com as mesmas chaves", () => {
  const pairs = [
    ["cash", ptBRCash, enUSCash],
    ["customers", ptBRCustomers, enUSCustomers],
    ["reservations", ptBRReservations, enUSReservations],
    ["menu", ptBRMenu, enUSMenu],
    ["inventory", ptBRInventory, enUSInventory],
    ["onboarding", ptBROnboarding, enUSOnboarding],
    [
      "admin (na parte settings)",
      { admin: ptBRSettings.admin },
      { admin: enUSSettings.admin },
    ],
  ];
  for (const [label, pt, en] of pairs) {
    const ptKeys = keyPaths(pt).sort();
    const enKeys = keyPaths(en).sort();
    assert.ok(ptKeys.length > 20, `${label}: parte pt-BR vazia`);
    assert.deepEqual(
      enKeys,
      ptKeys,
      `${label}: chaves divergem entre os idiomas`,
    );
  }
});

test("as rotas que leem as partes as carregam junto com o chunk", () => {
  const index = read("../i18n/index.ts");
  for (const part of [
    "cash",
    "customers",
    "reservations",
    "menu",
    "inventory",
    "onboarding",
  ]) {
    assert.match(
      index,
      new RegExp(`^  "${part}",$`, "m"),
      `${part} fora de LOCALE_PARTS`,
    );
    for (const locale of ["pt-BR", "en-US"]) {
      assert.ok(
        index.includes(
          `${part}: () => import("./locales/parts/${locale}.${part}")`,
        ),
        `loader ${locale}.${part} nao registrado`,
      );
    }
  }
  const dashboard = read("../pages/OperationalDashboard.tsx");
  assert.match(
    dashboard,
    /withLocalePart\("onboarding",\s*\(\) =>\s*loadSectionModule<typeof OnboardingChecklistModule>/,
  );
  assert.match(
    dashboard,
    /withLocalePart\(\["menu", "inventory"\],\s*\(\) =>\s*loadSectionModule<typeof MenuCenterModule>/,
  );
  assert.match(
    dashboard,
    /withLocalePart\("inventory",\s*\(\) =>\s*loadSectionModule<typeof InventoryCenterModule>/,
  );
  assert.match(
    dashboard,
    /withLocalePart\("reservations",\s*\(\) =>\s*loadSectionModule<typeof ReservationsCenterModule>\(\s*"reservations"\s*,?\s*\)/,
  );
  // Type-only namespace aliases preserve lazy loading and avoid the inline
  // import-query syntax that the portable security parser cannot fully read.
  for (const [alias, path] of [
    ["CashCenterModule", "../components/cash/CashCenter"],
    ["CustomersCenterModule", "../components/customers/CustomersCenter"],
    ["SettingsCenterModule", "../components/settings/SettingsCenter"],
    [
      "ReservationsCenterModule",
      "../components/reservations/ReservationsCenter",
    ],
  ]) {
    assert.ok(
      dashboard.includes(`import type * as ${alias} from "${path}";`),
      `${alias} must be a type-only namespace import`,
    );
    const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.doesNotMatch(
      dashboard,
      new RegExp(`^import\\s+(?!type\\b)[^;]*?from\\s+"${escapedPath}";`, "m"),
      `${alias} must not introduce an eager runtime import`,
    );
    assert.doesNotMatch(
      dashboard,
      new RegExp(`^import\\s+"${escapedPath}";`, "m"),
    );
  }
  assert.match(
    dashboard,
    /withLocalePart\(\["reports", "cash"\],\s*\(\) =>\s*loadSectionModule<typeof CashCenterModule>\(\s*"cash"\s*,?\s*\)/,
  );
  assert.match(
    dashboard,
    /withLocalePart\("customers",\s*\(\) =>\s*loadSectionModule<typeof CustomersCenterModule>\(\s*"customers"\s*,?\s*\)/,
  );
  // AdminCenter continua atras da fronteira de Configuracoes, que ja carrega
  // a parte `settings` - onde `admin` mora agora.
  const settingsCenter = read("../components/settings/SettingsCenter.tsx");
  const settingsPanels = read(
    "../components/settings/sections/SpecialPanels.tsx",
  );
  assert.match(settingsCenter, /import\("\.\/sections\/SpecialSettingsTab"\)/);
  assert.match(settingsPanels, /import\("\.\.\/\.\.\/admin\/AdminCenter"\)/);
  assert.match(
    dashboard,
    /withLocalePart\("settings",\s*\(\) =>\s*loadSectionModule<typeof SettingsCenterModule>\(\s*"settings"\s*,?\s*\)/,
  );
});

test("nenhum t() das partes e chamado fora da fronteira que as carrega", () => {
  // A prova le o codigo, nao o i18next: uma chave `cash.` fora de
  // components/cash/ seria renderizada crua por quem nunca abriu o Caixa.
  // Varredura em Node puro (sem shell: o Semgrep do CI reprova `execSync`).
  const srcDir = fileURLToPath(new URL("../../src", import.meta.url));
  const chave = /["'](cash|customers|admin|reservations)\./;
  const out = readdirSync(srcDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => chave.test(readFileSync(file, "utf8")))
    .map((file) => `src/${relative(srcDir, file).split(sep).join("/")}`)
    .sort();
  const offenders = out
    .filter(
      (file) => !file.startsWith("src/i18n/") && !file.endsWith(".test.mjs"),
    )
    .filter(
      (file) =>
        !/^src\/components\/(cash|customers|admin|reservations)\//.test(file),
    )
    // prefixo de EVENTO realtime, nao chave de texto
    .filter((file) => file !== "src/realtime/realtime-query-router.ts");
  assert.deepEqual(offenders, [], "chave de parte lida fora da fronteira lazy");
});

/*
 * A PARTE `delivery` E A PRIMEIRA QUE DIVIDE UM NAMESPACE COM O NUCLEO.
 *
 * Em 27/09/2026 o nucleo (baixado por TODA rota do painel) carregava centenas
 * de chaves `delivery.*` que so a Central de Rotas le, e o gate de script por
 * rota marcava settings 399,32 / delivery 398,54 / orders 375,51 KiB sob o
 * teto de 400: a proxima chave de qualquer tela reprovaria Configuracoes. Os
 * ramos exclusivos da Central foram para `parts/<locale>.delivery.ts`; ficaram
 * no nucleo so os que outras rotas leem. A fusao deep do i18next junta as duas
 * metades, e estas provas prendem a fronteira entre elas.
 */
/**
 * Ramos de `delivery` que MORAM NO NUCLEO, e por que. Qualquer outro ramo e
 * da Central e vai para a parte. Um ramo novo lido fora da Central entra aqui
 * com o motivo — nunca o contrario.
 */
const DELIVERY_CORE_BRANCHES = {
  // AddressPicker/AddressMiniMap: Configuracoes (DeliveryLocationCard) e
  // Pedidos (NewDeliveryModal) os montam, alem da propria Central.
  address: "Configuracoes e Pedidos",
  // DeliveryLocationCard, montado por SettingsCenter.
  location: "Configuracoes",
  // NewDeliveryModal, montado por OrdersCenter.
  new: "Pedidos",
  // Pequeno e generico (rotulos de estado da entrega).
  status: "generico",
};
const DELIVERY_PART_BRANCHES = Object.keys(ptBRDelivery.delivery);
const DELIVERY_RUN_BRANCHES = Object.keys(ptBRDeliveryRun.delivery);
const DELIVERY_LAZY_BRANCHES = [
  ...new Set([...DELIVERY_PART_BRANCHES, ...DELIVERY_RUN_BRANCHES]),
];
const SRC_DIR = fileURLToPath(new URL("../../src", import.meta.url));
const relSrc = (file) => `src/${relative(SRC_DIR, file).split(sep).join("/")}`;
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Uma chave (literal ou prefixo de template) de um ramo que saiu do nucleo. */
const movedDeliveryKey = new RegExp(
  `["'\`]delivery\\.(${DELIVERY_LAZY_BRANCHES.map(escapeRegExp).join("|")})\\b`,
  "g",
);

test("delivery: a parte existe nos dois idiomas com as mesmas chaves", () => {
  assert.deepEqual(
    Object.keys(enUSDelivery.delivery),
    DELIVERY_PART_BRANCHES,
    "os dois idiomas movem os MESMOS ramos",
  );
  assert.ok(DELIVERY_PART_BRANCHES.length >= 10, "parte delivery quase vazia");
  // RunCard/RunInspector load more run/collect labels with deliveryRun.
  // The namespace is deep-merged; a shallow spread would discard siblings.
  assert.deepEqual(DELIVERY_RUN_BRANCHES.toSorted(), ["collect", "run"]);
  assert.deepEqual(
    Object.keys(enUSDeliveryRun.delivery),
    DELIVERY_RUN_BRANCHES,
  );
  const ptRouteKeys = keyPaths(ptBRDelivery);
  const ptRunKeys = keyPaths(ptBRDeliveryRun.delivery, "delivery");
  assert.deepEqual(
    ptRouteKeys.filter((key) => ptRunKeys.includes(key)),
    [],
    "as partes nao duplicam nem sobrescrevem chaves de delivery",
  );
  const ptKeys = [
    ...ptRouteKeys,
    ...ptRunKeys,
    ...keyPaths(ptBROnDemand),
  ].sort();
  assert.equal(
    new Set(ptKeys).size,
    ptKeys.length,
    "nenhuma folha duplicada entre as partes",
  );
  const enKeys = [
    ...keyPaths(enUSDelivery),
    ...keyPaths(enUSDeliveryRun.delivery, "delivery"),
    ...keyPaths(enUSOnDemand),
  ].sort();
  assert.ok(
    ptKeys.length > 500,
    `namespace delivery lazy pt-BR com ${ptKeys.length} chaves`,
  );
  assert.deepEqual(
    enKeys,
    ptKeys,
    "delivery: chaves divergem entre os idiomas",
  );
});

test("delivery: so os ramos lidos fora da Central moram no nucleo, e os movidos nao voltam", () => {
  for (const [name, core, part] of [
    ["pt-BR", ptBRCore, ptBRDelivery],
    ["en-US", enUSCore, enUSDelivery],
  ]) {
    assert.deepEqual(
      Object.keys(core.delivery).sort(),
      Object.keys(DELIVERY_CORE_BRANCHES).sort(),
      `${name}: ramo de delivery no nucleo sem motivo — o que so a Central le vai para parts/${name}.delivery.ts`,
    );
    for (const branch of DELIVERY_LAZY_BRANCHES) {
      assert.equal(
        branch in core.delivery,
        false,
        `${name}: delivery.${branch} voltou ao nucleo`,
      );
    }
    for (const branch of Object.keys(DELIVERY_CORE_BRANCHES)) {
      assert.equal(
        branch in part.delivery,
        false,
        `${name}: delivery.${branch} e lido fora da Central e nao pode morar so na parte`,
      );
    }
  }
});

test("delivery: a rota de entregas carrega a parte junto com o chunk, e so ela monta a Central", () => {
  const index = read("../i18n/index.ts");
  assert.match(index, /^  "delivery",$/m, "delivery fora de LOCALE_PARTS");
  for (const locale of ["pt-BR", "en-US"]) {
    assert.ok(
      index.includes(
        `delivery: () => import("./locales/parts/${locale}.delivery")`,
      ),
      `loader ${locale}.delivery nao registrado`,
    );
  }
  const dashboard = read("../pages/OperationalDashboard.tsx");
  assert.match(
    dashboard,
    /withLocalePart\("delivery",\s*\(\) =>\s*loadSectionModule<typeof RoutesDeliveriesModule>\(\s*"delivery"\s*,?\s*\)/,
  );
  const path = "../components/delivery/RoutesDeliveries";
  assert.ok(
    dashboard.includes(
      `import type * as RoutesDeliveriesModule from "${path}";`,
    ),
    "RoutesDeliveriesModule must be a type-only namespace import",
  );
  assert.doesNotMatch(
    dashboard,
    new RegExp(
      `^import\\s+(?!type\\b)[^;]*?from\\s+"${escapeRegExp(path)}";`,
      "m",
    ),
  );
  // O gate de orcamento cobra a parte da rota (e `assertLocalePartMapIsCurrent`
  // reprova se o mapa sair de sincronia com o dashboard).
  assert.match(
    read("../../../../scripts/check-web-bundle-budget.mjs"),
    /^  delivery: "delivery",$/m,
  );
  // Uma segunda rota lazy que montasse a Central renderizaria chave crua:
  // `withLocalePart` so vale para a fronteira que o declara.
  const mounts = readdirSync(SRC_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => !file.includes(`${sep}components${sep}delivery${sep}`))
    .filter((file) =>
      /components\/delivery\/RoutesDeliveries["']/.test(
        readFileSync(file, "utf8"),
      ),
    )
    .map(relSrc)
    .sort();
  assert.deepEqual(mounts, [
    "src/lib/section-loaders.js",
    "src/pages/OperationalDashboard.tsx",
  ]);
});

test("delivery: nenhum arquivo fora de components/delivery le um ramo que saiu do nucleo", () => {
  // `delivery.address/location/new/status` ficam no nucleo, entao a fronteira
  // e por RAMO, nao pelo namespace. `delivery.view`, `delivery.dispatch`... sao
  // nomes de PERMISSAO e `delivery.updated` e EVENTO: nenhum colide com um ramo.
  const offenders = readdirSync(SRC_DIR, {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .map(relSrc)
    .filter((file) => !file.startsWith("src/i18n/"))
    .filter((file) => !file.startsWith("src/components/delivery/"))
    .filter((file) => {
      movedDeliveryKey.lastIndex = 0;
      return movedDeliveryKey.test(
        readFileSync(join(SRC_DIR, "..", file), "utf8"),
      );
    })
    .sort();
  assert.deepEqual(
    offenders,
    [],
    "ramo da parte delivery lido fora da Central",
  );
});

test("delivery: o que Configuracoes e Pedidos montam de components/delivery so le ramos do nucleo", () => {
  /*
   * A fronteira de pasta nao basta: SettingsCenter monta DeliveryLocationCard
   * e OrdersCenter monta NewDeliveryModal, arquivos DESTA pasta que rodam sem
   * a parte. Aqui se segue o fecho dos imports estaticos que saem de fora da
   * pasta e se cobra que nenhum arquivo alcancado leia um ramo movido.
   */
  const deliveryDir = join(SRC_DIR, "components", "delivery");
  // Resolve so codigo (.ts/.tsx/.js); folhas CSS e JSON nao leem catalogo.
  const resolveModule = (from, spec) => {
    const base = resolve(dirname(from), spec);
    return (
      [base, `${base}.ts`, `${base}.tsx`, `${base}.js`].find(
        (candidate) =>
          /\.(tsx?|js)$/.test(candidate) &&
          existsSync(candidate) &&
          statSync(candidate).isFile(),
      ) ?? null
    );
  };
  // Imports estaticos com o que cada um traz (`import type` nao roda).
  // `[^;]` impede o casamento de atravessar a declaracao anterior.
  const importsOf = (file) =>
    [
      ...readFileSync(file, "utf8").matchAll(
        /^import\s+(type\s+)?(?:([^;]*?)\s+from\s+)?["'](\.[^"']+)["'];/gm,
      ),
    ]
      .filter((match) => !match[1])
      .map((match) => ({
        bindings: match[2] ?? "",
        target: resolveModule(file, match[3]),
      }))
      .filter(({ target }) => target && target.startsWith(deliveryDir + sep));

  const outside = readdirSync(SRC_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => !file.startsWith(deliveryDir + sep))
    .filter((file) => !file.startsWith(join(SRC_DIR, "i18n") + sep));
  const reached = new Map();
  const pending = outside.flatMap((file) =>
    importsOf(file).map((edge) => ({ ...edge, from: file })),
  );
  while (pending.length > 0) {
    const edge = pending.pop();
    const seen = reached.get(edge.target) ?? new Set();
    const already = reached.has(edge.target);
    seen.add(
      `${relSrc(edge.from)} {${edge.bindings.replace(/\s+/g, " ").trim()}}`,
    );
    reached.set(edge.target, seen);
    if (!already) {
      pending.push(
        ...importsOf(edge.target).map((next) => ({
          ...next,
          from: edge.target,
        })),
      );
    }
  }
  const reachedFiles = [...reached.keys()].map(relSrc).sort();
  // Os pontos de entrada conhecidos precisam estar no fecho, senao a prova
  // estaria olhando para o nada.
  for (const expected of [
    "src/components/delivery/DeliveryLocationCard.tsx",
    "src/components/delivery/NewDeliveryModal.tsx",
    "src/components/delivery/AddressPicker.tsx",
    "src/components/delivery/AddressMiniMap.tsx",
  ]) {
    assert.ok(reachedFiles.includes(expected), `${expected} saiu do fecho`);
  }
  assert.ok(
    !reachedFiles.includes("src/components/delivery/RoutesDeliveries.tsx"),
    "a Central nao pode ser importada estaticamente de fora da sua rota",
  );

  const offenders = [];
  for (const [file, importers] of reached) {
    const keys = [...readFileSync(file, "utf8").matchAll(movedDeliveryKey)].map(
      (m) => m[0].slice(1),
    );
    if (keys.length === 0) continue;
    /*
     * geo-sim.ts guarda as chaves `delivery.map.tag*` da etiqueta da moto, que
     * so os motores do mapa da Central traduzem (`vehicleTagKey`). De fora da
     * rota so AddressMiniMap o importa, e so pela paleta: enquanto for so ela,
     * nenhuma daquelas chaves roda em Configuracoes ou Pedidos.
     */
    if (relSrc(file) === "src/components/delivery/geo-sim.ts") {
      const bindings = [...importers].map((importer) =>
        importer.replace(/^[^{]*/, ""),
      );
      if (bindings.every((binding) => binding === "{{ deliveryPalette }}"))
        continue;
    }
    offenders.push(
      `${relSrc(file)} (${[...new Set(keys)].join(", ")}) <- ${[...importers].join("; ")}`,
    );
  }
  assert.deepEqual(
    offenders,
    [],
    "Configuracoes/Pedidos alcancam um ramo que so a parte delivery tem",
  );
});

/*
 * A PARTE `ifoodDriver` (27/09/2026): o texto do painel "Entregador iFood"
 * saiu da parte `delivery` e chega com o chunk do modal. Na parte da rota ele
 * custava ~2,5 KiB comprimidos a toda abertura de `/app/delivery` — e deixava
 * a rota 0,86 KiB acima do teto de 400 KiB de script — para um painel que so
 * abre depois de um toque e que filial sem logistica do iFood nunca abre.
 */
const IFOOD_ROW_KEYS = ["pill", "rowCta"];

test("ifoodDriver: a parte existe nos dois idiomas, so com o painel", () => {
  for (const [name, part] of [
    ["pt-BR", ptBRIfoodDriver],
    ["en-US", enUSIfoodDriver],
  ]) {
    assert.deepEqual(Object.keys(part), ["delivery"], `${name}: so delivery`);
    assert.deepEqual(
      Object.keys(part.delivery),
      ["ifoodDriver"],
      `${name}: a parte ifoodDriver so traz delivery.ifoodDriver`,
    );
    for (const key of IFOOD_ROW_KEYS) {
      assert.equal(
        key in part.delivery.ifoodDriver,
        false,
        `${name}: delivery.ifoodDriver.${key} e desenhado pela FILA e nao pode esperar o modal`,
      );
    }
  }
  const ptKeys = keyPaths(ptBRIfoodDriver).sort();
  assert.ok(
    ptKeys.length > 100,
    `parte ifoodDriver pt-BR com ${ptKeys.length} chaves`,
  );
  assert.deepEqual(
    keyPaths(enUSIfoodDriver).sort(),
    ptKeys,
    "ifoodDriver: chaves divergem entre os idiomas",
  );
  // A metade que fica na parte da rota: so o que a fila desenha.
  for (const [name, part] of [
    ["pt-BR", ptBRDelivery],
    ["en-US", enUSDelivery],
  ]) {
    assert.deepEqual(
      Object.keys(part.delivery.ifoodDriver).sort(),
      [...IFOOD_ROW_KEYS].sort(),
      `${name}: texto do painel do iFood voltou para a parte delivery`,
    );
  }
});

test("ifoodDriver: a parte chega com o chunk do modal, e so o modal le o painel", () => {
  const index = read("../i18n/index.ts");
  assert.match(
    index,
    /^  "ifoodDriver",$/m,
    "ifoodDriver fora de LOCALE_PARTS",
  );
  for (const locale of ["pt-BR", "en-US"]) {
    assert.ok(
      index.includes(
        `ifoodDriver: () => import("./locales/parts/${locale}.ifoodDriver")`,
      ),
      `loader ${locale}.ifoodDriver nao registrado`,
    );
  }
  const routes = read("../components/delivery/RoutesDeliveries.tsx");
  assert.match(
    routes,
    /const IfoodDriverModal = retryableLazyComponent\(\s*withLocalePart\("ifoodDriver", \(\) =>\s*import\("\.\/IfoodDriverModal"\)/,
    "o modal precisa carregar a parte junto com o chunk",
  );
  // Ninguem importa o modal estaticamente: seria montar sem a parte.
  const files = readdirSync(SRC_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => !file.startsWith(join(SRC_DIR, "i18n") + sep));
  const staticImporters = files
    .filter((file) =>
      /^import\s+(?!type\b)[^;]*?from\s+["'][^"']*IfoodDriverModal["'];/m.test(
        readFileSync(file, "utf8"),
      ),
    )
    .map(relSrc);
  assert.deepEqual(
    staticImporters,
    [],
    "IfoodDriverModal importado estaticamente",
  );
  // Chaves do painel (tudo em ifoodDriver menos pill/rowCta) so no modal.
  const panelKey = new RegExp(
    `["'\`]delivery\\.ifoodDriver\\.(?!(?:${IFOOD_ROW_KEYS.join("|")})\\b)`,
  );
  const readers = files
    .filter((file) => panelKey.test(readFileSync(file, "utf8")))
    .map(relSrc)
    .sort();
  assert.deepEqual(readers, ["src/components/delivery/IfoodDriverModal.tsx"]);
});

/*
 * A PARTE `sinapse` (28/09/2026, Entregas V3 8.2): o texto do cartao "A
 * Sinapse sugere" saiu da parte `delivery` e chega com o chunk do cartao — que
 * a doca so monta quando o instantaneo diz que a filial esta em ASSIST. As
 * chaves continuam `delivery.sinapse.*`; so o arquivo que as traz mudou.
 */
test("sinapse: a parte existe nos dois idiomas, com as mesmas chaves, e saiu da parte delivery", async () => {
  const { default: ptBRSinapse } =
    await import("../i18n/locales/parts/pt-BR.sinapse.ts");
  const { default: enUSSinapse } =
    await import("../i18n/locales/parts/en-US.sinapse.ts");
  for (const [name, part] of [
    ["pt-BR", ptBRSinapse],
    ["en-US", enUSSinapse],
  ]) {
    assert.deepEqual(Object.keys(part), ["delivery"], `${name}: so delivery`);
    assert.deepEqual(
      Object.keys(part.delivery),
      ["sinapse"],
      `${name}: a parte sinapse so traz delivery.sinapse`,
    );
  }
  const ptKeys = keyPaths(ptBRSinapse).sort();
  assert.ok(
    ptKeys.length > 60,
    `parte sinapse pt-BR com ${ptKeys.length} chaves`,
  );
  assert.deepEqual(
    keyPaths(enUSSinapse).sort(),
    ptKeys,
    "sinapse: chaves divergem entre os idiomas",
  );
  for (const [name, part] of [
    ["pt-BR", ptBRDelivery],
    ["en-US", enUSDelivery],
    ["pt-BR nucleo", ptBRCore],
    ["en-US nucleo", enUSCore],
  ]) {
    assert.equal(
      "sinapse" in (part.delivery ?? {}),
      false,
      `${name}: delivery.sinapse voltou para fora da parte sinapse`,
    );
  }
});

test("sinapse: a parte chega com o chunk do cartao, o cartao so monta em ASSIST, e so ele (e a projecao) le delivery.sinapse", () => {
  const index = read("../i18n/index.ts");
  assert.match(index, /^  "sinapse",$/m, "sinapse fora de LOCALE_PARTS");
  for (const locale of ["pt-BR", "en-US"]) {
    assert.ok(
      index.includes(
        `sinapse: () => import("./locales/parts/${locale}.sinapse")`,
      ),
      `loader ${locale}.sinapse nao registrado`,
    );
  }
  const routes = read("../components/delivery/RoutesDeliveries.tsx");
  assert.match(
    routes,
    /const SinapseDepartureCard = retryableLazyComponent\(\s*withLocalePart\("sinapse", \(\) =>\s*import\("\.\/SinapseDepartureCard"\)/,
    "o cartao precisa carregar a parte junto com o chunk",
  );
  assert.match(
    routes,
    /data\.sinapse\?\.mode === "ASSIST" && \(\s*<Suspense fallback=\{null\}>\s*<SinapseDepartureCard/,
    "o cartao so monta quando o instantaneo diz ASSIST",
  );
  const files = readdirSync(SRC_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => !file.startsWith(join(SRC_DIR, "i18n") + sep));
  const staticImporters = files
    .filter((file) =>
      /^import\s+(?!type\b)[^;]*?from\s+["'][^"']*SinapseDepartureCard["'];/m.test(
        readFileSync(file, "utf8"),
      ),
    )
    .map(relSrc);
  assert.deepEqual(
    staticImporters,
    [],
    "SinapseDepartureCard importado estaticamente",
  );
  const readers = files
    .filter((file) =>
      /["'`]delivery\.sinapse\./.test(readFileSync(file, "utf8")),
    )
    .map(relSrc)
    .sort();
  assert.deepEqual(readers, [
    "src/components/delivery/SinapseDepartureCard.tsx",
    "src/components/delivery/sinapse-departures.ts",
  ]);
});

/*
 * A PARTE `sinapseConfig` (28/09/2026, Entregas V3 8.3): o painel "Sinapse
 * Chegada" das Configuracoes chega por `import()` quando a aba abre, com o
 * texto dele. A parte `settings` so ganha o nome da aba.
 */
test("sinapseConfig: a parte existe nos dois idiomas, chega com o painel lazy, e so o painel le settings.sinapseArrival", async () => {
  const { default: pt } =
    await import("../i18n/locales/parts/pt-BR.sinapseConfig.ts");
  const { default: en } =
    await import("../i18n/locales/parts/en-US.sinapseConfig.ts");
  for (const [name, part] of [
    ["pt-BR", pt],
    ["en-US", en],
  ]) {
    assert.deepEqual(Object.keys(part), ["settings"], `${name}: so settings`);
    assert.deepEqual(Object.keys(part.settings), ["sinapseArrival"]);
  }
  assert.deepEqual(keyPaths(en).sort(), keyPaths(pt).sort());
  for (const [name, part] of [
    ["pt-BR settings", ptBRSettings],
    ["en-US settings", enUSSettings],
  ]) {
    assert.equal(
      "sinapseArrival" in part.settings,
      false,
      `${name}: o texto do painel voltou para a parte settings`,
    );
    assert.ok(
      part.settings.tabs.sinapseArrival,
      `${name}: falta o nome da aba`,
    );
  }
  const index = read("../i18n/index.ts");
  assert.match(index, /^  "sinapseConfig",$/m);
  const center = read("../components/settings/SettingsCenter.tsx");
  const panels = read("../components/settings/sections/SpecialPanels.tsx");
  assert.match(
    panels,
    /const Arrival = retryableLazyComponent\(\s*withLocalePart\("sinapseConfig", \(\) =>\s*import\("\.\.\/SinapseArrivalPanel"\)/,
  );
  // A aba e o painel pedem a MESMA permissao da rota PUT.
  assert.match(
    center,
    /if \(panel === "sinapse-arrival"\) return canManageDelivery;/,
  );
  assert.match(
    center,
    /\{canManageDelivery &&\s*navButton\(\s*"sinapse-arrival"/,
  );
  const files = readdirSync(SRC_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => !file.startsWith(join(SRC_DIR, "i18n") + sep));
  assert.deepEqual(
    files
      .filter((file) =>
        /^import\s+(?!type\b)[^;]*?from\s+["'][^"']*SinapseArrivalPanel["'];/m.test(
          readFileSync(file, "utf8"),
        ),
      )
      .map(relSrc),
    [],
  );
  // The form and quality section remain inside the panel's lazy boundary.
  for (const child of ["SinapseArrivalForm", "SinapseQualitySection"]) {
    const directImport = new RegExp(
      `^import\\s+(?!type\\b)[^;]*?from\\s+["'][^"']*${child}["'];`,
      "m",
    );
    assert.deepEqual(
      files
        .filter((file) => directImport.test(readFileSync(file, "utf8")))
        .map(relSrc),
      ["src/components/settings/SinapseArrivalPanel.tsx"],
      `${child} stays behind the settings panel`,
    );
  }
  assert.deepEqual(
    files
      .filter((file) =>
        /["'`]settings\.sinapseArrival\./.test(readFileSync(file, "utf8")),
      )
      .map(relSrc)
      .sort(),
    [
      // The form is owned and imported only by the same lazy settings panel.
      "src/components/settings/SinapseArrivalForm.tsx",
      "src/components/settings/SinapseArrivalPanel.tsx",
      // 8.5: a secao Qualidade, importada so pelo painel (mesmo chunk lazy).
      "src/components/settings/SinapseQualitySection.tsx",
      "src/components/settings/sinapse-arrival-config.ts",
    ],
  );
});
