/**
 * A SEGUNDA CHANCE DA COBRANCA DO LINK PUBLICO, e por que ela precisou virar
 * uma porta.
 *
 * O PROBLEMA QUE ESTA PORTA RESOLVE — medido em producao, com dinheiro de
 * verdade, em duas rodadas:
 *
 *  - O CARTAO (PRs #113/#114) liquidava SO na resposta sincrona de
 *    `createCardCharge`. Qualquer desfecho diferente de `approved` +
 *    `accredited` naquele instante — `in_process`, um soluco de rede, um 5xx
 *    do provedor — deixava a cobranca `PENDING`, e nada no sistema inteiro
 *    voltava a perguntar.
 *  - O PIX parecia coberto ("tem webhook E uma varredura que reconsulta"),
 *    mas a varredura morava no `PixChargeReconcilerMonitor` — um timer que
 *    exige `legacyTimers`, e `legacyTimers` e FALSO em producao (modo real =
 *    queue). Em producao o Pix tinha exatamente UMA chance, o webhook, e
 *    webhook se perde. A auditoria de 27/08/2026 achou o buraco: a varredura
 *    de fila do link publico filtrava `rail: CARD` e o PIX ficou de fora.
 *
 * E o preco de perder essa chance e o pior estado que este produto produz. O
 * ticket do pedido nasce RETIDO quando a filial exige pagamento antes, e a fila
 * do lojista filtra por `releasedToStoreAt: { not: null }`. Cobranca presa em
 * `PENDING` significa ticket preso em retido, e ticket preso em retido nao
 * aparece na fila, nem na cozinha, nem na lista de pedidos. O cliente pagou, a
 * tela dele diz "aguardando a confirmacao da loja", e a loja nunca soube que
 * ele existe. Ninguem cozinha, ninguem estorna, ninguem fica sabendo.
 *
 * POR QUE PORTA E NAO INJECAO DIRETA — mesma razao de `PUBLIC_ORDER_RELEASE`,
 * e vale repetir porque a tentacao de "simplificar" isso volta sempre:
 * `PublicStoreModule` importa `PaymentsModule`. Injetar `PaymentChargesService`
 * dentro do servico de varredura do storefront fecharia o ciclo, e a saida do
 * Nest para ciclo (`forwardRef`) troca um erro de ordem de inicializacao por um
 * `undefined` que so aparece em producao, na primeira cobranca.
 *
 * A VARREDURA CHAMA, O PAGAMENTO DECIDE. Quem descobre cobranca presa e a
 * varredura do storefront (ela ja varre por filial e ja esta declarada no gate
 * de isolamento). Quem sabe consultar o provedor e escrever `PAID` sem mover
 * dinheiro duas vezes e `PaymentChargesService`. Esta porta e o encontro dos
 * dois, e nada alem disso atravessa.
 */
export interface PublicOrderChargeReconciler {
  /**
   * Reconsulta UMA cobranca do link publico no provedor — cartao ou PIX — e
   * liquida se o dinheiro entrou. Idempotente por construcao: liquidar duas
   * vezes a mesma cobranca nao move dinheiro duas vezes — e por isso a
   * varredura pode repetir sem medo a cada ciclo.
   *
   * A cobranca SEM `providerChargeId` (a criacao lancou do nosso lado, mas o
   * provedor pode ter criado assim mesmo) e achada pela referencia externa —
   * que e o proprio id da cobranca — antes de liquidar, nos dois trilhos.
   *
   * NAO LANCA por cobranca que continua pendente: "ainda nao pagou" e uma
   * resposta legitima e comum. Lanca por falha de TRANSPORTE, para que a
   * varredura conte a falha em vez de gravar um veredito que nao tem.
   */
  reconcilePublicOrderCharge(input: {
    tenantId: string;
    branchId: string;
    chargeId: string;
  }): Promise<void>;
}

/**
 * O simbolo, e nao a classe, pelo mesmo motivo da porta acima: quem consome
 * nao pode nem conseguir importar o tipo concreto.
 */
export const PUBLIC_ORDER_CHARGE_RECONCILER = Symbol(
  'PUBLIC_ORDER_CHARGE_RECONCILER',
);
