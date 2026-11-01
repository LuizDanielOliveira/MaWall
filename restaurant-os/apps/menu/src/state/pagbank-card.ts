/**
 * CARTAO PELO PAGBANK — a cifra acontece AQUI, no navegador, e o servidor so
 * recebe o blob.
 *
 * Quando a filial escolhe receber cartao pelo PagBank, a loja carrega o SDK
 * oficial (`assets.pagseguro.com.br`) e chama `PagSeguro.encryptCard` com a
 * chave publica DA CONTA DO RESTAURANTE. O resultado e um blob RSA que so o
 * PagBank abre; numero, validade e CVV nunca saem deste aparelho em claro e
 * nunca chegam a API do MaWall.
 *
 * Diferente do Mercado Pago (Secure Fields em iframe), os digitos passam pelo
 * JavaScript da loja antes da cifra — e o modelo documentado pelo PagBank. Por
 * isso os campos deste trilho nao guardam nada: nada vai para estado global,
 * armazenamento, log ou telemetria, e o formulario descarta os valores assim
 * que a cifra termina.
 */

export const PAGBANK_SDK_URL =
  'https://assets.pagseguro.com.br/checkout-sdk-js/rc/dist/browser/pagseguro.min.js';

const SDK_TIMEOUT_MS = 12_000;

type EncryptResult = {
  encryptedCard?: string;
  hasErrors?: boolean;
  errors?: Array<{ code?: string; message?: string }>;
};

type PagBankSdk = {
  encryptCard(input: {
    publicKey: string;
    holder: string;
    number: string;
    expMonth: string;
    expYear: string;
    securityCode: string;
  }): EncryptResult;
};

let pending: Promise<PagBankSdk> | null = null;

function sdkFrom(): PagBankSdk | null {
  const candidate = (window as unknown as { PagSeguro?: unknown }).PagSeguro;
  return candidate &&
    typeof (candidate as PagBankSdk).encryptCard === 'function'
    ? (candidate as PagBankSdk)
    : null;
}

export function loadPagBankSdk(): Promise<PagBankSdk> {
  const ready = sdkFrom();
  if (ready) return Promise.resolve(ready);
  if (pending) return pending;
  pending = new Promise<PagBankSdk>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = (error: Error | null) => {
      if (timer !== null) clearTimeout(timer);
      const loaded = sdkFrom();
      if (!error && loaded) return resolve(loaded);
      pending = null;
      reject(error ?? new Error('pagbank_sdk_incomplete'));
    };
    const existing = document.querySelector(
      `script[src="${PAGBANK_SDK_URL}"]`,
    ) as HTMLScriptElement | null;
    const script = existing ?? document.createElement('script');
    script.addEventListener('load', () => settle(null), { once: true });
    script.addEventListener(
      'error',
      () => settle(new Error('pagbank_sdk_unreachable')),
      { once: true },
    );
    timer = setTimeout(
      () => settle(new Error('pagbank_sdk_timeout')),
      SDK_TIMEOUT_MS,
    );
    if (!existing) {
      script.src = PAGBANK_SDK_URL;
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return pending;
}

export function onlyDigits(value: string): string {
  return value.replace(/\D+/g, '');
}

/** `4111111111111111` -> `4111 1111 1111 1111` (Amex em 4-6-5). */
export function maskCardNumber(value: string): string {
  const digits = onlyDigits(value).slice(0, 19);
  if (/^3[47]/.test(digits)) {
    return [digits.slice(0, 4), digits.slice(4, 10), digits.slice(10, 15)]
      .filter(Boolean)
      .join(' ');
  }
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** `1228` -> `12/28`. */
export function maskExpiry(value: string): string {
  const digits = onlyDigits(value).slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

export function luhnValid(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let dobra = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let n = digits.charCodeAt(index) - 48;
    if (dobra) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dobra = !dobra;
  }
  return sum % 10 === 0;
}

/** Bandeira pelo BIN, so para desenhar o cartao. Quem decide e o PagBank. */
export function brandOf(value: string): string | null {
  const d = onlyDigits(value);
  if (/^(4011|4312|4389|4514|4576|5041|5066|5067|509|6277|6362|6363|650|6516|6550)/.test(d)) {
    return 'elo';
  }
  if (/^(606282|3841)/.test(d)) return 'hipercard';
  if (/^3[47]/.test(d)) return 'amex';
  if (/^4/.test(d)) return 'visa';
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(d)) return 'master';
  return null;
}

export function expiryValid(value: string, now = new Date()): boolean {
  const match = /^(\d{2})\/(\d{2})$/.exec(value);
  if (!match) return false;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  if (month < 1 || month > 12) return false;
  const fim = new Date(year, month, 1);
  return fim > now;
}

export function cvcValid(value: string, number: string): boolean {
  const tamanho = /^3[47]/.test(onlyDigits(number)) ? 4 : 3;
  return onlyDigits(value).length === tamanho;
}

export type PagBankEncryptOutcome =
  | { ok: true; encrypted: string }
  | { ok: false; reason: 'sdk' | 'tokenize' };

export async function encryptPagBankCard(input: {
  publicKey: string;
  holder: string;
  number: string;
  expiry: string;
  cvc: string;
}): Promise<PagBankEncryptOutcome> {
  let sdk: PagBankSdk;
  try {
    sdk = await loadPagBankSdk();
  } catch {
    return { ok: false, reason: 'sdk' };
  }
  const [mes, ano] = input.expiry.split('/');
  let result: EncryptResult;
  try {
    result = sdk.encryptCard({
      publicKey: input.publicKey,
      holder: input.holder.trim().replace(/\s+/g, ' '),
      number: onlyDigits(input.number),
      expMonth: mes ?? '',
      expYear: `20${ano ?? ''}`,
      securityCode: onlyDigits(input.cvc),
    });
  } catch {
    return { ok: false, reason: 'tokenize' };
  }
  const encrypted =
    typeof result?.encryptedCard === 'string' ? result.encryptedCard.trim() : '';
  if (result?.hasErrors || !encrypted) return { ok: false, reason: 'tokenize' };
  return { ok: true, encrypted };
}
