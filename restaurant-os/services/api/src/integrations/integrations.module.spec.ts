import { FixtureBrPosAdapter } from './adapters/fixture-br-pos.adapter';
import { NinetyNineFoodAdapter } from './adapters/ninetynine-food.adapter';
import { NuvemFiscalAdapter } from './adapters/nuvem-fiscal.adapter';
import { selectIntegrationAdapters } from './integrations.module';

describe('integration adapter exposure', () => {
  const fixture = new FixtureBrPosAdapter();
  const nuvemFiscal = new NuvemFiscalAdapter();

  it('never exposes fixture data as a production provider', () => {
    expect(
      selectIntegrationAdapters('production', fixture, nuvemFiscal),
    ).toEqual([nuvemFiscal]);
  });

  it('keeps the deterministic fixture available to tests and local development', () => {
    expect(selectIntegrationAdapters('test', fixture, nuvemFiscal)).toEqual([
      fixture,
      nuvemFiscal,
    ]);
  });
  it('so anuncia a 99Food quando ela e passada; em producao, so com a chave de producao', () => {
    const ifood = { provider: 'ifood' } as never;
    const ninetyNineFood = new NinetyNineFoodAdapter();
    expect(
      selectIntegrationAdapters(
        'production',
        fixture,
        nuvemFiscal,
        ifood,
        ninetyNineFood,
      ),
    ).toEqual([nuvemFiscal, ifood]);
    expect(
      selectIntegrationAdapters(
        'test',
        fixture,
        nuvemFiscal,
        ifood,
        ninetyNineFood,
      ),
    ).toEqual([fixture, nuvemFiscal, ifood, ninetyNineFood]);
    // Em producao, so com a chave de producao propria ligada.
    expect(
      selectIntegrationAdapters(
        'production',
        fixture,
        nuvemFiscal,
        ifood,
        ninetyNineFood,
        true,
      ),
    ).toEqual([nuvemFiscal, ifood, ninetyNineFood]);
    // Chave de producao ligada mas 99Food desligada: nada muda.
    expect(
      selectIntegrationAdapters(
        'production',
        fixture,
        nuvemFiscal,
        ifood,
        undefined,
        true,
      ),
    ).toEqual([nuvemFiscal, ifood]);
    // Sem a 99Food (flag desligada), a lista e exatamente a de antes.
    expect(
      selectIntegrationAdapters('test', fixture, nuvemFiscal, ifood, undefined),
    ).toEqual([fixture, nuvemFiscal, ifood]);
  });
});
