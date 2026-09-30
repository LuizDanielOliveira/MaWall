/**
 * A TOMADA DO CLUBE DE PONTOS no `GET /me` — plugada pela B3, sem editar a B2.
 *
 * `GET /me` devolve `loyalty: null` enquanto ninguem fornecer este token. Quando
 * `loyalty/loyalty.service.ts` existir, ele (ou o `LoyaltyModule`) registra
 * `{ provide: LOYALTY_SUMMARY_PROVIDER, useExisting: LoyaltyService }` em
 * `public-store.module.ts` e implementa `summaryFor`; a B2 le por `@Optional()`
 * e nada mais muda. A resposta e `null` tambem quando o programa do tenant
 * esta desligado — a tela trata `null` como "sem clube".
 *
 * `points` e o saldo DISPONIVEL (entradas maturadas, ver D7): o cliente le o
 * que pode gastar agora, nao o que ainda esta em carencia.
 */
export const LOYALTY_SUMMARY_PROVIDER = Symbol('LOYALTY_SUMMARY_PROVIDER');

export type LoyaltySummary = {
  points: number;
  level: string | null;
  nextReward: { name: string; costPoints: number } | null;
};

export interface LoyaltySummaryProvider {
  summaryFor(input: {
    tenantId: string;
    accountId: string;
  }): Promise<LoyaltySummary | null>;
}
