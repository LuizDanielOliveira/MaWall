import { createHash } from 'node:crypto';
import { AI_FEEDBACK_REASONS } from '../dto/ai-feedback.dto';

export type FeedbackReviewSignal = {
  id: string;
  decisionLogId: string;
  reasonCode: string | null;
  statementRef: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Groups signals, never their private note/response text. Counts describe
 * respondents in this bounded sample, not a representative quality score. */
export function summarizeFeedbackReview(rows: readonly FeedbackReviewSignal[]) {
  const knownReasons = new Set<string>(AI_FEEDBACK_REASONS);
  return [...AI_FEEDBACK_REASONS, 'UNSPECIFIED']
    .map((reasonCode) => {
      const signals = rows.filter(
        (row) =>
          (knownReasons.has(row.reasonCode ?? '')
            ? row.reasonCode
            : 'UNSPECIFIED') === reasonCode,
      );
      const authors = new Set(
        signals.flatMap((row) => (row.createdBy ? [row.createdBy] : [])),
      );
      return {
        reasonCode,
        signals: signals.length,
        distinctKnownRespondents: authors.size,
        unknownRespondentSignals: signals.filter((row) => !row.createdBy)
          .length,
        references: signals.slice(0, 10).map((row) => ({
          feedbackId: row.id,
          decisionLogId: row.decisionLogId,
          statementDigest: row.statementRef
            ? createHash('sha256')
                .update(JSON.stringify([row.decisionLogId, row.statementRef]))
                .digest('hex')
            : null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        })),
      };
    })
    .filter((group) => group.signals > 0);
}
