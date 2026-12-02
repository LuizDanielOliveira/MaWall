import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  lazyBoundaryLeaked,
  readLazyBoundaryOwners,
} from "../apps/web/build-lazy-boundaries.mjs";
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
} from "node:zlib";

const webRoot = join(process.cwd(), "apps", "web");
const dist = join(webRoot, "dist");
const assetsDir = join(dist, "assets");
const files = assetFiles(assetsDir).map(({ name, path }) => {
  const content = readFileSync(path);
  return { name, raw: content.length, gzip: gzipSync(content).length };
});

const js = files.filter((file) => file.name.endsWith(".js"));
const css = files.filter((file) => file.name.endsWith(".css"));
const entry = largest(
  js.filter((file) => /^index-[^.]+\.js$/.test(file.name)),
  "entry JS",
);
// Desde o Vite 8 (Rolldown) a entrada nao e um arquivo so: react, jsx-runtime,
// i18n e os helpers do bundler saem em chunks proprios que `index-*.js`
// importa estaticamente e o HTML pre-carrega por `modulepreload`. Medir so o
// `index-*.js` subestimaria o que o navegador baixa antes do primeiro render
// (120 KiB contra os 143 KiB reais em 06/09/2026); o fecho dos imports
// estaticos e exatamente o que o Vite 7 empacotava num arquivo so.
const gzipByName = new Map(files.map((file) => [file.name, file.gzip]));
const entryClosure = [...buildChunkGraph().staticClosure([entry.name])];
const entryGzip = entryClosure.reduce(
  (sum, name) => sum + (gzipByName.get(name) ?? 0),
  0,
);
const entryLabel = `${entry.name} (+${entryClosure.length - 1} chunks estaticos)`;
/*
 * CSS GLOBAL = a folha `index-*.css` MAIS as folhas que o painel divide com o
 * app do dono (24/11/2026). Com duas entradas, o Rolldown tira o que as duas
 * importam (os tokens do design system) para uma folha compartilhada que o
 * `index.html` declara ao lado da `index-*.css`. Medir so a maior folha
 * esconderia esses ~8 KiB do painel e afrouxaria o teto sem ninguem decidir;
 * somar as compartilhadas mede o mesmo que antes da segunda entrada.
 */
const globalCss = panelEntryCss();
// O orçamento do "grafo vivo da Sinapse" (chunk `CerebroImersivo-*`) SAIU daqui
// em 11/08/2026 porque o próprio grafo saiu do produto em 10/08 — o componente,
// o carregamento sob demanda e as consultas pesadas que só ele consumia foram
// apagados (ver o comentário no topo de `BrainCenter.tsx`).
//
// Enquanto a entrada ficou, `largest()` lançava "Build asset missing" e o gate
// morria ANTES de imprimir qualquer orçamento: exigir um arquivo que ninguém
// mais gera não protege nada e cega as cinco medições que continuam valendo.
// O universo 3D da plataforma é outro, continua existindo, e segue medido.
const platformUniverse = largest(
  js.filter((file) => file.name.startsWith("PlatformUniverse-")),
  "platform 3D universe chunk",
);
const dashboard = largest(
  js.filter((file) => file.name.startsWith("OperationalDashboard-")),
  "dashboard chunk",
);
const route = largest(
  js.filter(
    (file) =>
      file !== entry &&
      file !== platformUniverse &&
      !file.name.startsWith("workbox-"),
  ),
  "route chunk",
);

const KIB = 1024;
// O MESMO teto de `check-web-browser-quality.mjs:239` (`scriptTransferBytes`).
// Ele nao e um numero deste arquivo: e a regua do gate de navegador, repetida
// aqui para poder reprovar em todo PR. Mexer nele sem mexer la (ou vice-versa)
// e trocar duas medicoes concordantes por duas discordantes.
const SCRIPT_TRANSFER_MAX = 400 * KIB;
// `transferSize - brotli_q9(corpo)` no preview do gate de navegador, medido
// asset por asset: constante em 300 bytes de cabecalho por resposta.
const RESPONSE_HEADER_BYTES = 300;
const RUM_RUNTIME_CHUNK = /^rum-(?!bootstrap-|policy-)[^.]+\.js$/;
/**
 * Secoes do painel que trazem uma parte do catalogo junto com o chunk. O nome
 * da parte NAO e derivavel do id: `ai` carrega `brain`, e foi exatamente esse
 * par que denunciou o modelo quando ele errou 12.633 bytes em `/app/ai`.
 * `assertLocalePartMapIsCurrent` confere este mapa contra a fonte, entao
 * acrescentar `withLocalePart` a uma secao sem atualizar aqui reprova.
 */
const SECTION_LOCALE_PART = Object.freeze({
  overview: "overview",
  kitchen: "kds",
  bar: "kds",
  billing: "billing",
  alerts: "alerts",
  ai: "brain",
  // `cash` carrega DUAS partes: `reports`, porque o caixa monta
  // `StuckChargesSection` (modulo de relatorios, catalogo de la), e `cash`,
  // que saiu do nucleo em 03/09/2026 quando o chunk base passou do teto. Sem
  // as duas o modelo cobraria da rota do caixa menos bytes do que o
  // navegador baixa.
  cash: ["reports", "cash"],
  customers: "customers",
  marketing: "marketing",
  // So os ramos de `delivery` que a Central le sairam do nucleo (27/09/2026);
  // `address`, `location`, `new` e `status` continuam no chunk base.
  delivery: "delivery",
  integrations: "integrations",
  reports: "reports",
  reservations: "reservations",
  menu: ["menu", "inventory"],
  inventory: "inventory",
  onboarding: "onboarding",
  settings: "settings",
  // `tableOperation` (09/10/2026) e o texto do modal da mesa: chega com
  // `loadTableOperation`, que o salao e as mesas aquecem no primeiro gesto de
  // ponteiro — nao com o chunk da secao. Cobrar a parte das duas rotas e a
  // conta conservadora: o modelo nunca mede menos do que elas baixam.
  floor: "tableOperation",
  tables: "tableOperation",
});
// The desktop central remains mounted across route changes. Charge its code
// and catalog conservatively on every route, just like opt-in RUM below;
// ordinary browsers without the native capability download less.
const OPTIONAL_DASHBOARD_MODULES = Object.freeze({
  CentralPrintStation: "centralPrint",
});
// Settings opens General immediately. Its dynamic import is automatic, not a
// user-requested editor, so its entire static closure belongs to route startup.
const AUTOMATIC_SECTION_MODULES = Object.freeze({
  settings: ["GeneralSettingsTab-"],
  // A Tela de Tudo (07/11/2026) e uma casca que importa a tela sem clique:
  // a tela inteira e da abertura da rota, e e cobrada aqui.
  tudo: ["TudoScreen-"],
});
/**
 * O QUE SO EXISTE SOB DEMANDA NUNCA ENTRA NO FECHO DA SECAO (28/09/2026).
 *
 * Tirar um painel do fecho estatico e o jeito de caber no teto de script sem
 * mexer no teto — e basta um `import` estatico esquecido para ele voltar,
 * mudo, cobrado de toda abertura da rota. Aqui a pergunta e feita aos chunks
 * CONSTRUIDOS: se o fecho da secao (com qualquer um dos motores do mapa)
 * alcancar um chunk dono destes modulos, o gate reprova. Os rotulos abaixo
 * identificam fontes em build-lazy-boundaries.mjs: o bundler pode unir ou
 * renomear os arquivos. O recibo local vincula a propriedade aos bytes do
 * build; fonte ausente tambem reprova. Na Central: a recusa do despacho pela
 * corrida anterior (so depois de um 409), o ensaio de rota (so depois de um
 * endereco escolhido) e o texto dos dois (Entregas V3, 5.6).
 */
const LAZY_ONLY_BY_SECTION = Object.freeze({
  delivery: [
    "DispatchPresenceConfirm-",
    "RouteSimulationPanel-",
    "pt-BR.deliveryOnDemand-",
    // O replanejamento da corrida (Entregas V3 5.6): o painel da previa, o
    // cartao de corrida que desenha o chip e o texto dos dois.
    "RunReplanPanel-",
    "RunCard-",
    "pt-BR.deliveryRun-",
    // As decisoes do cartao de recolher, separadas do modulo da rota
    // (Entregas V3 4.8a): so o cartao e o inspetor as importam.
    "run-collect-view-",
    // As ocorrencias na Central (Entregas V3 4.8): o inspetor que as hospeda,
    // o painel da ocorrencia (com o cliente das rotas do 4.5), as decisoes que
    // o cartao, o inspetor e o painel dividem, e o texto delas.
    "RunInspector-",
    "DeliveryIncidentPanel-",
    "delivery-incident-",
    "pt-BR.deliveryIncident-",
    // A correcao do destino (Entregas V3 4.6): o formulario que o painel da
    // ocorrencia pede so quando a loja toca "Corrigir o endereco", e o
    // cliente das rotas das ocorrencias, que ele divide com o painel.
    "DeliveryDestinationForm-",
    "incident-api-",
    // "Despachar esta corrida" (Entregas V3 8.7): a confirmacao da Sinapse e
    // o texto dela chegam no toque do cartao, nunca na abertura da rota.
    "SinapseDispatchDialog-",
    "pt-BR.sinapseDispatch-",
  ],
  // Os resultados da Sinapse (Entregas V3 8.8): a secao e o texto dela
  // chegam no toque em "Ver os resultados", dentro do painel da Sinapse.
  settings: [
    "SinapseOutcomeSection-",
    "pt-BR.sinapseOutcome-",
    "StorefrontPanel-",
    "pt-BR.storefrontV5-",
    "en-US.storefrontV5-",
    // A previa do celular da aba Loja publica e um chunk proprio (R2, SPEC
    // §5): carrega depois da aba, e quem abre pelo telefone so a baixa quando
    // pede "Ver como o cliente ve".
    "StorefrontPreview-",
    // O Pronto do pedido (15/11/2026): as notas, as 4 partes do celular, a
    // cena e o texto delas chegam por import() dentro da aba da filial.
    "BranchReadyExtras-",
    "pt-BR.settingsReady-",
    "en-US.settingsReady-",
    // O mapa do ponto de saida (28/11/2026): chega por import() quando o
    // passo do mapa abre dentro do painel, nunca na abertura da rota.
    "AddressMiniMap-",
  ],
  // O modal "Novo pedido" (08/11/2026): as duas portas (Pedidos e a Tela de
  // Tudo) importam so a porta leve; o modal e o texto dele chegam no toque em
  // "Novo pedido" (ou no ocioso da Tela de Tudo), nunca na abertura da rota.
  // A entrega (W3) vive no modal: o passo de endereco e o mapa so chegam
  // quando o canal Entrega abre (o modal antigo de entrega e o seletor de
  // endereco sairam do fecho estatico de Pedidos). A mesa (W4) tambem: a
  // grade e a conta da mesa so chegam quando o canal Mesa abre.
  // Os Ajustes do pedido (desconto, taxa, servico, acrescimo) chegam no toque
  // em "Ajustes", em pedaco proprio (Comanda viva, 13/11/2026: folha).
  // A coluna da acao do pedido do link que espera aceite (Onda 2): so no toque.
  orders: ["NovoPedidoModal-", "pt-BR.novoPedido-", "en-US.novoPedido-", "ClienteEntrega-", "AddressMiniMap-", "MesaPanel-", "Montagem-", "Builder-", "Ajustes-", "StorefrontTicketSheet-"],
  // O Cardapio novo, a casa "Prato" (troca de 01/12/2026): a secao abre o
  // Cardapio de antes com a faixa "Experimentar" (porta leve); a casa e o
  // texto dela so chegam por import(), nunca no fecho estatico da rota. Dentro
  // da casa, os palcos dos 7 destinos, as 4 paginas longas, os 3 blocos
  // pesados do produto, a loja na coluna, a busca do trilho e o Inicio da
  // camada 1 do celular sao pedacos proprios (plano de construcao 1.6).
  menu: [
    "CardapioScreen-",
    "pt-BR.cardapio-",
    "en-US.cardapio-",
    "ObjetoLoja-",
    "PalcoInicio-",
    "PalcoProdutos-",
    "PalcoSabores-",
    "PalcoComplementos-",
    "PalcoCategorias-",
    "PalcoProducao-",
    "PalcoCanais-",
    "PaginaDoProduto-",
    "PaginaOrdemDosProdutos-",
    "PaginaDaConexao-",
    "PaginaTrazerCardapio-",
    "BlocoComplementosDoProduto-",
    "BlocoCanaisDoProduto-",
    "BlocoCustoENota-",
    "BuscaDoCardapio-",
    "InicioNaCamadaUm-",
  ],
  // O texto do pronto pelo tempo (15/11/2026): so por import().
  tudo: ["NovoPedidoModal-", "pt-BR.novoPedido-", "en-US.novoPedido-", "ClienteEntrega-", "AddressMiniMap-", "MesaPanel-", "Montagem-", "Builder-", "Ajustes-", "pt-BR.tudoReady-", "en-US.tudoReady-", "TudoPanels-"],
});
const partsOf = (section) => {
  const part = SECTION_LOCALE_PART[section];
  return part ? (Array.isArray(part) ? part : [part]) : [];
};
/**
 * O RECIBO DA CORRIDA E SOB DEMANDA (Entregas V3 6.3/6.4). O recibo canonico e
 * o historico de corridas chegam com o inspetor da Central e com o painel do
 * Caixa, depois de um toque ou so quando ha o que mostrar — nunca na abertura
 * da rota: `/app/delivery` encosta no teto de 400 KiB, e a regra do projeto e
 * "a rota nao cresce". Estes modulos precisam EXISTIR no build (senao a prova
 * olharia para o nada: o recibo reprova) e ficar FORA do fecho estatico das
 * duas rotas. A mesma fronteira e cobrada na fonte por
 * `apps/web/src/lib/recibo-da-corrida.test.mjs`.
 */
const LAZY_RUN_RECEIPT_CHUNKS = [
  "RunReceiptView-",
  "RunHistoryList-",
  "CashDeliveryRuns-",
];
const LAZY_RUN_RECEIPT_ROUTES = new Set(["delivery", "cash"]);

const budgets = [
  { label: "entry JS", value: entryGzip, max: 165 * KIB, file: entryLabel },
  /*
   * CSS GLOBAL: teto apertado de 100 para 80 KiB em 02/09/2026 e de 80 para 70
   * KiB em 03/09/2026, sempre atras da medicao — e todos os numeros abaixo sao
   * do MESMO compressor que este gate usa (gzip do zlib, nivel padrao), para
   * que teto e medida possam ser comparados sem conversao. Em 02/09 a folha do
   * entry do painel dava 75.059 bytes (73,3 KiB) e os 100 KiB anteriores eram
   * ~26 KiB de folga que nunca reprovariam nada; em 03/09 as telas de
   * identidade (login, MFA, troca obrigatoria de senha) e a Ajuda sairam do
   * grafo estatico do `main.tsx` e a folha caiu para 66.690 bytes (65,1 KiB) —
   * manter 80 KiB devolveria a folga recem-conquistada, e e por isso que o
   * teto acompanha. A meta do plano e 40 KiB, e o caminho para la e
   * continuar tirando folha do grafo estatico; o contrato
   * `apps/web/src/lib/panel-entry-css-contract.test.mjs` congela quais podem
   * chegar la, o motivo de cada uma e uma catraca mais fina (68 KiB). Este
   * teto so desce.
   */
  {
    label: "global CSS",
    value: globalCss.gzip,
    max: 70 * KIB,
    file: globalCss.name,
  },
  {
    label: "largest lazy route",
    value: route.gzip,
    max: 70 * KIB,
    file: route.name,
  },
  {
    label: "platform 3D route",
    value: platformUniverse.gzip,
    max: 270 * KIB,
    file: platformUniverse.name,
  },
  {
    label: "dashboard initial path",
    value: entryGzip + globalCss.gzip + dashboard.gzip,
    max: 300 * KIB,
    file: `${entryLabel} + ${globalCss.name} + ${dashboard.name}`,
  },
];

/*
 * A ENTRADA DO APP DO DONO (v2, 24/11/2026): `dono.html` e um documento
 * proprio com grafo proprio (`src/dono/entry.tsx`). Orcamento a parte, sem
 * mexer em nenhum teto do painel: JS de entrada (o fecho estatico do
 * `dono-*.js`, com React, consultas, casca e a tela Agora) ate 90 KiB gzip e
 * CSS de entrada (as folhas que o documento declara) ate 14 KiB gzip. Os dois
 * grafos nunca se cruzam: o dono nao alcanca o `index-*.js` do painel nem o
 * painel alcanca o `dono-*.js`.
 */
const owner = ownerEntryBudget();
budgets.push(
  // Teto medido em 24/11/2026: 101,25 KiB (React-DOM 53 + React e consultas 13,5 +
  // app 34). A meta inicial de 90 nao fecha sem trocar de biblioteca; o teto fica
  // 3 KiB acima do medido para a entrada so poder crescer por decisao.
  { label: "owner entry JS", value: owner.jsGzip, max: 104 * KIB, file: owner.jsLabel },
  { label: "owner entry CSS", value: owner.cssGzip, max: 14 * KIB, file: owner.cssLabel },
);

let failed = false;
console.log("Frontend gzip budgets (binary KiB):");
for (const budget of budgets) {
  const ok = budget.value <= budget.max;
  failed ||= !ok;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${budget.label.padEnd(24)} ${kib(budget.value).padStart(7)} / ${kib(budget.max).padStart(7)}  ${basename(budget.file)}`,
  );
}

console.log("");
console.log("Entrada do app do dono (gzip, maior primeiro):");
for (const { name, gzip } of owner.rows) {
  console.log(`  ${kib(gzip).padStart(9)}  ${name}`);
}

console.log("");
console.log(
  `Script transferido por rota do painel (teto ${kib(SCRIPT_TRANSFER_MAX)}, brotli q9 + ${RESPONSE_HEADER_BYTES} B de cabecalho por resposta):`,
);
const routeRows = await routeScriptTransfers();
for (const route of routeRows) {
  const ok = route.transferBytes <= SCRIPT_TRANSFER_MAX;
  failed ||= !ok;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${route.section.padEnd(24)} ${kib(route.transferBytes).padStart(7)} / ${kib(SCRIPT_TRANSFER_MAX).padStart(7)}  ${route.chunkCount} respostas  ${route.chunk}`,
  );
}

console.log("");
console.log("Fora do fecho estatico da secao (so sob demanda):");
for (const route of routeRows) {
  for (const { prefix, leaked } of route.lazyOnly) {
    failed ||= leaked;
    console.log(
      `${leaked ? "FAIL" : "PASS"} ${route.section.padEnd(24)} ${prefix} (source)`,
    );
  }
}

if (failed) {
  console.error(
    "Bundle budget exceeded. Split or remove code before raising a budget.",
  );
  process.exit(1);
}

/**
 * ORCAMENTO DE SCRIPT POR ROTA — o mesmo teto do gate de navegador, medido sem
 * navegador.
 *
 * POR QUE ELE EXISTE. `check-web-browser-quality.mjs:239` reprova qualquer rota
 * que transfira mais de 400 KiB de script, e em 29/08/2026 duas rotas estavam
 * ACIMA dele havia tempo — `/app/delivery` com 413.642 e `/app/integrations`
 * com 420.271 — sem que ninguem soubesse, porque aquele job so roda por
 * `workflow_dispatch`. Os orcamentos gzip acima nao viam nada: eles medem
 * CHUNKS, um a um, e o que estourava era a SOMA do que uma rota baixa. As duas
 * reguas medem coisas diferentes, e a que reprovava era a que ninguem rodava.
 *
 * ESTE bloco roda em todo PR, dentro do gate `bundle` que ja e obrigatorio, e
 * responde exatamente a mesma pergunta.
 *
 * POR QUE O NUMERO E O MESMO QUE O NAVEGADOR MEDE, e nao uma aproximacao. O
 * preview do gate serve os assets com brotli q9 (`check-web-browser-quality.mjs`),
 * e `transferSize` do navegador e o corpo codificado mais os cabecalhos da
 * resposta — que naquele servidor sao constantes. Medido em 29/08/2026, asset
 * por asset: `transferSize - brotli_q9(corpo) = 300` em TODAS as respostas.
 * Com essa identidade o modelo abaixo reproduziu, byte a byte, o que o Chromium
 * mediu em sete rotas: delivery 344.704, integrations 350.892, settings
 * 334.928, ai 321.768, floor 317.303, reports 314.876, orders 314.307.
 *
 * O QUE UMA ROTA DO PAINEL BAIXA, e por que esta lista e esta:
 *   - os scripts declarados no `index.html` construido (theme-boot, entry,
 *     registerSW) e o catalogo pt-BR pre-carregado por `modulepreload` — lidos
 *     do proprio HTML, nunca escritos aqui;
 *   - `motion-features`, que o provider raiz busca por import() em toda tela;
 *   - `OperationalDashboard`, o shell de todas as rotas `/app`;
 *   - o chunk da secao (do `loader` do manifesto em `section-access.js`) e,
 *     quando existe, a parte do catalogo que `withLocalePart` traz junto;
 *   - e o fecho dos imports ESTATICOS de tudo isso, que e o que o navegador
 *     resolve antes de executar cada modulo.
 *
 * O QUE ELE NAO AFIRMA: paineis que a secao so busca no clique ficam de fora,
 * como ficam no navegador. Se uma tela passar a buscar codigo novo NA MONTAGEM
 * a partir de um modulo ja carregado, este modelo o ignora e o gate de
 * navegador continua sendo a autoridade final — por isso ele nao foi
 * substituido, foi antecipado.
 */
async function routeScriptTransfers() {
  const boundaryOwners = readLazyBoundaryOwners(dist, webRoot);
  const html = readFileSync(join(dist, "index.html"), "utf8");
  // Os scripts da raiz (`/theme-boot.js`, `/registerSW.js`) e os de `assets/`
  // vem do HTML construido para que renomear qualquer um deles nao possa
  // apagar uma linha do orcamento em silencio.
  const documentScripts = [
    ...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js|[^"/]+\.js)"/g),
  ].map((match) => match[1]);
  assertPresent(documentScripts.length >= 3, "index.html scripts");

  const graph = buildChunkGraph();
  const manualPrintReview = graph.byPrefix("CentralPrintReview-");
  const centralClosure = graph.staticClosure([graph.byPrefix("CentralPrintStation-")]);
  if (centralClosure.has(manualPrintReview)) {
    throw new Error("Manual print review leaked into the automatic central chunk");
  }
  const rumRuntime = js.find(({ name }) => RUM_RUNTIME_CHUNK.test(name))?.name;
  assertPresent(rumRuntime, "optional RUM runtime chunk");
  const alwaysLoaded = [
    ...documentScripts.map((name) => basename(name)),
    graph.byPrefix("motion-features-"),
    graph.byPrefix("OperationalDashboard-"),
    // Every dashboard route loads this registry after its access decision.
    graph.byPrefix("section-loaders-"),
    // Conservatively include opt-in telemetry, previously part of static entry.
    // Disabled profiles fetch less, but enabling RUM must still fit this limit.
    rumRuntime,
    ...Object.entries(OPTIONAL_DASHBOARD_MODULES).flatMap(([module, part]) => [
      graph.byPrefix(`${module}-`),
      graph.byPrefix(`pt-BR.${part}-`),
    ]),
  ];

  const { SECTION_ACCESS } = await import(
    pathToFileURL(
      join(process.cwd(), "apps", "web", "src", "lib", "section-access.js"),
    ).href
  );
  const { SECTION_LOADERS } = await import(
    pathToFileURL(join(process.cwd(), "apps", "web", "src", "lib", "section-loaders.js")).href,
  );
  const sectionIds = Object.keys(SECTION_ACCESS).sort();
  if (JSON.stringify(sectionIds) !== JSON.stringify(Object.keys(SECTION_LOADERS).sort())) {
    throw new Error("SECTION_LOADERS fora de sincronia com SECTION_ACCESS");
  }
  const leakedRuntime = entryClosure.find((name) =>
    name.startsWith("section-loaders-") || RUM_RUNTIME_CHUNK.test(name),
  );
  if (leakedRuntime) {
    throw new Error(`Lazy runtime leaked into static entry: ${leakedRuntime}`);
  }
  assertLocalePartMapIsCurrent();

  const rows = [];
  for (const id of sectionIds) {
    const moduleMatch = String(SECTION_LOADERS[id]).match(
      /import\(\s*["']([^"']+)["']\s*\)/,
    );
    assertPresent(moduleMatch, `loader import() da secao ${id}`);
    const chunk = graph.byPrefix(`${basename(moduleMatch[1])}-`);
    const roots = [...alwaysLoaded, chunk];
    for (const prefix of AUTOMATIC_SECTION_MODULES[id] ?? [])
      roots.push(graph.byPrefix(prefix));
    for (const part of partsOf(id))
      roots.push(graph.byPrefix(`pt-BR.${part}-`));
    // Delivery mounts ONE map engine through import(), without a click:
    // Leaflet when the branch has no Mapbox token, the Mapbox wrapper when it
    // has one (26/09/2026 — before that the wrapper was static and every
    // branch paid for it). The browser never downloads both on first render,
    // so the route is measured with each engine in turn and the LARGER of the
    // two is what the budget sees. Summing them would charge a download that
    // does not happen; ignoring them would omit ~45 KiB (Leaflet) that
    // Chromium fetches with the default configuration.
    const engineRoots =
      id === "delivery"
        ? [
            graph.byPrefix("LeafletDeliveryMap-"),
            graph.byPrefix("MapboxDeliveryMap-"),
          ]
        : [null];

    let worst = null;
    const lazyOnly = [
      ...(LAZY_ONLY_BY_SECTION[id] ?? []),
      ...(LAZY_RUN_RECEIPT_ROUTES.has(id) ? LAZY_RUN_RECEIPT_CHUNKS : []),
    ].map((prefix) => {
      assertPresent(boundaryOwners.has(prefix), `lazy source ${prefix}`);
      return { prefix, leaked: false };
    });
    for (const engine of engineRoots) {
      const reached = graph.staticClosure(engine ? [...roots, engine] : roots);
      for (const entry of lazyOnly) {
        entry.leaked ||= lazyBoundaryLeaked(boundaryOwners, entry.prefix, reached);
      }
      let transferBytes = 0;
      for (const name of reached) {
        transferBytes += graph.transferSize(name);
      }
      if (!worst || transferBytes > worst.transferBytes) {
        worst = { reached, transferBytes, engine };
      }
    }
    rows.push({
      section: id,
      chunk: worst.engine ? `${chunk} + ${worst.engine}` : chunk,
      chunkCount: worst.reached.size,
      transferBytes: worst.transferBytes,
      lazyOnly,
    });
  }
  return rows.sort((a, b) => b.transferBytes - a.transferBytes);
}

function assertLocalePartMapIsCurrent() {
  const source = readFileSync(
    join(
      process.cwd(),
      "apps",
      "web",
      "src",
      "pages",
      "OperationalDashboard.tsx",
    ),
    "utf8",
  );
  // `withLocalePart("x", ...)` ou `withLocalePart(["x", "y"], ...)`: uma rota
  // pode carregar mais de uma parte (o caixa le `reports` e `cash`).
  const declared = new Set(
    [
      ...source.matchAll(
        /withLocalePart\(\s*(?:["']([^"']+)["']|\[([^\]]*)\])/g,
      ),
    ].flatMap((match) =>
      match[1]
        ? [match[1]]
        : [...match[2].matchAll(/["']([^"']+)["']/g)].map((inner) => inner[1]),
    ),
  );
  const mapped = new Set([
    ...Object.values(SECTION_LOCALE_PART).flat(),
    ...Object.values(OPTIONAL_DASHBOARD_MODULES),
  ]);
  const missing = [...declared].filter((part) => !mapped.has(part));
  const stale = [...mapped].filter((part) => !declared.has(part));
  if (missing.length > 0 || stale.length > 0) {
    throw new Error(
      `SECTION_LOCALE_PART fora de sincronia com OperationalDashboard.tsx` +
        `${missing.length ? ` — faltando: ${missing.join(",")}` : ""}` +
        `${stale.length ? ` — sobrando: ${stale.join(",")}` : ""}`,
    );
  }
}

function buildChunkGraph() {
  const names = readdirSync(assetsDir).filter((name) => name.endsWith(".js"));
  const dependencies = new Map();
  for (const name of names) {
    const source = readFileSync(join(assetsDir, name), "utf8");
    const statics = new Set();
    for (const match of source.matchAll(
      /(?:\bfrom\s*|\bimport\s*)["'](\.[^"']+)["']/g,
    )) {
      statics.add(basename(match[1]));
    }
    // `import("./x.js")` casa com o padrao acima e NAO e estatico: o navegador
    // so o busca quando a promessa e criada. Tira-lo aqui e o que impede o
    // fecho de arrastar todas as secoes atras do shell.
    for (const match of source.matchAll(
      /\bimport\s*\(\s*["'](\.[^"']+)["']\s*\)/g,
    )) {
      statics.delete(basename(match[1]));
    }
    dependencies.set(name, [...statics]);
  }

  const transferByName = new Map();
  return {
    byPrefix(prefix) {
      const found = names.find((name) => name.startsWith(prefix));
      assertPresent(found, `chunk ${prefix}*`);
      return found;
    },
    staticClosure(roots) {
      const reached = new Set();
      const pending = [...roots];
      while (pending.length > 0) {
        const name = pending.pop();
        if (!name || reached.has(name)) continue;
        reached.add(name);
        for (const dependency of dependencies.get(name) ?? []) {
          if (dependencies.has(dependency)) pending.push(dependency);
        }
      }
      return reached;
    },
    transferSize(name) {
      const cached = transferByName.get(name);
      if (cached !== undefined) return cached;
      const path = existsSync(join(assetsDir, name))
        ? join(assetsDir, name)
        : join(dist, name);
      const encoded = brotliCompressSync(readFileSync(path), {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 },
      }).byteLength;
      const total = encoded + RESPONSE_HEADER_BYTES;
      transferByName.set(name, total);
      return total;
    },
  };
}

function declaredStylesheets(documentName) {
  const html = readFileSync(join(dist, documentName), "utf8");
  return [...html.matchAll(/rel="stylesheet"[^>]*\bhref="\/assets\/([^"]+\.css)"/g)].map(
    (match) => match[1],
  );
}

function panelEntryCss() {
  const main = largest(
    css.filter((file) => /^index-[^.]+\.css$/.test(file.name)),
    "global CSS",
  );
  const owner = new Set(existsSync(join(dist, "dono.html")) ? declaredStylesheets("dono.html") : []);
  const shared = declaredStylesheets("index.html").filter(
    (name) => name !== main.name && owner.has(name),
  );
  return {
    name: [main.name, ...shared].join(" + "),
    gzip: main.gzip + shared.reduce((sum, name) => sum + (gzipByName.get(name) ?? 0), 0),
  };
}

function ownerEntryBudget() {
  const html = readFileSync(join(dist, "dono.html"), "utf8");
  const entryName = /<script type="module"[^>]*\bsrc="\/assets\/(dono-[^"/]+\.js)"/.exec(html)?.[1];
  assertPresent(entryName, "owner entry script in dono.html");
  const graph = buildChunkGraph();
  const closure = [...graph.staticClosure([entryName])];
  // O que o documento pre-carrega tambem desce antes do primeiro render.
  for (const match of html.matchAll(/rel="modulepreload"[^>]*\bhref="\/assets\/([^"]+\.js)"/g)) {
    if (!closure.includes(match[1])) closure.push(match[1]);
  }
  const panelLeak = closure.find((name) => /^index-[^.]+\.js$/.test(name));
  if (panelLeak) throw new Error(`Owner entry reaches the panel entry: ${panelLeak}`);
  if (entryClosure.some((name) => name === entryName)) {
    throw new Error(`Panel entry reaches the owner entry: ${entryName}`);
  }
  const styles = [...html.matchAll(/rel="stylesheet"[^>]*\bhref="\/assets\/([^"]+\.css)"/g)].map(
    (match) => match[1],
  );
  assertPresent(styles.length > 0, "owner entry stylesheet in dono.html");
  const rows = [...closure, ...styles]
    .map((name) => ({ name, gzip: gzipByName.get(name) ?? 0 }))
    .sort((a, b) => b.gzip - a.gzip);
  const sum = (names) => names.reduce((total, name) => total + (gzipByName.get(name) ?? 0), 0);
  return {
    jsGzip: sum(closure),
    jsLabel: `${entryName} (+${closure.length - 1} chunks estaticos)`,
    cssGzip: sum(styles),
    cssLabel: styles.join(" + "),
    rows,
  };
}

function assertPresent(value, label) {
  if (!value) throw new Error(`Build asset missing: ${label}`);
  return value;
}

function largest(list, label) {
  if (list.length === 0) throw new Error(`Build asset missing: ${label}`);
  return [...list].sort((a, b) => b.gzip - a.gzip)[0];
}

function kib(bytes) {
  return `${(bytes / KIB).toFixed(2)} KiB`;
}

function assetFiles(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return assetFiles(path, name);
    if (entry.isFile()) return [{ name, path }];
    return [];
  });
}
