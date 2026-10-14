import type { StructuredChatClaim } from './chat-claims';

/** Server observations only: transport/browser display latency is separate. */
export class ChatDeliveryTiming {
  private readonly emitted: { key: string; elapsedMs: number }[] = [];
  private removed = 0;
  private resets = 0;
  constructor(private readonly startedAt: number) {}
  claim(claim: StructuredChatClaim) {
    this.emitted.push({
      key: JSON.stringify(claim),
      elapsedMs: Date.now() - this.startedAt,
    });
  }
  reset() {
    if (this.emitted.length === 0) return;
    this.removed += this.emitted.length;
    this.emitted.length = 0;
    this.resets += 1;
  }
  complete(claims: readonly StructuredChatClaim[], useful: boolean) {
    const finalKeys = new Set(claims.map((claim) => JSON.stringify(claim)));
    const surviving = this.emitted.filter((entry) => finalKeys.has(entry.key));
    return {
      firstSurvivingValidatedClaimMs: surviving[0]?.elapsedMs ?? null,
      usefulCompleteMs: useful ? Date.now() - this.startedAt : null,
      completedMs: Date.now() - this.startedAt,
      provisionalClaimsRemoved:
        this.removed + this.emitted.length - surviving.length,
      streamResets: this.resets,
      validatedClaimCount: claims.length,
    };
  }
}
