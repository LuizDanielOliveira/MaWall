import { PaymentMethod } from '@prisma/client';

/**
 * AUTORIDADE DE PERDOAR DINHEIRO — separada da autoridade de RECEBER dinheiro.
 *
 * O DEFEITO QUE ISTO FECHA. O cargo de fábrica Garçom NÃO tem
 * `bill.discount.apply`: ele não consegue dar R$ 1,00 de desconto, e um
 * desconto acima do limite ainda exige step-up financeiro. Mas ele tem
 * `bill.payment.register` — e com essa MESMA chave podia registrar um pagamento
 * `COURTESY` de R$ 500,00 e liquidar a conta inteira. Sem step-up, sem segunda
 * chave, sem aprovação.
 *
 * Cortesia não é uma forma de recebimento: nenhum dinheiro entra. É perdão de
 * até 100% da conta — a operação financeira mais poderosa da tela, escondida
 * atrás da chave que o garçom precisa ter para simplesmente receber cartão.
 * Bastava a filial ligar `allowCourtesy` (o que qualquer restaurante faz para
 * tratar reclamação de mesa) e toda a autoridade de perdoar ficava lá.
 *
 * POR QUE NÃO CABE NUM `@RequirePermissions`. O decorator é metadado ESTÁTICO,
 * lido pelo `PermissionGuard` ANTES do handler; `POST /bills/:id/payments`
 * recebe o método no CORPO. É exatamente a forma do problema que
 * `cash-authority.ts` já resolveu para o movimento manual de caixa, e este
 * arquivo copia aquele mecanismo de propósito — um segundo jeito de fazer a
 * mesma coisa seria um lugar a mais para esquecer.
 *
 * ESCOPO VERIFICADO DO CHOKE POINT: só esta rota cria pagamento com método
 * livre. As rotas de `payments.controller.ts` que compartilham
 * `bill.payment.register` são Pix/PagSeguro (cobrança, refresh, reconcile) e
 * não aceitam `COURTESY`, então guardar uma rota basta.
 */
export const BILL_PAYMENT_PERMISSIONS = {
  register: 'bill.payment.register',
  courtesy: 'bill.courtesy.apply',
} as const;

/**
 * Método de pagamento -> chave que o autoriza.
 *
 * Todo método que MOVE dinheiro de verdade continua em `bill.payment.register`:
 * quem recebe cartão hoje recebe cartão amanhã, e este arquivo não pode virar
 * uma quebra de turno. Só `COURTESY` sai, porque só ele perdoa.
 */
const METHOD_AUTHORITY: Record<PaymentMethod, string> = {
  [PaymentMethod.CASH]: BILL_PAYMENT_PERMISSIONS.register,
  [PaymentMethod.PIX_EXTERNAL]: BILL_PAYMENT_PERMISSIONS.register,
  [PaymentMethod.DEBIT_MACHINE]: BILL_PAYMENT_PERMISSIONS.register,
  [PaymentMethod.CREDIT_MACHINE]: BILL_PAYMENT_PERMISSIONS.register,
  [PaymentMethod.VOUCHER]: BILL_PAYMENT_PERMISSIONS.register,
  [PaymentMethod.PENDING]: BILL_PAYMENT_PERMISSIONS.register,
  [PaymentMethod.CHANNEL_PREPAID]: BILL_PAYMENT_PERMISSIONS.register,
  // O gateway liquida sozinho, mas a chave nao muda: quando um humano registra
  // este pagamento a mao (conciliacao, correcao), e a mesma autoridade de quem
  // recebe qualquer outro dinheiro. So `COURTESY` sai daqui.
  [PaymentMethod.PIX_ONLINE]: BILL_PAYMENT_PERMISSIONS.register,
  // Mesma leitura do Pix do gateway: a cobranca grava sozinha, e a chave so
  // importa quando um humano digita este metodo a mao numa conciliacao. Nao
  // ganha chave propria — inventar `bill.card.register` daria ao dono uma
  // permissao a mais para configurar sem lhe dar nenhuma protecao a mais: quem
  // pode registrar cartao na maquininha ja pode registrar dinheiro.
  [PaymentMethod.CARD_ONLINE]: BILL_PAYMENT_PERMISSIONS.register,
  // A maquininha da casa cobra sozinha, entao a leitura e a mesma dos dois
  // acima: a chave so importa quando um humano digita o metodo a mao. Uma chave
  // propria daria ao dono mais uma linha para configurar sem lhe dar protecao
  // nenhuma — quem pode registrar o cartao da maquininha de outra adquirente ja
  // pode registrar dinheiro. Quem NAO deve entrar por aqui e barrado por
  // `assertManualOnlinePaymentEnabled`, que e onde mora a decisao de trilho;
  // misturar as duas coisas faria a permissao mentir sobre o que ela protege.
  [PaymentMethod.CARD_TERMINAL_CREDIT]: BILL_PAYMENT_PERMISSIONS.register,
  [PaymentMethod.CARD_TERMINAL_DEBIT]: BILL_PAYMENT_PERMISSIONS.register,
  [PaymentMethod.COURTESY]: BILL_PAYMENT_PERMISSIONS.courtesy,
};

/**
 * A chave exigida por um pagamento, ou `null` quando NENHUMA chave o autoriza.
 *
 * Recebe `unknown` de propósito: o guard roda ANTES do `ValidationPipe`, então
 * o corpo ainda é o que o cliente mandou. Método ausente ou desconhecido é
 * recusa — fail-closed.
 *
 * O mapa acima é `Record` EXAUSTIVO, não `Partial`: quem acrescentar um
 * `PaymentMethod` ao schema e esquecer de decidir a autoridade dele não
 * compila. Descobrir no build é melhor que descobrir no 403, e muito melhor
 * que descobrir no caixa do cliente.
 */
export function requiredPermissionForBillPayment(
  method: unknown,
): string | null {
  if (typeof method !== 'string') {
    return null;
  }
  return METHOD_AUTHORITY[method as PaymentMethod] ?? null;
}

/** Este pagamento perdoa dinheiro em vez de recebê-lo? */
export function isCourtesyPayment(method: unknown): boolean {
  return method === PaymentMethod.COURTESY;
}
