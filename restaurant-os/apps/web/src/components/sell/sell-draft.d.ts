export type SellDraftModifier = {
  readonly modifierId: string;
  readonly quantity: number;
};

export type SellDraftItem = {
  readonly productId: string;
  readonly quantity: number;
  readonly modifiers?: readonly SellDraftModifier[];
};

export type SellDraftIdentity = {
  readonly draftId: string;
  readonly customerName?: string;
  readonly items: readonly SellDraftItem[];
};

export declare const SELL_DRAFT_PREFIX: string;
export declare function newSellDraftId(): string;
export declare function canonicalSellDraft(draft: SellDraftIdentity): string;
export declare function sellDraftIdempotencyKey(
  draft: SellDraftIdentity,
  options?: Record<string, unknown>,
): Promise<string>;
export declare function clearSellDraftIdempotencyKey(
  draft: SellDraftIdentity,
  expectedKey: string,
  options?: Record<string, unknown>,
): Promise<void>;
