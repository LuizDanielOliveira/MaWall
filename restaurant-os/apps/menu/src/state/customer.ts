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
 *
 * ===========================================================================
 * v3 — ENDERECOS SALVOS COM ETIQUETA (Loja App v5, onda 0, 29/09/2026)
 * ===========================================================================
 *
 * O app desenhado tem "Meus enderecos" (tela de conta, D25) e o checkout
 * escolhe entre "Casa", "Trabalho"... em vez de redigitar o CEP. Ate a v2 o
 * aparelho lembrava UM endereco — o ultimo confirmado — e ele continua aqui
 * (`address`), porque e o que pre-preenche a tela de entrega sem perguntar
 * nada. O que a v3 acrescenta e uma LISTA curta e etiquetada (`addresses`,
 * no maximo `MAX_SAVED_ADDRESSES`), gerida pela tela de conta e pela tela de
 * entrega ("salvar este endereco como...").
 *
 * TRES, E NAO MAIS. Uma agenda de enderecos ilimitada num aparelho e um
 * cadastro de outras pessoas (o cliente que pede para a mae, para o
 * escritorio, para a namorada) — e a LGPD nao muda porque o dado esta no
 * celular dele. Tres cobre casa, trabalho e um terceiro; o resto se digita.
 *
 * MESMAS REGRAS DO RESTO DO MODULO: pino e GPS nao entram (o servidor os
 * recalcula a cada cotacao), CEP incompleto e descartado, complemento e
 * referencia tem o mesmo teto dos campos da tela, e TUDO vence junto nos
 * trinta dias.
 *
 * A MIGRACAO v2 → v3 ACONTECE NA LEITURA, SEM APAGAR NADA. O envelope v2
 * (`shop:customer:v2`) e lido como sempre e volta com `addresses: []` — o
 * `address` confirmado NAO vira entrada da lista sozinho, porque uma etiqueta
 * inventada ("Casa"?) seria mentira em metade dos casos. A primeira ESCRITA
 * grava o envelope v3 na chave nova (`shop:customer:v3`) e apaga a antiga; ate
 * ela acontecer, a chave v2 conserva seu formato e recebe um prazo caso
 * ainda nao tenha um — assim um rollback tambem respeita o vencimento.
 * Depois da primeira escrita v3
 * um bundle antigo nao ve mais nada (a chave dele sumiu): e a mesma perda que
 * a expiracao de trinta dias ja impoe, e o cliente redigita nome e telefone.
 */

export type StoredAddress = {
  postalCode: string;
  number: string;
  complement: string;
  reference: string;
};

/**
 * Um endereco da agenda do aparelho. `id` e opaco e so serve para a tela
 * escolher/remover sem comparar CEP+numero; `label` e o nome que a pessoa deu.
 */
export type SavedAddress = StoredAddress & {
  id: string;
  label: string;
};

export type CustomerMemory = {
  name: string;
  phone: string;
  /** O ultimo endereco CONFIRMADO. Pino e GPS nao entram — ver abaixo. */
  address: StoredAddress | null;
  /** So `true` autoriza persistir PII neste aparelho. */
  remembered: boolean;
  /** A agenda etiquetada (v3). Vazia em aparelho novo e em envelope v2. */
  addresses: SavedAddress[];
};

/** O minimo do `Storage` que este modulo usa. */
export type MemoryStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** A chave do envelope v3. */
const KEY = 'shop:customer:v3';
/** A chave v2 recebe prazo na leitura e sai na primeira escrita v3. */
const LEGACY_KEY = 'shop:customer:v2';

/** Teto da agenda de enderecos. Ver o cabecalho: tres, e nao mais. */
export const MAX_SAVED_ADDRESSES = 3;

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
  addresses: [],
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
  /** A etiqueta e um chip na tela ("Casa", "Trabalho", "Casa da mae"). */
  label: 24,
  /** O id e opaco; um UUID tem 36. Mais que isso e lixo editado a mao. */
  id: 64,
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
 * Um legado sem prazo recebe trinta dias a partir da escrita conhecida ou,
 * sem essa referencia, da primeira leitura. O prazo e persistido antes de
 * devolver a identidade: abrir a loja novamente nao pode renova-lo.
 */
function expiryOf(record: Record<string, unknown>, now: number): number {
  const expiresAt = record.expiresAt;
  if (typeof expiresAt === 'number' && Number.isFinite(expiresAt)) return expiresAt;
  const savedAt = record.savedAt;
  const start = typeof savedAt === 'number' && Number.isFinite(savedAt) && savedAt >= 0 && savedAt <= now
    ? savedAt : now;
  return start + CUSTOMER_TTL_MS;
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
 * Uma entrada da agenda, saneada campo a campo. Sem `id`, sem etiqueta ou sem
 * CEP completo ela nao existe: a tela nao tem como mostrar um chip sem nome
 * nem como remover uma entrada que nao se distingue das outras.
 */
function savedAddressOf(value: unknown): SavedAddress | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const address = addressOf(raw);
  const id = textOf(raw.id, LIMITS.id).trim();
  const label = textOf(raw.label, LIMITS.label).trim();
  if (!address || !id || !label) return null;
  return { id, label, ...address };
}

/**
 * A agenda inteira, saneada: entradas invalidas somem em silencio, ids
 * repetidos ficam com a PRIMEIRA ocorrencia, e o que passar do teto e cortado
 * — um envelope editado a mao com trinta enderecos nao pode virar uma tela
 * de conta com trinta chips.
 */
function addressesOf(value: unknown): SavedAddress[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const list: SavedAddress[] = [];
  for (const entry of value) {
    const saved = savedAddressOf(entry);
    if (!saved || seen.has(saved.id)) continue;
    seen.add(saved.id);
    list.push(saved);
    if (list.length === MAX_SAVED_ADDRESSES) break;
  }
  return list;
}

/**
 * Le e sanea um envelope (v2 ou v3) ja parseado. `null` = nao e um envelope
 * que este modulo reconheca — quem chama decide entre "vazio" e "tentar a
 * outra chave".
 */
function memoryOf(
  record: Record<string, unknown>,
  version: 2 | 3,
): CustomerMemory | null {
  if (record.version !== version || record.remembered !== true) return null;
  return {
    name: textOf(record.name, LIMITS.name),
    phone: brazilPhoneDigits(textOf(record.phone, 32)).slice(0, LIMITS.phone),
    address: addressOf(record.address),
    remembered: true,
    // No envelope v2 a chave nao existe e a agenda nasce vazia — a migracao.
    addresses: version === 3 ? addressesOf(record.addresses) : [],
  };
}

function parseEnvelope(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

/**
 * Le o que esta no aparelho, descartando em silencio o que nao reconhece.
 *
 * Mesma postura da sacola: o conteudo pode ter sido escrito por uma versao
 * anterior do app ou editado a mao. Campo malformado vira vazio — melhor
 * redigitar um campo do que a tela quebrar antes de mostrar o cardapio.
 *
 * ORDEM DAS CHAVES: v3 primeiro; so na ausencia dela a v2. Um aparelho que ja
 * escreveu v3 nao tem mais a v2 (a escrita apaga), entao na pratica cada
 * aparelho le uma so — a ordem importa apenas no instante da migracao.
 */
export function readCustomer(
  storage: MemoryStore | null = deviceStorage(),
  now: number = Date.now(),
): CustomerMemory {
  if (!storage) return EMPTY_CUSTOMER;
  try {
    for (const [key, version] of [
      [KEY, 3],
      [LEGACY_KEY, 2],
    ] as const) {
      const record = parseEnvelope(storage.getItem(key));
      if (!record) continue;
      const memory = memoryOf(record, version);
      if (!memory) return EMPTY_CUSTOMER;
      const expiresAt = expiryOf(record, now);
      if (now >= expiresAt) {
        // Vencido NAO e so "nao devolver": a chave sai do aparelho na mesma
        // leitura. Devolver vazio e deixar o nome no disco seria trocar o
        // sintoma pelo silencio — a PII continuaria la para o proximo dono do
        // aparelho, so que invisivel para a tela.
        // A v2 residual nao pode reaparecer depois de a v3 vencer.
        forgetCustomer(storage);
        return EMPTY_CUSTOMER;
      }
      if (record.expiresAt !== expiresAt) {
        storage.setItem(key, JSON.stringify({
          version,
          ...memory,
          savedAt: expiresAt - CUSTOMER_TTL_MS,
          expiresAt,
        }));
      }
      return memory;
    }
    return EMPTY_CUSTOMER;
  } catch {
    // JSON ilegivel ou prazo que nao pode ser fixado nao deve reter PII.
    forgetCustomer(storage);
    return EMPTY_CUSTOMER;
  }
}

/**
 * Grava o que mudou por cima do que ja estava.
 *
 * `patch`, e nao objeto inteiro, porque quem escreve o nome (o checkout) e quem
 * escreve o endereco (a tela de entrega) sao telas diferentes e nunca conhecem
 * o estado da outra. Escrever o objeto todo de um lado apagaria o do outro.
 * A agenda (`addresses`) segue a mesma regra: quem a edita manda a lista
 * inteira que quer ver gravada — ver `upsertSavedAddress`/`removeSavedAddress`.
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
      forgetCustomer(storage);
      return;
    }
    const next: CustomerMemory = { ...readCustomer(storage, now), ...patch };
    // A escrita SEMPRE carimba, migra o v2 para o v3 e renova os trinta
    // dias de quem continua pedindo. Mesmo padrao do `rememberOrder`.
    storage.setItem(
      KEY,
      JSON.stringify({
        version: 3,
        remembered: true,
        name: next.name.slice(0, LIMITS.name),
        phone: brazilPhoneDigits(next.phone).slice(0, LIMITS.phone),
        address: next.address ? addressOf(next.address) : null,
        addresses: addressesOf(next.addresses),
        savedAt: now,
        expiresAt: now + CUSTOMER_TTL_MS,
      }),
    );
    // A chave antiga sai DEPOIS de a nova existir: se o `setItem` acima
    // levantar (cota), o aparelho continua com a memoria v2 inteira.
    storage.removeItem(LEGACY_KEY);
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
    storage.removeItem(LEGACY_KEY);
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
      memory.address !== null ||
      memory.addresses.length > 0)
  );
}

/**
 * Um id opaco para a entrada nova da agenda. UUID quando o navegador o da;
 * senao, relogio + sorteio — so precisa ser distinto dentro de uma lista de
 * tres.
 */
export function newSavedAddressId(): string {
  const random = globalThis.crypto;
  if (random && typeof random.randomUUID === 'function') {
    return random.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * A agenda com uma entrada acrescentada ou atualizada — PURA, sem tocar o
 * armazenamento: quem chama grava com `writeCustomer({ addresses })`.
 *
 * Entrada com `id` conhecido substitui a antiga NO MESMO LUGAR (editar
 * "Trabalho" nao o manda para o fim). Entrada nova entra no FIM; se a agenda
 * ja esta cheia, a mais ANTIGA sai — a tela avisa antes, mas a regra mora aqui
 * para o envelope nunca passar do teto por caminho nenhum. Entrada invalida
 * (sem etiqueta, sem CEP completo) devolve a lista como estava.
 */
export function upsertSavedAddress(
  list: readonly SavedAddress[],
  entry: SavedAddress,
): SavedAddress[] {
  const saved = savedAddressOf(entry);
  if (!saved) return [...list];
  const index = list.findIndex((item) => item.id === saved.id);
  if (index >= 0) {
    return list.map((item, at) => (at === index ? saved : item));
  }
  return [...list, saved].slice(-MAX_SAVED_ADDRESSES);
}

/** A agenda sem a entrada `id`. Id desconhecido devolve a lista igual. */
export function removeSavedAddress(
  list: readonly SavedAddress[],
  id: string,
): SavedAddress[] {
  return list.filter((item) => item.id !== id);
}
