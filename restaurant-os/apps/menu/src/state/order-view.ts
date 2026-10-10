import type { ReactNode } from 'react';
import type { Fulfillment, JourneyStep, Store, TrackedOrder, TrackedPaymentStatus } from '../api';
import { isBadEnding } from './journey.ts';

/** Presentation only. The existing DoneScreen owns every financial effect. */
export type OrderViewModel = Readonly<{
  slug: string;
  token: string;
  store: Store;
  tracked: TrackedOrder | null;
  step: JourneyStep | null;
  fulfillment: Fulfillment | null;
  totalCents: number | null;
  displayCode: string | null;
  placedAt: string | null;
  scheduledAt: string | null;
  paymentStatus: TrackedPaymentStatus | null;
  onlineMethod: 'PIX' | 'CARD' | null;
  awaitingPayment: boolean;
  secondsLeft: number | null;
  online: boolean;
  checking: boolean;
  trackError: 'gone' | 'stale' | null;
  updatedAt: number | null;
  serverNowMs: number | null;
  title: string;
  body: string;
  /** Received from placement memory only; never inferred from a reopened link. */
  paymentLabel?: string | null;
  /** Safe DOM slots owned by the existing payment/receipt engine. */
  pixCode: ReactNode;
  paymentContent: ReactNode;
  challengeContent: ReactNode;
  cancelDialog: ReactNode;
  shareActions: ReactNode;
  canCancel: boolean;
  newOrderBlocked: boolean;
  /** Reuses the same tracked-order query; never confirms payment locally. */
  refresh(): Promise<void>;
  onHome(): void;
  onNewOrder(): void;
  /**
   * O cartao recusou e o pedido morreu sem cobranca (R4, k2). Decidido UMA vez
   * no `DoneScreen` (so na revisao ou num desfecho ruim): a tela de
   * acompanhamento nao reinterpreta o `paymentStatus` por conta propria, para
   * as duas nunca discordarem sobre o mesmo pedido.
   */
  refused: boolean;
  /**
   * Cartao recusado (R4): um pedido NOVO com os mesmos itens (e o Pix ja
   * escolhido quando a filial o recebe). `null` quando os itens deste pedido
   * nao estao neste aparelho — a saida vira "Fazer outro pedido".
   */
  onReorder: (() => void) | null;
  onOpenCancel(): void;
  onRate(): void;
  onBackFromRate(): void;
  onReviewed(): void;
}>;

export type OrderScreenProps = { view: OrderViewModel };

/**
 * QUAL TELA DESENHA O PEDIDO: a avaliacao, o Pix ou o acompanhamento.
 *
 * Funcao pura (revisao de engenharia da R3, E9): a regra morava escrita no
 * JSX do App e so um teste de expressao regular a prendia — uma reescrita
 * equivalente reprovava, e uma errada com a mesma grafia passava. E o caminho
 * do Pix pago, entao a matriz de estados vira teste de comportamento
 * (`order-view.test.ts`).
 *
 * O codigo pagavel em maos (`pixCode`) SEMPRE abre a tela do Pix: desde a R3
 * o unico lugar que desenha o copia-e-cola e a `PixScreen` (o do cartao de
 * pagamento do acompanhamento saiu). `pixCode` so existe quando a frase de
 * pagamento e nula — nunca para cartao, pago, estornado ou vencido. Sem codigo
 * nesta aba, o Pix ainda esperando pagamento tambem abre a `PixScreen`, que
 * desenha a frase de pagamento no lugar do codigo.
 */
export function doneViewFor(
  view: Pick<OrderViewModel, 'pixCode' | 'onlineMethod' | 'awaitingPayment' | 'paymentStatus' | 'step'>,
  rating: boolean,
): 'rate' | 'pix' | 'tracking' {
  if (rating) return 'rate';
  // DESFECHO RUIM NUNCA ABRE A TELA DO PIX (09/10/2026): ela nao tem o cartao
  // do desfecho e ensina a pagar ("Abra o app do seu banco", "Ja fiz o
  // pagamento") — um Pix ainda PENDING num pedido recusado ou expirado
  // mandava o cliente pagar por comida que ninguem vai fazer.
  if (isBadEnding(view.step)) return 'tracking';
  return view.pixCode !== null ||
    (view.onlineMethod === 'PIX' && (view.awaitingPayment || view.paymentStatus === 'PENDING'))
    ? 'pix'
    : 'tracking';
}
