import {
  estimateProviderAiCostCents,
  maximumProviderAiCostCents,
  maximumWebResearchCostCents,
} from './ai-cost';

describe('AI cost accounting', () => {
  it('prices each Claude model by its own reviewed rate in BRL cents', () => {
    const million = { inputTokens: 1_000_000, outputTokens: 1_000_000 };
    // (4 + 20) USD * 5 BRL * 100 cents
    expect(
      estimateProviderAiCostCents({
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        ...million,
      }),
    ).toBe(12_000);
    expect(
      estimateProviderAiCostCents({
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        ...million,
      }),
    ).toBe(6_000);
    expect(
      estimateProviderAiCostCents({
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        inputTokens: 100_000,
        outputTokens: 1_000_000,
      }),
    ).toBe(255);
  });

  it('charges cache reads at the discount and cache writes at the premium', () => {
    const base = {
      provider: 'anthropic' as const,
      model: 'claude-opus-5-5',
      inputTokens: 1_000_000,
      outputTokens: 0,
    };
    expect(estimateProviderAiCostCents(base)).toBe(2_000);
    // Inteiro lido do cache: 0,20 USD/M.
    expect(
      estimateProviderAiCostCents({ ...base, cachedInputTokens: 1_000_000 }),
    ).toBe(100);
    // Inteiro escrito no cache: 5 USD/M.
    expect(
      estimateProviderAiCostCents({
        ...base,
        cacheWriteInputTokens: 1_000_000,
      }),
    ).toBe(2_500);
  });

  it.each(['claude-opus-4-8', 'claude-opus-5'])(
    'prices fallback %s and its snapshots at the reviewed input/cache/output rates',
    (model) => {
      for (const id of [model, `${model}-20261001`]) {
        const base = {
          provider: 'anthropic' as const,
          model: id,
          inputTokens: 1_000_000,
          outputTokens: 0,
        };
        // USD 5 / 0.50 / 6.25 input/cache-read/cache-write; USD 25 output.
        expect(estimateProviderAiCostCents(base)).toBe(2_500);
        expect(
          estimateProviderAiCostCents({
            ...base,
            cachedInputTokens: 1_000_000,
          }),
        ).toBe(250);
        expect(
          estimateProviderAiCostCents({
            ...base,
            cacheWriteInputTokens: 1_000_000,
          }),
        ).toBe(3_125);
        expect(
          estimateProviderAiCostCents({
            ...base,
            inputTokens: 0,
            outputTokens: 1_000_000,
          }),
        ).toBe(12_500);
      }
    },
  );

  it('applies the Haiku long-context rate above 100K input tokens', () => {
    expect(
      estimateProviderAiCostCents({
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        inputTokens: 1_000_000,
        outputTokens: 0,
      }),
    ).toBe(250);
  });

  it('never lets an unreviewed model ride a cheap family price', () => {
    const unknown = estimateProviderAiCostCents({
      provider: 'anthropic',
      model: 'claude-future-9',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    // (10 * 2 + 60 * 1.5) USD: unknown models also carry the long-context rate.
    expect(unknown).toBe(55_000);
    // `claude-opus-5` must not be priced as the cheaper `claude-opus-5-5`, and
    // dated snapshots resolve to their family.
    expect(
      estimateProviderAiCostCents({
        provider: 'anthropic',
        model: 'claude-opus-5',
        inputTokens: 1_000_000,
        outputTokens: 0,
      }),
    ).toBe(2_500);
    expect(
      estimateProviderAiCostCents({
        provider: 'anthropic',
        model: 'claude-opus-5-5-20261001',
        inputTokens: 1_000_000,
        outputTokens: 0,
      }),
    ).toBe(2_000);
  });

  it('keeps zero for an empty call and a one-cent floor otherwise', () => {
    const empty = {
      provider: 'anthropic' as const,
      model: 'claude-opus-5-5',
      inputTokens: 0,
      outputTokens: 0,
    };
    expect(estimateProviderAiCostCents(empty)).toBe(0);
    expect(estimateProviderAiCostCents({ ...empty, inputTokens: 1 })).toBe(1);
  });

  it('reserves from a UTF-8 byte upper bound billed as cache writes', () => {
    const request = { messages: [{ role: 'user', content: 'ação 🍽️' }] };
    const reserved = maximumProviderAiCostCents({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      requestPayload: request,
      maximumOutputTokens: 700,
    });
    const serializedBytes = Buffer.byteLength(JSON.stringify(request), 'utf8');
    expect(reserved).toBe(
      estimateProviderAiCostCents({
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        inputTokens: serializedBytes,
        cacheWriteInputTokens: serializedBytes,
        outputTokens: 700,
      }),
    );
    expect(reserved).toBeGreaterThan(0);
  });
});

describe('web fetch reservations', () => {
  it('adds fetch content tokens without a per-fetch fee and keeps off behavior', () => {
    const request = {
      provider: 'anthropic' as const,
      model: 'claude-opus-5-5',
      requestPayload: {},
      maximumOutputTokens: 1000,
      maxSearches: 1,
    };
    const baseline = maximumWebResearchCostCents(request);
    expect(maximumWebResearchCostCents({ ...request, maxFetches: 0 })).toBe(
      baseline,
    );
    expect(
      maximumWebResearchCostCents({ ...request, maxFetches: 2 }) - baseline,
    ).toBe(100);
  });
});
