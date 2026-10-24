import { FOCUS_NFE_ERROR_KINDS, FocusNfeError } from './focus-nfe.port';
import {
  explainAttemptsExhausted,
  explainBuildError,
  explainFocusError,
  explainMissingCredential,
  explainSefazRefusal,
  explainWithdrawnSale,
  FISCAL_REJECTION_MESSAGE_MAX,
  rejectionDetail,
  type FiscalRejection,
} from './fiscal-rejection';
import { NFCE_BUILD_ERROR, NfceBuildError } from './nfce-payload';

/**
 * A REJEICAO EXPLICADA (nota fiscal F3): toda recusa tem codigo estruturado,
 * dono, retry e uma frase curta, sem acento e sem dado da conta.
 */
const STATUS_CODE = /^[A-Za-z0-9_.-]{1,64}$/u;
const OWNERS = ['BRANCH', 'ACCOUNTANT', 'MAWALL', 'SEFAZ', 'REGULATOR'];

function wellFormed(value: FiscalRejection) {
  expect(value.code).toMatch(STATUS_CODE);
  expect(OWNERS).toContain(value.owner);
  expect(['AUTOMATIC', 'AFTER_FIX']).toContain(value.retry);
  expect(value.message.length).toBeGreaterThan(10);
  expect(value.message.length).toBeLessThanOrEqual(
    FISCAL_REJECTION_MESSAGE_MAX,
  );
  // Sem acento (catraca de i18n da API) e sem digito de CPF/valor.
  expect(value.message).toMatch(/^[\x20-\x7E]+$/u);
}

describe('rejeicao explicada da nota fiscal', () => {
  it.each(['CBS_REFERENCE_RATE_PENDING', 'RTC_2027_REGIME_RULES_PENDING'])(
    'pendencia %s exige publicacao oficial e preserva motivos sem aceitar texto livre',
    (reason) => {
      const value = explainBuildError(
        new NfceBuildError(NFCE_BUILD_ERROR.TAX_PERIOD_BLOCKED, {
          fields: [reason, 'RTC_2027_CALCULATION_PENDING', 'NomeDoCliente'],
        }),
      );
      wellFormed(value);
      expect(value.owner).toBe('REGULATOR');
      expect(value.retry).toBe('AFTER_FIX');
      expect(value.message).toMatch(/publicacao oficial/u);
      expect(value.fields).toEqual([reason, 'RTC_2027_CALCULATION_PENDING']);
    },
  );

  it('pendencia de implementacao continua com MaWall, sem prometer publicacao normativa', () => {
    const value = explainBuildError(
      new NfceBuildError(NFCE_BUILD_ERROR.TAX_PERIOD_BLOCKED, {
        fields: ['RTC_2027_CALCULATION_PENDING'],
      }),
    );
    wellFormed(value);
    expect(value.owner).toBe('MAWALL');
    expect(value.message).toMatch(/Fale com o suporte/u);
    expect(value.fields).toEqual(['RTC_2027_CALCULATION_PENDING']);
  });
  it('toda recusa do montador tem codigo proprio, dono e frase curta', () => {
    for (const code of Object.values(NFCE_BUILD_ERROR)) {
      const value = explainBuildError(new NfceBuildError(code));
      wellFormed(value);
      expect(value.code).toBe(code);
      expect(value.retry).toBe('AFTER_FIX');
    }
  });

  it('o produto sem codigo e do contador, o CPF da entrega e do restaurante', () => {
    expect(
      explainBuildError(
        new NfceBuildError(NFCE_BUILD_ERROR.ITEM_CODES_MISSING, {
          lineIndex: 0,
          fields: ['ncm', 'cfop'],
        }),
      ),
    ).toMatchObject({
      code: 'FISCAL_NFCE_ITEM_CODES_MISSING',
      owner: 'ACCOUNTANT',
      fields: ['ncm', 'cfop'],
    });
    expect(
      explainBuildError(
        new NfceBuildError(NFCE_BUILD_ERROR.DELIVERY_RECIPIENT_REQUIRED),
      ),
    ).toMatchObject({ owner: 'BRANCH', fields: [] });
  });

  it('a recusa do provedor: o repetivel e AUTOMATIC, a definitiva espera correcao', () => {
    for (const kind of FOCUS_NFE_ERROR_KINDS) {
      const error = new FocusNfeError(kind, { fields: ['items[0].cfop'] });
      const value = explainFocusError(error);
      wellFormed(value);
      expect(value.code).toBe(`FOCUS_NFE_${kind}`);
      // A explicacao nunca promete repetir o que o adaptador diz que nao
      // adianta repetir, nem o contrario.
      expect(value.retry === 'AUTOMATIC').toBe(error.retryable);
      expect(value.fields).toEqual(['items[0].cfop']);
    }
    expect(
      explainFocusError(new FocusNfeError('CERTIFICATE_REJECTED')).owner,
    ).toBe('BRANCH');
    expect(explainFocusError(new FocusNfeError('UNAUTHORIZED')).owner).toBe(
      'MAWALL',
    );
  });

  it('a SEFAZ: o cStat conhecido tem frase propria, o desconhecido leva o codigo', () => {
    const atrasada = explainSefazRefusal({
      sefazStatus: '704',
      fields: ['data_emissao'],
    });
    wellFormed(atrasada);
    expect(atrasada).toMatchObject({
      code: 'SEFAZ_704',
      sefazStatus: '704',
      fields: ['data_emissao'],
    });
    const ncm = explainSefazRefusal({ sefazStatus: '778' });
    expect(ncm).toMatchObject({ code: 'SEFAZ_778', owner: 'ACCOUNTANT' });

    const outra = explainSefazRefusal({ sefazStatus: '999' });
    wellFormed(outra);
    expect(outra.code).toBe('SEFAZ_999');
    expect(outra.message).toContain('999');

    expect(explainSefazRefusal({ sefazStatus: null }).code).toBe(
      'SEFAZ_REJECTED',
    );
    expect(
      explainSefazRefusal({ sefazStatus: 'abc', denied: true }),
    ).toMatchObject({ code: 'SEFAZ_DENIED', sefazStatus: null });
  });

  it('SEFAZ fora do ar (108, 109) e hora vencida (704) o MaWall reenvia sozinho; o NCM errado espera o contador', () => {
    for (const status of ['108', '109', '704']) {
      const value = explainSefazRefusal({ sefazStatus: status });
      wellFormed(value);
      expect({ owner: value.owner, retry: value.retry }).toEqual({
        owner: 'SEFAZ',
        retry: 'AUTOMATIC',
      });
      // A frase diz que o MaWall tenta sozinho, nao manda emitir de novo.
      expect(value.message).not.toMatch(/emita de novo/iu);
      expect(value.message).toContain('MaWall');
    }
    for (const status of ['778', '391', '539', '301']) {
      expect(explainSefazRefusal({ sefazStatus: status }).retry).toBe(
        'AFTER_FIX',
      );
    }
    // A denegada nunca se resolve sozinha, mesmo com um cStat AUTOMATIC.
    for (const status of ['999', '108']) {
      expect(
        explainSefazRefusal({ sefazStatus: status, denied: true }).retry,
      ).toBe('AFTER_FIX');
    }
  });

  it('nenhuma frase promete um aviso que nao existe; o que e do MaWall manda falar com o suporte', () => {
    const all = [
      ...Object.values(NFCE_BUILD_ERROR).map((code) =>
        explainBuildError(new NfceBuildError(code)),
      ),
      ...FOCUS_NFE_ERROR_KINDS.map((kind) =>
        explainFocusError(new FocusNfeError(kind)),
      ),
      ...['704', '703', '391', '539', '778', '777', '386', '787', '788']
        .concat(['785', '225', '301', '302', '108', '109'])
        .map((status) => explainSefazRefusal({ sefazStatus: status })),
      explainMissingCredential(),
      explainAttemptsExhausted(),
    ];
    for (const value of all) {
      wellFormed(value);
      expect(value.message).not.toMatch(/viu|avisad/iu);
      // O que so a equipe do MaWall resolve manda falar com o suporte (o
      // pedido de aplicativo e uma informacao, nao um problema a resolver).
      if (
        value.owner === 'MAWALL' &&
        value.retry === 'AFTER_FIX' &&
        value.code !== NFCE_BUILD_ERROR.ORIGIN_OUT_OF_SCOPE
      ) {
        expect(value.message).toMatch(/Fale com o suporte/u);
      }
    }
    expect(explainAttemptsExhausted()).toMatchObject({
      code: 'FISCAL_NFCE_ATTEMPTS_EXHAUSTED',
      owner: 'MAWALL',
      retry: 'AFTER_FIX',
    });
  });

  it('a venda que saiu do plano tem um codigo por motivo, do restaurante, sem pedir suporte', () => {
    const reasons = [
      'CANCELLED',
      'MARKETPLACE',
      'NOTHING_TO_ISSUE',
      'BEFORE_ENABLED',
      'ABANDONED',
    ] as const;
    const codes = reasons.map((reason) => {
      const value = explainWithdrawnSale(reason);
      wellFormed(value);
      expect(value).toMatchObject({
        owner: 'BRANCH',
        retry: 'AFTER_FIX',
        fields: [],
        sefazStatus: null,
      });
      expect(value.code).toMatch(/^FISCAL_NFCE_SALE_/u);
      expect(value.message).not.toMatch(/suporte/u);
      return value.code;
    });
    expect(new Set(codes).size).toBe(reasons.length);
    expect(explainWithdrawnSale('CANCELLED').code).toBe(
      'FISCAL_NFCE_SALE_CANCELLED',
    );
  });

  it('o campo que nao e nome de campo (pode ser um valor) nunca passa', () => {
    const value = explainSefazRefusal({
      sefazStatus: '225',
      fields: [
        'cpf_destinatario',
        '123.456.789-09',
        'Maria Cliente',
        'x'.repeat(81),
      ],
    });
    expect(value.fields).toEqual(['cpf_destinatario']);
  });

  it('preserva nomes internos permitidos em camelCase sem admitir texto livre do provedor', () => {
    const value = explainSefazRefusal({
      sefazStatus: '225',
      fields: [
        'icmsRate',
        'cbsRate',
        'pisCofinsBaseMode',
        'MariaCliente',
        'DadosDoCliente',
      ],
    });
    expect(value.fields).toEqual(['icmsRate', 'cbsRate', 'pisCofinsBaseMode']);
  });

  it('o detalhe do diario e pequeno e so tem codigos', () => {
    const detail = rejectionDetail(
      explainSefazRefusal({ sefazStatus: '778', fields: ['items[0].ncm'] }),
    );
    expect(detail).toEqual({
      code: 'SEFAZ_778',
      owner: 'ACCOUNTANT',
      retry: 'AFTER_FIX',
      fields: ['items[0].ncm'],
      sefazStatus: '778',
    });
    expect(JSON.stringify(detail).length).toBeLessThan(4096);
    expect(rejectionDetail(explainMissingCredential())).toEqual({
      code: 'FISCAL_NFCE_CREDENTIAL_MISSING',
      owner: 'MAWALL',
      retry: 'AFTER_FIX',
    });
  });
});
