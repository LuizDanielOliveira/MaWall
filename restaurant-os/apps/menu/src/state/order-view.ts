import type { ReactNode } from 'react';
import type { Fulfillment, JourneyStep, PaymentStatus, Store, TrackedOrder } from '../api';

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
  paymentStatus: PaymentStatus | null;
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
  financialNote: string | null;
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
  onOpenCancel(): void;
  onRate(): void;
  onBackFromRate(): void;
  onReviewed(): void;
}>;

export type OrderScreenProps = { view: OrderViewModel };
