import { brazilPhoneDigits } from '../format.ts';

/**
 * O QUE O CLIENTE JA DIGITOU, GUARDADO NO APARELHO DELE.
 *
 * A assimetria que este modulo corrige: a sacola era persistida com validacao
 * defensiva e fallback de aba anonima (`cart.ts:56-98`), e a IDENTIDADE nao.
 * Nome, telefone e endereco viviam so em `useState`, dentro de componentes que
 * o roteador de passos desmonta — ir ao endereco e voltar ja zerava os campos,
 * e o cliente recorrente (o que sustenta o restaurante) redigitava telefone,
 * nome, CEP e numero em TODO pedido.
 *
 * ISTO E PII, E ELA NAO SAI DAQUI. Nada disto viaja para o servidor por causa
 * deste modulo: o pedido ja mandava nome e telefone no envio, e continua
 * mandando os mesmos campos, na mesma hora. O que muda e so o cliente nao ter
 * de digitar de novo. Por isso existe `forgetCustomer` e por isso a tela mostra
 * o gesto de esquecer — dado no aparelho de outra pessoa precisa ter uma porta
 * de saida visivel, nao um item de menu escondido.
 *
 * CHAVE GLOBAL, e nao por slug como a sacola: a sacola e do PEDIDO (quem pede
 * em dois restaurantes nao pode ver uma vazar na outra), a identidade e da
 * PESSOA — ela tem um telefone so.
 *
 * `storage` e parametro com padrao, e nao `localStorage` direto, por um motivo
 * de prova: a regra que importa aqui e a leitura defensiva, e ela so pode ser
 * medida com um armazenamento que devolve lixo de proposito.
 */

export type StoredAddress = {
  postalCode: string;
  number: string;
  complement: string;
  reference: string;
};

export type CustomerMemory = {
  name: string;
  phone: string;
  /** O ultimo endereco CONFIRMADO. Pino e GPS nao entram — ver abaixo. */
  address: StoredAddress | null;
  /** So `true` autoriza persistir PII neste aparelho. */
  remembered: boolean;
};

/** O minimo do `Storage` que este modulo usa. */
export type MemoryStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY = 'shop:customer:v2';

/**
 * A IDENTIDADE TAMBEM VENCE (LGPD-06, 02/09/2026).
 *
 * Este era o UNICO armazenamento desta loja sem prazo — e o unico com dado
 * pessoal de verdade (nome, telefone e o endereco confirmado). A sacola vence
 * em 24 h (`cart.ts`), o historico em 90 dias (`order-history.ts`) e a
 * transacao do pedido em 7 dias (`public-order-transaction.ts`); so o nome e o
 * telefone ficavam para sempre no aparelho, inclusive no celular emprestado,
 * vendido ou esquecido no balcao.
 *
 * TRINTA DIAS, contados da ULTIMA escrita: quem pede uma vez por mes renova o
 * carimbo sem perceber, e o aparelho abandonado esquece sozinho. Prazo mais
 * curto que o do historico (90 dias) de proposito — o historico guarda token
 * de acompanhamento, que nao identifica ninguem; aqui esta o nome da pessoa.
 *
 * A EXPIRACAO ACONTECE NA LEITURA, como a da sacola e a do historico: o
 * envelope carrega o proprio vencimento e nao existe varredura. Sem tarefa de
 * fundo, sem relogio proprio, e o mesmo comportamento numa aba que nunca foi
 * aberta durante o prazo.
 */
export const CUSTOMER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const EMPTY_CUSTOMER: CustomerMemory = {
  name: '',
  phone: '',
  address: null,
  remembered: false,
};

/**
 * Tetos de tamanho iguais aos dos campos da tela. Sem eles, um valor editado a
 * mao no armazenamento voltaria para dentro de um `input` e dali para o
 * servidor — que tem os proprios limites e recusaria o pedido inteiro, sem o
 * cliente entender por que.
 */
const LIMITS = {
  name: 80,
  phone: 11,
  postalCode: 8,
  number: 12,
  complement: 60,
  reference: 120,
} as const;

function deviceStorage(): MemoryStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // Aba anonima com armazenamento bloqueado. Nao lembrar nada nao pode
    // impedir o pedido — e a mesma decisao da sacola.
    return null;
  }
}

/**
 * O envelope venceu?
 *
 * SEM CARIMBO NAO VENCE, e isso e deliberado: todo aparelho que gravou antes
 * de 02/09/2026 tem envelope sem `expiresAt`, e apagar a identidade de todo
 * mundo no dia do deploy faria o cliente recorrente redigitar tudo por causa
 * de uma mudanca que ele nao pediu. A primeira escrita seguinte carimba, e a
 * partir dali o prazo vale. Mesma promocao silenciosa que o historico faz com
 * o formato antigo (`order-history.ts`).
 *
 * Carimbo ILEGIVEL (texto, NaN, negativo) tambem nao vence pelo mesmo motivo
 * de sempre neste modulo: campo malformado nao pode virar tela quebrada. Quem
 * o reescrever o conserta.
 */
function expired(record: Record<string, unknown>, now: number): boolean {
  const expiresAt = record.expiresAt;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) {
    return false;
  }
  return now >= expiresAt;
}

function textOf(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function addressOf(value: unknown): StoredAddress | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const address: StoredAddress = {
    // Digitos apenas: o CEP e guardado limpo, do mesmo jeito que viaja.
    postalCode: textOf(raw.postalCode, 32)
      .replace(/\D/g, '')
      .slice(0, LIMITS.postalCode),
    number: textOf(raw.number, LIMITS.number),
    complement: textOf(raw.complement, LIMITS.complement),
    reference: textOf(raw.reference, LIMITS.reference),
  };
  // Endereco sem CEP nao serve para nada: nao pre-preenche e nao cota.
  return address.postalCode.length === LIMITS.postalCode ? address : null;
}

/**
 * Le o que esta no aparelho, descartando em silencio o que nao reconhece.
 *
 * Mesma postura da sacola: o conteudo pode ter sido escrito por uma versao
 * anterior do app ou editado a mao. Campo malformado vira vazio — melhor
 * redigitar um campo do que a tela quebrar antes de mostrar o cardapio.
 */
export function readCustomer(
  storage: MemoryStore | null = deviceStorage(),
  now: number = Date.now(),
): CustomerMemory {
  if (!storage) return EMPTY_CUSTOMER;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return EMPTY_CUSTOMER;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_CUSTOMER;
    }
    const record = parsed as Record<string, unknown>;
    if (record.version !== 2 || record.remembered !== true) {
      return EMPTY_CUSTOMER;
    }
    if (expired(record, now)) {
      // Vencido NAO e so "nao devolver": a chave sai do aparelho na mesma
      // leitura. Devolver vazio e deixar o nome no disco seria trocar o
      // sintoma pelo silencio — a PII continuaria la para o proximo dono do
      // aparelho, so que invisivel para a tela.
      storage.removeItem(KEY);
      return EMPTY_CUSTOMER;
    }
    return {
      name: textOf(record.name, LIMITS.name),
      phone: brazilPhoneDigits(textOf(record.phone, 32)).slice(0, LIMITS.phone),
      address: addressOf(record.address),
      remembered: true,
    };
  } catch {
    return EMPTY_CUSTOMER;
  }
}

/**
 * Grava o que mudou por cima do que ja estava.
 *
 * `patch`, e nao objeto inteiro, porque quem escreve o nome (o checkout) e quem
 * escreve o endereco (a tela de entrega) sao telas diferentes e nunca conhecem
 * o estado da outra. Escrever o objeto todo de um lado apagaria o do outro.
 */
export function writeCustomer(
  patch: Partial<CustomerMemory>,
  storage: MemoryStore | null = deviceStorage(),
  remember = false,
  now: number = Date.now(),
): void {
  if (!storage) return;
  try {
    if (!remember) {
      storage.removeItem(KEY);
      return;
    }
    const next: CustomerMemory = { ...readCustomer(storage, now), ...patch };
    // A escrita SEMPRE carimba, e e ela que promove o envelope sem prazo
    // (escrito antes de 02/09/2026) e renova os trinta dias de quem continua
    // pedindo. Mesmo padrao do `rememberOrder` do historico.
    storage.setItem(
      KEY,
      JSON.stringify({
        version: 2,
        remembered: true,
        name: next.name.slice(0, LIMITS.name),
        phone: brazilPhoneDigits(next.phone).slice(0, LIMITS.phone),
        address: next.address ? addressOf(next.address) : null,
        savedAt: now,
        expiresAt: now + CUSTOMER_TTL_MS,
      }),
    );
  } catch {
    // Cota estourada ou armazenamento bloqueado: a memoria vive so nesta aba.
    // Silencioso de proposito — um erro aqui nao pode aparecer no meio de um
    // pedido, porque nao ha nada que o cliente possa fazer a respeito.
  }
}

/** O gesto de esquecer. Apaga tudo, sem deixar meia identidade para tras. */
export function forgetCustomer(
  storage: MemoryStore | null = deviceStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(KEY);
  } catch {
    // Mesmo motivo do `writeCustomer`.
  }
}

/** Ha algo guardado? E o que decide se o gesto de esquecer aparece na tela. */
export function hasStoredCustomer(memory: CustomerMemory): boolean {
  return (
    memory.remembered &&
    (memory.name.trim().length > 0 ||
      memory.phone.length > 0 ||
      memory.address !== null)
  );
}
