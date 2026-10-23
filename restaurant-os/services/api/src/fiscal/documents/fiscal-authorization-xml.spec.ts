import { authorizedXmlFixture } from '../emission/testing/authorized-xml.fixture';
import { validateAuthorizationXml } from './fiscal-authorization-xml';

const key = '35261011222333000181650010000001231123456789';
const identity = {
  accessKey: key,
  sefazEnvironment: 'HOMOLOGACAO',
  authorizationProtocol: '135260000000001',
  number: 123,
  series: 1,
  totalCents: 2500,
  recipientTaxId: null,
};
const xml = authorizedXmlFixture({
  accessKey: key,
  authorizedAt: new Date('2026-10-21T13:00:05Z'),
});
const parse = (source: string, expected = identity) =>
  validateAuthorizationXml(Buffer.from(source), expected);

describe('authorized NFC-e identity and immutable print content', () => {
  it('reads the authorized fields, CDATA QR, fractional quantities and exact protocol', () => {
    expect(parse(xml)).toMatchObject({
      totalCents: 2500,
      approximateTaxesCents: 345,
      protocol: identity.authorizationProtocol,
      authorizedAt: '2026-10-21T13:00:05.000Z',
      emitter: { legalName: 'Restaurante Original LTDA' },
      items: [{ quantity: '1', unit: 'UN' }],
    });
    expect(
      parse(xml.replace('<qCom>1.0000</qCom>', '<qCom>10</qCom>')).items[0]
        .quantity,
    ).toBe('10');
    expect(
      parse(xml.replace('<qCom>1.0000</qCom>', '<qCom>0.1250</qCom>')).items[0]
        .quantity,
    ).toBe('0.125');
  });

  it('accepts a prefixed namespace and a real XMLDSig subtree', () => {
    const signed = xml.replace(
      '</NFe>',
      '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><Reference URI="#NFe' +
        key +
        '"/></SignedInfo></Signature></NFe>',
    );
    expect(parse(signed).accessKey).toBe(key);
    const prefixed = xml
      .replace('xmlns=', 'xmlns:nfe=')
      .replace(/<(\/?)([A-Za-z][A-Za-z0-9]*)(?=[\s>])/gu, '<$1nfe:$2');
    expect(parse(prefixed).accessKey).toBe(key);
  });

  it.each([
    ['exponential number', xml.replace('<nNF>123</nNF>', '<nNF>1.23e2</nNF>')],
    [
      'exponential series',
      xml.replace('<serie>1</serie>', '<serie>1e0</serie>'),
    ],
    [
      'oversized quantity',
      xml.replace(
        '<qCom>1.0000</qCom>',
        '<qCom>' + '9'.repeat(400) + '</qCom>',
      ),
    ],
    [
      'oversized unit price',
      xml.replace(
        '<vUnCom>25.00</vUnCom>',
        '<vUnCom>' + '9'.repeat(400) + '</vUnCom>',
      ),
    ],
    [
      'XML 1.1 control characters',
      xml
        .replace('version="1.0"', 'version="1.1"')
        .replace('<cProd>XBURGER', '<cProd>&#x1b;XBURGER'),
    ],
    ['HTML 200', '<html><body>Gateway error</body></html>'],
    [
      'empty process',
      '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"/>',
    ],
    ['malformed XML', xml.slice(0, -12)],
    [
      'another namespace',
      xml.replace('http://www.portalfiscal.inf.br/nfe', 'urn:fake'),
    ],
    [
      'external entity',
      xml.replace(
        '<nfeProc',
        '<!DOCTYPE nfeProc [<!ENTITY external SYSTEM "file:///etc/passwd">]><nfeProc',
      ),
    ],
    [
      'wrong key',
      xml.replace(
        `<chNFe>${key}`,
        '<chNFe>' + key.replace('00000123', '00000456'),
      ),
    ],
    [
      'wrong issuer',
      xml.replace('<CNPJ>11222333000181', '<CNPJ>11222333000262'),
    ],
    ['wrong model', xml.replace('<mod>65', '<mod>55')],
    ['wrong environment', xml.replace('<tpAmb>2', '<tpAmb>1')],
    [
      'wrong protocol',
      xml.replace('<nProt>135260000000001', '<nProt>135260000000002'),
    ],
    ['refused protocol', xml.replace('<cStat>100', '<cStat>539')],
    ['different total', xml.replace('<vNF>25.00', '<vNF>26.00')],
    [
      'duplicate protocol',
      xml.replace('</infProt>', '<nProt>135260000000001</nProt></infProt>'),
    ],
    [
      'duplicate issuer',
      xml.replace('</emit>', '<CNPJ>11222333000181</CNPJ></emit>'),
    ],
    ['impossible date', xml.replace('2026-10-21T10', '2026-02-30T10')],
    [
      'script QR',
      xml.replace(
        /<!\[CDATA\[[\s\S]*?\]\]>/u,
        '<![CDATA[javascript:alert(1)]]>',
      ),
    ],
    [
      'nested money',
      xml.replace('<vNF>25.00</vNF>', '<vNF><value>25.00</value></vNF>'),
    ],
  ])('rejects %s', (_, source) => {
    expect(() => parse(source)).toThrow(
      'FISCAL_AUTHORIZATION_XML_IDENTITY_INVALID',
    );
  });

  it('rejects fiscal fields that belong to another stored document', () => {
    for (const patch of [
      { series: 2 },
      { number: 124 },
      { recipientTaxId: '12345678909' },
      { sefazEnvironment: 'INVALID' },
      { authorizationProtocol: null },
    ]) {
      expect(() =>
        validateAuthorizationXml(Buffer.from(xml), { ...identity, ...patch }),
      ).toThrow('FISCAL_AUTHORIZATION_XML_IDENTITY_INVALID');
    }
  });
});
