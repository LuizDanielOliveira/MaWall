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
      // Criar nao e fila: a entrega nova nasce na marca em que se esta.
      if (path.endsWith("NewDeliveryModal.tsx")) continue;
      // A chamada toca para qualquer marca: so sai da marca ao abrir a lista.
      if (path.endsWith("StorefrontAlert.tsx")) continue;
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
    /engine\.linkFor\(engine\.mainData\.slug\)/,
  );
});

test("Endereco dentro de uma marca nunca troca o link da filial", () => {
  const drawer = read("components/settings/storefront/StorefrontDrawer.tsx");
  const panels = /const BRAND_IDENTITY_PANELS[^=]*= new Set[^(]*\(\[([\s\S]*?)\]\)/.exec(drawer);
  assert.ok(panels);
  for (const panel of ["marca", "sobre", "cor", "endereco"]) {
    assert.match(panels[1], new RegExp(`"${panel}"`), panel);
  }
});

test("os quadros leem a loja em que se esta, e o QR de mesa segue sendo da filial", () => {
  const engine = read("components/settings/StorefrontPanel.tsx");
  assert.match(engine, /data: storeData,\s+mainData: data,/);
  assert.match(engine, /slug: lensBrand\.slug,\s+enabled: data\.enabled && lensBrand\.isActive/);
  assert.match(engine, /queryKey: \["storefront-v5-published", publishedSlug\]/);
  assert.match(engine, /catalog: lensCatalog/);
  assert.match(engine, /coupons: lensCoupons/);
  const preview = read("components/settings/storefront/preview/StorefrontPreview.tsx");
  assert.match(preview, /brandId === lensBrandId \? engine\.publishedState : undefined/);
  assert.match(preview, /description: brand\.description/);
});

test("em Todas as marcas a Loja publica pede para escolher a loja", () => {
  const engine = read("components/settings/StorefrontPanel.tsx");
  assert.match(engine, /lens\.enabled && !lens\.activeBrandId \?/);
  assert.match(engine, /<StoreChooser \/>/);
  const chooser = read("components/settings/storefront/StoreChooser.tsx");
  assert.match(chooser, /lens\.selectBrand\(brand\.id\)/);
});

test("a chave no ar diz qual loja desliga", () => {
  const air = read("components/settings/storefront/home/use-air-switch.ts");
  assert.match(air, /updateBrand\(token, brand\.id, \{ isActive \}/);
  assert.match(air, /if \(brand\) void setBrandLive\(false\);\s+else engine\.update\.mutate\(\{ enabled: false \}\)/);
  const labels = read("components/settings/storefront/home/AirSwitch.tsx");
  assert.match(labels, /shell\.brand\.airBrand/);
  assert.match(labels, /shell\.brand\.confirmOffAll/);
});

test("o que nasce dentro de uma marca leva a marca, e so oferece o cardapio dela", () => {
  for (const file of ["components/delivery/NewDeliveryModal.tsx", "components/sell/SellCenter.tsx"]) {
    const source = read(file);
    assert.match(source, /realBrandId\(activeBrandId\)/, file);
    assert.match(source, /\{ brandId/, file);
    assert.match(source, /productInBrand\(\w+, activeBrandId\)/, file);
  }
  const form = read("components/menu/ProductForm.tsx");
  assert.match(form, /requireCategory && !categoryId/);
});

test("o menu nao inventa marca: principal sem link continua na lista e a salva vale de cara", () => {
  const provider = read("lib/BrandLensProvider.tsx");
  assert.match(provider, /mainName\s+\? \[/);
  assert.match(provider, /isActive: mainLive/);
  assert.match(provider, /activeBrand\?\.id \?\? \(settling \? chosen : null\)/);
  // Sem efeito dentro de atualizador de estado: o modo estrito rodaria duas vezes.
  assert.doesNotMatch(provider, /setChosen\(\(current\)/);
  // A mesma chave da aba: logo salvo la aparece no seletor.
  assert.match(provider, /queryKey: \["storefront-config", branchId\]/);
});

test("assistente: motivo ao lado do botao, chave com o corpo e tela de proximos passos", () => {
  const wizard = read("components/brands/NewBrandWizard.tsx");
  assert.match(wizard, /nbw-why/);
  assert.match(wizard, /brand:new:\$\{JSON\.stringify\(body\)\}/);
  assert.match(wizard, /nextLink/);
  assert.match(wizard, /setCreated\(brand\);\s+\}/);
  const layer = read("lib/BrandLensLayer.tsx");
  assert.match(layer, /ensureLocalePart\("storefrontV5"\)/);
  assert.match(layer, /storefront-panels\.css/);
});

test("toda chave de no ar passa pelo mesmo lugar: Situacao nao desliga a filial por engano", () => {
  const panel = read("components/settings/storefront/panels/SituacaoPanel.tsx");
  assert.match(panel, /useAirSwitch\(\)/);
  assert.doesNotMatch(panel, /engine\.update\.mutate\(\{ enabled/);
});

test("a chamada toca para qualquer marca e Ver pedidos abre a lista que mostra o pedido", () => {
  const alert = read("features/commerce/StorefrontAlert.tsx");
  // Nome da marca na chamada e nenhuma condicao de marca para tocar.
  assert.match(alert, /current\.brandName \? ` · \$\{current\.brandName\}`/);
  assert.match(alert, /if \(activeBrandId\) selectBrand\(null\);\s+onOpenInbox\(\);/);
  const orders = read("components/orders/OrdersCenter.tsx");
  assert.match(orders, /awaitingElsewhere > 0 \|\| otherBrandOrders > 0/);
});

test("trocar de marca com rascunho aberto pergunta antes", () => {
  assert.match(read("components/layout/BrandMenu.tsx"), /askBrandSwitch\(\(\) => lens\.selectBrand\(brandId\)\)/);
  assert.match(read("components/settings/storefront/StorefrontShell.tsx"), /setBrandSwitchGuard\(/);
});

test("marca sem iFood nao mostra avaliacao nem checklist de outra loja", () => {
  assert.match(read("components/integrations/ChannelReviewsLivePanel.tsx"), /if \(activeBrandId && !publicId\) return null/);
  assert.match(read("components/integrations/IntegrationManagementCenter.tsx"), /!lens\.activeBrandId \|\| lensConnection/);
});
