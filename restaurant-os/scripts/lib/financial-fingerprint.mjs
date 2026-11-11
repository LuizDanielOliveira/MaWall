/**
 * IMPRESSAO DIGITAL FINANCEIRA DE UM BANCO — o que o restore drill precisava
 * comparar e nao comparava.
 *
 * O DEFEITO QUE ESTE ARQUIVO FECHA. Ate 07/08/2026 o `restore drill`
 * (`scripts/postgres-backup.mjs`) declarava "restore consistente" comparando
 * CINCO numeros: quantidade de tabelas, de migrations, de tenants, de usuarios
 * e de eventos. Nenhum deles e dinheiro. Um dump restaurado com `totalCents`
 * truncado, `paidCents` zerado, ou com as linhas do caixa trocadas entre duas
 * filiais passava no drill com louvor, porque a CONTAGEM de linhas continuava
 * identica. O drill respondia "as linhas voltaram" e a pergunta que importa e
 * "o dinheiro voltou".
 *
 * O QUE ELE AFIRMA AGORA. Para cada tabela que carrega centavos:
 *
 *   1. `rows`   — quantas linhas (a pergunta antiga, mantida);
 *   2. `sum_*`  — a SOMA de cada coluna de centavos, como TEXTO;
 *   3. `digest` — md5 sobre a concatenacao ordenada de (escopo, identidade,
 *                 centavos) linha a linha.
 *
 * O digest e o que separa esta validacao de um total de balanco. Somas iguais
 * NAO provam linhas iguais: trocar `totalCents` entre duas contas do mesmo
 * tenant preserva a soma e destroi as duas contas. O digest so bate quando
 * cada linha, individualmente, voltou com o mesmo valor no mesmo id.
 *
 * POR QUE TEXTO E NAO NUMERO. Somas em centavos passam de 2^53 antes do que
 * parece quando o dump e de um tenant grande, e `JSON.parse` de um numero
 * grande perde precisao em silencio — a comparacao ficaria "igual" por
 * arredondamento. Tudo sai do PostgreSQL como `::text` e e comparado como
 * string. Tolerancia ZERO significa igualdade de caracteres.
 *
 * ORDEM DE MEDIDA. `Bill.rows` antes de `Bill.sum_totalCents` antes de
 * `Bill.digest`, e as tabelas na ordem de `FINANCIAL_TABLES`. A ordem e
 * estavel de proposito: o relatorio numera as metricas e o numero da linha
 * precisa significar a mesma coisa em duas execucoes diferentes.
 */

const MISSING_VALUE = "~ausente~";
const NULL_TOKEN = "~null~";

/**
 * O CONTRATO DO DINHEIRO. Cada entrada e uma tabela com pelo menos uma coluna
 * de centavos no `schema.prisma`. `financialCoverageGaps()` compara esta lista
 * com o schema e reprova quando uma coluna `*Cents` nasce fora dela — e por
 * isso que nao existe lista de excecao aqui: uma coluna de dinheiro que nao
 * entra no restore drill nao tem onde se esconder.
 *
 * `scope` e `identity` entram no digest para que a mesma linha em outro tenant
 * nunca produza o mesmo texto. `group` e a coluna que quebra o total em
 * contagem+soma por estado (status/metodo/tipo), porque "o total bate mas todo
 * PAID virou OPEN" e um restore quebrado com soma intacta.
 */
export const FINANCIAL_TABLES = Object.freeze(
  [
    {
      table: "Bill",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "subtotalCents",
        "serviceFeeCents",
        "discountCents",
        "totalCents",
        "paidCents",
      ],
      group: "status",
    },
    {
      // Evidencia do valor declarado pelo garcom, ainda sem entrada no caixa.
      // O restore deve preservar tambem a pendencia e o resultado da revisao;
      // restaurar apenas o pagamento perderia a origem da conferencia.
      table: "BillReceiptDeclaration",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["amountCents"],
      group: "status",
    },
    {
      table: "BillItem",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["unitPriceCents", "totalCents"],
      group: null,
    },
    {
      table: "BillSplit",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["totalCents"],
      group: "mode",
    },
    {
      table: "BillSplitItem",
      scope: [],
      identity: ["id"],
      money: ["totalCents"],
      group: null,
    },
    {
      table: "PaymentCharge",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      // `feeCents`/`netCents` entram no drill como qualquer outra coluna de
      // dinheiro: um restore que devolva a cobranca sem a taxa retida devolve
      // uma conciliacao que nao fecha. Sao NULAVEIS, e o somatorio trata nulo
      // como ausencia — o que e correto aqui, porque nulo significa "o provedor
      // nao informou", nao "zero".
      money: ["amountCents", "feeCents", "netCents"],
      group: "status",
    },
    {
      table: "RefundIntent",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["amountCents", "providerRefundedCents"],
      group: "status",
    },
    {
      // Relatorio de liberacoes do Mercado Pago (D1, 26/09): o arquivo importado
      // guarda os saldos de abertura e fechamento do periodo.
      table: "PaymentSettlementImport",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["openingBalanceCents", "closingBalanceCents"],
      group: "reportKind",
    },
    {
      // Cada linha normalizada da liberacao, agrupada pelo veredito do casador.
      table: "PaymentSettlementEntry",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "grossCents",
        "netCreditCents",
        "netDebitCents",
        "feeCents",
        "taxesCents",
        "balanceCents",
      ],
      group: "matchStatus",
    },
    {
      table: "ExternalPaymentRecord",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["amountCents", "tenderedCents", "changeCents"],
      group: "method",
    },
    {
      table: "PaymentReversal",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["amountCents"],
      group: "kind",
    },
    {
      table: "CashRegister",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "openingAmountCents",
        "closingAmountCents",
        "expectedCashCents",
        "differenceCents",
      ],
      group: "status",
    },
    {
      table: "CashMovement",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["amountCents"],
      group: "type",
    },
    {
      table: "CashWalletEntry",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["amountCents"],
      group: "status",
    },
    {
      table: "CashMethodReconciliation",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["systemAmountCents", "confirmedAmountCents", "differenceCents"],
      group: "method",
    },
    {
      table: "Order",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      // `cashTenderedCents` (07/11/2026): a nota com que o cliente do pedido
      // feito no painel paga em dinheiro; o troco da comanda sai dela.
      // Ajustes do pedido (10/11/2026): o desconto pedido na criacao e o
      // acrescimo (a conta e o dinheiro vivo; aqui o que foi pedido).
      money: [
        "subtotalCents",
        "totalCents",
        "cashTenderedCents",
        "discountCents",
        "surchargeCents",
      ],
      group: "status",
    },
    {
      table: "OrderItem",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["unitPriceCents", "unitCostSnapshotCents"],
      group: "status",
    },
    {
      table: "OrderItemModifier",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["priceCents"],
      group: null,
    },
    {
      table: "PublicOrderTicket",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "cashTenderedCents",
        "cashChangeCents",
        "deliveryFeeCents",
        "subtotalCents",
        "discountCents",
        "totalCents",
      ],
      group: "status",
    },
    {
      table: "Coupon",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      // `percentOff` (09/10/2026): o desconto percentual e dinheiro do mesmo
      // jeito que `amountOffCents`; declarado em MONEY_EQUIVALENT_COLUMNS.
      money: ["amountOffCents", "minSubtotalCents", "percentOff"],
      group: "type",
    },
    {
      table: "Courier",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["payFixedCents", "payPerKmCents", "payZoneCents"],
      moneyArrays: ["payZoneCents"],
      group: "payModel",
    },
    {
      table: "DeliveryOrder",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "totalCents",
        "deliveryFeeCents",
        "amountReceivedCents",
        "changeCents",
        // O que o MOTOBOY declarou ter recebido na porta (portal, "Entreguei"),
        // separado do que a loja acertou (`amountReceivedCents`) — Entregas V2,
        // 26/09/2026. E o numero que o Recolher confronta com o contado.
        "courierDeclaredTenderedCents",
        // A taxa COTADA (ajustes do pedido, 10/11/2026): base do repasse
        // "% da taxa" do entregador quando a taxa foi trocada no painel.
        "quotedFeeCents",
      ],
      group: "status",
    },
    /*
     * A CORRIDA (Entregas V2, 26/09/2026): o fundo de troco que saiu com o
     * motoboy e a especie que o balcao contou no Recolher. Sem ela no drill,
     * um restore que perdesse o contado de uma corrida passaria "consistente"
     * — e e esse numero que fecha o caixa do motoboy.
     */
    {
      table: "DeliveryRun",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["changeFundCents", "collectedCashCents"],
      group: null,
    },
    /*
     * O RECIBO DA CORRIDA, REVISAO A REVISAO (Entregas V3 6.1), logo abaixo da
     * corrida cujo dinheiro ele historia — a mesma vizinhanca do livro do
     * repasse com o vinculo. A corrida guarda o contado de AGORA; esta tabela
     * guarda cada contagem, cada acerto e cada fechamento, na ordem. Um restore
     * que devolvesse a corrida sem as revisoes devolveria um contado que bate e
     * uma historia que sumiu.
     *
     * As oito colunas de centavos entram inteiras: esperado, contado e
     * diferenca (a custodia), e as categorias da composicao. `group: "kind"`
     * quebra o total por fato (recolhimento, acerto, fechamento): "o total bate
     * mas todo COLLECT virou SETTLEMENT" e um restore quebrado com soma intacta.
     */
    {
      table: "DeliveryRunReceiptRevision",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "expectedCashCents",
        "countedCashCents",
        "differenceCents",
        "cashSalesCents",
        "changeFundCents",
        "prepaidCents",
        "electronicCents",
        "notReceivedCents",
      ],
      group: "kind",
    },
    /*
     * A DECLARACAO DA PORTA, REVISAO A REVISAO (Entregas V3 4.1), logo abaixo
     * do recibo que a consome. Nao e dinheiro recebido — e o que o motoboy
     * DISSE que recebeu, e e isso que o Recolher confronta e acerta. Um
     * restore que devolvesse a corrida e o recibo sem as declaracoes perderia
     * a unica prova de "recebi so R$ 30" ou "nao recebi", e o acerto
     * pendente ficaria sem a origem.
     *
     * As seis colunas de centavos entram inteiras: recebido, especie, nota,
     * troco, o saldo que o motoboy viu e o que o servidor leu sob a trava.
     * `group: "outcome"` quebra o total pelo que aconteceu na porta: "o total
     * bate mas todo NOT_RECEIVED virou RECEIVED" e um restore quebrado.
     */
    {
      table: "DeliveryDoorDeclaration",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "receivedCents",
        "cashAmountCents",
        "cashTenderedCents",
        "changeCents",
        "basisDueCents",
        "dueAtAcceptCents",
      ],
      group: "outcome",
    },
    {
      table: "ChannelOrderLink",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "grossCents",
        "deliveryFeeCents",
        "commissionCents",
        "netCents",
        "paymentFeeCents",
        // 09/10/2026: as taxas (bps) APLICADAS no pedido — o fato que explica
        // `commissionCents`/`paymentFeeCents`; declaradas em
        // MONEY_EQUIVALENT_COLUMNS.
        "commissionBpsApplied",
        "paymentFeeBpsApplied",
      ],
      group: null,
    },
    /*
     * O LIVRO do repasse, logo abaixo do VINCULO cujo dinheiro ele historia.
     * A vizinhanca aqui e proposital: `ChannelOrderLink` guarda o numero de
     * AGORA e este guarda o antes-e-depois de cada vez que o parceiro mudou de
     * opiniao. Restaurar um sem o outro devolve um total que bate e uma
     * historia que sumiu — e a historia e justamente o que se pergunta quando
     * o repasse nao fecha.
     *
     * `group: "source"` e a coluna que quebra o total por estado, como manda o
     * cabecalho deste arquivo: "o total bate mas todo PAID virou OPEN" e um
     * restore quebrado com soma intacta. Aqui o equivalente e o total bater com
     * toda linha do parceiro reetiquetada como estimativa nossa — mesma soma,
     * procedencia destruida.
     *
     * As nove colunas entram inteiras, `previous*` inclusive: sao dinheiro
     * declarado, nao rascunho. Sem elas o drill mediria so metade de cada
     * linha, que e o mesmo que nao medir.
     */
    {
      table: "ChannelFinanceLedgerEntry",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "previousCommissionCents",
        "previousPaymentFeeCents",
        "previousDeliveryFeeCents",
        "previousNetCents",
        "commissionCents",
        "paymentFeeCents",
        "deliveryFeeCents",
        "netCents",
        "netDeltaCents",
      ],
      group: "source",
    },
    {
      table: "ChannelDriverRequest",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["feeCents"],
      group: null,
    },
    {
      table: "FiscalDocumentMirror",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["totalCents"],
      group: "status",
    },
    {
      table: "FiscalDocument",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["totalCents"],
      group: "status",
    },
    // Maquininha nao integrada (Point Mini, 15-16/10/2026): o comprovante lido
    // do Mercado Pago e a caixa de entrada que casa o pagamento com a conta.
    {
      table: "CardMachineReceipt",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["amountCents", "feeCents", "netCents"],
      group: "cardType",
    },
    {
      table: "CardMachineInboxItem",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["amountCents"],
      group: "status",
    },
    {
      table: "Product",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["priceCents", "costCents"],
      group: "type",
    },
    {
      table: "ProductChannelPrice",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["priceCents"],
      group: null,
    },
    {
      table: "Modifier",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      // `priceMultiplierBps` (09/10/2026): multiplica o preco do item.
      money: ["priceCents", "priceMultiplierBps"],
      group: null,
    },
    {
      table: "MenuVersionProduct",
      scope: [],
      identity: ["id"],
      money: ["priceCents"],
      group: null,
    },
    {
      table: "Ingredient",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["averageCostCents"],
      group: null,
    },
    {
      table: "StockMovement",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["unitCostCents", "totalCostCents"],
      group: "type",
    },
    {
      table: "PurchaseOrder",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["totalCents"],
      group: "status",
    },
    {
      table: "PurchaseOrderItem",
      scope: [],
      identity: ["id"],
      money: ["unitCostCents", "totalCents"],
      group: null,
    },
    {
      table: "WasteRecord",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["costCents"],
      group: "reason",
    },
    {
      table: "BranchSettings",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: [
        "publicOrderMinTotalCents",
        "publicOrderMaxTotalCents",
        "publicOrderMaxChangeCents",
        "publicOrderChangeHourlyCapCents",
        "publicOrderHourlyValueCapCents",
        "publicOrderPrepayAboveCents",
        "publicOrderCardMinInstallmentCents",
        // Loja App v5 (29/09/2026): a nota publica da loja, MATERIALIZADA
        // (soma das estrelas e quantidade) porque a avaliacao morre com o
        // ticket. Nao e centavo e vende como se fosse: um restore que devolva
        // "4,8 (312)" como "5,0 (2)" muda o que o cliente ve na vitrine.
        // Declaradas em MONEY_EQUIVALENT_COLUMNS, abaixo.
        "publicRatingSum",
        "publicRatingCount",
      ],
      group: null,
    },
    {
      // Loja App v5 (29/09/2026): o saldo de pontos do clube, na conta do
      // cliente. Ponto e EQUIVALENTE A DINHEIRO — o resgate emite um cupom
      // com valor — e por isso entra no drill como `totalCents`: um restore
      // que zere ou troque saldos entre duas contas do mesmo tenant reprova
      // pelo digest. Escopo so por tenant: a conta e da rede, sem filial.
      table: "StoreCustomerAccount",
      scope: ["tenantId"],
      identity: ["id"],
      money: ["pointsBalance"],
      group: null,
    },
    {
      // O razao dos pontos, lancamento a lancamento, agrupado pelo tipo
      // (ganho, resgate, expiracao, estorno, ajuste). `branchId` e nulavel e
      // o digest trata nulo como token proprio, nao como zero.
      table: "LoyaltyLedgerEntry",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["deltaPoints"],
      group: "kind",
    },
    {
      // 09/10/2026: as REGRAS do clube em pontos (quanto vale R$ 1, o bonus
      // da avaliacao, o teto diario). Um restore que as troque muda o saldo de
      // todo cliente daqui para frente sem tocar em centavo nenhum.
      table: "LoyaltyProgram",
      scope: ["tenantId"],
      identity: ["id"],
      money: ["pointsPerReal", "ratingBonusPoints", "maxPointsPerDay"],
      group: null,
    },
    {
      // 09/10/2026: o PRECO em pontos de cada recompensa.
      table: "LoyaltyReward",
      scope: ["tenantId"],
      identity: ["id"],
      money: ["costPoints"],
      group: null,
    },
    {
      table: "PlanVersion",
      scope: [],
      identity: ["id"],
      money: ["monthlyPriceCents"],
      group: null,
    },
    {
      table: "TenantSubscription",
      scope: ["tenantId"],
      identity: ["id"],
      money: ["creditCents"],
      group: "status",
    },
    {
      table: "BillingInvoice",
      scope: ["tenantId"],
      identity: ["id"],
      money: ["amountCents"],
      group: "status",
    },
    {
      table: "BillingPayment",
      scope: ["tenantId"],
      identity: ["id"],
      money: ["amountCents"],
      group: "status",
    },
    {
      table: "AiPromptLog",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["costCents"],
      group: null,
    },
    {
      table: "BillStateView",
      scope: ["tenantId", "branchId"],
      identity: ["billId"],
      money: ["totalCents", "paidCents"],
      group: null,
    },
    {
      table: "CashRegisterStateView",
      scope: ["tenantId", "branchId"],
      identity: ["cashRegisterId"],
      money: [
        "openingAmountCents",
        "expectedCashCents",
        "countedCashCents",
        "differenceCents",
      ],
      group: null,
    },
    {
      table: "OrderItemStateView",
      scope: ["tenantId", "branchId"],
      identity: ["orderItemId"],
      money: ["unitPriceCents"],
      group: null,
    },
    /*
     * O COMPROVANTE DA APROVACAO DO GERENTE (ajustes do pedido, 10/11/2026):
     * o teto aprovado (desconto) ou o valor exato (taxa; no servico, o
     * percentual). Um restore que perdesse o teto faria um comprovante valer
     * outro valor. No fim da lista: a ordem numera as metricas.
     */
    {
      table: "ApprovalGrant",
      scope: ["tenantId", "branchId"],
      identity: ["id"],
      money: ["maxAmountCents"],
      group: "action",
    },
  ].map((entry) => Object.freeze({ ...entry })),
);

function quoteIdentifier(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
    throw new Error(`Identificador recusado pelo gerador de SQL: ${name}`);
  }
  return `"${name}"`;
}

function textExpression(column) {
  return `coalesce(${quoteIdentifier(column)}::text, '${NULL_TOKEN}')`;
}

/**
 * Existencia antes de soma — por COLUNA, nao por tabela.
 *
 * A versao original perguntava `to_regclass` de cada tabela e montava as somas
 * a partir da lista de colunas do schema de HOJE. Isso resolvia a tabela nova e
 * NAO resolvia a coluna nova: num banco onde `BranchSettings` existe mas
 * `publicOrderMinTotalCents` ainda nao (ela so chega em 20260728023003), ou
 * onde `OrderItem` existe sem `unitCostSnapshotCents` (20260807220000), a query
 * de impressao digital morria com `column ... does not exist`. E como
 * `createBackup` le a impressao digital, o efeito era pior do que um erro de
 * comparacao: `pnpm db:backup` inteiro caia em qualquer clone com o banco local
 * atras do HEAD, deixando o `.dump` orfao, sem manifesto. Ferramenta de backup
 * que se recusa a rodar porque o schema esta fora de dia falha exatamente no
 * banco que mais precisa de dump.
 *
 * Agora a sonda devolve o CONJUNTO de colunas existentes por tabela, e as somas
 * saem so sobre a intersecao com o contrato. Coluna do contrato ausente no alvo
 * nao explode: ela vira `~ausente~`, que e o token que `flattenFingerprints` ja
 * sabe reportar como divergencia numerada.
 */
export function buildPresenceSql(tables = FINANCIAL_TABLES) {
  const names = tables.map((entry) => {
    // Valida o identificador ANTES de embutir: `quoteIdentifier` so aceita
    // `[A-Za-z_][A-Za-z0-9_]*`, entao o literal abaixo nao carrega aspas.
    quoteIdentifier(entry.table);
    return `'${entry.table}'`;
  });
  return (
    `SELECT coalesce(json_object_agg(presente.table_name, presente.columns), '{}'::json)::text\n` +
    `FROM (\n` +
    `  SELECT table_name, json_agg(column_name ORDER BY column_name) AS columns\n` +
    `    FROM information_schema.columns\n` +
    `   WHERE table_schema = 'public'\n` +
    `     AND table_name IN (${names.join(", ")})\n` +
    `   GROUP BY table_name\n` +
    `) presente;`
  );
}

/**
 * Recorta o contrato para o que o banco alvo REALMENTE tem. Uma tabela sem as
 * colunas de identidade nao entra: sem elas nao ha ordem estavel para o
 * `string_agg` e o digest deixaria de significar a mesma coisa entre execucoes.
 */
export function narrowToPresentColumns(
  presentColumns,
  tables = FINANCIAL_TABLES,
) {
  const selected = [];
  for (const entry of tables) {
    const columns = presentColumns?.[entry.table];
    if (!Array.isArray(columns) || columns.length === 0) continue;
    const available = new Set(columns);
    if (!entry.identity.every((column) => available.has(column))) continue;
    const money = entry.money.filter((column) => available.has(column));
    if (money.length === 0) continue;
    selected.push({
      ...entry,
      scope: entry.scope.filter((column) => available.has(column)),
      money,
      moneyArrays: (entry.moneyArrays ?? []).filter((column) =>
        available.has(column),
      ),
      group: entry.group && available.has(entry.group) ? entry.group : null,
    });
  }
  return selected;
}

function aggregateExpression(entry) {
  const digestColumns = [...entry.scope, ...entry.identity, ...entry.money].map(
    (column) => textExpression(column),
  );
  const orderBy = entry.identity.map(quoteIdentifier).join(", ");
  const { joins, sums } = arrayMoneyJoins(entry);
  const parts = [`'rows', count(*)::text`];
  for (const column of entry.money) {
    const sumExpression = sums.get(column) ?? quoteIdentifier(column);
    parts.push(`'sum_${column}', coalesce(sum(${sumExpression}), 0)::text`);
  }
  parts.push(
    `'digest', md5(coalesce(string_agg(concat_ws('|', ${digestColumns.join(", ")}), chr(10) ORDER BY ${orderBy}), ''))`,
  );
  return `(SELECT json_build_object(${parts.join(", ")}) FROM ${quoteIdentifier(entry.table)}${joins})`;
}

function groupExpression(entry) {
  const { joins, sums } = arrayMoneyJoins(entry);
  const parts = [`'rows', count(*)::text`];
  for (const column of entry.money) {
    const sumExpression = sums.get(column) ?? quoteIdentifier(column);
    parts.push(`'sum_${column}', coalesce(sum(${sumExpression}), 0)::text`);
  }
  return (
    `(SELECT coalesce(json_object_agg(bucket.key, bucket.value), '{}'::json) FROM (` +
    `SELECT ${textExpression(entry.group)} AS key, json_build_object(${parts.join(", ")}) AS value ` +
    `FROM ${quoteIdentifier(entry.table)}${joins} GROUP BY ${textExpression(entry.group)}` +
    `) bucket)`
  );
}

function arrayMoneyJoins(entry) {
  const sums = new Map();
  const joins = (entry.moneyArrays ?? [])
    .map((column, index) => {
      const alias = `money_array_${index}`;
      sums.set(column, `${alias}.amount`);
      return (
        ` LEFT JOIN LATERAL (` +
        `SELECT coalesce(sum(element), 0) AS amount ` +
        `FROM unnest(${quoteIdentifier(column)}) element` +
        `) ${alias} ON TRUE`
      );
    })
    .join("");
  return { joins, sums };
}

/**
 * `presentColumns` vem do resultado de `buildPresenceSql`: `{ tabela: [coluna,
 * ...] }`. Gerar SQL somente sobre o que existe e o que permite comparar um
 * dump ANTIGO com o banco de hoje sem a query morrer nem na tabela nova nem na
 * COLUNA nova.
 */
export function buildFingerprintSql(
  presentColumns = Object.fromEntries(
    FINANCIAL_TABLES.map((entry) => [
      entry.table,
      [...entry.scope, ...entry.identity, ...entry.money, entry.group].filter(
        Boolean,
      ),
    ]),
  ),
  tables = FINANCIAL_TABLES,
) {
  const selected = narrowToPresentColumns(presentColumns, tables);
  if (selected.length === 0) {
    throw new Error(
      "Nenhuma tabela financeira presente: o banco alvo nao parece ser do Restaurant OS.",
    );
  }
  const aggregates = selected.map(
    (entry) => `'${entry.table}', ${aggregateExpression(entry)}`,
  );
  const groups = selected
    .filter((entry) => entry.group)
    .map((entry) => `'${entry.table}', ${groupExpression(entry)}`);
  return (
    `SELECT json_build_object(\n` +
    `  'version', 1,\n` +
    `  'tables', json_build_object(\n    ${aggregates.join(",\n    ")}\n  ),\n` +
    `  'groups', json_build_object(\n    ${groups.join(",\n    ")}\n  )\n` +
    `)::text;`
  );
}

function sortedKeys(record) {
  return Object.keys(record ?? {}).sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

/**
 * Achata as duas impressoes digitais numa unica lista ORDENADA de metricas.
 *
 * A ordem e o contrato do relatorio: presenca de tabela, depois cada tabela na
 * ordem de `FINANCIAL_TABLES` (contagem, somas na ordem declarada, digest),
 * depois os recortes por estado com as chaves em ordem alfabetica. Metricas que
 * so existem de um lado entram na posicao da tabela a que pertencem, para que
 * "linha 118" continue apontando para perto do mesmo lugar quando o schema
 * cresce.
 */
export function flattenFingerprints(
  source,
  restored,
  tables = FINANCIAL_TABLES,
) {
  const rows = [];
  const push = (path, left, right) => {
    rows.push({
      line: rows.length + 1,
      path,
      source:
        left === undefined || left === null ? MISSING_VALUE : String(left),
      restored:
        right === undefined || right === null ? MISSING_VALUE : String(right),
    });
  };

  for (const entry of tables) {
    const inSource = source?.presence?.[entry.table];
    const inRestored = restored?.presence?.[entry.table];
    if (inSource !== undefined || inRestored !== undefined) {
      push(
        `presenca.${entry.table}`,
        inSource === undefined ? undefined : String(Boolean(inSource)),
        inRestored === undefined ? undefined : String(Boolean(inRestored)),
      );
    }

    const sourceTable = source?.tables?.[entry.table];
    const restoredTable = restored?.tables?.[entry.table];
    if (!sourceTable && !restoredTable) continue;

    const metricKeys = [
      "rows",
      ...entry.money.map((column) => `sum_${column}`),
      "digest",
    ];
    const extraKeys = [
      ...new Set([...sortedKeys(sourceTable), ...sortedKeys(restoredTable)]),
    ].filter((key) => !metricKeys.includes(key));
    for (const key of [...metricKeys, ...extraKeys]) {
      push(`${entry.table}.${key}`, sourceTable?.[key], restoredTable?.[key]);
    }

    const sourceGroups = source?.groups?.[entry.table];
    const restoredGroups = restored?.groups?.[entry.table];
    if (!sourceGroups && !restoredGroups) continue;
    const bucketKeys = [
      ...new Set([...sortedKeys(sourceGroups), ...sortedKeys(restoredGroups)]),
    ].sort();
    for (const bucket of bucketKeys) {
      const sourceBucket = sourceGroups?.[bucket];
      const restoredBucket = restoredGroups?.[bucket];
      const keys = [
        ...new Set([
          "rows",
          ...entry.money.map((column) => `sum_${column}`),
          ...sortedKeys(sourceBucket),
          ...sortedKeys(restoredBucket),
        ]),
      ];
      for (const key of keys) {
        push(
          `${entry.table}[${entry.group}=${bucket}].${key}`,
          sourceBucket?.[key],
          restoredBucket?.[key],
        );
      }
    }
  }

  return rows;
}

function centsDelta(sourceValue, restoredValue) {
  if (!/^-?\d+$/u.test(sourceValue) || !/^-?\d+$/u.test(restoredValue)) {
    return null;
  }
  return (BigInt(restoredValue) - BigInt(sourceValue)).toString();
}

/**
 * TOLERANCIA ZERO. Nao existe epsilon, nao existe arredondamento e nao existe
 * "diferenca aceitavel de um centavo": dois valores sao iguais quando sao a
 * MESMA string. Qualquer outra regra transformaria o drill num juiz que aceita
 * perder dinheiro pequeno, e dinheiro pequeno em escala e o unico tipo de
 * fraude que ninguem ve.
 */
export function compareFinancialFingerprints(source, restored, options = {}) {
  const tables = options.tables ?? FINANCIAL_TABLES;
  const rows = flattenFingerprints(source, restored, tables);
  const divergences = [];
  for (const row of rows) {
    if (row.source === row.restored) continue;
    divergences.push({
      line: row.line,
      path: row.path,
      source: row.source,
      restored: row.restored,
      delta: centsDelta(row.source, row.restored),
    });
  }
  return {
    tolerance: "zero",
    comparedMetrics: rows.length,
    divergentMetrics: divergences.length,
    ok: divergences.length === 0,
    firstDivergence: divergences[0] ?? null,
    divergences,
    rows,
  };
}

/**
 * A REFERENCIA DO DUMP — decide se a impressao digital lida em volta do
 * `pg_dump` pode ser apresentada como a do ARQUIVO.
 *
 * O PROBLEMA. `pg_dump --serializable-deferrable` produz um arquivo consistente
 * num instante T. Ler a origem depois disso mede T+Delta, e qualquer escrita na
 * janela (um pedido, um pagamento, um movimento de caixa) muda `rows`, `sum_*`
 * e `digest`. Com tolerancia zero, comparar o restaurado contra essa leitura
 * produz "RESTORE REPROVADO. O backup nao reproduz o dinheiro da origem" para um
 * backup integro. Numa maquina de dev parada isso nunca aparece; num banco com
 * trafego o drill reprovaria sempre, e a reacao previsivel a um gate que grita
 * lobo e desliga-lo.
 *
 * A RESPOSTA. Duas leituras, uma antes e uma depois do dump. Iguais significa
 * que o dinheiro nao mudou durante toda a janela em que o dump escolheu o seu
 * instante — entao a leitura descreve o arquivo. Diferentes significa que a
 * origem recebeu escrita e nenhuma das duas descreve o arquivo: ai a resposta
 * honesta e "nao sei", nunca um numero.
 *
 *   estavel      — a referencia vale para este dump.
 *   instavel     — houve escrita na janela. O dump continua valido; a AFIRMACAO
 *                  sobre o dinheiro dele e que nao existe.
 *   indisponivel — a leitura falhou (banco fora do ar, por exemplo).
 */
export function buildFinancialReference(before, after) {
  if (!before?.fingerprint || !after?.fingerprint) {
    return {
      fingerprint: null,
      status: "indisponivel",
      detail: `Nao foi possivel ler a impressao digital: ${before?.error ?? after?.error ?? "motivo nao informado"}`,
    };
  }
  const stability = compareFinancialFingerprints(
    before.fingerprint,
    after.fingerprint,
  );
  if (stability.ok) {
    return {
      fingerprint: before.fingerprint,
      status: "estavel",
      detail: `${stability.comparedMetrics} metricas identicas antes e depois do dump.`,
    };
  }
  const first = stability.firstDivergence;
  return {
    fingerprint: null,
    status: "instavel",
    detail:
      `A origem recebeu escrita durante o dump: ${stability.divergentMetrics} de ` +
      `${stability.comparedMetrics} metricas mudaram (primeira: ${first.path}, ` +
      `${first.source} -> ${first.restored}). Refaca o backup com a origem quiesciente ` +
      "para que o manifesto possa afirmar o dinheiro do arquivo.",
  };
}

/**
 * O relatorio existe para responder UMA pergunta em voz alta: qual foi a
 * PRIMEIRA linha em que origem e restaurado deixaram de contar a mesma
 * historia. Tudo depois disso e contexto.
 */
export function formatFinancialReport(verdict, context = {}) {
  const lines = [];
  lines.push("RELATORIO FINANCEIRO DO RESTORE");
  lines.push(`origem       : ${context.sourceLabel ?? "(nao informado)"}`);
  lines.push(`restaurado   : ${context.restoredLabel ?? "(nao informado)"}`);
  lines.push(`metricas     : ${verdict.comparedMetrics}`);
  lines.push(`divergencias : ${verdict.divergentMetrics}`);
  lines.push("tolerancia   : ZERO (igualdade exata de centavos, como texto)");
  lines.push("");

  if (verdict.ok) {
    lines.push(
      "VEREDITO: dinheiro identico. Nenhuma metrica financeira divergiu.",
    );
    return lines.join("\n");
  }

  const first = verdict.firstDivergence;
  lines.push(`PRIMEIRA DIVERGENCIA: linha ${first.line} - ${first.path}`);
  lines.push(`  origem     : ${first.source}`);
  lines.push(`  restaurado : ${first.restored}`);
  if (first.delta !== null) {
    lines.push(`  delta      : ${first.delta} centavos`);
  }
  lines.push("");
  lines.push("linha | metrica | origem | restaurado | delta");
  const limit = context.maxDivergences ?? 50;
  for (const divergence of verdict.divergences.slice(0, limit)) {
    lines.push(
      `${String(divergence.line).padStart(5)} | ${divergence.path} | ${divergence.source} | ${divergence.restored} | ${divergence.delta ?? "-"}`,
    );
  }
  if (verdict.divergences.length > limit) {
    lines.push(
      `... e mais ${verdict.divergences.length - limit} divergencias omitidas.`,
    );
  }
  lines.push("");
  lines.push(
    "VEREDITO: RESTORE REPROVADO. O backup nao reproduz o dinheiro da origem.",
  );
  return lines.join("\n");
}

/**
 * COLUNAS EQUIVALENTES A DINHEIRO QUE NAO TERMINAM EM `Cents` — 29/09/2026.
 *
 * A catraca abaixo enxerga o sufixo, e so ele. O clube de pontos da Loja App
 * v5 guarda PONTOS (o resgate vira cupom com valor) e a nota publica da loja
 * e um agregado MATERIALIZADO (a avaliacao morre com o ticket): nenhum dos
 * quatro e centavo, e um restore que os devolva zerados ou trocados entre
 * contas e um restore quebrado do mesmo jeito. Por isso eles entraram A MAO
 * aqui, com o motivo escrito no cabecalho das migrations que os criaram
 * (`20260929100000_loja_app_v5_vitrine`, `20260929140000_clube_de_pontos`).
 *
 * A lista e por MODELO e por COLUNA, e a catraca so a honra quando a coluna
 * EXISTE no schema: uma entrada aqui para uma coluna que sumiu vira `stale`,
 * exatamente como uma `*Cents` renomeada. Declarar nao e esconder.
 */
export const MONEY_EQUIVALENT_COLUMNS = Object.freeze({
  BranchSettings: Object.freeze(["publicRatingSum", "publicRatingCount"]),
  StoreCustomerAccount: Object.freeze(["pointsBalance"]),
  LoyaltyLedgerEntry: Object.freeze(["deltaPoints"]),
  // 09/10/2026, junto com o catalogo v2 do backup de producao
  // (`services/db-backup/src/financial-fingerprint.mjs`,
  // FINANCIAL_EQUIVALENT_COLUMNS): pontos (regras e preco) e taxas em bps.
  // As duas listas sao a MESMA; `financial-catalog-equivalents.test.mjs`
  // reprova se divergirem.
  LoyaltyProgram: Object.freeze([
    "pointsPerReal",
    "ratingBonusPoints",
    "maxPointsPerDay",
  ]),
  LoyaltyReward: Object.freeze(["costPoints"]),
  ChannelOrderLink: Object.freeze([
    "commissionBpsApplied",
    "paymentFeeBpsApplied",
  ]),
  Modifier: Object.freeze(["priceMultiplierBps"]),
  Coupon: Object.freeze(["percentOff"]),
});

/**
 * A CATRACA. Le `schema.prisma` e devolve toda coluna cujo nome termina em
 * `Cents` — mais as equivalentes a dinheiro declaradas em
 * `MONEY_EQUIVALENT_COLUMNS`, quando existem no modelo. Uma coluna de dinheiro
 * nova que nao entra em `FINANCIAL_TABLES` aparece aqui como lacuna — e o gate
 * reprova. Sem isto, o contrato acima envelheceria exatamente como o snapshot
 * de cinco contagens envelheceu.
 */
export function moneyColumnsFromPrismaSchema(
  schemaText,
  equivalents = MONEY_EQUIVALENT_COLUMNS,
) {
  const models = {};
  const blocks = schemaText.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gmu);
  for (const block of blocks) {
    const [, model, body] = block;
    const declaredEquivalents = new Set(equivalents[model] ?? []);
    const columns = [];
    for (const line of body.split(/\r?\n/u)) {
      const field = line.trim().match(/^(\w+)\s+(\w+)/u);
      if (!field) continue;
      if (!/Cents$/u.test(field[1]) && !declaredEquivalents.has(field[1])) {
        continue;
      }
      columns.push(field[1]);
    }
    if (columns.length > 0) models[model] = columns;
  }
  return models;
}

/** A coluna e dinheiro para o contrato: sufixo `Cents` ou equivalente declarada. */
export function isMoneyColumn(
  table,
  column,
  equivalents = MONEY_EQUIVALENT_COLUMNS,
) {
  return /Cents$/u.test(column) || (equivalents[table] ?? []).includes(column);
}

export function financialCoverageGaps(schemaText, tables = FINANCIAL_TABLES) {
  const schemaMoney = moneyColumnsFromPrismaSchema(schemaText);
  const covered = new Map(tables.map((entry) => [entry.table, entry]));
  const missingTables = [];
  const missingColumns = [];
  const staleTables = [];
  const staleColumns = [];

  for (const [model, columns] of Object.entries(schemaMoney)) {
    const entry = covered.get(model);
    if (!entry) {
      missingTables.push({ table: model, columns });
      continue;
    }
    for (const column of columns) {
      if (!entry.money.includes(column)) {
        missingColumns.push({ table: model, column });
      }
    }
  }

  for (const entry of tables) {
    const columns = schemaMoney[entry.table];
    if (!columns) {
      staleTables.push(entry.table);
      continue;
    }
    for (const column of entry.money) {
      if (!columns.includes(column)) {
        staleColumns.push({ table: entry.table, column });
      }
    }
  }

  return {
    ok:
      missingTables.length === 0 &&
      missingColumns.length === 0 &&
      staleTables.length === 0 &&
      staleColumns.length === 0,
    missingTables,
    missingColumns,
    staleTables,
    staleColumns,
  };
}

export const FINANCIAL_FINGERPRINT_MISSING_VALUE = MISSING_VALUE;
