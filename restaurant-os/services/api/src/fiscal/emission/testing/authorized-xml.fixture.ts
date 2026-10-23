/** Synthetic provider XML: no certificate, customer or live fiscal operation. */
export function authorizedXmlFixture(input: {
  accessKey: string;
  environment?: 'HOMOLOGACAO' | 'PRODUCAO';
  protocol?: string;
  totalCents?: number;
  recipientTaxId?: string | null;
  authorizedAt?: Date;
  quantity?: string;
  changeCents?: number;
}): string {
  const key = input.accessKey;
  const environment = input.environment === 'PRODUCAO' ? '1' : '2';
  const total = ((input.totalCents ?? 2500) / 100).toFixed(2);
  const unitPrice =
    Number(input.quantity ?? 1) === 1
      ? total
      : ((input.totalCents ?? 2500) / 100 / Number(input.quantity)).toFixed(10);
  const change = ((input.changeCents ?? 0) / 100).toFixed(2);
  const paid = (
    ((input.totalCents ?? 2500) + (input.changeCents ?? 0)) /
    100
  ).toFixed(2);
  const recipient = input.recipientTaxId;
  const recipientTag = recipient?.length === 11 ? 'CPF' : 'CNPJ';
  const qr = `https://www.${environment === '2' ? 'homologacao.' : ''}nfce.fazenda.sp.gov.br/qrcode?p=${key}|2|${environment}|1|ABC`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${key}" versao="4.00">
<ide><cUF>${key.slice(0, 2)}</cUF><cNF>${key.slice(35, 43)}</cNF><mod>65</mod><serie>${Number(key.slice(22, 25))}</serie><nNF>${Number(key.slice(25, 34))}</nNF><dhEmi>20${key.slice(2, 4)}-${key.slice(4, 6)}-21T10:00:00-03:00</dhEmi><tpEmis>${key.slice(34, 35)}</tpEmis><cDV>${key.slice(43)}</cDV><tpAmb>${environment}</tpAmb></ide>
<emit><CNPJ>${key.slice(6, 20)}</CNPJ><xNome>Restaurante Original LTDA</xNome><xFant>Casa Original</xFant><enderEmit><xLgr>Rua Original</xLgr><nro>100</nro><xBairro>Centro</xBairro><xMun>Sao Paulo</xMun><UF>SP</UF></enderEmit><IE>123456789</IE></emit>
${recipient ? `<dest><${recipientTag}>${recipient}</${recipientTag}></dest>` : ''}
<det nItem="1"><prod><cProd>XBURGER</cProd><xProd>${environment === '2' ? 'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL' : 'X-Burger Original'}</xProd><uCom>UN</uCom><qCom>${input.quantity ?? '1.0000'}</qCom><vUnCom>${unitPrice}</vUnCom><vProd>${total}</vProd></prod></det>
<total><ICMSTot><vProd>${total}</vProd><vDesc>0.00</vDesc><vOutro>0.00</vOutro><vNF>${total}</vNF><vTotTrib>3.45</vTotTrib></ICMSTot></total>
<pag><detPag><tPag>01</tPag><vPag>${paid}</vPag></detPag><vTroco>${change}</vTroco></pag></infNFe>
<infNFeSupl><qrCode><![CDATA[${qr}]]></qrCode><urlChave>https://www.${environment === '2' ? 'homologacao.' : ''}nfce.fazenda.sp.gov.br/consulta</urlChave></infNFeSupl></NFe>
<protNFe versao="4.00"><infProt><tpAmb>${environment}</tpAmb><chNFe>${key}</chNFe><dhRecbto>${(input.authorizedAt ?? new Date()).toISOString()}</dhRecbto><nProt>${input.protocol ?? '135260000000001'}</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`;
}
