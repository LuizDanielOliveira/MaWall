import { createHash } from 'node:crypto';
import {
  FISCAL_CSV_MAX_ROWS,
  FISCAL_CSV_MAX_TEXT_BYTES,
  foldName,
  parseFiscalCodesCsv,
} from './fiscal-codes-csv';

const HEADER =
  'TIPO;CATEGORIA;PRODUTO;SKU;NCM;CFOP;CSOSN;CST_ICMS;CEST;ORIGEM;UNIDADE;CCLASSTRIB;CST_IBS_CBS';

describe('o CSV do contador (parser puro)', () => {
  it('importa percentuais decimais, contribuicoes e escolha de base, preservando nulos', () => {
    const result = parseFiscalCodesCsv(
      'TIPO;CATEGORIA;ICMS_ALIQUOTA;FCP_ALIQUOTA;PIS_CST;PIS_ALIQUOTA;COFINS_CST;COFINS_ALIQUOTA;PIS_COFINS_BASE;IBS_UF_ALIQUOTA;IBS_MUN_ALIQUOTA;CBS_ALIQUOTA;IBS_REDUCAO;CBS_REDUCAO\n' +
        'CATEGORIA;Pratos;18;0;01;1,65;01;7,6;NET_OF_ICMS;0,1;0;0,9;;\n',
    );
    expect(result.errors).toEqual([]);
    expect(result.rows[0].codes).toEqual({
      icmsRate: '18.0000',
      fcpRate: '0.0000',
      pisCst: '01',
      pisRate: '1.6500',
      cofinsCst: '01',
      cofinsRate: '7.6000',
      pisCofinsBaseMode: 'NET_OF_ICMS',
      ibsUfRate: '0.1000',
      ibsMunRate: '0.0000',
      cbsRate: '0.9000',
      ibsReduction: null,
      cbsReduction: null,
    });
  });

  it('entende aliases do contador e nao descarta percentual invalido', () => {
    expect(
      parseFiscalCodesCsv(
        'TIPO;CATEGORIA;ALIQUOTA_ICMS;REDUCAO_BASE_FCP\nCATEGORIA;Pratos;18,5;0\n',
      ).rows[0].codes,
    ).toEqual({
      icmsRate: '18.5000',
      fcpBaseReduction: '0.0000',
    });
    expect(
      parseFiscalCodesCsv(
        'TIPO;CATEGORIA;ICMS_ALIQUOTA\nCATEGORIA;Pratos;100,0001\n',
      ).errors,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ line: 2, reason: 'TAX_RATE_RANGE' }),
      ]),
    );
  });

  it('le o arquivo do Excel: BOM, ponto e virgula, CRLF e as treze colunas', () => {
    const text = `\uFEFF${HEADER}\r\nCATEGORIA;Bebidas;;;2202.10.00;5405;500;;0300700;0;UN;;\r\nPRODUTO;;Agua com gas;AG-1;22011000;;;;;;;;\r\n`;
    const parsed = parseFiscalCodesCsv(text);

    expect(parsed.errors).toEqual([]);
    expect(parsed.delimiter).toBe(';');
    expect(parsed.dataRows).toBe(2);
    expect(parsed.sha256).toBe(
      createHash('sha256').update(text, 'utf8').digest('hex'),
    );
    expect(parsed.rows).toEqual([
      {
        line: 2,
        kind: 'CATEGORY',
        categoryName: 'Bebidas',
        productName: null,
        sku: null,
        codes: {
          ncm: '22021000',
          cfop: '5405',
          csosn: '500',
          cstIcms: null,
          cest: '0300700',
          origin: 0,
          unit: 'UN',
          cClassTrib: null,
          cstIbsCbs: null,
        },
      },
      {
        line: 3,
        kind: 'PRODUCT',
        categoryName: null,
        productName: 'Agua com gas',
        sku: 'AG-1',
        codes: {
          ncm: '22011000',
          cfop: null,
          csosn: null,
          cstIcms: null,
          cest: null,
          origin: null,
          unit: null,
          cClassTrib: null,
          cstIbsCbs: null,
        },
      },
    ]);
  });

  it('aceita virgula, aspas com aspas dentro e quebra de linha dentro de aspas', () => {
    const text =
      'tipo,Categoria,Produto,NCM\n' +
      'categoria,"Pratos, executivos",,21069090\n' +
      'produto,,"Bife ""a cavalo""\ncom ovo",02013000\n' +
      'produto,,Suco,20098990\n';
    const parsed = parseFiscalCodesCsv(text);

    expect(parsed.errors).toEqual([]);
    expect(parsed.delimiter).toBe(',');
    expect(parsed.codeFields).toEqual(['ncm']);
    expect(
      parsed.rows.map((row) => [
        row.line,
        row.categoryName ?? row.productName,
        row.codes,
      ]),
    ).toEqual([
      [2, 'Pratos, executivos', { ncm: '21069090' }],
      [3, 'Bife "a cavalo"\ncom ovo', { ncm: '02013000' }],
      // A quebra dentro de aspas conta linha: o Suco esta na linha 5.
      [5, 'Suco', { ncm: '20098990' }],
    ]);
  });

  it('entende o cabecalho do mundo real: acento, espaco, barra, caixa e apelido', () => {
    const parsed = parseFiscalCodesCsv(
      'Tipo;Categoria;Código;NCM;CST IBS/CBS;cClassTrib;Unid;Origem Mercadoria;EAN;Observação\n' +
        'Produto;;X-10;21069090;000;000001;kg;0;7891000100103;nada\n',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.columns).toEqual([
      'TIPO',
      'CATEGORIA',
      'SKU',
      'NCM',
      'CST_IBS_CBS',
      'CCLASSTRIB',
      'UNIDADE',
      'ORIGEM',
      'GTIN',
    ]);
    expect(parsed.ignoredColumns).toEqual(['Observação']);
    expect(parsed.rows[0]).toEqual({
      line: 2,
      kind: 'PRODUCT',
      categoryName: null,
      productName: null,
      sku: 'X-10',
      codes: {
        ncm: '21069090',
        cstIbsCbs: '000',
        cClassTrib: '000001',
        unit: 'KG',
        origin: 0,
        gtin: '7891000100103',
      },
    });
  });

  it('a coluna ignorada volta so pelo nome, sem controle e cortada', () => {
    const longo = 'Observacao do contador '.repeat(4);
    const parsed = parseFiscalCodesCsv(
      `TIPO;CATEGORIA;NCM;"Obs\u0007\tinterna";${longo}\n` +
        'CATEGORIA;Bebidas;22021000;x;y\n',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.ignoredColumns).toEqual([
      'Obs interna',
      longo.slice(0, 40).trim(),
    ]);
  });

  it('respeita a linha sep= do Excel e conta a linha do arquivo a partir dela', () => {
    const parsed = parseFiscalCodesCsv(
      'sep=,\nTIPO,CATEGORIA,NCM\nCATEGORIA,Doces;e;salgados,1905909\n',
    );
    expect(parsed.delimiter).toBe(',');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toEqual([
      {
        line: 3,
        kind: 'CATEGORY',
        categoryName: 'Doces;e;salgados',
        productName: null,
        sku: null,
        // O zero a esquerda que a planilha comeu volta.
        codes: { ncm: '01905909' },
      },
    ]);
  });

  it('recusa linha por linha, com linha, coluna e motivo, e segue lendo', () => {
    const parsed = parseFiscalCodesCsv(
      `${HEADER}\n` +
        'CATEGORIA;Bebidas;;;22021000;6102;;;;;;;\n' +
        'COMBO;Bebidas;;;22021000;;;;;;;;\n' +
        'CATEGORIA;;;;22021000;;;;;;;;\n' +
        'PRODUTO;Bebidas;;;22021000;;;;;;;;\n' +
        'PRODUTO;;Suco;;2009899;5102;104;;;9;;;\n' +
        'PRODUTO;;Agua;;22011000;;;;;;;;;;extra\n' +
        '\n' +
        'CATEGORIA;Pratos;;;21069090;5102;102;;;0;UN;;\n',
    );
    expect(parsed.errors).toEqual([
      {
        line: 2,
        code: 'CSV_FIELD_INVALID',
        column: 'CFOP',
        field: 'cfop',
        reason: 'CFOP_NOT_INTERNAL_SALE',
      },
      { line: 3, code: 'CSV_TYPE_INVALID', column: 'TIPO' },
      { line: 4, code: 'CSV_CATEGORY_REQUIRED', column: 'CATEGORIA' },
      { line: 5, code: 'CSV_PRODUCT_REQUIRED', column: 'PRODUTO' },
      {
        line: 6,
        code: 'CSV_FIELD_INVALID',
        column: 'CSOSN',
        field: 'csosn',
        reason: 'CSOSN_UNKNOWN',
      },
      {
        line: 6,
        code: 'CSV_FIELD_INVALID',
        column: 'ORIGEM',
        field: 'origin',
        reason: 'ORIGIN_RANGE',
      },
      { line: 7, code: 'CSV_COLUMN_COUNT' },
    ]);
    // A linha em branco nao conta; a valida da linha 9 passa.
    expect(parsed.dataRows).toBe(7);
    expect(parsed.rows.map((row) => row.line)).toEqual([9]);
  });

  it('GTIN e do produto: na linha da categoria e recusado', () => {
    const parsed = parseFiscalCodesCsv(
      'TIPO;CATEGORIA;NCM;GTIN\nCATEGORIA;Bebidas;22021000;7891000100103\n',
    );
    expect(parsed.errors).toEqual([
      { line: 2, code: 'CSV_GTIN_ON_CATEGORY', column: 'GTIN' },
    ]);
  });

  it('o ponto e virgula sobrando no fim da linha nao e coluna a mais', () => {
    const parsed = parseFiscalCodesCsv(
      'TIPO;CATEGORIA;NCM\nCATEGORIA;Bebidas;22021000;;;\n',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
  });

  it('recusa o arquivo inteiro quando nao da para ler: vazio, sem TIPO, sem codigo, aspas abertas', () => {
    const codes = (text: string) =>
      parseFiscalCodesCsv(text).errors.map((issue) => [issue.line, issue.code]);

    expect(codes('')).toEqual([[0, 'CSV_EMPTY']]);
    expect(codes('\uFEFF\r\n\r\n')).toEqual([[0, 'CSV_EMPTY']]);
    expect(codes('TIPO;CATEGORIA;NCM\n')).toEqual([[0, 'CSV_EMPTY']]);
    expect(codes('CATEGORIA;NCM\nBebidas;22021000\n')).toEqual([
      [1, 'CSV_TYPE_COLUMN_MISSING'],
    ]);
    expect(codes('TIPO;CATEGORIA\nCATEGORIA;Bebidas\n')).toEqual([
      [1, 'CSV_NO_CODE_COLUMNS'],
    ]);
    expect(codes('TIPO;NCM;ncm\nCATEGORIA;1;2\n')).toEqual([
      [1, 'CSV_DUPLICATE_COLUMN'],
    ]);
    expect(codes('TIPO;CATEGORIA;NCM\nCATEGORIA;"Bebidas;22021000\n')).toEqual([
      [0, 'CSV_UNCLOSED_QUOTE'],
    ]);
  });

  it('para no teto de tamanho e de linhas antes de casar qualquer coisa', () => {
    expect(
      parseFiscalCodesCsv('x'.repeat(FISCAL_CSV_MAX_TEXT_BYTES + 1)).errors,
    ).toEqual([{ line: 0, code: 'CSV_TOO_LARGE' }]);
    const many = `TIPO;CATEGORIA;NCM\n${'CATEGORIA;A;22021000\n'.repeat(FISCAL_CSV_MAX_ROWS + 1)}`;
    const parsed = parseFiscalCodesCsv(many);
    expect(parsed.errors).toEqual([{ line: 0, code: 'CSV_TOO_MANY_ROWS' }]);
    expect(parsed.rows).toEqual([]);
  });

  it('dobra nomes para casar sem acento, caixa ou espaco duplo', () => {
    expect(foldName('  Pão   de Queijo ')).toBe('pao de queijo');
    expect(foldName('CAFÉ')).toBe(foldName('cafe'));
  });
});
