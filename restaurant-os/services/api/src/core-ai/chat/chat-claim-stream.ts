import {
  CHAT_CLAIM_LIMIT,
  validateClaimForStream,
  type StructuredChatClaim,
} from './chat-claims';

/** Incremental JSON reader: only complete objects in the root claims array escape. */
export class ChatClaimStream {
  private buffer = '';
  private offset = 0;
  private depth = 0;
  private inString = false;
  private escaped = false;
  private stringStart = 0;
  private key: string | null = null;
  private claimsDepth = 0;
  private claimStart = -1;
  private disabled = false;
  private emitted = 0;

  constructor(
    private readonly options: {
      evidence: ReadonlyMap<string, unknown>;
      restoreRefs: (json: string) => string;
      guard: (claim: StructuredChatClaim) => boolean;
      emit: (claim: StructuredChatClaim) => void;
    },
  ) {}

  push(delta: string): void {
    if (this.disabled) return;
    this.buffer += delta;
    // A response is bounded independently of provider output and chunk sizes.
    if (this.buffer.length > 512_000) {
      this.disabled = true;
      return;
    }
    for (; this.offset < this.buffer.length; this.offset += 1) {
      const char = this.buffer[this.offset];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (char === '\\') this.escaped = true;
        else if (char === '"') {
          this.inString = false;
          if (this.depth === 1) {
            try {
              this.key = JSON.parse(
                this.buffer.slice(this.stringStart, this.offset + 1),
              ) as string;
            } catch {
              this.key = null;
            }
          }
        }
        continue;
      }
      if (char === '"') {
        this.inString = true;
        this.stringStart = this.offset;
        continue;
      }
      if (char === '[' || char === '{') {
        if (char === '[' && this.depth === 1 && this.key === 'claims')
          this.claimsDepth = 2;
        if (
          char === '{' &&
          this.claimsDepth > 0 &&
          this.claimsDepth === this.depth &&
          this.claimStart < 0
        )
          this.claimStart = this.offset;
        this.depth += 1;
        this.key = null;
      } else if (char === ']' || char === '}') {
        this.depth -= 1;
        if (
          char === '}' &&
          this.claimStart >= 0 &&
          this.depth === this.claimsDepth
        ) {
          const raw = this.options.restoreRefs(
            this.buffer.slice(this.claimStart, this.offset + 1),
          );
          this.claimStart = -1;
          let claim: StructuredChatClaim | null;
          try {
            claim = validateClaimForStream(
              JSON.parse(raw) as unknown,
              this.options.evidence,
            );
          } catch {
            /* Invalid or ungrounded output is never shown. */
            claim = null;
          }
          if (
            claim &&
            this.emitted < CHAT_CLAIM_LIMIT &&
            this.options.guard(claim)
          ) {
            this.emitted += 1;
            // Delivery errors are not malformed model output and must not be hidden.
            this.options.emit(claim);
          }
        }
        if (char === ']' && this.depth === this.claimsDepth - 1)
          this.claimsDepth = 0;
      }
    }
  }
}
