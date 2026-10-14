import {
  summarizeFeedbackReview,
  type FeedbackReviewSignal,
} from './feedback-review';
import { FeedbackService } from './feedback.service';

describe('internal feedback triage', () => {
  const signal = {
    id: 'feedback',
    decisionLogId: 'decision',
    reasonCode: 'INCORRECT',
    statementRef: 'private-claim',
    createdBy: 'private-author',
    createdAt: new Date('2026-10-01T00:00:00Z'),
    updatedAt: new Date('2026-10-02T00:00:00Z'),
  };
  it('keeps counts of distinct respondents without returning authors, claim text or notes', () => {
    const summary = summarizeFeedbackReview([
      signal,
      { ...signal, id: 'b' },
      { ...signal, id: 'c', createdBy: null },
    ]);
    expect(summary[0]).toMatchObject({
      signals: 3,
      distinctKnownRespondents: 1,
      unknownRespondentSignals: 1,
    });
    expect(summary[0].references[0].statementDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(summary)).not.toContain('private-');
  });
  it('bounds samples and declares truncation while scoping both tenant and branch', async () => {
    const findMany = jest
      .fn<Promise<FeedbackReviewSignal[]>, [unknown]>()
      .mockResolvedValue(
        Array.from({ length: 1001 }, (_, index) => ({
          ...signal,
          id: String(index),
        })),
      );
    const service = new FeedbackService({ aiFeedback: { findMany } } as never);
    const report = await service.reviewQueue('tenant', 'branch', 7);
    expect(report).toMatchObject({ sampleSize: 1000, truncated: true });
    expect(report.groups[0].references).toHaveLength(10);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant',
          branchId: 'branch',
          verdict: 'REJECTED',
        }) as unknown,
        take: 1001,
      }),
    );
    const query = findMany.mock.calls[0][0] as {
      select: Record<string, boolean>;
    };
    expect(query.select).not.toHaveProperty('note');
    await expect(service.reviewQueue('tenant', 'branch', 31)).rejects.toThrow(
      'FEEDBACK_REVIEW_WINDOW_INVALID',
    );
  });
});
