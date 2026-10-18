import { SaxesParser } from 'saxes';
import { assertFiscalXmlPayload } from './fiscal-xml-storage';

export type VoidXmlIdentity = {
  year: number;
  cnpj: string;
  series: number;
  firstNumber: number;
  lastNumber: number;
  sefazEnvironment: string;
};

/** Parse sem entidades externas. O ano nao vem no JSON da Focus: o XML e a prova. */
export function validateNumberVoidXml(
  bytes: Uint8Array,
  expected: VoidXmlIdentity,
): { protocol: string; receivedAt: Date } {
  const source = assertFiscalXmlPayload(bytes).toString('utf8');
  const ns = 'http://www.portalfiscal.inf.br/nfe';
  const parser = new SaxesParser({ xmlns: true });
  const stack: string[] = [];
  const values = new Map<string, string>();
  let invalid = false;
  parser.on('doctype', () => {
    invalid = true;
  });
  parser.on('error', () => {
    invalid = true;
  });
  parser.on('opentag', (node) => {
    stack.push(node.local);
    if (node.uri !== ns && !stack.includes('Signature')) invalid = true;
    // Interrompe antes de construir caminhos de tamanho crescente. Apenas
    // marcar invalid deixava XML profundo consumir CPU/memoria ate o fim.
    if (stack.length > 30)
      throw new Error('FISCAL_NUMBER_VOID_XML_IDENTITY_INVALID');
    const path = stack.join('/');
    if (values.has(path) && !stack.includes('Signature')) invalid = true;
    values.set(path, '');
  });
  parser.on('text', (value) => {
    const path = stack.join('/');
    values.set(path, (values.get(path) ?? '') + value);
  });
  parser.on('cdata', () => {
    invalid = true;
  });
  parser.on('closetag', () => {
    stack.pop();
  });
  try {
    parser.write(source).close();
  } catch {
    invalid = true;
  }
  const request = 'procInutNFe/inutNFe/infInut/';
  const result = 'procInutNFe/retInutNFe/infInut/';
  const read = (prefix: string, name: string) =>
    values.get(prefix + name)?.trim();
  const fields: Record<string, string> = {
    ano: String(expected.year).slice(2),
    CNPJ: expected.cnpj,
    mod: '65',
    serie: String(expected.series),
    nNFIni: String(expected.firstNumber),
    nNFFin: String(expected.lastNumber),
    tpAmb: expected.sefazEnvironment === 'PRODUCAO' ? '1' : '2',
  };
  for (const [name, value] of Object.entries(fields)) {
    const normalize = (v: string | undefined) =>
      name === 'CNPJ'
        ? v
        : v && /^\d+$/.test(v)
          ? String(Number(v))
          : undefined;
    if (
      normalize(read(request, name)) !== normalize(value) ||
      normalize(read(result, name)) !== normalize(value)
    )
      invalid = true;
  }
  const protocol = read(result, 'nProt');
  const received = read(result, 'dhRecbto');
  if (
    read(result, 'cStat') !== '102' ||
    !protocol ||
    !/^\d{1,20}$/.test(protocol) ||
    !received ||
    !/^\d{4}-\d\d-\d\dT/.test(received) ||
    Number.isNaN(Date.parse(received))
  )
    invalid = true;
  if (invalid) throw new Error('FISCAL_NUMBER_VOID_XML_IDENTITY_INVALID');
  return { protocol: protocol!, receivedAt: new Date(received!) };
}
