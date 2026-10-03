import type { ConfigService } from '@nestjs/config';
import { MemoryQuoteQuotaStore } from '../../common/quota-window.store';
import type { PublicStorefrontSignalsService } from '../../observability/public-storefront-signals.service';
import {
  CustomerRegistrationCapService,
  registrationCapKey,
} from './customer-registration-cap';

/**
 * M1 (revisao de seguranca da R1+R2): o teto de cadastro por filial CONSULTA
 * antes e CONTA depois do commit; o envio do pedido le o mesmo estado.
 */
describe('CustomerRegistrationCapService (D4 + M1)', () => {
  const scope = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const config = (values: Record<string, unknown> = {}) =>
    ({ get: (key: string) => values[key] }) as unknown as ConfigService;

  it('so conta o que foi gravado: consultar nunca soma', async () => {
    const quota = new MemoryQuoteQuotaStore();
    const cap = new CustomerRegistrationCapService(
      quota,
      config({ CUSTOMER_REGISTRATION_BRANCH_MAX_PER_HOUR: 2 }),
    );
    await cap.assertOpen(scope);
    await cap.assertOpen(scope);
    expect(await cap.state(scope)).toBe('OPEN');
    await cap.countCommitted(scope);
    await cap.countCommitted(scope);
    expect(await cap.state(scope)).toBe('CAPPED');
    await expect(cap.assertOpen(scope)).rejects.toMatchObject({
      status: 429,
      response: { code: 'CUSTOMER_REGISTRATION_BRANCH_LIMIT' },
    });
  });

  it('o aviso acende no patamar e diz quando o teto passou a recusar', async () => {
    const surge = jest.fn();
    const cap = new CustomerRegistrationCapService(
      new MemoryQuoteQuotaStore(),
      config({
        CUSTOMER_REGISTRATION_BRANCH_MAX_PER_HOUR: 2,
        CUSTOMER_REGISTRATION_BRANCH_ALERT_PER_HOUR: 1,
      }),
      {
        customerRegistrationSurge: surge,
      } as unknown as PublicStorefrontSignalsService,
    );
    await cap.countCommitted(scope);
    expect(surge).toHaveBeenLastCalledWith(
      scope,
      expect.objectContaining({ registrations: 1, limit: 2, refused: false }),
    );
    await cap.countCommitted(scope);
    expect(surge).toHaveBeenLastCalledWith(
      scope,
      expect.objectContaining({ registrations: 2, limit: 2, refused: true }),
    );
  });

  it('contador fora do ar: o cadastro fecha (503) e a VENDA le "nao da para cadastrar"', async () => {
    const quota = {
      peek: jest
        .fn()
        .mockResolvedValue({ used: 0, resetInMs: 0, degraded: true }),
      reserve: jest.fn().mockRejectedValue(new Error('redis fora')),
      close: jest.fn(),
    };
    const cap = new CustomerRegistrationCapService(quota, config());
    await expect(cap.assertOpen(scope)).rejects.toMatchObject({ status: 503 });
    expect(await cap.state(scope)).toBe('DEGRADED');
    // Contar depois do commit nunca desfaz o cadastro.
    await expect(cap.countCommitted(scope)).resolves.toBeUndefined();
    quota.peek.mockRejectedValueOnce(new Error('redis fora'));
    expect(await cap.state(scope)).toBe('DEGRADED');
  });

  it('a chave e a mesma de antes da correcao (um deploy no meio da hora nao zera)', () => {
    expect(registrationCapKey(scope)).toBe(
      'closed:customer-register-branch:tenant-a:branch-a',
    );
  });
});
