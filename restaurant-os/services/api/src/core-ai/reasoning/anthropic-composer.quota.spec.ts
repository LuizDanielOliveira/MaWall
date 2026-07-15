import { AnthropicComposer } from './anthropic-composer';

describe('AnthropicComposer commercial scope', () => {
  it('fails closed without tenant and branch context', async () => {
    const config = {
      get: jest.fn((key: string, fallback?: unknown) => {
        if (key === 'ANTHROPIC_API_KEY') return 'test-key';
        return fallback;
      }),
    };
    const prisma = { aiPromptLog: { create: jest.fn() } };
    const costGuard = { withinBudget: jest.fn() };
    const quota = { reserveCall: jest.fn() };
    const composer = new AnthropicComposer(
      config as never,
      prisma as never,
      costGuard as never,
      quota as never,
    );

    await expect(composer.compose([], 'low')).resolves.toBeNull();
    expect(costGuard.withinBudget).not.toHaveBeenCalled();
    expect(quota.reserveCall).not.toHaveBeenCalled();
  });
});
