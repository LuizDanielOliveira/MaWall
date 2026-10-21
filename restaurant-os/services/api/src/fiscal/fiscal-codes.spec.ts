import {
  changedFiscalFields,
  effectiveFiscalCodes,
  emptyFiscalCodes,
  missingFiscalFields,
  readFiscalCodes,
  readFiscalField,
  requiredFiscalFields,
  type FiscalCodes,
} from './fiscal-codes';

describe('os codigos fiscais do item (formato, heranca e o que falta)', () => {
  it('percentuais sao pontos percentuais canonicos, sem arredondar entradas invalidas', () => {
    for (const [input, output] of [
      ['18', '18.0000'],
      ['0,1', '0.1000'],
      ['0', '0.0000'],
      ['100.0000', '100.0000'],
      ['1.2345', '1.2345'],
    ]) {
      expect(readFiscalField('icmsRate', input)).toEqual({ value: output });
    }
    for (const input of ['18.12345', '1e1', '-1', '+1', '1.000,50', '0.1.2']) {
      expect(readFiscalField('icmsRate', input)).toEqual({
        error: 'TAX_RATE_FORMAT',
      });
    }
    expect(readFiscalField('icmsRate', '100.0001')).toEqual({
      error: 'TAX_RATE_RANGE',
    });
    expect(readFiscalField('icmsRate', 18)).toEqual({ error: 'NOT_TEXT' });
  });

  it('percentual zero do produto prevalece sobre a categoria, nulo volta a herdar', () => {
    const category = {
      icmsRate: '18.0000',
      fcpRate: '2.0000',
      pisCofinsBaseMode: 'NET_OF_ICMS',
    };
    const result = effectiveFiscalCodes(
      { icmsRate: '0.0000', fcpRate: null },
      category,
    );
    expect(result.codes).toMatchObject({
      icmsRate: '0.0000',
      fcpRate: '2.0000',
      pisCofinsBaseMode: 'NET_OF_ICMS',
    });
    expect(result.inherited).toEqual(['fcpRate', 'pisCofinsBaseMode']);
  });

  it('le os codigos com pontuacao como o contador escreve', () => {
    expect(readFiscalField('ncm', '2202.10.00')).toEqual({ value: '22021000' });
    expect(readFiscalField('cfop', '5.102')).toEqual({ value: '5102' });
    expect(readFiscalField('cest', '03.007.00')).toEqual({ value: '0300700' });
    expect(readFiscalField('unit', ' un ')).toEqual({ value: 'UN' });
    expect(readFiscalField('origin', 0)).toEqual({ value: 0 });
    expect(readFiscalField('origin', '8')).toEqual({ value: 8 });
    expect(readFiscalField('gtin', '7891000100103')).toEqual({
      value: '7891000100103',
    });
  });

  it('vazio, nulo e ausente sao "nao informado", nunca texto vazio gravado', () => {
    for (const raw of [undefined, null, '', '   ']) {
      expect(readFiscalField('ncm', raw)).toEqual({ value: null });
    }
    expect(readFiscalField('gtin', 'SEM GTIN')).toEqual({ value: null });
  });

  it('recusa cada formato que a SEFAZ recusaria, com o motivo do campo', () => {
    const recusas: Array<
      [Parameters<typeof readFiscalField>[0], unknown, string]
    > = [
      ['ncm', '2202100', 'NCM_FORMAT'],
      ['ncm', '22021000X', 'NCM_FORMAT'],
      ['cfop', '6102', 'CFOP_NOT_INTERNAL_SALE'],
      ['cfop', '510', 'CFOP_FORMAT'],
      ['csosn', '104', 'CSOSN_UNKNOWN'],
      ['cstIcms', '01', 'CST_ICMS_UNKNOWN'],
      ['cest', '123456', 'CEST_FORMAT'],
      ['origin', 9, 'ORIGIN_RANGE'],
      ['origin', '1.5', 'ORIGIN_RANGE'],
      ['unit', 'UNIDADE', 'UNIT_FORMAT'],
      ['cClassTrib', '12345', 'CCLASSTRIB_FORMAT'],
      ['cstIbsCbs', '0001', 'CST_IBS_CBS_FORMAT'],
      ['gtin', '1234567890', 'GTIN_FORMAT'],
      ['ncm', 22021000, 'NOT_TEXT'],
    ];
    for (const [field, raw, reason] of recusas) {
      expect([field, readFiscalField(field, raw)]).toEqual([
        field,
        { error: reason },
      ]);
    }
  });

  it('GTIN confere o digito verificador GS1 nos quatro tamanhos', () => {
    for (const valido of [
      '12345670',
      '036000291452',
      '7891000100103',
      '17891000100100',
    ]) {
      expect([valido, readFiscalField('gtin', valido)]).toEqual([
        valido,
        { value: valido },
      ]);
    }
    // Um digito trocado, o ultimo trocado e o GTIN-13 que perdeu o 7 no
    // Excel (sobra um GTIN-12 com o tamanho certo e o DV errado).
    for (const errado of [
      '7891000100104',
      '7891001000103',
      '12345678',
      '891000100103',
    ]) {
      expect([errado, readFiscalField('gtin', errado)]).toEqual([
        errado,
        { error: 'GTIN_FORMAT' },
      ]);
    }
  });

  it('na planilha devolve o zero a esquerda que o Excel come, so onde o codigo pode existir', () => {
    // Queijo (0406.90.00) aberto no Excel vira o numero 4069000.
    expect(readFiscalField('ncm', '4069000', 'spreadsheet')).toEqual({
      value: '04069000',
    });
    // CEST do segmento 03 (bebidas) perde um zero.
    expect(readFiscalField('cest', '300700', 'spreadsheet')).toEqual({
      value: '0300700',
    });
    expect(readFiscalField('cstIcms', '0', 'spreadsheet')).toEqual({
      value: '00',
    });
    // CST do IBS/CBS 000 e cClassTrib 000001 viram "0" e "1" no Excel.
    expect(readFiscalField('cstIbsCbs', '0', 'spreadsheet')).toEqual({
      value: '000',
    });
    expect(readFiscalField('cstIbsCbs', '11', 'spreadsheet')).toEqual({
      value: '011',
    });
    expect(readFiscalField('cClassTrib', '1', 'spreadsheet')).toEqual({
      value: '000001',
    });
    expect(readFiscalField('cClassTrib', '10001', 'spreadsheet')).toEqual({
      value: '010001',
    });
    // Na tela, o mesmo valor e recusado: quem digita ve o que digitou.
    expect(readFiscalField('ncm', '4069000')).toEqual({ error: 'NCM_FORMAT' });
  });

  it('na planilha nunca inventa codigo: o zero so volta onde o codigo existe', () => {
    // NCM de 6 digitos e o codigo SH truncado (2202.10), nao zero perdido:
    // "00220210" passaria no formato e a SEFAZ recusaria a primeira nota.
    expect(readFiscalField('ncm', '220210', 'spreadsheet')).toEqual({
      error: 'NCM_FORMAT',
    });
    expect(readFiscalField('ncm', '40690', 'spreadsheet')).toEqual({
      error: 'NCM_FORMAT',
    });
    // Nenhum CEST comeca por "00".
    expect(readFiscalField('cest', '30070', 'spreadsheet')).toEqual({
      error: 'CEST_FORMAT',
    });
    // "001001" e "020001" comecariam por CST do IBS/CBS que nao existe.
    expect(readFiscalField('cClassTrib', '1001', 'spreadsheet')).toEqual({
      error: 'CCLASSTRIB_FORMAT',
    });
    expect(readFiscalField('cClassTrib', '20001', 'spreadsheet')).toEqual({
      error: 'CCLASSTRIB_FORMAT',
    });
    expect(readFiscalField('cstIbsCbs', '20', 'spreadsheet')).toEqual({
      error: 'CST_IBS_CBS_FORMAT',
    });
  });

  it('le so os campos pedidos e junta todos os erros', () => {
    const result = readFiscalCodes(
      { ncm: '22021000', cfop: '6102', csosn: '999', unit: 'UN' },
      ['ncm', 'cfop', 'csosn'],
    );
    expect(result.codes).toEqual({ ncm: '22021000' });
    expect(result.errors).toEqual([
      { field: 'cfop', reason: 'CFOP_NOT_INTERNAL_SALE' },
      { field: 'csosn', reason: 'CSOSN_UNKNOWN' },
    ]);
  });

  it('herda campo a campo: o vazio do produto vem da categoria, o preenchido vence', () => {
    const categoria: FiscalCodes = {
      ...emptyFiscalCodes(),
      ncm: '22021000',
      cfop: '5102',
      csosn: '102',
      origin: 0,
      unit: 'UN',
    };
    const { codes, inherited } = effectiveFiscalCodes(
      { ncm: '22030000', cest: '0300700' },
      categoria,
    );
    expect(codes).toEqual({
      ...emptyFiscalCodes(),
      ncm: '22030000',
      cfop: '5102',
      csosn: '102',
      cest: '0300700',
      origin: 0,
      unit: 'UN',
    });
    expect(inherited).toEqual(['cfop', 'csosn', 'origin', 'unit']);
  });

  it('sem linha no produto herda tudo; sem categoria nao herda nada', () => {
    const categoria = { ncm: '21069090', cfop: '5102' };
    expect(effectiveFiscalCodes(null, categoria).inherited).toEqual([
      'ncm',
      'cfop',
    ]);
    expect(effectiveFiscalCodes({ ncm: '21069090' }, null)).toEqual({
      codes: { ...emptyFiscalCodes(), ncm: '21069090' },
      inherited: [],
    });
  });

  it('o que falta depende do regime: CSOSN no Simples, CST e IBS/CBS no normal', () => {
    const simples: FiscalCodes = {
      ...emptyFiscalCodes(),
      ncm: '21069090',
      cfop: '5102',
      csosn: '102',
      origin: 0,
      unit: 'UN',
    };
    expect(missingFiscalFields(simples, 1)).toEqual([]);
    expect(missingFiscalFields(simples, null)).toEqual([]);
    expect(missingFiscalFields(simples, 3)).toEqual([
      'cstIcms',
      'cClassTrib',
      'cstIbsCbs',
    ]);
    expect(missingFiscalFields(emptyFiscalCodes(), 4)).toEqual(
      requiredFiscalFields(4),
    );
    // CEST nunca e exigido aqui: so a mercadoria com ST o tem.
    expect(requiredFiscalFields(3)).not.toContain('cest');
  });

  it('o Simples com excesso de sublimite (CRT 2) pede CST do ICMS, nunca CSOSN', () => {
    // O leiaute so aceita CSOSN com CRT 1 ou 4; o CRT 2 recolhe o ICMS pelo
    // regime normal. IBS/CBS ainda nao: o Simples so entra em 2027.
    const soComCsosn: FiscalCodes = {
      ...emptyFiscalCodes(),
      ncm: '21069090',
      cfop: '5102',
      csosn: '102',
      origin: 0,
      unit: 'UN',
    };
    expect(missingFiscalFields(soComCsosn, 2)).toEqual(['cstIcms']);
    expect(requiredFiscalFields(2)).not.toContain('csosn');
    expect(requiredFiscalFields(2)).not.toContain('cClassTrib');
    expect(
      missingFiscalFields({ ...soComCsosn, csosn: null, cstIcms: '00' }, 2),
    ).toEqual([]);
  });

  it('acusa so os campos que mudam, ignorando o espaco do Char(n)', () => {
    expect(
      changedFiscalFields(
        { ncm: '22021000', cfop: '5102', unit: 'UN    ' },
        { ncm: '22021000', cfop: '5405', unit: 'UN' },
        ['ncm', 'cfop', 'unit'],
      ),
    ).toEqual(['cfop']);
    expect(changedFiscalFields(null, { ncm: null }, ['ncm'])).toEqual([]);
  });
});
