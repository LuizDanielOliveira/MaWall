import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

/*
 * O REPLANEJAMENTO NAO VIAJA NA ABERTURA DE `/app/delivery` (Entregas V3 5.6).
 *
 * A rota encosta no teto de script (check-web-bundle-budget.mjs, que cobra o
 * mesmo pelos nomes dos chunks construidos: `RunReplanPanel-`, `RunCard-`,
 * `pt-BR.deliveryRun-`). Aqui a pergunta e feita a FONTE: o painel e o
 * cliente dele so por `import()` a partir do inspetor, o texto (`deliveryRun`)
 * so com os chunks que o desenham, e a Central so com `import type`.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const routes = read("../components/delivery/RoutesDeliveries.tsx");
const inspector = read("../components/delivery/RunInspector.tsx");
const card = read("../components/delivery/RunCard.tsx");

const staticImports = (source) =>
  [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)";/gms)].map(
    (match) => match[1],
  );

test("o painel da previa chega por import() com o inspetor, nunca no fecho estatico", () => {
  assert.match(
    inspector,
    /const RunReplanPanel = retryableLazyComponent\(\(\) =>\s*import\("\.\/RunReplanPanel"\)/,
  );
  for (const [name, source] of [
    ["RoutesDeliveries", routes],
    ["RunInspector", inspector],
    ["RunCard", card],
  ]) {
    const imports = staticImports(source);
    assert.ok(!imports.includes("./RunReplanPanel"), `${name} importa o painel`);
    assert.ok(!imports.includes("./run-replan-api"), `${name} importa o cliente`);
  }
  // A Central so conhece o TIPO do resultado.
  assert.match(routes, /^import type \{ ReplanApplied \} from "\.\/run-replan-api";$/m);
});

test("a parte `deliveryRun` chega com o cartao e com o inspetor", () => {
  // Desde o 4.8 os dois chunks trazem tambem a parte das ocorrencias
  // (`deliveryIncident`); a `deliveryRun` continua em cada um.
  assert.match(
    routes,
    /const RunCard = retryableLazyComponent\(\s*withLocalePart\(\["deliveryRun", "deliveryIncident"\], \(\) =>\s*import\("\.\/RunCard"\)/,
  );
  assert.match(
    routes,
    /const RunInspector = retryableLazyComponent\(\s*withLocalePart\(\["runReceipt", "deliveryRun", "deliveryIncident"\], \(\) =>\s*import\("\.\/RunInspector"\)/,
  );
  const index = read("../i18n/index.ts");
  assert.match(index, /^ {2}"deliveryRun",$/m);
  for (const locale of ["pt-BR", "en-US"])
    assert.ok(
      index.includes(
        `deliveryRun: () => import("./locales/parts/${locale}.deliveryRun")`,
      ),
      `loader ${locale}.deliveryRun`,
    );
});

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

test("a parte existe nos dois idiomas com as mesmas chaves, e cobre cada motivo, divergencia e limitacao do servidor", async () => {
  const pt = (await import("../i18n/locales/parts/pt-BR.deliveryRun.ts")).default;
  const en = (await import("../i18n/locales/parts/en-US.deliveryRun.ts")).default;
  assert.deepEqual(keyPaths(en).sort(), keyPaths(pt).sort());
  assert.deepEqual(Object.keys(pt).sort(), ["delivery", "deliveryRun"]);
  assert.deepEqual(Object.keys(pt.delivery).sort(), ["collect", "run"]);
  for (const reason of [
    "STOP_CANCELLED",
    "ADDRESS_CORRECTED",
    "FAILED_ATTEMPT",
    "GOODS_RETURN",
    "ORDER_DIFFERS",
    "OPERATOR",
  ])
    assert.ok(pt.deliveryRun.panel.reason[reason], reason);
  // `ProgressDivergence` de `services/api/src/delivery/run-progress.ts`.
  const server = read("../../../../services/api/src/delivery/run-progress.ts");
  const divergences = [
    ...server
      .slice(
        server.indexOf("export type ProgressDivergence"),
        server.indexOf(";", server.indexOf("export type ProgressDivergence")),
      )
      .matchAll(/'([A-Z_]+)'/g),
  ].map((match) => match[1]);
  assert.ok(divergences.length >= 4);
  assert.deepEqual(
    Object.keys(pt.deliveryRun.review.divergence).sort(),
    divergences.sort(),
  );
  // As limitacoes que a previa do servidor pode mandar.
  const replan = read(
    "../../../../services/api/src/delivery/delivery-run-replan.service.ts",
  ) + read("../../../../services/api/src/delivery/delivery-run-replan-plan.ts");
  for (const limitation of [
    "ROUTER_UNAVAILABLE",
    "STRAIGHT_LINE_ESTIMATE",
    "GPS_UNAVAILABLE",
    "STORE_LOCATION_MISSING",
  ]) {
    assert.ok(replan.includes(`'${limitation}'`), `o servidor manda ${limitation}`);
    assert.ok(pt.deliveryRun.panel.limitation[limitation], limitation);
  }
  // A copia honesta: publicar nao muda dinheiro nem o Maps/Waze do motoboy.
  assert.equal(pt.deliveryRun.panel.money, "Preço e repasse não mudam.");
  assert.equal(
    pt.deliveryRun.plan.mapsNote,
    "O Maps/Waze do motoboy não é atualizado automaticamente.",
  );
});
