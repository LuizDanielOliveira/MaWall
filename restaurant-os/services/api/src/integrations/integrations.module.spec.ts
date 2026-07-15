import { FixtureBrPosAdapter } from './adapters/fixture-br-pos.adapter';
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
});
