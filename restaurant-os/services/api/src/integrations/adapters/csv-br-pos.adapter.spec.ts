import { CsvBrPosAdapter, parseCsv } from './csv-br-pos.adapter';

describe('CsvBrPosAdapter', () => {
  it('parses quoted commas and escaped quotes', () => {
    expect(parseCsv('a,b\n"x,y","a""b"\n')).toEqual([
      ['a', 'b'],
      ['x,y', 'a"b'],
    ]);
  });

  it('loads canonical records through a source reference, never inline config', async () => {
    const loader = {
      load: jest
        .fn()
        .mockResolvedValue(
          'entity_type,external_id,operation,schema_version,payload_json\n' +
            'PRODUCT,p-1,UPSERT,1,"{""name"":""Cafe"",""priceCents"":900}"\n',
        ),
    };
    const adapter = new CsvBrPosAdapter(loader);
    const page = await adapter.pull(
      {
        tenantId: 't',
        branchId: 'b',
        connectionId: 'c',
        secretRef: null,
        config: { sourceRef: 'safe://import-1' },
      },
      { stream: 'products', cursor: null, limit: 10 },
    );
    expect(page.records[0]).toMatchObject({
      entityType: 'PRODUCT',
      externalId: 'p-1',
    });
    expect(loader.load).toHaveBeenCalledWith('safe://import-1');
  });
});
