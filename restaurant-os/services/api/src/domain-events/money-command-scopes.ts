/**
 * Escopos dos comandos idempotentes que MOVEM DINHEIRO da conta.
 *
 * Existe uma unica lista porque o nome ja divergiu uma vez, com prejuizo real:
 * ate 15/08/2026 `bills.service` reliia o journal por `bill.register-payment`
 * enquanto o kernel gravava `branch:<filial>:bill.payment.register`, e TODO
 * pagamento do garcom morria em 409 `IDEMPOTENCY_COMMAND_NOT_EXECUTABLE` antes
 * de tocar em dinheiro. Qualquer guarda que precise reconhecer "isto e um
 * comando de dinheiro" importa daqui em vez de reescrever a string.
 *
 * ATENCAO ao formato gravado: o kernel PARTICIONA o escopo declarado antes de
 * persistir (`branch:<filial>:<nome>` quando ha filial, `tenant:<nome>` quando
 * nao ha). O caminho legado (`IdempotencyService.run`) grava o nome CRU. Logo,
 * comparar `scope` com o nome puro so casa em metade dos casos — use
 * `moneyCommandScopeSqlGuard` para SQL ou tolere o prefixo explicitamente.
 */
export const MONEY_COMMAND_SCOPES = {
  /** Rota HTTP real: POST bills/:id/payments (kernel transacional). */
  registerPayment: 'bill.payment.register',
  /** Receipt assertions/reviews preserve financial evidence, without posting money. */
  declareBillReceipt: 'bill.receipt.declare',
  rejectBillReceipt: 'bill.receipt.reject',
  /** Rota HTTP real: POST bills/:id/payments/:paymentId/reversals. */
  reversePayment: 'bill.payment.reverse',
  /**
   * Rota HTTP real: POST payments/bills/:billId/pix-charges (kernel
   * transacional aberto no controller). O recibo cobre SOMENTE a intencao
   * duravel — a emissao do QR no PagBank acontece depois do commit, com o id da
   * cobranca como chave de idempotencia do provedor.
   */
  createPixCharge: 'payment.pix-charge.create',
  /**
   * Rota HTTP real: POST payments/bills/:billId/terminal-charges (kernel
   * transacional aberto no controller, igual ao do Pix). O recibo cobre SOMENTE
   * a intencao duravel — a ordem para a maquininha sai depois do commit, com o
   * id da cobranca como chave de idempotencia do provedor.
   *
   * ESCOPO PROPRIO e nao reuso do de Pix: o journal e lido por guardas de
   * retencao e por conciliacao, e um nome que dissesse "pix-charge" numa
   * cobranca de maquininha faria quem investiga uma divergencia procurar no
   * lugar errado. Vale o mesmo argumento que criou este arquivo — uma copia a
   * mao ja envelheceu uma vez, com 100% dos pagamentos morrendo em 409.
   */
  createTerminalCharge: 'payment.terminal-charge.create',
  reviewTerminalCharge: 'payment.terminal-charge.review',
  adoptLateTerminalPayment: 'payment.terminal-charge.late-adopt',
  refundLateTerminalPayment: 'payment.terminal-charge.late-refund',
  /**
   * Rota HTTP real: POST payments/bills/:billId/card-machine-payments
   * (15/10/2026, kernel transacional aberto no controller). Registra o cartao
   * passado na maquininha NAO integrada (Point Mini NFC 2) e guarda, na mesma
   * transacao, o comprovante lido da conta do Mercado Pago da filial. A
   * releitura no provedor acontece ANTES do kernel, fora de transacao.
   *
   * ESCOPO PROPRIO e nao reuso do registro manual: o journal e lido por
   * conciliacao, e quem investigar um debito com comprovante precisa achar o
   * comando que leu o provedor, nao o que so anotou um valor.
   */
  registerCardMachinePayment: 'payment.card-machine.register',
  /**
   * Rota HTTP real: POST payments/card-machine/inbox/:itemId/attach (PK-30,
   * 16/10/2026, kernel aberto no controller como o registro acima). ANEXA o
   * comprovante da Point Mini a um "Debito/Credito na maquininha" que o caixa
   * ja anotou a mao (S184): nenhum dinheiro novo, so a prova. A releitura no
   * Mercado Pago vem antes do kernel, fora de transacao.
   *
   * ESCOPO PROPRIO: quem investigar um comprovante precisa saber se ele nasceu
   * com o registro (`register`) ou foi anexado depois a um registro que ja
   * existia (`attach`).
   */
  attachCardMachineReceipt: 'payment.card-machine.attach',
  /**
   * As tres decisoes sobre um item da caixa de entrada da Point Mini (PK-30),
   * pelo interceptor (`execution: 'http'`): "Nao e de conta", "Desfazer" e
   * "Nao vincular". Nenhuma move centavo. ENTRAM NESTA LISTA pelo argumento do
   * redrive acima: um pagamento aprovado marcado como "fora de conta" aparece
   * no fechamento do caixa, e quem o marcou (e quem desfez) e exatamente o que
   * alguem vai procurar meses depois. Guardar demais e o lado seguro.
   */
  dismissCardMachineInboxItem: 'payment.card-machine.dismiss',
  restoreCardMachineInboxItem: 'payment.card-machine.restore',
  stopCardMachineAutoLink: 'payment.card-machine.stop-auto',
  /**
   * Rota HTTP real: POST payments/charges/:id/refund (recibo aberto pelo
   * interceptor). O request grava RefundIntent + outbox e nada mais; quem fala
   * com o PSP e o worker do PX-02, fora de qualquer transacao.
   */
  refundCharge: 'payment.charge.refund',
  /**
   * Rota HTTP real: POST payments/refund-intents/:id/redrive. Recoloca na fila
   * do worker uma devolucao que esgotou as oito tentativas.
   *
   * ENTRA NESTA LISTA, e a pergunta e legitima porque a rota nao move centavo
   * sozinha. Ela entra porque a lista responde "isto e um comando de dinheiro?"
   * para a guarda de RETENCAO — e o journal de quem re-armou uma devolucao de
   * cliente e exatamente o que alguem vai procurar num questionamento meses
   * depois. Errar para o lado de guardar demais e o lado seguro.
   */
  redriveRefundDeadLetter: 'payment.refund.dead-letter.redrive',
  /**
   * Rota HTTP real: POST payments/refund-intents/:id/close. Declara que nao ha
   * o que devolver (a cobranca nunca foi capturada) e encerra o intent.
   *
   * Escopo PROPRIO e nao reuso do redrive ao lado: o inventario de idempotencia
   * exige um escopo por rota, e as duas acoes tem desfechos opostos. Um nome so
   * faria quem investiga uma divergencia ler "resolvido" sem saber de que lado.
   */
  closeRefundDeadLetter: 'payment.refund.dead-letter.close',
  /**
   * Caminho LEGADO (`IdempotencyService.run`, sem particao). Continua VIVO:
   * a liquidacao de cobranca Pix chama `bills.registerPayment` por dentro e
   * grava com este nome, e `RefundIntentService` releia o journal por ele.
   * Rows historicas de pagamento tambem carregam este escopo.
   */
  legacyRegisterPayment: 'bill.register-payment',
  /**
   * Rota HTTP real: POST delivery/runs/:runId/collect (26/09/2026) — o
   * RECOLHIMENTO da corrida do entregador: um comando, N paradas baixadas, N
   * `ExternalPaymentRecord` (a chave do comando so na primeira parcela da
   * primeira parada, pelo unique `[tenantId, branchId, idempotencyKeyId]`), o
   * fundo de troco de volta e o recibo unico da corrida
   * (`DeliveryRun.collectionReceiptId` = id deste journal).
   *
   * Journal de DOMINIO pelo caminho legado (`IdempotencyService.run`, nome
   * cru), como a baixa unitaria (`delivery.complete`): o journal e o que
   * vincula os recebimentos ao comando e o que `recoverResult` rele quando a
   * resposta se perdeu. Entra nesta lista porque MOVE DINHEIRO da conta para
   * o caixa — a guarda de retencao precisa reconhece-lo, e um recolhimento de
   * dinheiro de rua e exatamente o que alguem vai procurar meses depois.
   */
  collectDeliveryRun: 'delivery.run.collect',
  /**
   * Rota HTTP real: POST delivery/runs/:runId/receipt/corrections (Entregas V3
   * 6.5) — a CORRECAO DA CONTAGEM do recibo da corrida: uma revisao
   * `COUNT_CORRECTION` so de acrescimo (id = id deste journal), a versao da
   * corrida sobe e a trilha guarda antes e depois. Nao move centavo: nenhum
   * pagamento, conta, parada ou caixa e tocado.
   *
   * ENTRA NESTA LISTA pelo mesmo argumento do redrive acima: a lista responde
   * "isto e um comando de dinheiro?" para a guarda de RETENCAO, e quem
   * reescreveu o que foi CONTADO na volta do motoboy e exatamente o que alguem
   * vai procurar meses depois. Journal de DOMINIO pelo caminho legado, como o
   * recolhimento: permanente, e a recuperacao da resposta perdida le a
   * revisao pelo id do comando.
   */
  correctDeliveryRunReceipt: 'delivery.run.receipt.correct',
} as const;

export const MONEY_COMMAND_SCOPE_NAMES = Object.freeze(
  Object.values(MONEY_COMMAND_SCOPES),
) as readonly string[];

/**
 * Predicado SQL que reconhece um journal de dinheiro pela coluna `scope`,
 * independente da particao que o kernel prefixou.
 *
 * `%<nome>%` em vez de `<nome>%` porque o valor gravado pode vir prefixado
 * (`branch:<filial>:`, `tenant:`) ou cru. O erro possivel e proteger DEMAIS
 * (um escopo que apenas contenha o nome tambem fica retido) — que e o lado
 * seguro para uma guarda de dinheiro.
 *
 * @param columnRef referencia SQL ja citada da coluna, ex.: `"scope"`.
 * @param negate true devolve "NAO e comando de dinheiro" (uso em retencao).
 */
export function moneyCommandScopeSqlGuard(
  columnRef: string,
  negate: boolean,
): string {
  const operator = negate ? 'NOT LIKE' : 'LIKE';
  const joiner = negate ? ' AND ' : ' OR ';
  return MONEY_COMMAND_SCOPE_NAMES.map((name) => {
    // O kernel so aceita escopo /^[a-z][a-z0-9.-]{2,119}$/, entao nenhum nome
    // pode conter os curingas de LIKE. A checagem impede que uma edicao futura
    // introduza `%` ou `_` e afrouxe o filtro silenciosamente.
    if (/[%_\\']/.test(name)) {
      throw new Error(
        `Escopo de dinheiro "${name}" tem curinga de LIKE; o guarda de retencao ficaria mais fraco do que parece.`,
      );
    }
    return `${columnRef} ${operator} '%${name}%'`;
  }).join(joiner);
}
