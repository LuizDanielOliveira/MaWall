import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadComponent } from "./test-support/component-harness.mjs";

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
  // Clientes recorta por marca, e a pilula do topo diz isso com o texto dela.
  assert.match(declared[1], /\bcustomers: "brand"/);
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = read(`i18n/locales/parts/${locale}.brands.ts`);
    const section = /section: \{([\s\S]*?)\}/.exec(catalog);
    assert.match(section?.[1] ?? "", /\bcustomers:/, `${locale}.section.customers`);
  }
  for (const key of ["brand", "mixed", "shared"]) {
    for (const locale of ["pt-BR", "en-US"]) {
      const catalog = read(`i18n/locales/parts/${locale}.brands.ts`);
      const scope = /scope: \{([\s\S]*?)\}/.exec(catalog);
      assert.match(scope?.[1] ?? "", new RegExp(`\\b${key}:`), `${locale}.${key}`);
    }
  }
});

test("a loja principal vende tudo, menos a categoria tirada dela", () => {
  const { categoryInBrand, productInBrand } = loadComponent("lib/brand-lens-scope.ts");
  const shared = { brands: [{ brandId: "sushi" }] };
  const hidden = { brands: [{ brandId: "sushi" }], mainStoreHidden: true };
  const own = { brands: [] };
  const main = "none";
  assert.equal(categoryInBrand(shared, main), true, "compartilhada na principal");
  assert.equal(categoryInBrand(own, main), true, "sem marca na principal");
  assert.equal(categoryInBrand(hidden, main), false, "escondida na principal");
  // Produto sem categoria continua da loja principal; com categoria, segue a categoria.
  assert.equal(productInBrand({ category: null }, main), true);
  assert.equal(productInBrand({}, main), true);
  assert.equal(productInBrand({ category: hidden }, main), false);
  assert.equal(productInBrand({ category: shared }, main), true);
  // "Todas as marcas" nao recorta nada: e dali que se edita a categoria escondida.
  // Tratar `null` como a principal fazia ela sumir de todas as telas de quem a
  // gerencia, sem nenhum jeito de voltar.
  for (const item of [shared, own, hidden]) {
    assert.equal(categoryInBrand(item, null), true);
    assert.equal(productInBrand({ category: item }, null), true);
  }
  assert.equal(productInBrand({ category: null }, null), true);
  // Dentro de uma marca nada muda: entra quem esta ligada a ela.
  assert.equal(categoryInBrand(hidden, "sushi"), true);
  assert.equal(categoryInBrand(shared, "sushi"), true);
  assert.equal(categoryInBrand(own, "sushi"), false);
  assert.equal(categoryInBrand(hidden, "pizza"), false);
  assert.equal(productInBrand({ category: hidden }, "sushi"), true);
  assert.equal(productInBrand({ category: null }, "sushi"), false);
  assert.equal(productInBrand({ category: own }, "sushi"), false);
});

test("o que esta gravado sem marca e da loja principal, nunca 'todas as marcas'", () => {
  const { storeOfSaved, productInBrand, categoryInBrand } = loadComponent(
    "lib/brand-lens-scope.ts",
  );
  assert.equal(storeOfSaved(null), "none");
  assert.equal(storeOfSaved(undefined), "none");
  assert.equal(storeOfSaved("sabor"), "sabor");
  // A copia da marca separada mora numa categoria tirada da principal.
  const daSabor = { brands: [{ brandId: "sabor" }], mainStoreHidden: true };
  const daCasa = { brands: [{ brandId: "dom" }] };
  assert.equal(productInBrand({ category: daSabor }, storeOfSaved(null)), false);
  assert.equal(categoryInBrand(daSabor, storeOfSaved(null)), false);
  assert.equal(productInBrand({ category: daCasa }, storeOfSaved(null)), true);
  assert.equal(productInBrand({ category: null }, storeOfSaved(null)), true);
  assert.equal(productInBrand({ category: daSabor }, storeOfSaved("sabor")), true);
});

test("o banner diz quando o destino gravado nao aparece na loja dele", () => {
  const { campaignTargetOutside, productShownInStore, categoryShownInStore } =
    loadComponent("components/settings/campaign-target-scope.ts");
  const escondida = {
    id: "cat-sabor",
    name: "Pizzas (Sabor)",
    isActive: true,
    brands: [{ brandId: "sabor" }],
    mainStoreHidden: true,
  };
  const tradicionais = { id: "cat-trad", name: "Pizzas Tradicionais", isActive: true, brands: [] };
  const desligada = { id: "cat-off", name: "Desligada", isActive: false, brands: [] };
  const vazia = { id: "cat-vazia", name: "Vazia", isActive: true, brands: [] };
  const products = [
    { id: "copia", name: "Pizza Pequena", isActive: true, categoryId: "cat-sabor", category: escondida },
    { id: "original", name: "Pizza Pequena", isActive: true, categoryId: "cat-trad", category: tradicionais },
    { id: "solto", name: "Brinde", isActive: true, categoryId: null, category: null },
    { id: "fantasma", name: "Fantasma", isActive: true, categoryId: "cat-off", category: desligada },
    { id: "parado", name: "Parado", isActive: false, categoryId: "cat-trad", category: tradicionais },
  ];
  const categories = [escondida, tradicionais, desligada, vazia];
  const banner = (brandId, targetKind, targetRef) => ({ brandId, targetKind, targetRef });
  const outside = (item) => campaignTargetOutside(item, products, categories);
  // Os dois da Caserita: banner da principal com alvo que so a Sabor vende.
  assert.equal(outside(banner(null, "PRODUCT", "copia")), "Pizza Pequena");
  assert.equal(outside(banner(null, "CATEGORY", "cat-sabor")), "Pizzas (Sabor)");
  // A vitrine nao mostra categoria desligada nem secao vazia: o toque morre igual.
  assert.equal(outside(banner(null, "PRODUCT", "fantasma")), "Fantasma");
  assert.equal(outside(banner(null, "CATEGORY", "cat-vazia")), "Vazia");
  // O que a loja vende nao e aviso.
  for (const ok of [
    banner(null, "PRODUCT", "original"),
    banner(null, "PRODUCT", "solto"),
    banner(null, "CATEGORY", "cat-trad"),
    banner("sabor", "PRODUCT", "copia"),
    banner("sabor", "CATEGORY", "cat-sabor"),
    banner(null, "COUPON", "BEMVINDO"),
    banner(null, "NONE", ""),
  ]) {
    assert.equal(outside(ok), null, JSON.stringify(ok));
  }
  // Dentro da marca, o original e o produto sem categoria sao de fora.
  assert.equal(outside(banner("sabor", "PRODUCT", "solto")), "Brinde");
  assert.equal(outside(banner("sabor", "PRODUCT", "original")), "Pizza Pequena");
  // Apagado, ou o proprio produto/categoria desligado, e o aviso antigo
  // ("destino salvo indisponivel"), nao este.
  for (const antigo of [
    banner(null, "PRODUCT", "apagado"),
    banner(null, "PRODUCT", "parado"),
    banner(null, "CATEGORY", "cat-off"),
  ]) {
    assert.equal(outside(antigo), null, JSON.stringify(antigo));
  }
  assert.equal(campaignTargetOutside(banner(null, "PRODUCT", "copia"), undefined, undefined), null);
  // O seletor usa as mesmas regras.
  assert.equal(productShownInStore(products[3], "none"), false, "categoria desligada");
  assert.equal(productShownInStore(products[4], "none"), false, "produto desligado");
  assert.equal(productShownInStore(products[1], "none"), true);
  assert.equal(categoryShownInStore(vazia, "none", products), false, "vazia");
  assert.equal(categoryShownInStore(tradicionais, "none", products), true);
  // Sem catalogo de produtos nao se sabe se esta vazia: a categoria fica.
  assert.equal(categoryShownInStore(vazia, "none", undefined), true);
});

/**
 * Os argumentos de cada chamada a `nome(` no texto, contando parenteses,
 * colchetes, chaves e aspas: a chamada pode quebrar linha, ter virgula no fim
 * e argumento com parenteses (`storeOfSaved(draft.brandId)`).
 */
function callArguments(source, name) {
  const calls = [];
  const pattern = new RegExp(`(?<![\\w.$])${name}\\s*\\(`, "g");
  for (const match of source.matchAll(pattern)) {
    const before = source.slice(Math.max(0, match.index - 9), match.index);
    // A propria definicao nao e chamada.
    if (/function\s*$/.test(before)) continue;
    let depth = 0;
    let quote = null;
    let current = "";
    const args = [];
    for (let index = match.index + match[0].length; index < source.length; index += 1) {
      const char = source[index];
      if (quote) {
        current += char;
        if (char === quote && source[index - 1] !== "\\") quote = null;
        continue;
      }
      if (char === '"' || char === "'" || char === "`") {
        quote = char;
        current += char;
        continue;
      }
      if ("([{".includes(char)) depth += 1;
      if (")]}".includes(char)) {
        if (depth === 0) {
          args.push(current.trim());
          break;
        }
        depth -= 1;
      }
      if (char === "," && depth === 0) {
        args.push(current.trim());
        current = "";
        continue;
      }
      current += char;
    }
    calls.push(args.filter((arg, index) => arg !== "" || index < args.length - 1));
  }
  return calls;
}

test("nenhuma tela passa marca gravada direto para o recorte da lente", () => {
  // `productInBrand`/`categoryInBrand` leem `null` como "Todas as marcas". O
  // que vem da LENTE pode ir direto; o que vem GRAVADO (banner, historia, a
  // loja da previa) passa por `storeOfSaved`, senao a loja principal vira
  // "todas" e oferece o que so outra marca vende (06/11/2026). E o contrario
  // tambem nao: a lente dentro de `storeOfSaved` faria "Todas" virar a principal.
  const lens = /^(activeBrandId|lensBrand\.id|lensActive\.id)$/;
  const saved = /^storeOfSaved\((?![^)]*(activeBrandId|lens))[^()]*\)$/;
  // Dentro das definicoes o parametro ja e a loja resolvida.
  const passthrough = {
    "lib/brand-lens-scope.ts": /^brandId$/,
    "components/settings/campaign-target-scope.ts": /^store$/,
    // O Novo pedido (08/11/2026) pergunta tudo por `inBrand`: a marca do
    // rascunho nasce da lente e fala a lingua dela (null = todas).
    "features/novo-pedido/model/catalog-model.ts": /^lensBrandId$/,
  };
  const offenders = [];
  let seen = 0;
  for (const path of sources(SRC)) {
    const where = relative(SRC, path).replace(/\\/g, "/");
    const source = readFileSync(path, "utf8");
    // Apelido de import escaparia da varredura por nome.
    assert.doesNotMatch(
      source,
      /\b(productInBrand|categoryInBrand|productShownInStore|categoryShownInStore|storeOfSaved)\s+as\s+\w/,
      where,
    );
    for (const name of ["productInBrand", "categoryInBrand", "productShownInStore", "categoryShownInStore"]) {
      for (const args of callArguments(source, name)) {
        seen += 1;
        const store = args[1] ?? "";
        const ok = lens.test(store) || saved.test(store) || passthrough[where]?.test(store);
        if (!ok) offenders.push(`${where}: ${name}(${args.join(", ")})`);
      }
    }
  }
  assert.deepEqual(offenders, []);
  // A varredura acha as chamadas de verdade (nao passa por nao ver nada).
  assert.ok(seen >= 12, `so ${seen} chamadas vistas`);
  const editor = read("components/settings/StorefrontCampaignsBlock.tsx");
  assert.match(editor, /productShownInStore\(product, storeOfSaved\(draft\.brandId\)\)/);
  assert.match(editor, /categoryShownInStore\(\s*category,\s*storeOfSaved\(draft\.brandId\),\s*products\.data,?\s*\)/);
  // A lista e o editor dizem quando o destino gravado nao aparece na loja.
  assert.match(editor, /campaignTargetOutside\(item, products, categories\)/);
  assert.match(editor, /storefrontV5\.admin\.outsideDestination/);
  assert.match(editor, /className="sfx-li__clamp"/);
  const preview = read("components/settings/storefront/preview/StorefrontPreview.tsx");
  assert.match(preview, /productInBrand\(product, storeOfSaved\(brandId\)\)/);
  // A loja principal e uma loja: o catalogo da lente dela e recortado tambem.
  const panel = read("components/settings/StorefrontPanel.tsx");
  assert.match(panel, /lensActive && catalog\.data[\s\S]{0,200}productInBrand\(product, lensActive\.id\)/);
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
  // O "Novo pedido" (08/11/2026) guarda a marca no rascunho, nao na lente.
  assert.match(
    read("features/novo-pedido/model/payload.ts"),
    /draft\.channel === "mesa" \? null : realBrandId\(draft\.brandId\)/,
  );
  for (const file of [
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
  // O PATCH leva so a marca. O iFood vem depois, se ele gravou: dentro do recibo,
  // o parceiro lento estourava a transacao e a marca voltava a ficar ligada.
  assert.match(air, /updateBrand\(token, brand\.id, \{ isActive \}, options\)/);
  assert.match(
    air,
    /if \(!saved\) return false;[\s\S]*if \(stores\.length && \(isActive \|\| closeIfood\)\) \{\s+await callPartnerStores\(brand\.id, stores, !isActive, cycle\);/,
  );
  // Atualizar a lista troca o Inicio pela jornada: so depois das duas chamadas.
  assert.match(
    air,
    /if \(await switchBrand\(brand, isActive, closeIfood\)\) \{\s+await client\.invalidateQueries\(\{ queryKey: \["storefront-brands"\] \}\);/,
  );
  // Marcas faz o mesmo gesto, sem uma segunda copia do fluxo.
  const marcas = read("components/settings/storefront/panels/MarcasPanel.tsx");
  assert.match(marcas, /const setBrandLive = useBrandLive\(command\);/);
  assert.match(
    marcas,
    /if \(await setBrandLive\(brand, isActive, closeIfood\)\) await refresh\(\);/,
  );
  // O PATCH nao aceita mais fechar nem reabrir: sao rotas proprias.
  const adminApi = read("lib/storefront-admin-api.ts");
  assert.doesNotMatch(adminApi, /closePartnerStores|reopenPartnerStores/);
  assert.match(adminApi, /partner-stores\/close/);
  assert.match(adminApi, /partner-stores\/reopen/);
  assert.match(air, /setClosePartners\(true\);\s+setAsking\(true\);/);
  assert.match(
    air,
    /const closeIfood = override\?\.closeIfood \?\? \(asking && closePartners\);/,
  );
  // Situacao pergunta com a caixa dela e manda a resposta para a chave.
  const situacao = read(
    "components/settings/storefront/panels/SituacaoPanel.tsx",
  );
  assert.match(situacao, /air\.confirmOff\(\{ closeIfood: air\.closePartners \}\)/);
  assert.match(situacao, /onAsk: \(\) => air\.setClosePartners\(true\)/);
  assert.match(situacao, /shell\.brand\.closeIfood/);
  assert.match(air, /if \(brand\) void setBrandLive\(false, closeIfood\);\s+else engine\.update\.mutate\(\{ enabled: false \}\)/);
  const labels = read("components/settings/storefront/home/AirSwitch.tsx");
  assert.match(labels, /shell\.brand\.airBrand/);
  assert.match(labels, /shell\.brand\.confirmOffAll/);
  assert.match(labels, /checked=\{air\.closePartners\}/);
  assert.match(labels, /shell\.brand\.ifoodNotClosed/);
  // A nota traz o botao de repetir nas quatro telas: AirNotes (Inicio, jornada,
  // Situacao) e BrandPartnerNotes (Marcas) passam pelo mesmo componente.
  assert.match(labels, /<PartnerOutcomeNotes brandId=\{air\.brandId\}/);
  assert.match(labels, /<PartnerOutcomeNotes\s+brandId=\{brandId\}/);
  assert.match(labels, /<PartnerRetry brandId=\{brandId\} outcome=\{outcome\} \/>/);
  assert.match(labels, /shell\.brand\.ifoodStillPaused/);
  assert.match(
    read("components/settings/storefront/home/JourneyBoard.tsx"),
    /<AirNotes air=\{air\} \/>/,
  );
  assert.match(
    read("components/settings/storefront/panels/SituacaoPanel.tsx"),
    /<AirNotes air=\{air\} \/>/,
  );
  assert.match(
    read("components/settings/storefront/panels/MarcasPanel.tsx"),
    /<BrandPartnerNotes brandId=\{brand\.id\} \/>/,
  );
  // O mapa de tentativas continua por texto e so solta no sucesso: e por isso
  // que o ciclo entra no texto (a prova do ciclo esta no teste comportamental).
  const commandSource = read("components/settings/storefront-admin-command.ts");
  assert.match(commandSource, /attempts\.current\.get\(key\)/);
  assert.match(
    commandSource,
    /const value = await operation[\s\S]*attempts\.current\.delete\(key\);/,
  );
  // Os textos novos existem nos dois idiomas.
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = read(`i18n/locales/parts/${locale}.brands.ts`);
    for (const key of [
      "ifoodStillPaused",
      "ifoodStillPausedOpen",
      "ifoodNoAnswer",
      "ifoodRetryClose",
      "ifoodRetryReopen",
    ]) {
      assert.match(catalog, new RegExp(`\\b${key}:`), `${locale}.${key}`);
    }
  }
});

test("o que nasce dentro de uma marca leva a marca, e so oferece o cardapio dela", () => {
  const sell = read("components/sell/SellCenter.tsx");
  assert.match(sell, /realBrandId\(activeBrandId\)/);
  assert.match(sell, /\{ brandId/);
  assert.match(sell, /productInBrand\(\w+, activeBrandId\)/);
  // A entrega do "Novo pedido" (W3): a marca do pedido vai no corpo (fora da
  // mesa) e o cardapio passa pela lente da marca (o mesmo `productInBrand`).
  const payload = read("features/novo-pedido/model/payload.ts");
  assert.match(payload, /const brandId = effectiveBrand\(draft\);[\s\S]*\.\.\.\(brandId \? \{ brandId \} : \{\}\),[\s\S]*items: draft\.lines\.map\(\(line\) => \{\s*const item: DeliveryItem/);
  const catalog = read("features/novo-pedido/model/catalog-model.ts");
  assert.match(catalog, /productInBrand\(product, lensBrandId\)/);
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
  // No Cardapio e a mesma pergunta de sair do editor: ocupado nao troca, sujo pergunta.
  const guard = read("components/menu/MenuNavigationGuard.tsx");
  assert.match(guard, /useEffect\(\(\) => setBrandSwitchGuard\(request\), \[request\]\)/);
  assert.match(guard, /if \(states\.some\(state => state\.busy\)\) return;\s+if \(states\.some\(state => state\.dirty\)\) setPending/);
  // Depois da troca o editor da marca anterior fecha: descartar nao deixa rascunho aberto.
  assert.match(
    read("components/menu/MenuCenter.tsx"),
    /updatePanel\(\(current\) =>\s+current\.mode === "detail" \? current : \{ mode: "detail", productId: null \},\s+\);\s+\}, \[draft, switchCount\]\)/,
  );
});

test("a categoria escolhe em quais lojas aparece, com a principal como primeiro chip", () => {
  const form = read("components/menu/CategoryForm.tsx");
  assert.match(form, /\[\{ id: MAIN_STORE_ID, name: mainStoreName \}, \.\.\.brands\]/);
  assert.match(form, /canChooseStores \? \{ brandIds, mainStoreHidden \} : \{\}/);
  // A recusa do servidor vai para o formulario, nunca para a faixa do centro.
  assert.match(form, /typeof saved === "object"\s+\? saved\.error/);
  const center = read("components/menu/MenuCenter.tsx");
  assert.match(center, /return \{ error: getMenuErrorMessage\(error\) \};/);
  assert.match(center, /canChooseStores=\{canManageBrands\}/);
});

test("marca sem iFood nao mostra avaliacao nem checklist de outra loja", () => {
  assert.match(read("components/integrations/ChannelReviewsLivePanel.tsx"), /if \(activeBrandId && !publicId\) return null/);
  assert.match(read("components/integrations/IntegrationManagementCenter.tsx"), /!lens\.activeBrandId \|\| lensConnection/);
});
