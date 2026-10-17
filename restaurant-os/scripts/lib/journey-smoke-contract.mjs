/**
 * O CONTRATO do smoke de jornada — a parte que se pode provar SEM navegador.
 *
 * POR QUE ELE EXISTE SEPARADO. O gate de jornada só roda com Chromium e um
 * `apps/web/dist` construído: numa máquina sem os dois, ele não executa, e um
 * gate que não executa não afirma nada. O que mora aqui — o roteiro obrigatório,
 * as âncoras de idioma, o detector de chave crua e a normalização de dinheiro —
 * é lógica pura, exercitada por `apps/web/src/lib/journey-smoke-contract.test.mjs`
 * no `pnpm test` de sempre. Assim, três perguntas continuam respondidas mesmo
 * sem navegador:
 *
 *   1. a jornada ainda cobre o salão e a conferência financeira pelo caixa?
 *   2. as âncoras de idioma existem nos DOIS idiomas e são DIFERENTES entre si?
 *   3. o detector de chave crua acha o que tem de achar sem acusar texto real?
 *
 * As âncoras são cópias literais dos catálogos de garçom e caixa
 * (`apps/web/src/i18n/locales`). Duplicação deliberada: se alguém mudar a cópia da tela sem
 * pensar, o smoke reprova e a pessoa decide conscientemente atualizar as duas
 * pontas — que é o oposto de importar o catálogo aqui e afirmar "o texto é
 * igual a ele mesmo".
 */

/** O roteiro mínimo do veredito (§9.6 nº17), na ordem do salão. */
export const JOURNEY_STEP_CONTRACT = [
  { id: "open-table", label: "abrir mesa" },
  { id: "add-item", label: "lançar item" },
  { id: "request-bill", label: "pedir conta" },
  { id: "declare-receipt", label: "garçom informa recebimento" },
  { id: "confirm-receipt", label: "caixa confere e registra pagamento" },
  { id: "release-table", label: "fechar" },
];

/** As telas sem dado que o veredito exige (§9.6 nº18). */
export const EMPTY_STATE_CONTRACT = [
  { id: "table-list", label: "lista sem resultado" },
  { id: "priorities", label: "fila de prioridades vazia" },
  { id: "table-without-order", label: "mesa sem pedido e conta sem itens" },
  { id: "empty-draft", label: "rascunho sem itens" },
];

/**
 * Rótulos-âncora por idioma. Cada um é lido da tela em algum passo; a chave é
 * o caminho no catálogo, para que uma falha aponte direto o que editar.
 */
export const JOURNEY_ANCHORS = {
  "pt-BR": {
    "tables.filters.all": "Todas",
    "tables.action.open": "Abrir mesa",
    "tables.action.receive": "Receber",
    "tables.emptyFilter": "Nenhuma mesa neste filtro.",
    "tables.nowCalm": "Tudo em ordem por agora",
    "detail.openTable": "Abrir mesa",
    "detail.closeBill": "Encerrar consumo e enviar ao caixa",
    "detail.cleanAction": "Mesa limpa",
    "detail.itemsEmptyTitle": "Nenhum item lançado",
    "detail.deliveryConfirmed": "Entrega confirmada e operação sincronizada.",
    "order.send": "Enviar para preparo",
    "order.sentTitle": "Pedido enviado",
    "order.draftEmpty": "Nenhum item neste rascunho.",
    "checkout.handoff.reviewBill": "Conferir e enviar ao caixa",
    "checkout.handoff.waitingTitle": "Aguardando o caixa",
    "checkout.receipt.submit": "Informar recebimento",
    "checkout.receipt.allDeclared":
      "Todo o saldo já foi informado. Aguarde a conferência do caixa; não cobre novamente.",
    "detail.finishTable": "Finalizar mesa",
    "billing.receiptReview.title": "Recebimentos informados",
    "billing.receiptReview.review": "Conferir recebimento",
    "billing.receiptReview.confirm": "Confirmar e registrar pagamento",
    "billing.receiptReview.confirmed": "Confirmado pelo caixa",
    "billing.detail.closeBill": "Fechar conta",
    "billing.detail.confirm": "Confirmar",
    "priorities.calmTitle": "Tudo encaminhado",
  },
  "en-US": {
    "tables.filters.all": "All",
    "tables.action.open": "Open table",
    "tables.action.receive": "Collect",
    "tables.emptyFilter": "No tables match this filter.",
    "tables.nowCalm": "Everything is in order for now",
    "detail.openTable": "Open table",
    "detail.closeBill": "Request bill",
    "detail.cleanAction": "Table cleaned",
    "detail.itemsEmptyTitle": "No items placed",
    "detail.deliveryConfirmed":
      "Delivery confirmed and operation synchronized.",
    "order.send": "Send to preparation",
    "order.sentTitle": "Order sent",
    "order.draftEmpty": "No items in this draft.",
    "checkout.handoff.reviewBill": "Review and send to cashier",
    "checkout.handoff.waitingTitle": "Waiting for the cashier",
    "checkout.receipt.submit": "Declare receipt",
    "checkout.receipt.allDeclared":
      "The full balance has already been declared. Wait for the cashier to review it; do not collect again.",
    "detail.finishTable": "Finish table",
    "billing.receiptReview.title": "Reported receipts",
    "billing.receiptReview.review": "Review receipt",
    "billing.receiptReview.confirm": "Confirm and record payment",
    "billing.receiptReview.confirmed": "Confirmed by cashier",
    "billing.detail.closeBill": "Close bill",
    "billing.detail.confirm": "Confirm",
    "priorities.calmTitle": "All under control",
  },
};

/**
 * Rótulos do OUTRO idioma — os que não podem sobrar na tela.
 *
 * O modo de falha que isto pega foi observado, não imaginado: no primeiro
 * `en-US` verde, uma execução seguinte pegou a tela MISTURADA — cartão de
 * prioridade em inglês ("Table 03", "100% confidence") e os chips de filtro em
 * português ("Minhas mesas", "Todas"). Causa: o catálogo é carregado por
 * PARTES lazy e a troca de idioma (`setAppLanguage`) corre com o carregamento
 * da parte `waiter`; enquanto as duas não se encontram, parte da tela fica no
 * idioma anterior — e nada disso lança erro.
 *
 * A comparação é por PALAVRA INTEIRA para não acusar coincidência de substring,
 * e ignora âncoras com interpolação (o "#" mascarado do dinheiro).
 *
 * @param {"pt-BR"|"en-US"} locale idioma que a execução deveria estar mostrando
 * @returns {string[]} rótulos do outro idioma que não podem aparecer
 */
export function foreignMarkersFor(locale) {
  const other = locale === "pt-BR" ? "en-US" : "pt-BR";
  const own = new Set(Object.values(JOURNEY_ANCHORS[locale] ?? {}));
  // Sem `Set`, dois rótulos com o MESMO texto (a ação da mesa e o CTA de
  // abertura dizem os dois "Open table") reportariam o mesmo achado duas vezes.
  return [
    ...new Set(
      Object.values(JOURNEY_ANCHORS[other] ?? {}).filter(
        (value) => !value.includes("#") && !own.has(value),
      ),
    ),
  ];
}

/**
 * @param {string} visibleText texto visível da tela
 * @param {"pt-BR"|"en-US"} locale idioma esperado
 * @returns {string[]} rótulos do outro idioma encontrados
 */
export function detectForeignLabels(visibleText, locale) {
  const text = String(visibleText ?? "");
  return foreignMarkersFor(locale).filter((marker) =>
    new RegExp(
      `(^|[^\\p{L}])${escapeForRegExp(marker)}($|[^\\p{L}])`,
      "u",
    ).test(text),
  );
}

function escapeForRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Espaços de nome do catálogo (`apps/web/src/i18n/locales/pt-BR.ts`, chaves de
 * primeiro nível). O detector se ancora nesta lista em vez de aceitar qualquer
 * `a.b.c`: sem isso, "R$ 1.234,56", "v2.1.0" e "example.invalid" virariam
 * "chave crua" e o gate viraria ruído.
 */
export const I18N_NAMESPACES = [
  "admin",
  "alerts",
  "api",
  "app",
  "auth",
  "billing",
  "boot",
  "brain",
  // Maquininha de cartao (Point Mini por vinculo, Point Smart integrada) —
  // ver components/billing/CardMachineLinkPicker.
  "cardMachine",
  "cash",
  "commercial",
  "common",
  "customers",
  "delivery",
  "documents",
  // Nota fiscal (passo F1): a aba de Configuracoes e o painel do produto,
  // texto no chunk lazy `fiscal-locale.ts` — ver components/settings/fiscal/.
  "fiscal",
  "floor",
  "floorIntel",
  "help",
  "imageAdvice",
  "integrations",
  "inventory",
  "kds",
  "menu",
  "modifiers",
  "nav",
  "onboarding",
  // Erros de operacao por codigo estruturado — ver lib/operator-error.ts.
  "operatorErrors",
  "orders",
  "overview",
  // Comanda rapida (teclado de pedidos) — ver components/table-action/OrderPad.
  "pad",
  // Cartao da fila do link publico — ver features/commerce/StorefrontInbox.
  "publicOrderCard",
  "platform",
  // Direitos do titular de quem TRABALHA aqui (LGPD art. 18) — "Meus dados" no
  // menu da conta, e as acoes do encarregado sobre funcionario e entregador.
  // Mora no nucleo do catalogo porque as tres telas atravessam tres fronteiras
  // lazy diferentes: e exatamente a forma de chave crua que este detector caca.
  "privacy",
  "realtime",
  "reports",
  "remoteData",
  "reservations",
  "safeError",
  // Telas 403 por razao (permissao x capability x perfil) — ver SectionAccessDenied.
  "sectionAccess",
  "sell",
  "settings",
  "shell",
  // Funil público de cadastro (`/signup`) — a porta de entrada de quem ainda
  // não é cliente. Ela é PRÉ-login e vive fora do shell autenticado, então uma
  // chave crua ali seria a primeira coisa que um restaurante veria do produto.
  "signup",
  // Comando do turno. Só `shift.action.*` mora no núcleo — é o vocabulário das
  // ações da IA, usado também pelo cartão do mapa do salão; o resto do
  // namespace vive na parte lazy `parts/*.brain.ts`, com a rota de IA.
  "shift",
  "supportSession",
  "tableOp",
  "tableOps",
  "ui",
  "viewportGate",
  "waiter",
];

// `imageAdvice` entra aqui pelo mesmo motivo de `help`: ele publica chaves de
// DOIS segmentos (`imageAdvice.raw`, `imageAdvice.heavy`), e o nível escolhido
// chega ao JSX por template — a forma exata que nenhuma varredura textual
// enxerga. Sem esta linha, o aviso de foto pesada poderia aparecer para o dono
// como a própria chave e o gate não veria nada.
const SHALLOW_RAW_KEY_NAMESPACES = ["help", "imageAdvice"];
const RAW_KEY_PATTERN = new RegExp(
  `\\b(?:(?:${SHALLOW_RAW_KEY_NAMESPACES.join("|")})\\.[A-Za-z][A-Za-z0-9_]*|` +
    `(?:${I18N_NAMESPACES.join("|")})(?:\\.[A-Za-z][A-Za-z0-9_]*){2,})\\b`,
  "g",
);

/**
 * Uma chave crua na tela é o modo de falha REAL do catálogo dividido em partes
 * lazy: se a parte do idioma não chega antes do render, o i18next devolve a
 * própria chave (`returnNull: false`, sem fallback textual) e a tela mostra
 * "waiter.detail.openTable" para o garçom, sem erro nenhum no console.
 *
 * Em geral exige três segmentos (`ns.a.b`) porque duas partes acusariam frases
 * legítimas. Namespaces deliberadamente rasos, hoje apenas `help`, entram numa
 * allowlist explícita porque publicam chaves reais como `help.drawerTitle`.
 *
 * @param {string} visibleText texto visível da tela
 * @returns {string[]} chaves distintas encontradas, na ordem de aparição
 */
export function detectRawI18nKeys(visibleText) {
  const found = String(visibleText ?? "").match(RAW_KEY_PATTERN) ?? [];
  return [...new Set(found)];
}

/**
 * Dinheiro comparável entre idiomas. "R$ 48,90" (pt-BR) e "R$48.90" (en-US) são
 * o MESMO valor com separadores diferentes: comparar a string reprovaria a
 * jornada em inglês por um ponto no lugar da vírgula. Só os dígitos entram na
 * comparação, então a afirmação continua sendo sobre o VALOR.
 *
 * @param {string} text trecho visível contendo um ou mais valores
 * @returns {string} apenas os dígitos, na ordem em que aparecem
 */
export function moneyDigits(text) {
  return String(text ?? "").replace(/\D+/g, "");
}

/**
 * O mesmo valor em CENTAVOS, para comparar com o número que o dublê guardou.
 *
 * Não é `moneyDigits` com outro nome: "R$ 0,00" tem dígitos "000" e "R$ 48,90"
 * tem "4890" — a string de dígitos só coincide com os centavos quando o valor
 * passa de dez reais. A conversão numérica resolve o zero à esquerda e
 * atravessa os dois separadores (48,90 e 48.90 dão 4890).
 *
 * Vale para um ÚNICO valor: num trecho com dois preços os dígitos se emendam, e
 * aí a comparação certa é por elemento, não por texto.
 *
 * @param {string} text trecho visível com exatamente um valor monetário
 * @returns {number} centavos
 */
export function moneyCents(text) {
  const digits = moneyDigits(text);
  return digits === "" ? Number.NaN : Number(digits);
}
