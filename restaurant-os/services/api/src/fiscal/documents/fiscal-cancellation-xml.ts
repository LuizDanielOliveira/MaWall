import { SaxesParser } from 'saxes';
import { assertFiscalXmlPayload } from './fiscal-xml-storage';

export type CancellationXmlIdentity = {
  accessKey: string;
  sefazEnvironment: string;
  authorizationProtocol: string | null;
};

function validTimestamp(value: string): boolean {
  const match =
    /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,3})?(?:Z|[+-](0\d|1[0-4]):([0-5]\d))$/.exec(
      value,
    );
  if (!match || Number.isNaN(Date.parse(value))) return false;
  const [, year, month, day, , , , offsetHours, offsetMinutes] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() + 1 === Number(month) &&
    date.getUTCDate() === Number(day) &&
    (offsetHours !== '14' || offsetMinutes === '00')
  );
}

/** Metadata from the registered cancellation event, never from a retry's reason. */
export function validateCancellationXml(
  bytes: Uint8Array,
  expected: CancellationXmlIdentity,
): { reason: string; registeredAt: Date; protocol: string; status: string } {
  const source = assertFiscalXmlPayload(bytes).toString('utf8');
  const parser = new SaxesParser({ xmlns: true });
  const stack: string[] = [];
  const values = new Map<string, string>();
  let invalid = false;
  const reject = () => {
    invalid = true;
  };
  parser.on('doctype', reject);
  parser.on('error', reject);
  parser.on('cdata', reject);
  parser.on('opentag', (node) => {
    stack.push(node.local);
    if (stack.length > 30)
      throw new Error('FISCAL_CANCELLATION_XML_IDENTITY_INVALID');
    if (
      node.uri !== 'http://www.portalfiscal.inf.br/nfe' &&
      !stack.includes('Signature')
    )
      invalid = true;
    const path = stack.join('/');
    if (values.has(path) && !stack.includes('Signature')) invalid = true;
    values.set(path, '');
  });
  parser.on('text', (value) => {
    const path = stack.join('/');
    values.set(path, (values.get(path) ?? '') + value);
  });
  parser.on('closetag', () => {
    stack.pop();
  });
  try {
    parser.write(source).close();
  } catch {
    invalid = true;
  }
  const request = 'procEventoNFe/evento/infEvento/';
  const result = 'procEventoNFe/retEvento/infEvento/';
  const read = (prefix: string, field: string) =>
    values.get(prefix + field)?.trim();
  const fields = {
    chNFe: expected.accessKey,
    tpAmb: expected.sefazEnvironment === 'PRODUCAO' ? '1' : '2',
    tpEvento: '110111',
    nSeqEvento: '1',
  };
  for (const [field, value] of Object.entries(fields)) {
    if (read(request, field) !== value || read(result, field) !== value)
      invalid = true;
  }
  if (
    expected.authorizationProtocol &&
    read(request, 'detEvento/nProt') !== expected.authorizationProtocol
  )
    invalid = true;
  const reason = read(request, 'detEvento/xJust');
  const protocol = read(result, 'nProt');
  const registeredAt = read(result, 'dhRegEvento');
  const status = read(result, 'cStat');
  if (
    !reason ||
    reason.length < 15 ||
    reason.length > 255 ||
    !protocol ||
    !/^(?:\d{15}|\d{17})$/.test(protocol) ||
    !registeredAt ||
    !validTimestamp(registeredAt) ||
    !status ||
    !['135', '155'].includes(status)
  )
    invalid = true;
  if (invalid) throw new Error('FISCAL_CANCELLATION_XML_IDENTITY_INVALID');
  return {
    reason: reason!,
    registeredAt: new Date(registeredAt!),
    protocol: protocol!,
    status: status!,
  };
}
