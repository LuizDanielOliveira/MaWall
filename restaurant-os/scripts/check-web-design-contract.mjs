import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (relative) => readFileSync(join(root, relative), "utf8");

const visualCssFiles = [
  // A casa nova da aba Loja publica (R2, SPEC §9.2): trilho, palco, quadro,
  // gaveta e kit dos paineis. Entram no mesmo PR em que nascem; a arte da
  // loja (celular, artes, banner do Clube) mora na folha da previa, fora
  // desta lista de proposito. `storefront-v5-blocks.css` saiu daqui no PR que
  // apagou a folha (Onda 2, integracao R1/R2 de 02/10/2026) — o que ela
  // desenhava de vivo mora agora nas folhas abaixo, que seguem sem gradiente.
  "apps/web/src/components/settings/storefront/storefront-shell.css",
  "apps/web/src/components/settings/storefront/storefront-panels.css",
  // Os quadros das areas (Agente B, Onda 1): miniaturas, semana em barras,
  // selos de pagamento. Nasce na lista no mesmo PR — sem gradiente.
  "apps/web/src/components/settings/storefront/storefront-cards.css",
  // O Inicio, a jornada da primeira vez e as camadas do celular (Agente A,
  // Onda 1): heroi, cartoes do dia, anel, faixa do aviso. Sem gradiente.
  "apps/web/src/components/settings/storefront/storefront-home.css",
  // All Settings tabs use this shared shell and task sheets. New surfaces
  // enter the same flat-design guard, without exceptions or higher limits.
  "apps/web/src/components/settings/kit/settings-kit.css",
  "apps/web/src/components/settings/kit/settings-motion.css",
  "apps/web/src/components/settings/kit/settings-page.css",
  "apps/web/src/components/settings/kit/kit-inputs.css",
  "apps/web/src/components/settings/kit/kit-help.css",
  "apps/web/src/components/settings/general/general.css",
  "apps/web/src/components/settings/branch-tabs/branch-tabs.css",
  "apps/web/src/components/settings/branch-tabs/branch-scenarios.css",
  "apps/web/src/components/settings/sections/settings-sections.css",
  "apps/web/src/components/settings/fiscal/fiscal-onboarding.css",
  "apps/web/src/components/settings/sinapse-arrival.css",
  "apps/web/src/components/settings/personal-workspaces.css",
  "apps/web/src/design-system/v2/tokens.css",
  "apps/web/src/design-system/v2/foundations.css",
  "apps/web/src/design-system/v2/design-100.css",
  "apps/web/src/login.css",
  "apps/web/src/features/shell/operations-shell-v2.css",
  "apps/web/src/features/overview/overview-v2.css",
  "apps/web/src/features/floor/floor-v2.css",
  "apps/web/src/features/floor/editor-v2.css",
  "apps/web/src/features/commerce/commerce-v2.css",
  // Tela de Tudo (07/11/2026): entra na lista no PR em que nasce, sem gradiente.
  "apps/web/src/features/tudo/tudo.css",
  // A barra e os paineis da Tela de Tudo (27/11/2026): canais, esgotados e prazo.
  "apps/web/src/features/tudo/tudo-bar.css",
  "apps/web/src/features/tudo/tudo-panels.css",
  // Folha da Central de Pedidos (lazy, na rota). Entra na lista no mesmo PR em
  // que nasce: o gate roda sobre esta lista FIXA, nao por varredura, entao uma
  // area nova ficaria sem a proibicao de gradiente ate alguem lembrar dela.
  "apps/web/src/components/orders/orders-v3.css",
  // Bancada da Central de Pedidos. Entrou na lista quando o desenho do estado
  // vazio passou a morar nela (o contrato de geometria da rota le APENAS
  // orders-v3.css, entao a forma tracejada TEVE de vir para ca) — e a lista
  // aqui e FIXA, entao sem esta linha a folha ficaria fora da proibicao de
  // gradiente exatamente por ter recebido desenho.
  "apps/web/src/components/orders/orders-workbench.css",
  "apps/web/src/features/operations/operations-v2.css",
  // Folha da fila do salao (lazy, na rota `tables`). Mesma razao da de Pedidos
  // logo acima: a lista e FIXA, entao uma folha nova nasce fora da proibicao de
  // gradiente ate alguem lembrar dela. Este comentario existe porque foi
  // exatamente o que aconteceu com ela em 17/09/2026 — o portao so a cobriu
  // depois que uma auditoria apontou a ausencia.
  "apps/web/src/features/operations/tables-v2.css",
  // Folha da Conta (lazy, na rota `billing`). Mesma razao das de cima: a lista
  // e FIXA, entao uma folha nova nasce fora da proibicao de gradiente ate
  // alguem lembrar dela — foi o que aconteceu com a folha de Mesas, e o
  // conserto so veio depois que uma auditoria apontou a ausencia.
  "apps/web/src/components/billing/billing-v2.css",
  "apps/web/src/features/platform/platform-v2.css",
  "apps/web/src/components/platform/outbox-notification-disposition.css",
  "apps/web/src/components/alerts/alerts-bell.css",
  "apps/web/src/components/table-action/table-operation-v2.css",
  "apps/web/src/components/delivery/delivery-v2.css",
  // Folha da recusa do despacho no planejador (chunk sob demanda, Entregas V3
  // 5.6): entra na lista no mesmo PR em que nasce.
  "apps/web/src/components/delivery/dispatch-presence.css",
  // Folha da confirmacao "Despachar esta corrida" da Sinapse (chunk sob
  // demanda, Entregas V3 8.7): entra na lista no mesmo PR em que nasce.
  "apps/web/src/components/delivery/sinapse-dispatch.css",
  // Folhas do modal "Novo pedido" (chunks sob demanda, 08-09/11/2026): o
  // modal e o passo de cliente e endereco da entrega (W3, que substituiu a
  // folha do dialogo "Nova entrega"). Entram na lista no PR em que nascem.
  "apps/web/src/features/novo-pedido/novo-pedido.css",
  "apps/web/src/features/novo-pedido/entrega/novo-pedido-entrega.css",
  "apps/web/src/features/novo-pedido/mesa/novo-pedido-mesa.css",
  // As folhas do desenho novo do modal (>= 1280 px): o cardapio, a casca e a
  // montagem em folha (Comanda viva, 13/11/2026; a do Quadro saiu com ela).
  "apps/web/src/features/novo-pedido/novo-pedido-cardapio.css",
  "apps/web/src/features/novo-pedido/novo-pedido-casca.css",
  "apps/web/src/features/novo-pedido/novo-pedido-montagem.css",
  // A comanda da direita e a moldura das folhas (Comanda viva, 13/11/2026).
  "apps/web/src/features/novo-pedido/novo-pedido-comanda.css",
  // As folhas da casa nova do Cardapio (29/11/2026): casca no molde do kit,
  // campos, celular "Como o cliente ve" e a tela. Entram no PR em que nascem.
  "apps/web/src/features/cardapio/casa/casa-kit.css",
  "apps/web/src/features/cardapio/casa/casa-campos.css",
  "apps/web/src/features/cardapio/casa/casa-cardapio.css",
  "apps/web/src/features/cardapio/casa/espelho/espelho.css",
  // As folhas novas do Cardapio "Prato" (plano 2.8 e arvore 1.3, 29/11/2026):
  // pecas, movimento, trilho, coluna, busca do trilho e uma por area. Entram
  // TODAS de uma vez, ainda em esboco, para nenhuma nascer fora da proibicao
  // de gradiente enquanto cada pacote escreve a sua.
  "apps/web/src/features/cardapio/casa/pecas/pecas.css",
  "apps/web/src/features/cardapio/casa/movimento/movimento.css",
  "apps/web/src/features/cardapio/casa/trilho/trilho.css",
  "apps/web/src/features/cardapio/casa/coluna/coluna.css",
  "apps/web/src/features/cardapio/casa/indice/busca.css",
  "apps/web/src/features/cardapio/casa/areas/inicio/inicio.css",
  "apps/web/src/features/cardapio/casa/areas/produtos/produtos.css",
  "apps/web/src/features/cardapio/casa/areas/produto/produto.css",
  "apps/web/src/features/cardapio/casa/areas/sabores/sabores.css",
  "apps/web/src/features/cardapio/casa/areas/complementos/complementos.css",
  "apps/web/src/features/cardapio/casa/areas/categorias/categorias.css",
  "apps/web/src/features/cardapio/casa/areas/producao/producao.css",
  "apps/web/src/features/cardapio/casa/areas/canais/canais.css",
  "apps/web/src/features/cardapio/casa/areas/custo/custo.css",
  "apps/web/src/features/cardapio/casa/areas/trazer/trazer.css",
  // Folha da conciliacao D+1 (lazy, na aba Recebimento de Configuracoes).
  // Entra na lista no mesmo PR em que nasce: a lista e FIXA e uma folha nova
  // ficaria fora da proibicao de gradiente ate alguem lembrar dela.
  "apps/web/src/components/settings/settlement-reconciliation-panel.css",
  // Folha do recibo e do historico de corridas (Entregas V3 6.3/6.4): viaja
  // com o inspetor da Central e com o painel do Caixa. Entra no mesmo PR.
  "apps/web/src/components/delivery/run-receipt/run-receipt.css",
  "apps/web/src/customers.css",
  "apps/web/src/ui/components.css",
  // Folha do modo leve (Mac Intel, lib/power-mode.js; 04/10/2026). So tira
  // movimento e desfoque, mas e global e casa em todas as telas: entra na lista
  // no mesmo PR em que nasce, como as de cima.
  "apps/web/src/design-system/power-lite.css",
];

const failures = [];
const gradientPattern =
  /\b(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(/g;

/*
 * A UNICA EXCECAO, e ela nao e superficie (09/10/2026).
 *
 * O Login V5 (7f3fc8c4, do dono, desenhado sobre a referencia "Login v5" e
 * documentado em docs/login-v5-implementation.md: "cena original, painel
 * claro, terracota") poe um veu vertical sobre a FOTO da cena para a marca no
 * topo e o titulo no rodape continuarem legiveis sobre qualquer recorte da
 * imagem. Nao e painel, cartao nem botao: e tratamento de fotografia, num
 * `<span aria-hidden>` dentro da cena decorativa. Um tom chapado escureceria o
 * meio da foto, que o desenho deixa claro.
 *
 * A excecao e por SELETOR e por CONTAGEM: um gradiente, e so na regra
 * `.login-human-scene-grade`. Qualquer outro gradiente em login.css — painel,
 * campo, botao, outra regra da cena — continua reprovando aqui, e um segundo
 * gradiente no proprio veu tambem.
 */
const allowedGradients = new Map([
  [
    "apps/web/src/login.css",
    { selector: ".login-human-scene-grade", count: 1 },
  ],
]);

/** O seletor da regra que contem o indice (texto entre a regra anterior e `{`). */
function ruleSelectorAt(source, index) {
  const open = source.lastIndexOf("{", index);
  if (open < 0) return "";
  const previous = Math.max(
    source.lastIndexOf("}", open),
    source.lastIndexOf("{", open - 1),
    source.lastIndexOf(";", open),
  );
  return source
    .slice(previous + 1, open)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .trim();
}

for (const file of visualCssFiles) {
  const source = read(file);
  const gradients = [...source.matchAll(gradientPattern)];
  const allowed = allowedGradients.get(file);
  const offending = gradients.filter(
    (match) =>
      !allowed || ruleSelectorAt(source, match.index) !== allowed.selector,
  );
  if (offending.length > 0) {
    failures.push(`${file}: ${offending.length} gradient(s) found`);
  }
  if (allowed && gradients.length - offending.length > allowed.count) {
    failures.push(
      `${file}: ${allowed.selector} ganhou mais de ${allowed.count} gradiente`,
    );
  }
}

const shell = read("apps/web/src/components/layout/AppShell.tsx");
const floorScene = read("apps/web/src/components/floor-map/SalonLiveScene.tsx");
const floorCss = read("apps/web/src/features/floor/floor-v2.css");
const delivery = [
  read("apps/web/src/components/delivery/RoutesDeliveries.tsx"),
  read("apps/web/src/components/delivery/CourierOperationsModal.tsx"),
].join("\n");
const deliveryLeafletMap = read(
  "apps/web/src/components/delivery/LeafletDeliveryMap.tsx",
);
const deliveryMapboxMap = read(
  "apps/web/src/components/delivery/MapboxDeliveryMap.tsx",
);
const deliveryAnimation = read("apps/web/src/lib/map-animation.ts");
const overview = read("apps/web/src/features/overview/OverviewSection.tsx");
const bell = read("apps/web/src/components/alerts/AlertsBell.tsx");
const tableOperation = read(
  "apps/web/src/components/table-action/TableOperationModal.tsx",
);
const tableOperationCss = read(
  "apps/web/src/components/table-action/table-operation-v2.css",
);
const loginCss = read("apps/web/src/login.css");
const shellCss = read("apps/web/src/features/shell/operations-shell-v2.css");
const designGuard = read("apps/web/src/design-system/v2/design-100.css");

const contracts = [
  [(shell.match(/<h1[\s>]/g) ?? []).length === 1, "shell owns exactly one H1"],
  [
    floorScene.includes("data-floor-table-id"),
    "floor table interaction selector",
  ],
  [
    floorScene.includes("data-floor-object-id"),
    "floor object position selector",
  ],
  [
    floorScene.includes("data-floor-geometry-x"),
    "floor stable geometry selector",
  ],
  [
    floorCss.includes("prefers-reduced-motion: reduce"),
    "floor reduced-motion mode",
  ],
  [
    !/[\u{1F6B2}\u{1F6F5}\u{1F697}\u{1F3CD}]/u.test(delivery),
    "delivery uses no emoji vehicles",
  ],
  [
    // Animation belongs to the extracted engines. Require their actual
    // scheduling/cleanup and synchronized clock, not an unrelated viewport RAF.
    deliveryLeafletMap.includes("window.requestAnimationFrame(tick)") &&
      deliveryLeafletMap.includes("window.cancelAnimationFrame(frame)") &&
      deliveryMapboxMap.includes("createMapAnimationLoop({") &&
      /requestFrame:\s*\(tick\) => window\.requestAnimationFrame\(tick\)/.test(
        deliveryMapboxMap,
      ) &&
      /cancelFrame:\s*\(frame\) => window\.cancelAnimationFrame\(frame\)/.test(
        deliveryMapboxMap,
      ) &&
      deliveryMapboxMap.includes("loop.dispose()") &&
      deliveryAnimation.includes("options.requestFrame(render)") &&
      deliveryAnimation.includes("options.cancelFrame(pending.id)") &&
      [deliveryLeafletMap, deliveryMapboxMap].every(
        (source) =>
          /Date\.now\(\) \+ clockOffset(?:Ms|Ref\.current)/.test(source) &&
          /\)\s*\* simSpeed(?:Ref\.current)?/.test(source) &&
          /clockOffsetMs,\s*simSpeed,/.test(source),
      ),
    "delivery frame-synchronized motion",
  ],
  [
    delivery.includes("prefers-reduced-motion: reduce"),
    "delivery reduced-motion mode",
  ],
  [
    overview.includes("ros-overview-flow"),
    "dashboard operational flow narrative",
  ],
  [overview.includes("slice(0, 4)"), "dashboard decision density limit"],
  [
    bell.includes("prefers-reduced-motion: reduce") ||
      read("apps/web/src/components/alerts/alerts-bell.css").includes(
        "prefers-reduced-motion: reduce",
      ),
    "alert bell reduced-motion mode",
  ],
  [
    tableOperation.includes("table-operation-v2"),
    "table operation owns a dedicated v2 surface",
  ],
  [
    tableOperation.includes('aria-labelledby="table-operation-title"'),
    "table operation has a stable accessible title",
  ],
  [
    tableOperationCss.includes("prefers-reduced-motion: reduce"),
    "table operation reduced-motion mode",
  ],
  [
    tableOperationCss.includes("min-height: 44px"),
    "table operation touch-target floor",
  ],
  [
    loginCss.includes("height: 100dvh") &&
      loginCss.includes("overflow: hidden"),
    "desktop login viewport lock",
  ],
  [
    shellCss.includes("--ros-rail-w: 80px") &&
      shellCss.includes(".ros-nav-v3 .ros-flyout") &&
      shellCss.includes(".ros-nav-v3 .ros-modules"),
    "three-level navigation geometry",
  ],
  [
    designGuard.includes("the application topbar owns the H1"),
    "single-title design rule",
  ],
  [designGuard.includes("--ros-control-md"), "shared control geometry"],
];

for (const [ok, label] of contracts) {
  if (!ok) failures.push(`contract missing: ${label}`);
}

if (failures.length > 0) {
  console.error(`FAIL web design contract\n- ${failures.join("\n- ")}`);
  process.exit(1);
}

console.log(
  `PASS ${contracts.length} design contracts; ${visualCssFiles.length} flat CSS surfaces audited.`,
);
