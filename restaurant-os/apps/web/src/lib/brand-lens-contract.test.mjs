import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const read = (path) => readFileSync(join(SRC, path), "utf8");

test("a animacao de marca so roda quando a marca muda", () => {
  const callers = sources(SRC).filter(
    (path) =>
      /playBrandSwitch\(/.test(readFileSync(path, "utf8")) &&
      !path.endsWith("brand-switch-motion.ts"),
  );
  assert.deepEqual(
    callers.map((path) => relative(SRC, path).replace(/\\/g, "/")),
    ["lib/BrandLensLayer.tsx"],
  );
  const lens = read("lib/BrandLensLayer.tsx");
  assert.match(
    lens,
    /if \(played\.current === lens\.switchCount\) return;[\s\S]*playBrandSwitch\(\)[\s\S]*\[lens\.switchCount\]/,
  );
});

test("a fila da operacao nunca recorta por marca", () => {
  // Esconder comanda ou entrega atrasa cliente de verdade: cozinha, bar, caixa e
  // rotas seguem mostrando tudo, com o selo da marca.
  for (const dir of ["kds", "components/delivery", "features/commerce"]) {
    for (const path of sources(join(SRC, dir))) {
      assert.doesNotMatch(
        readFileSync(path, "utf8"),
        /useBrandLens/,
        relative(SRC, path),
      );
    }
  }
});

test("cada tela declara o que faz com a marca ativa", () => {
  const switcher = read("lib/brand-lens-scope.ts");
  const declared = /const BRAND_SECTIONS[^=]*= \{([\s\S]*?)\};/.exec(switcher);
  assert.ok(declared);
  for (const shared of ["kitchen", "bar", "cash", "inventory", "delivery"]) {
    assert.doesNotMatch(declared[1], new RegExp(`\\b${shared}:`), shared);
  }
  for (const key of ["brand", "mixed", "shared"]) {
    for (const locale of ["pt-BR", "en-US"]) {
      const catalog = read(`i18n/locales/parts/${locale}.brands.ts`);
      const scope = /scope: \{([\s\S]*?)\}/.exec(catalog);
      assert.match(scope?.[1] ?? "", new RegExp(`\\b${key}:`), `${locale}.${key}`);
    }
  }
});

test("quem nao tem duas marcas continua com a barra de sempre", () => {
  const shell = read("components/layout/AppShell.tsx");
  assert.match(
    shell,
    /brandLens\.enabled \? \(\s*<Suspense fallback=\{railMark\}>\s*<BrandShellPiece \/>\s*<\/Suspense>\s*\) : \(\s*railMark\s*\)/,
  );
  assert.match(
    read("lib/BrandLensProvider.tsx"),
    /const hasMany = brands\.length >= 2;/,
  );
});

test("relatorio de dinheiro nao finge recorte por marca", () => {
  const reports = read("components/reports/ReportsCenter.tsx");
  assert.match(
    reports,
    /activeBrandId && \(tab === "channels" \|\| tab === "products"\)/,
  );
  assert.match(reports, /shell\.brand\.reportWhole/);
});

test("a loja principal entra no seletor como a marca numero 1", () => {
  const provider = read("lib/BrandLensProvider.tsx");
  assert.match(provider, /id: MAIN_STORE_ID,/);
  assert.match(provider, /\.\.\.realBrands,/);
  // Ela nunca vai para o banco como marca.
  for (const file of [
    "components/orders/NewOrderIntakeModal.tsx",
    "components/settings/CouponsBlock.tsx",
    "components/settings/StorefrontCampaignsBlock.tsx",
    "components/integrations/IntegrationSetupCenter.tsx",
  ]) {
    assert.match(read(file), /realBrandId\(activeBrandId\)/, file);
  }
  assert.match(read("lib/brand-lens.tsx"), /export const MAIN_STORE_ID = "none";/);
});

test("dentro de uma marca, o que aparece e se edita e dela", () => {
  const engine = read("components/settings/StorefrontPanel.tsx");
  // Link, QR, nome, logo, capa, descricao e cor saem da marca ativa.
  assert.match(engine, /publicSlug: lensBrand \? lensBrand\.slug : data\.slug/);
  assert.match(engine, /storeName: lensBrand\?\.name \?\? storeName/);
  assert.match(engine, /logoUrl: lensBrand\.logoUrl/);
  assert.match(engine, /coverUrl: lensBrand\.coverUrl/);
  assert.match(engine, /accentColor:\s+lensBrand\?\.accentColor \?\?/);
  assert.doesNotMatch(
    read("components/settings/storefront/StoreLinkActions.tsx"),
    /engine\.data\.slug/,
  );
  // Marca, Sobre e Cor abrem o cadastro da marca, nunca o da loja principal.
  const drawer = read("components/settings/storefront/StorefrontDrawer.tsx");
  assert.match(drawer, /STOREFRONT_PANEL_COMPONENTS\[editsBrand \? "marcas" : panel\]/);
  // Painel escondido nao prende a previa em marca nenhuma.
  const panel = read("components/settings/storefront/panels/MarcasPanel.tsx");
  assert.match(panel, /if \(!editing \|\| !visible\) return;/);
  // QR de mesa continua sendo da filial.
  assert.match(
    read("components/settings/storefront/panels/MesasPanel.tsx"),
    /engine\.linkFor\(engine\.data\.slug\)/,
  );
});
