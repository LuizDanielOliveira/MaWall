import type { CourierStopDeclaration } from './courier-run';
import {
  doorPaymentPolicy,
  doorPaymentView,
  type DoorPaymentBill,
  type DoorPaymentCharge,
  type DoorPaymentPolicy,
  type DoorPaymentRow,
  type DoorPaymentTicket,
} from './door-payment';

/**
 * QUANTO O MOTOBOY RECEBE NESTA PORTA — uma definicao, dois leitores.
 *
 * Este modulo existe porque a conta passou a ter DOIS donos. O Portal do
 * Motoboy sempre a leu, para dizer ao entregador quanto cobrar; desde
 * 19/09/2026 o DESPACHO tambem a le, para decidir se aquela porta exige
 * codigo. Deixar a funcao onde ela estava obrigaria `delivery.service` a
 * importar `courier-link.service`, que ja importa `delivery.service` de
 * volta — e a alternativa, reescrever a conta do outro lado, criaria duas
 * verdades sobre dinheiro que divergiriam na primeira mudanca.
 *
 * Mover foi a operacao inteira: nenhuma linha de logica mudou de forma.
 *
 * Em 26/09/2026 a conta ganhou duas perguntas a mais, lidas pelo portal e
 * pelo recolhimento: o que o motoboy DECLAROU na porta (`declared`) e se a
 * parada ainda precisa dessa declaracao (`needsDeclaration`). As duas nascem
 * em `courier-run.ts` e sao so calculadas aqui, sobre a mesma linha.
 */

/**
 * COMO O CLIENTE VAI PAGAR, na linguagem de quem esta na porta.
 *
 * O vocabulario e o da INTENCAO do pedido publico (`PublicOrderPaymentIntent`)
 * mais `PREPAID`, que e o `paymentStatus` real da entrega ja paga: sao os
 * valores que o sistema grava, nao nomes inventados para a tela. `COURTESY`
 * e cortesia (nada a receber); `UNKNOWN` e a entrega de balcao criada sem
 * forma de pagamento — o motoboy recebe, mas o sistema nao sabe como.
 */
export type CourierStopPaymentMethod =
  | 'PREPAID'
  | 'CASH_ON_DELIVERY'
  | 'CARD_ON_DELIVERY'
  | 'PIX_ON_DELIVERY'
  | 'VOUCHER_ON_DELIVERY'
  | 'COURTESY'
  | 'UNKNOWN';

export type CourierStopPayment = {
  method: CourierStopPaymentMethod;
  /** O troco PROMETIDO ao cliente (dinheiro), congelado no pedido. */
  changeForCents: number | null;
  /** Quanto receber na porta: o que falta da conta, ou o total. Pago = null. */
  totalCents: number | null;
  /**
   * O QUE O MOTOBOY DECLAROU no "Entreguei" (26/09/2026), ou `null`. E
   * declaracao, nao recebimento: quem fecha a gaveta e o recolhimento.
   */
  declared: CourierStopDeclaration | null;
  /**
   * A tela deve pedir a declaracao junto do "Entreguei"? Verdadeiro so onde o
   * recolhimento nao consegue calcular a especie sem perguntar a alguem
   * (ver `needsCourierDeclaration`). NUNCA bloqueia o toque: e um convite.
   */
  needsDeclaration: boolean;
};

/**
 * A forma de pagamento da parada, do que o sistema GRAVOU — desde Entregas V3
 * 4.2, a PROJECAO de compatibilidade de `doorPaymentView` (`door-payment.ts`),
 * que e o unico calculador da porta (FIN06). Os cinco campos continuam com o
 * significado de sempre; quem precisa do estado, da base e da declaracao
 * (`readRun`, a Central) chama `doorPaymentView` direto.
 *
 * PRE-PAGO E O COMPROVADO, NAO O PRETENDIDO. Ja pago = o carimbo da propria
 * baixa (`paymentStatus === 'PREPAID'`), a conta sem saldo, ou — SEM conta —
 * uma cobranca PAID/SETTLED do ticket (`context.ticketCharges`). Ate 27/09/2026
 * a intencao online sem conta valia sozinha como pago, e o portal imprimia
 * "Já pago" para um Pix abandonado (V3-PAY05); sem a cobranca, agora, a porta
 * segue devendo o total do pedido.
 *
 * Na porta → a intencao do ticket quando ha ticket (e a nota combinada, so em
 * dinheiro); sem ticket, a forma gravada na entrega. `totalCents` e o que FALTA
 * da conta quando ela existe — o mesmo numero que a baixa cobra sob trava — e
 * o total do pedido quando nao ha conta.
 *
 * "TROCO PARA R$ 100,00" — O VALOR E A NOTA, NAO O TROCO. `changeForCents` e o
 * `cashTenderedCents` do ticket, o que o cliente VAI ENTREGAR; o portal so
 * imprime a linha quando ele e MAIOR que o total (`model.ts`, `paymentLine`).
 * Mandar o troco calculado fazia a linha sumir em silencio.
 *
 * As colunas `courierDeclared*` sao OPCIONAIS na linha porque o despacho
 * (`delivery.service`) chama esta funcao com uma linha que nao as traz — ali a
 * pergunta e so "quanto e como", e ausencia vale como "nao declarado". Sem
 * `context.policy`, vale a politica de balcao (as cinco formas de porta, D1):
 * e so ela que decide `needsDeclaration`.
 */
export function stopPayment(
  row: DoorPaymentRow | undefined,
  ticket: (DoorPaymentTicket & { cashChangeCents?: number | null }) | undefined,
  bill: DoorPaymentBill | undefined,
  context: {
    ticketCharges?: readonly DoorPaymentCharge[];
    policy?: DoorPaymentPolicy;
  } = {},
): CourierStopPayment {
  const view = doorPaymentView({
    row,
    ticket,
    bill,
    ticketCharges: context.ticketCharges,
    policy: context.policy ?? doorPaymentPolicy(null, null, null),
  });
  return {
    method: view.method,
    changeForCents: view.changeForCents,
    totalCents: view.totalCents,
    declared: view.declared,
    needsDeclaration: view.needsDeclaration,
  };
}
