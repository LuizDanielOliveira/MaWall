import { SaxesParser } from 'saxes';
import {
  validateNumberVoidXml,
  type VoidXmlIdentity,
} from './fiscal-number-void-xml';

export const VOID_IDENTITY: VoidXmlIdentity = {
  year: 2026,
  cnpj: '11222333000181',
  series: 1,
  firstNumber: 50,
  lastNumber: 60,
  sefazEnvironment: 'HOMOLOGACAO',
};
export function numberVoidXml(identity: VoidXmlIdentity = VOID_IDENTITY) {
  const fields = `<tpAmb>${identity.sefazEnvironment === 'PRODUCAO' ? '1' : '2'}</tpAmb><ano>${String(identity.year).slice(2)}</ano><CNPJ>${identity.cnpj}</CNPJ><mod>65</mod><serie>${identity.series}</serie><nNFIni>${identity.firstNumber}</nNFIni><nNFFin>${identity.lastNumber}</nNFFin>`;
  return Buffer.from(
    `<?xml version="1.0"?><procInutNFe xmlns="http://www.portalfiscal.inf.br/nfe"><inutNFe><infInut>${fields}</infInut></inutNFe><retInutNFe><infInut>${fields}<cStat>102</cStat><nProt>135260000000001</nProt><dhRecbto>${identity.year}-10-17T12:00:00-03:00</dhRecbto></infInut></retInutNFe></procInutNFe>`,
  );
}
describe('identidade do XML de inutilizacao', () => {
  it('aceita profundidade30 e interrompe o parser ao ultrapassar o limite', () => {
    const nested = (levels: number) =>
      Buffer.from(
        numberVoidXml()
          .toString()
          .replace(
            '</procInutNFe>',
            '<a>'.repeat(levels) + '</a>'.repeat(levels) + '</procInutNFe>',
          ),
      );
    // A raiz conta como um nivel; os29 adicionais chegam ao limite exato.
    expect(validateNumberVoidXml(nested(29), VOID_IDENTITY).protocol).toBe(
      '135260000000001',
    );
    const write = jest.spyOn(SaxesParser.prototype, 'write');
    try {
      expect(() => validateNumberVoidXml(nested(3000), VOID_IDENTITY)).toThrow(
        'FISCAL_NUMBER_VOID_XML_IDENTITY_INVALID',
      );
      // Prova que write foi interrompido, sem depender de tempo ou memoria.
      expect(write).toHaveBeenCalledTimes(1);
      expect(write.mock.results[0]?.type).toBe('throw');
    } finally {
      write.mockRestore();
    }
  });
  it('valida autorizacao e protocolo do pedido e resultado do mesmo ano', () => {
    expect(validateNumberVoidXml(numberVoidXml(), VOID_IDENTITY)).toEqual({
      protocol: '135260000000001',
      receivedAt: new Date('2026-10-17T15:00:00Z'),
    });
  });
  it.each([
    { year: 2025 },
    { cnpj: '11444777000161' },
    { series: 2 },
    { firstNumber: 49 },
    { lastNumber: 61 },
    { sefazEnvironment: 'PRODUCAO' },
  ])('recusa XML de outra identidade %j', (override) => {
    expect(() =>
      validateNumberVoidXml(
        numberVoidXml({ ...VOID_IDENTITY, ...override }),
        VOID_IDENTITY,
      ),
    ).toThrow('FISCAL_NUMBER_VOID_XML_IDENTITY_INVALID');
  });
  it.each([
    ['<cStat>102</cStat>', '<cStat>256</cStat>'],
    ['<ano>26</ano>', '<ano>26</ano><ano>25</ano>'],
    [
      '<procInutNFe ',
      '<!DOCTYPE procInutNFe [<!ENTITY secret SYSTEM "file:///etc/passwd">]><procInutNFe ',
    ],
    ['<serie>1</serie>', '<serie><![CDATA[1]]></serie>'],
    ['http://www.portalfiscal.inf.br/nfe', 'https://evil.invalid/nfe'],
  ])(
    'recusa XML ambiguo, sem autorizacao, entidade ou namespace falso',
    (from, to) => {
      expect(() =>
        validateNumberVoidXml(
          Buffer.from(numberVoidXml().toString().replace(from, to)),
          VOID_IDENTITY,
        ),
      ).toThrow();
    },
  );
});
