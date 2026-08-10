import { ProviderComposer } from './provider-composer';
import { AiProviderError } from '../providers/ai-provider.errors';

describe('ProviderComposer commercial scope', () => {
  it('fails closed without tenant and branch context', async () => {
    const config = {
      get: jest.fn((_key: string, fallback?: unknown) => fallback),
    };
    const gateway = {
      enabled: true,
      assertEnabled: jest.fn(),
      run: jest.fn(),
    };
    const composer = new ProviderComposer(gateway as never, config as never);

    await expect(composer.compose([], 'low')).resolves.toBeNull();
    expect(gateway.run).not.toHaveBeenCalled();
  });

  it('does not serve cached provider content after the tenant flag closes', async () => {
    const config = {
      get: jest.fn((_key: string, fallback?: unknown) => fallback),
    };
    const gateway = {
      enabled: true,
      assertEnabled: jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(
          new AiProviderError('disabled', 'openai', false),
        ),
      run: jest.fn().mockResolvedValue({
        text: JSON.stringify({
          statements: [
            {
              text: 'Revise o estoque (evidence:1).',
              evidenceRefs: ['evidence:1'],
              severity: 'warning',
            },
          ],
        }),
      }),
    };
    const composer = new ProviderComposer(gateway as never, config as never);
    const evidence = [
      { ref: 'stock:1', kind: 'stock', summary: 'Estoque abaixo do minimo.' },
    ];
    const context = { tenantId: 'tenant-1', branchId: 'branch-1' };

    await expect(
      composer.compose(evidence, 'high', null, context),
    ).resolves.toEqual([
      {
        text: 'Revise o estoque (stock:1).',
        evidenceRefs: ['stock:1'],
        severity: 'warning',
      },
    ]);
    await expect(
      composer.compose(evidence, 'high', null, context),
    ).resolves.toBeNull();
    expect(gateway.assertEnabled).toHaveBeenCalledTimes(2);
    expect(gateway.run).toHaveBeenCalledTimes(1);
  });
});
