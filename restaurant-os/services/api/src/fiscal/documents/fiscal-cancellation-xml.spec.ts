import { validateCancellationXml } from './fiscal-cancellation-xml';

const identity = {
  accessKey: '35261011222333000181650010000010001112345678',
  sefazEnvironment: 'HOMOLOGACAO',
  authorizationProtocol: '135260000000001',
};
const reason = 'Cliente desistiu da compra antes do consumo';
const at = '2026-10-20T12:10:00-03:00';
const fields =
  `<tpAmb>2</tpAmb><chNFe>${identity.accessKey}</chNFe>` +
  '<tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento>';
const xml =
  '<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe">' +
  `<evento><infEvento>${fields}<detEvento>` +
  `<nProt>${identity.authorizationProtocol}</nProt><xJust>${reason}</xJust>` +
  `</detEvento></infEvento></evento><retEvento><infEvento>${fields}` +
  `<cStat>135</cStat><nProt>13526000000000002</nProt>` +
  `<dhRegEvento>${at}</dhRegEvento></infEvento></retEvento></procEventoNFe>`;
const parse = (value = xml) =>
  validateCancellationXml(Buffer.from(value), identity);

describe('identidade do evento de cancelamento', () => {
  it('extrai justificativa, horario com fuso e protocolo sem arredondar', () => {
    expect(parse()).toEqual({
      reason,
      registeredAt: new Date(at),
      protocol: '13526000000000002',
      status: '135',
    });
  });

  it('reconhece o evento ja registrado 155 sem mudar a politica de envio', () => {
    expect(parse(xml.replace('<cStat>135', '<cStat>155')).status).toBe('155');
  });

  it.each([
    ['chave', xml.replace(identity.accessKey, '9'.repeat(44))],
    ['ambiente', xml.replace('<tpAmb>2', '<tpAmb>1')],
    ['tipo de evento', xml.replace('<tpEvento>110111', '<tpEvento>110112')],
    ['sequencia', xml.replace('<nSeqEvento>1', '<nSeqEvento>2')],
    ['protocolo original', xml.replace(identity.authorizationProtocol, '999')],
    ['protocolo do evento', xml.replace('13526000000000002', '123')],
    ['evento nao vinculado', xml.replace('<cStat>135', '<cStat>136')],
    ['hora sem fuso', xml.replace(at, at.slice(0, 19))],
    ['dia inexistente', xml.replace(at, '2026-02-30T12:10:00-03:00')],
    ['fuso invalido', xml.replace(at, '2026-10-20T12:10:00+14:01')],
    ['justificativa ausente', xml.replace(`<xJust>${reason}</xJust>`, '')],
    [
      'campo duplicado',
      xml.replace('<tpAmb>2</tpAmb>', '<tpAmb>2</tpAmb><tpAmb>2</tpAmb>'),
    ],
    [
      'namespace falso',
      xml.replace('http://www.portalfiscal.inf.br/nfe', 'urn:attacker'),
    ],
    [
      'DTD',
      '<!DOCTYPE procEventoNFe [<!ENTITY e SYSTEM "file:///private">]>' + xml,
    ],
    ['CDATA', xml.replace(reason, `<![CDATA[${reason}]]>`)],
    ['profundidade', xml.replace('<evento>', '<evento>' + '<x>'.repeat(31))],
  ])('recusa %s sem aceitar metadados parciais', (_label, value) => {
    expect(() => parse(value)).toThrow(
      'FISCAL_CANCELLATION_XML_IDENTITY_INVALID',
    );
  });
});
