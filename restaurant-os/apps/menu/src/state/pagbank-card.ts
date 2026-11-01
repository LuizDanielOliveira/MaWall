/**
 * CARTAO PELO PAGBANK — a cifra acontece AQUI, no navegador, e o servidor so
 * recebe o blob.
 *
 * Quando a filial escolhe receber cartao pelo PagBank, a loja carrega o SDK
 * oficial (`assets.pagseguro.com.br`) e chama `PagSeguro.encryptCard` com a
 * chave publica DA CONTA DO RESTAURANTE. O resultado e um blob RSA que so o
 * PagBank abre; numero, validade e CVV nunca chegam a API do MaWall.
 *
 * Diferente do Mercado Pago (iframes), os digitos passam pelo JavaScript da
 * loja antes da cifra — o modelo documentado pelo PagBank. Nada daqui vai para
 * estado global, armazenamento, log ou telemetria.
 *
 * ENXUTO DE PROPOSITO: o teto de bytes da loja e apertado, e a validacao fina
 * (Luhn, bandeira) e do proprio SDK — `encryptCard` devolve `hasErrors` para
 * numero, validade ou CVV invalidos, e a tela trata como "confira o cartao".
 */

export const PAGBANK_SDK_URL =
  'https://assets.pagseguro.com.br/checkout-sdk-js/rc/dist/browser/pagseguro.min.js';

type PagBankSdk = {
  encryptCard(input: Record<string, string>): {
    encryptedCard?: string;
    hasErrors?: boolean;
  };
};

let pending: Promise<PagBankSdk> | null = null;

const sdkFrom = () =>
  (window as unknown as { PagSeguro?: PagBankSdk }).PagSeguro;

export function loadPagBankSdk(): Promise<PagBankSdk> {
  const ready = sdkFrom();
  if (ready) return Promise.resolve(ready);
  pending ??= new Promise<PagBankSdk>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => { pending = null; reject(new Error('pagbank_sdk')); };
    const timer = setTimeout(fail, 12_000);
    script.onload = () => { clearTimeout(timer); const sdk = sdkFrom(); if (sdk) resolve(sdk); else fail(); };
    script.onerror = () => { clearTimeout(timer); fail(); };
    script.src = PAGBANK_SDK_URL;
    script.async = true;
    document.head.appendChild(script);
  });
  return pending;
}

export const onlyDigits = (value: string) => value.replace(/\D+/g, '');

/** `4111111111111111` -> `4111 1111 1111 1111`. */
export const maskCardNumber = (value: string) =>
  onlyDigits(value).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');

/** `1228` -> `12/28`. */
export function maskExpiry(value: string): string {
  const digits = onlyDigits(value).slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

/** Forma, nao veracidade: quem confere o cartao e o SDK e o emissor. */
export const numberLooksValid = (value: string) =>
  /^\d{13,19}$/.test(onlyDigits(value));

export function expiryValid(value: string, now = new Date()): boolean {
  const match = /^(\d\d)\/(\d\d)$/.exec(value);
  const month = Number(match?.[1]);
  return Boolean(match) && month >= 1 && month <= 12 &&
    new Date(2000 + Number(match?.[2]), month, 1) > now;
}

export const cvcValid = (value: string) => /^\d{3,4}$/.test(value);

/** Bandeira pelo BIN, so para desenhar o cartao. */
export function brandOf(value: string): string | null {
  const d = onlyDigits(value);
  return /^3[47]/.test(d) ? 'amex' : /^4/.test(d) ? 'visa' : /^(5[1-5]|2[2-7])/.test(d) ? 'master' : null;
}

export async function encryptPagBankCard(input: {
  publicKey: string;
  holder: string;
  number: string;
  expiry: string;
  cvc: string;
}): Promise<{ ok: true; encrypted: string } | { ok: false; reason: 'sdk' | 'tokenize' }> {
  let sdk: PagBankSdk;
  try {
    sdk = await loadPagBankSdk();
  } catch {
    return { ok: false, reason: 'sdk' };
  }
  const [month, year] = input.expiry.split('/');
  try {
    const result = sdk.encryptCard({
      publicKey: input.publicKey,
      holder: input.holder.trim().replace(/\s+/g, ' '),
      number: onlyDigits(input.number),
      expMonth: month ?? '',
      expYear: `20${year ?? ''}`,
      securityCode: input.cvc,
    });
    const encrypted = result?.encryptedCard?.trim();
    return !result?.hasErrors && encrypted
      ? { ok: true, encrypted }
      : { ok: false, reason: 'tokenize' };
  } catch {
    return { ok: false, reason: 'tokenize' };
  }
}
