import { IntegrationAuthorityMode } from '@prisma/client';
import { assertProviderMaySellOrders } from './integration-authority-policy.service';
import {
  ninetyNineFoodProductionOpen,
  ninetyNineFoodProductionOpenFor,
} from './ninetynine-food-production';

const env =
  (values: Record<string, string>) =>
  (key: string): string | undefined =>
    values[key];

describe('99Food em producao: uma chave so', () => {
  it('so abre em producao E com a chave ligada', () => {
    expect(ninetyNineFoodProductionOpen(env({ NODE_ENV: 'production' }))).toBe(
      false,
    );
    expect(
      ninetyNineFoodProductionOpen(
        env({
          NODE_ENV: 'production',
          NINETYNINE_FOOD_PRODUCTION_ENABLED: 'false',
        }),
      ),
    ).toBe(false);
    expect(
      ninetyNineFoodProductionOpen(
        env({
          NODE_ENV: 'development',
          NINETYNINE_FOOD_PRODUCTION_ENABLED: 'true',
        }),
      ),
    ).toBe(false);
    expect(
      ninetyNineFoodProductionOpen(
        env({
          NODE_ENV: 'production',
          NINETYNINE_FOOD_PRODUCTION_ENABLED: 'true',
        }),
      ),
    ).toBe(true);
  });

  it('nunca abre para o iFood nem para outro provedor', () => {
    const on = env({
      NODE_ENV: 'production',
      NINETYNINE_FOOD_PRODUCTION_ENABLED: 'true',
    });
    expect(ninetyNineFoodProductionOpenFor('ifood', on)).toBe(false);
    expect(ninetyNineFoodProductionOpenFor('nuvem-fiscal', on)).toBe(false);
    expect(ninetyNineFoodProductionOpenFor(null, on)).toBe(false);
    expect(ninetyNineFoodProductionOpenFor('ninetynine-food', on)).toBe(true);
  });

  it('venda da 99Food em producao: so com a venda E a producao ligadas; nota nunca', () => {
    const sor = {
      authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
      ownsOrderLifecycle: true,
      ownsStockEffects: true,
      ownsKitchenTickets: true,
      ownsBilling: false,
      ownsFiscal: false,
    };
    const sell =
      (environment: Parameters<typeof assertProviderMaySellOrders>[2]) => () =>
        assertProviderMaySellOrders('ninetynine-food', sor, environment);
    expect(
      sell({ production: true, ninetyNineFoodSaleEnabled: true }),
    ).toThrow();
    expect(
      sell({
        production: true,
        ninetyNineFoodSaleEnabled: false,
        ninetyNineFoodProductionEnabled: true,
      }),
    ).toThrow();
    expect(
      sell({
        production: true,
        ninetyNineFoodSaleEnabled: true,
        ninetyNineFoodProductionEnabled: true,
      }),
    ).not.toThrow();
    expect(() =>
      assertProviderMaySellOrders(
        'ninetynine-food',
        { ...sor, ownsFiscal: true },
        {
          production: true,
          ninetyNineFoodSaleEnabled: true,
          ninetyNineFoodProductionEnabled: true,
        },
      ),
    ).toThrow();
    // iFood: a regra nao olha nada disso.
    expect(() =>
      assertProviderMaySellOrders('ifood', sor, {
        production: true,
        ninetyNineFoodSaleEnabled: false,
      }),
    ).not.toThrow();
  });
});
