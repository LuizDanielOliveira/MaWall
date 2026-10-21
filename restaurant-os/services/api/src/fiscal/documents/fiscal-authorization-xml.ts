import { SaxesParser } from 'saxes';
import { assertFiscalXmlPayload } from './fiscal-xml-storage';

const NFE_NAMESPACE = 'http://www.portalfiscal.inf.br/nfe';
const SIGNATURE_NAMESPACE = 'http://www.w3.org/2000/09/xmldsig#';
const INVALID = 'FISCAL_AUTHORIZATION_XML_IDENTITY_INVALID';

export type AuthorizationXmlIdentity = {
  accessKey: string | null;
  sefazEnvironment: string;
  authorizationProtocol: string | null;
  number: number | null;
  series: number | null;
  totalCents: number;
  recipientTaxId: string | null;
};

type XmlNode = {
  name: string;
  text: string;
  attributes: Record<string, string>;
  children: XmlNode[];
};

function invalid(): never {
  throw new Error(INVALID);
}

function one(parent: XmlNode, name: string, required = true): XmlNode | null {
  const nodes = parent.children.filter((node) => node.name === name);
  if (nodes.length > 1 || (required && nodes.length !== 1)) invalid();
  return nodes[0] ?? null;
}

function field(parent: XmlNode, name: string, required = true): string {
  const node = one(parent, name, required);
  if (!node) return '';
  const value = node.text.trim();
  if (node.children.length || (required && !value)) invalid();
  return value;
}

function timestamp(value: string): string {
  const match =
    /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,3})?(Z|[+-](0\d|1[0-4]):([0-5]\d))$/.exec(
      value,
    );
  if (!match || !Number.isFinite(Date.parse(value))) invalid();
  const [, year, month, day, , , , , hours, minutes] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() + 1 !== Number(month) ||
    date.getUTCDate() !== Number(day) ||
    (hours === '14' && minutes !== '00')
  )
    invalid();
  return value;
}

function decimal(
  value: string,
  fractionDigits = 2,
  integerDigits = 13,
): string {
  if (
    !new RegExp(
      `^[0-9]{1,${integerDigits}}(?:\\.[0-9]{1,${fractionDigits}})?$`,
      'u',
    ).test(value)
  )
    invalid();
  return value;
}

function cents(value: string): number {
  const [whole, fraction = ''] = decimal(value).split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
  return Number(amount);
}

function safeUrl(value: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      /[^\x21-\x7e]/u.test(value)
    )
      invalid();
    return value;
  } catch {
    return invalid();
  }
}

/**
 * Parse the provider's authorized NFC-e before immutable storage and printing.
 * Identity validation is not SEFAZ homologation or XML signature verification.
 * SAX never resolves external entities; DTDs, extra roots and foreign namespaces
 * are rejected. Limits also apply to documents already present in the bucket.
 */
export function validateAuthorizationXml(
  bytes: Uint8Array,
  expected: AuthorizationXmlIdentity,
) {
  const source = assertFiscalXmlPayload(bytes).toString('utf8');
  const parser = new SaxesParser({ xmlns: true });
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;
  let nodes = 0;
  let signatureDepth = 0;
  parser.on('error', invalid);
  parser.on('doctype', invalid);
  parser.on('xmldecl', (declaration) => {
    if (declaration.version !== '1.0') invalid();
  });
  parser.on('processinginstruction', invalid);
  parser.on('opentag', (tag) => {
    if (++nodes > 50_000 || stack.length >= 40) invalid();
    if (
      tag.local === 'Signature' &&
      tag.uri === SIGNATURE_NAMESPACE &&
      stack.at(-1)?.name === 'NFe'
    )
      signatureDepth = stack.length + 1;
    if (tag.uri !== (signatureDepth ? SIGNATURE_NAMESPACE : NFE_NAMESPACE))
      invalid();
    const node: XmlNode = {
      name: tag.local,
      text: '',
      attributes: {},
      children: [],
    };
    for (const attribute of Object.values(tag.attributes)) {
      if (!attribute.uri) node.attributes[attribute.local] = attribute.value;
    }
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else if (root) invalid();
    else root = node;
    stack.push(node);
  });
  const text = (value: string) => {
    const node = stack.at(-1);
    if (node) node.text += value;
    else if (value.trim()) invalid();
  };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('closetag', () => {
    if (signatureDepth === stack.length) signatureDepth = 0;
    stack.pop();
  });
  try {
    parser.write(source).close();
  } catch {
    invalid();
  }
  if (!root || root.name !== 'nfeProc' || root.attributes.versao !== '4.00')
    invalid();
  const nfe = one(root, 'NFe')!;
  const info = one(nfe, 'infNFe')!;
  const protocolNode = one(root, 'protNFe')!;
  const protocol = one(protocolNode, 'infProt')!;
  const key = expected.accessKey;
  if (
    !key ||
    !/^[0-9]{6}[0-9A-Z]{12}[0-9]{2}65[0-9]{22}$/u.test(key) ||
    info.attributes.Id !== `NFe${key}` ||
    info.attributes.versao !== '4.00' ||
    protocolNode.attributes.versao !== '4.00'
  )
    invalid();
  const ide = one(info, 'ide')!;
  const emitter = one(info, 'emit')!;
  const address = one(emitter, 'enderEmit')!;
  const environment =
    expected.sefazEnvironment === 'PRODUCAO'
      ? '1'
      : expected.sefazEnvironment === 'HOMOLOGACAO'
        ? '2'
        : invalid();
  const issuedAt = timestamp(field(ide, 'dhEmi'));
  const authorizedAt = timestamp(field(protocol, 'dhRecbto'));
  const rawNumber = field(ide, 'nNF');
  const rawSeries = field(ide, 'serie');
  if (!/^[1-9][0-9]{0,8}$/u.test(rawNumber) || !/^[0-9]{1,3}$/u.test(rawSeries))
    invalid();
  const number = Number(rawNumber);
  const series = Number(rawSeries);
  const emissionType = field(ide, 'tpEmis');
  if (
    field(ide, 'mod') !== '65' ||
    field(ide, 'tpAmb') !== environment ||
    field(protocol, 'tpAmb') !== environment ||
    field(protocol, 'chNFe') !== key ||
    field(protocol, 'nProt') !== expected.authorizationProtocol ||
    !/^(?:\d{15}|\d{17})$/u.test(expected.authorizationProtocol ?? '') ||
    !['100', '150'].includes(field(protocol, 'cStat')) ||
    field(emitter, 'CNPJ') !== key.slice(6, 20) ||
    field(ide, 'cUF') !== key.slice(0, 2) ||
    issuedAt.slice(2, 4) + issuedAt.slice(5, 7) !== key.slice(2, 6) ||
    number !== Number(key.slice(25, 34)) ||
    series !== Number(key.slice(22, 25)) ||
    number !== expected.number ||
    series !== expected.series ||
    emissionType !== key.slice(34, 35) ||
    field(ide, 'cNF') !== key.slice(35, 43) ||
    field(ide, 'cDV') !== key.slice(43) ||
    !['1', '9'].includes(emissionType)
  )
    invalid();
  const total = one(info, 'total')!;
  const icmsTotal = one(total, 'ICMSTot')!;
  const totalCents = cents(
    field(total, 'vNFTot', false) || field(icmsTotal, 'vNF'),
  );
  if (totalCents !== expected.totalCents) invalid();
  const destination = one(info, 'dest', false);
  const cpf = destination ? field(destination, 'CPF', false) : '';
  const cnpj = destination ? field(destination, 'CNPJ', false) : '';
  if (
    (cpf && cnpj) ||
    (cpf && !/^\d{11}$/u.test(cpf)) ||
    (cnpj && !/^[0-9A-Z]{12}\d{2}$/u.test(cnpj)) ||
    (cpf || cnpj || null) !== expected.recipientTaxId
  )
    invalid();
  const detailNodes = info.children.filter((node) => node.name === 'det');
  if (!detailNodes.length || detailNodes.length > 990) invalid();
  const items = detailNodes.map((node, index) => {
    if (node.attributes.nItem !== String(index + 1)) invalid();
    const product = one(node, 'prod')!;
    const quantity = decimal(field(product, 'qCom'), 4, 11);
    if (Number(quantity) <= 0) invalid();
    return {
      code: field(product, 'cProd'),
      description: field(product, 'xProd'),
      quantity: quantity.includes('.')
        ? quantity.replace(/0+$/u, '').replace(/\.$/u, '')
        : quantity,
      unit: field(product, 'uCom'),
      unitPrice: decimal(field(product, 'vUnCom'), 10, 11),
      totalCents: cents(field(product, 'vProd')),
    };
  });
  const payment = one(info, 'pag')!;
  const payments = payment.children
    .filter((node) => node.name === 'detPag')
    .map((node) => {
      const code = field(node, 'tPag');
      if (!/^\d{2}$/u.test(code)) invalid();
      return { code, amountCents: cents(field(node, 'vPag')) };
    });
  if (!payments.length || payments.length > 100) invalid();
  const supplement = one(nfe, 'infNFeSupl', false);
  const approximateTaxes = field(icmsTotal, 'vTotTrib', false);
  return {
    accessKey: key,
    number,
    series,
    issuedAt,
    authorizedAt,
    protocol: expected.authorizationProtocol,
    environment: expected.sefazEnvironment as 'HOMOLOGACAO' | 'PRODUCAO',
    emitter: {
      legalName: field(emitter, 'xNome'),
      tradeName: field(emitter, 'xFant', false) || null,
      cnpj: field(emitter, 'CNPJ'),
      stateRegistration: field(emitter, 'IE'),
      address: ['xLgr', 'nro', 'xCpl', 'xBairro']
        .map((name) => field(address, name, name !== 'xCpl'))
        .filter(Boolean)
        .join(', '),
      city: `${field(address, 'xMun')} - ${field(address, 'UF')}`,
    },
    items,
    grossCents: cents(field(icmsTotal, 'vProd')),
    discountCents: cents(field(icmsTotal, 'vDesc')),
    otherCents: cents(field(icmsTotal, 'vOutro')),
    totalCents,
    payments,
    changeCents: cents(field(payment, 'vTroco', false) || '0'),
    consumer: cpf
      ? { kind: 'CPF' as const, value: cpf }
      : cnpj
        ? { kind: 'CNPJ' as const, value: cnpj }
        : null,
    approximateTaxesCents: approximateTaxes ? cents(approximateTaxes) : null,
    consultUrl: supplement
      ? safeUrl(field(supplement, 'urlChave', false))
      : null,
    qrCodeUrl: supplement ? safeUrl(field(supplement, 'qrCode', false)) : null,
  };
}
