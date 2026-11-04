import { ProductType, StationType } from '@prisma/client';
import {
  channelStationRoute,
  itemStationId,
  needsDefaultStation,
  pickDefaultStation,
  productStationBlocker,
  saleAvailabilityBlocker,
  stationSaleBlocker,
} from './sale-availability';

const station = (
  id: string,
  name: string,
  type: StationType,
  sortOrder = 0,
) => ({ id, name, type, sortOrder });

const DEFAULT = { id: 'st-coz', name: 'Cozinha' };

describe('pickDefaultStation', () => {
  it('prefere a primeira COZINHA, mesmo com outra praca antes na ordem', () => {
    expect(
      pickDefaultStation([
        station('bar', 'Bar', StationType.BAR, 0),
        station('coz-2', 'Cozinha 2', StationType.KITCHEN, 2),
        station('coz-1', 'Cozinha 1', StationType.KITCHEN, 1),
      ])?.id,
    ).toBe('coz-1');
  });

  it('sem cozinha, a primeira praca de qualquer tipo', () => {
    expect(
      pickDefaultStation([
        station('doce', 'Doces', StationType.DESSERT, 5),
        station('bar', 'Bar', StationType.BAR, 1),
      ])?.id,
    ).toBe('bar');
  });

  it('desempata por nome e depois por id, e nao pela ordem de chegada', () => {
    const ids = (rows: ReturnType<typeof station>[]) =>
      pickDefaultStation(rows)?.id;
    const a = station('z', 'Alfa', StationType.KITCHEN);
    const b = station('a', 'Beta', StationType.KITCHEN);
    expect(ids([a, b])).toBe('z');
    expect(ids([b, a])).toBe('z');
    const c = station('b', 'Igual', StationType.KITCHEN);
    const d = station('a', 'Igual', StationType.KITCHEN);
    expect(ids([c, d])).toBe('a');
    expect(ids([d, c])).toBe('a');
  });

  it('nenhuma praca ativa: nao ha padrao', () => {
    expect(pickDefaultStation([])).toBeNull();
  });
});

describe('itemStationId', () => {
  it('a praca propria vence, e o servico nao usa a padrao', () => {
    expect(
      itemStationId(
        { type: ProductType.SIMPLE, kitchenStationId: 'own' },
        DEFAULT,
      ),
    ).toBe('own');
    expect(
      itemStationId(
        { type: ProductType.SIMPLE, kitchenStationId: null },
        DEFAULT,
      ),
    ).toBe(DEFAULT.id);
    expect(
      itemStationId(
        { type: ProductType.SERVICE, kitchenStationId: null },
        DEFAULT,
      ),
    ).toBeNull();
    expect(
      needsDefaultStation({
        type: ProductType.SERVICE,
        kitchenStationId: null,
      }),
    ).toBe(false);
  });
});

describe('stationSaleBlocker', () => {
  const base = {
    type: ProductType.SIMPLE,
    ownStation: 'NONE' as const,
    streetSale: false,
    branchHasActiveStation: true,
  };

  it('sem praca so trava quando a filial nao tem nenhuma ativa', () => {
    expect(stationSaleBlocker(base)).toBeNull();
    expect(stationSaleBlocker({ ...base, branchHasActiveStation: false })).toBe(
      'station_required',
    );
  });

  it('praca inativa trava mesmo com outra ativa, inclusive na Rua', () => {
    const inactive = { ...base, ownStation: 'INACTIVE' as const };
    expect(stationSaleBlocker(inactive)).toBe('station_inactive');
    expect(stationSaleBlocker({ ...inactive, streetSale: true })).toBe(
      'station_inactive',
    );
  });

  it('servico e Rua dispensam praca', () => {
    const none = { ...base, branchHasActiveStation: false };
    expect(
      stationSaleBlocker({ ...none, type: ProductType.SERVICE }),
    ).toBeNull();
    expect(stationSaleBlocker({ ...none, streetSale: true })).toBeNull();
  });

  it('o bloqueador do produto le a mesma regra', () => {
    const product = {
      isActive: true,
      isAvailable: true,
      type: ProductType.SIMPLE,
      kitchenStationId: null,
      category: null,
      kitchenStation: null,
    };
    expect(saleAvailabilityBlocker(product, false, DEFAULT)).toBeNull();
    expect(saleAvailabilityBlocker(product, false, null)).toBe(
      'station_required',
    );
    expect(saleAvailabilityBlocker(product, true, null)).toBeNull();
    expect(
      productStationBlocker(
        {
          type: ProductType.SIMPLE,
          kitchenStationId: 'own',
          kitchenStation: { isActive: false },
        },
        false,
        DEFAULT,
      ),
    ).toBe('station_inactive');
  });
});

describe('channelStationRoute', () => {
  const item = (
    kitchenStationId: string | null,
    isActive: boolean | null,
    type: ProductType = ProductType.SIMPLE,
  ) => ({
    type,
    kitchenStationId,
    kitchenStation: isActive === null ? null : { isActive },
  });

  it('nunca recusa: cada caso tem um destino', () => {
    expect(channelStationRoute(item('own', true), DEFAULT)).toEqual({
      kind: 'OWN',
      stationId: 'own',
    });
    expect(channelStationRoute(item(null, null), DEFAULT)).toEqual({
      kind: 'DEFAULT',
      stationId: DEFAULT.id,
    });
    expect(channelStationRoute(item('own', false), DEFAULT)).toEqual({
      kind: 'DIVERTED',
      stationId: DEFAULT.id,
    });
    expect(channelStationRoute(item('own', false), null)).toEqual({
      kind: 'INACTIVE_OWN',
      stationId: 'own',
    });
    expect(channelStationRoute(item(null, null), null)).toEqual({
      kind: 'UNROUTED',
      stationId: null,
    });
  });

  it('servico sem praca ativa nao abre comanda, e tambem nao vira pendencia', () => {
    expect(
      channelStationRoute(item(null, null, ProductType.SERVICE), DEFAULT),
    ).toEqual({ kind: 'SERVICE', stationId: null });
    expect(
      channelStationRoute(item('own', false, ProductType.SERVICE), DEFAULT),
    ).toEqual({ kind: 'SERVICE', stationId: null });
  });
});
