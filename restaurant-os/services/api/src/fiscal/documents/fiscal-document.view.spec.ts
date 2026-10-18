import {
  cancelSecondsLeft,
  displayRecipientTaxId,
  FiscalDocumentShapeError,
  toFiscalDocumentView,
  type FiscalDocumentRow,
} from './fiscal-document.view';

const AUTORIZADA_EM = new Date('2026-10-16T15:00:00.000Z');
const PRAZO = new Date('2026-10-16T15:30:00.000Z');

function linha(extra: Partial<FiscalDocumentRow> = {}): FiscalDocumentRow {
  return {
    id: 'doc-1',
    billId: 'conta-1',
    status: 'AUTHORIZED',
    sefazEnvironment: 'HOMOLOGACAO',
    series: 1,
    number: 123,
    accessKey: '35261011222333000181650010000001231123456789',
    authorizationProtocol: '135260000000001',
    totalCents: 5_900,
    recipientTaxId: '12345678909',
    presenceIndicator: 1,
    statusCode: '100',
    statusMessage: 'Autorizado o uso da NF-e',
    authorizedAt: AUTORIZADA_EM,
    cancellableUntil: PRAZO,
    cancelledAt: null,
    xmlStorageKey: 'fiscal-xml/t/b/2026/10/chave-nfce.xml',
    danfeUrl: 'https://homologacao.focusnfe.com.br/danfe.html',
    qrCodeUrl: 'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode',
    createdAt: AUTORIZADA_EM,
    ...extra,
  };
}

describe('o que a tela ve da nota (F2)', () => {
  it('mascara o CPF como o DANFE da NFC-e e mostra o CNPJ formatado', () => {
    expect(displayRecipientTaxId('12345678909')).toEqual({
      kind: 'CPF',
      display: '***.456.789-**',
    });
    expect(displayRecipientTaxId('11222333000181')).toEqual({
      kind: 'CNPJ',
      display: '11.222.333/0001-81',
    });
    // CNPJ alfanumerico (julho de 2026).
    expect(displayRecipientTaxId('12ABC34501DE35')).toEqual({
      kind: 'CNPJ',
      display: '12.ABC.345/01DE-35',
    });
    expect(displayRecipientTaxId(null)).toBeNull();
    // Fora do formato nao vai para a tela, nem pela metade.
    for (const estranho of ['123.456.789-09', '1234567890', 'abc', '']) {
      expect(displayRecipientTaxId(estranho)).toBeNull();
    }
  });

  it('o CPF inteiro, a chave do XML e o hash nunca saem na visao', () => {
    const visao = toFiscalDocumentView(linha(), AUTORIZADA_EM);
    const texto = JSON.stringify(visao);
    expect(texto).not.toContain('12345678909');
    expect(texto).not.toContain('fiscal-xml/');
    for (const campo of ['recipientTaxId', 'xmlStorageKey', 'xmlSha256']) {
      expect(Object.keys(visao)).not.toContain(campo);
    }
    expect(visao.xmlStored).toBe(true);
    expect(visao.recipient).toEqual({ kind: 'CPF', display: '***.456.789-**' });
    expect(visao.live).toBe(true);
    expect(visao.authorizedAt).toBe('2026-10-16T15:00:00.000Z');
  });

  it('conta o prazo de cancelamento so na autorizada, sem passar de zero', () => {
    const dezMinutosDepois = new Date(AUTORIZADA_EM.getTime() + 10 * 60_000);
    expect(cancelSecondsLeft(linha(), dezMinutosDepois)).toBe(20 * 60);
    // Arredonda para baixo: meio segundo antes do fim ainda e zero inteiro.
    expect(cancelSecondsLeft(linha(), new Date(PRAZO.getTime() - 500))).toBe(0);
    expect(cancelSecondsLeft(linha(), new Date(PRAZO.getTime() + 1))).toBe(0);
    expect(
      cancelSecondsLeft(
        linha({ status: 'CANCELLED', cancelledAt: dezMinutosDepois }),
        AUTORIZADA_EM,
      ),
    ).toBe(0);
    expect(
      cancelSecondsLeft(
        linha({ status: 'PENDING', cancellableUntil: null }),
        AUTORIZADA_EM,
      ),
    ).toBe(0);
  });

  it('a rejeitada nao e viva e nao tem prazo; o XML ausente aparece como ausente', () => {
    const visao = toFiscalDocumentView(
      linha({
        status: 'REJECTED',
        accessKey: null,
        authorizationProtocol: null,
        authorizedAt: null,
        cancellableUntil: null,
        statusCode: '539',
        xmlStorageKey: null,
        recipientTaxId: null,
      }),
      AUTORIZADA_EM,
    );
    expect({
      live: visao.live,
      cancelSecondsLeft: visao.cancelSecondsLeft,
      xmlStored: visao.xmlStored,
      recipient: visao.recipient,
    }).toEqual({
      live: false,
      cancelSecondsLeft: 0,
      xmlStored: false,
      recipient: null,
    });
  });

  it('situacao ou ambiente desconhecido falha alto, nao vira tela errada', () => {
    expect(() =>
      toFiscalDocumentView(linha({ status: 'EMITIDA' }), AUTORIZADA_EM),
    ).toThrow(FiscalDocumentShapeError);
    expect(() =>
      toFiscalDocumentView(
        linha({ sefazEnvironment: 'SANDBOX' }),
        AUTORIZADA_EM,
      ),
    ).toThrow(FiscalDocumentShapeError);
  });
});
