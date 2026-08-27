/**
 * A SEGUNDA CHANCE DO CARTAO, e por que ela precisou virar uma porta.
 *
 * O PROBLEMA QUE ESTA PORTA RESOLVE — medido em producao, com dinheiro de
 * verdade. O trilho do cartao liquidava SO na resposta sincrona de
 * `createCardCharge`. Qualquer desfecho diferente de `approved` + `accredited`
 * naquele instante — `in_process`, um soluco de rede, um 5xx do provedor —
 * deixava a cobranca `PENDING`, e nada no sistema inteiro voltava a perguntar.
 *
 * O Pix nunca teve esse buraco: ele tem webhook E uma varredura que
 * RECONSULTA o provedor quando a notificacao nao chega. O cartao tinha uma
 * chance so.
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
export interface CardChargeReconciler {
  /**
   * Reconsulta UMA cobranca de cartao no provedor e liquida se o dinheiro
   * entrou. Idempotente por construcao: liquidar duas vezes a mesma cobranca
   * nao move dinheiro duas vezes — e por isso a varredura pode repetir sem
   * medo a cada ciclo.
   *
   * NAO LANCA por cobranca que continua pendente: "ainda nao pagou" e uma
   * resposta legitima e comum. Lanca por falha de TRANSPORTE, para que a
   * varredura conte a falha em vez de gravar um veredito que nao tem.
   */
  reconcileCardCharge(input: {
    tenantId: string;
    branchId: string;
    chargeId: string;
  }): Promise<void>;
}

/**
 * O simbolo, e nao a classe, pelo mesmo motivo da porta acima: quem consome
 * nao pode nem conseguir importar o tipo concreto.
 */
export const CARD_CHARGE_RECONCILER = Symbol('CARD_CHARGE_RECONCILER');
