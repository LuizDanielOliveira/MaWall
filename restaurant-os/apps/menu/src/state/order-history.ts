import type { MenuItem } from '../api';
import type { CartLine } from './cart.ts';
import { allSatisfied, configuredUnitCents, fromChoices, groupStates } from './modifiers.ts';

/**
 * ===========================================================================
 * D3 — "PEDIR DE NOVO", SEM CRIAR CONTA E SEM CRIAR BASE DE DADOS PESSOAIS.
 * ===========================================================================
 *
 * O QUE ESTE MODULO E: uma lista dos ultimos pedidos DESTE APARELHO, guardada
 * neste aparelho. Cada entrada tem o slug da loja, o token opaco de
 * acompanhamento (que o servidor emitiu e que o cliente ja tem na URL) e um
 * resumo do que foi pedido — o suficiente para reconstruir a sacola.
 *
 * O QUE ELE NAO E, E POR QUE ISSO E DELIBERADO. O plano (D3) tem duas metades e
 * so esta esta feita. A outra — ligar o pedido a um `Customer` no servidor, por
 * telefone normalizado — cria exatamente a base de dados pessoais que o plano
 * irmao das entregas recusa no item 9 do "o que nao vai ser feito", e a
 * contradicao entre os dois documentos e nomeada em §8.2/K7: e DECISAO DO DONO,
 * nao escolha de quem programa. Enquanto ela nao acontece, nada aqui viaja para
 * o servidor.
 *
 * TAMBEM NAO EXISTE BUSCA POR TELEFONE, e a razao esta escrita no proprio
 * controller do storefront: telefone e indexado e enumeravel, e um formulario
 * "digite seu telefone para ver seus pedidos" e um dump da agenda de clientes da
 * loja para quem tiver paciencia de contar ate 99999999999. O que substitui essa
 * busca e este arquivo mais o token na URL — quem tem o aparelho ve os pedidos
 * do aparelho, e quem tem o link ve o pedido do link.
 *
 * O TOKEN E GUARDADO, e essa e a unica decisao aqui com consequencia de
 * privacidade. Ele ja vive na barra de enderecos e no historico do navegador
 * (`/pedir/:slug/p/:token`), entao guarda-lo em `localStorage` nao amplia a
 * superficie: quem tem o aparelho desbloqueado ja tinha o historico. O ganho e
 * concreto — sem ele, quem limpa a aba perde o acompanhamento de um pedido que
 * ainda esta na cozinha. `forgetOrders` existe pelo mesmo motivo que
 * `forgetCustomer`: dado no aparelho de uma pessoa precisa de porta de saida
 * visivel.
 */

/** Uma linha do pedido antigo, do jeito que ela volta para a sacola. */
export type HistoryLine = {
  productId: string;
  name: string;
  quantity: number;
  note: string | null;
  modifiers: Array<{ modifierId: string; quantity: number }>;
};

export type PastOrder = {
  slug: string;
  /** Token opaco do acompanhamento. E o que reabre `/pedir/:slug/p/:token`. */
  token: string;
  /** Epoch em ms. Usado so para ordenar e para mostrar a data. */
  placedAt: number;
  /** O total que o SERVIDOR devolveu. Nunca recalculado aqui. */
  totalCents: number;
  lines: HistoryLine[];
};

export type MemoryStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY = 'shop:orders:v1';

/**
 * QUANTOS PEDIDOS FICAM. Cinco, e o numero tem motivo dos dois lados:
 *
 *  - para menos, o cliente que pede toda semana perde o pedido de sempre — que
 *    e justamente o unico que "pedir de novo" precisa alcancar;
 *  - para mais, a lista vira arquivo. `localStorage` tem cota por origem
 *    (tipicamente 5 MB) COMPARTILHADA com a sacola: um historico que cresce sem
 *    limite acaba fazendo o `setItem` da SACOLA levantar `QuotaExceededError`,
 *    e ai o cliente perde o pedido que esta montando agora por causa de um que
 *    ele fez em marco.
 */
const MAX_ORDERS = 5;

/**
 * O HISTORICO NAO E PARA SEMPRE (§29.8). Noventa dias contados da ultima
 * escrita — quem pede toda semana renova o carimbo sem perceber; o aparelho
 * emprestado ou vendido nao carrega os tokens de acompanhamento de um ano
 * atras. A expiracao acontece NA LEITURA, como a da sacola: o envelope leva o
 * proprio vencimento e nao existe varredura.
 */
export const HISTORY_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/** Tetos por linha. Ver `sanitizeLine`. */
const LIMITS = {
  slug: 50,
  token: 128,
  name: 120,
  note: 280,
  lines: 30,
  modifiers: 20,
  quantity: 20,
} as const;

function deviceStorage(): MemoryStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // Aba anonima com armazenamento bloqueado — a mesma decisao da sacola e da
    // identidade: nao lembrar nada nao pode impedir o pedido.
    return null;
  }
}

function textOf(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function intOf(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(Math.max(0, Math.trunc(value)), max);
}

/**
 * Uma linha lida do armazenamento, saneada — ou `null`.
 *
 * O CUSTO DE NAO FAZER ISTO nao e a tela quebrar: e o pedido ser RECUSADO no
 * envio. "Pedir de novo" reconstroi a sacola e manda os mesmos ids ao servidor,
 * que valida quantidade, tamanho de observacao e complementos. Uma quantidade
 * de 9999 vinda de um armazenamento editado a mao (ou de uma versao futura do
 * app com outro formato) faria o cliente levar um 400 no fim do formulario, sem
 * nada na tela explicando de onde veio o numero.
 */
function sanitizeLine(value: unknown): HistoryLine | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const productId = textOf(raw.productId, 64);
  const quantity = intOf(raw.quantity, LIMITS.quantity);
  if (!productId || quantity < 1) return null;

  const modifiers = Array.isArray(raw.modifiers)
    ? raw.modifiers
        .slice(0, LIMITS.modifiers)
        .map((choice) => {
          const item = (choice ?? {}) as Record<string, unknown>;
          const modifierId = textOf(item.modifierId, 64);
          const chosen = intOf(item.quantity, LIMITS.quantity);
          return modifierId && chosen >= 1 ? { modifierId, quantity: chosen } : null;
        })
        .filter((choice): choice is { modifierId: string; quantity: number } =>
          Boolean(choice),
        )
    : [];

  return {
    productId,
    name: textOf(raw.name, LIMITS.name),
    quantity,
    note: textOf(raw.note, LIMITS.note) || null,
    modifiers,
  };
}

function sanitizeOrder(value: unknown): PastOrder | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const slug = textOf(raw.slug, LIMITS.slug);
  const token = textOf(raw.token, LIMITS.token);
  // Sem slug ou sem token a entrada nao serve para nada: nao reabre o
  // acompanhamento e nao sabe de qual loja e a sacola.
  if (!slug || !token) return null;

  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .slice(0, LIMITS.lines)
        .map(sanitizeLine)
        .filter((line): line is HistoryLine => line !== null)
    : [];

  return {
    slug,
    token,
    placedAt: intOf(raw.placedAt, Number.MAX_SAFE_INTEGER),
    totalCents: intOf(raw.totalCents, 100_000_000),
    lines,
  };
}

/**
 * Le o historico do aparelho. Descarta em silencio o que nao reconhece.
 *
 * `slug` OPCIONAL: sem ele volta tudo (a tela "meus pedidos" de uma loja so
 * mostra os dela, mas o modulo nao decide isso). Com ele, filtra — e o filtro
 * mora aqui, e nao no componente, para que "pedido de outro restaurante nao
 * aparece nesta loja" seja uma regra com teste em vez de um `.filter` solto que
 * alguem apaga refatorando.
 */
export function readOrders(
  slug?: string,
  storage: MemoryStore | null = deviceStorage(),
  now: number = Date.now(),
): PastOrder[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    // O array legado recebe prazo UMA vez, na primeira leitura. Abrir a loja
    // novamente nao renova esse prazo nem perde acompanhamentos ainda ativos.
    const entries = Array.isArray(parsed)
      ? parsed
      : decodeHistoryEnvelope(parsed, now);
    if (!entries) {
      storage.removeItem(KEY);
      return [];
    }
    const orders = entries
      .map(sanitizeOrder)
      .filter((order): order is PastOrder => order !== null)
      .sort((a, b) => b.placedAt - a.placedAt)
      .slice(0, MAX_ORDERS);
    if (Array.isArray(parsed)) {
      storage.setItem(KEY, JSON.stringify({
        orders,
        savedAt: now,
        expiresAt: now + HISTORY_TTL_MS,
      }));
    }
    // O teto global tambem vale no disco ao migrar, antes do filtro da loja.
    return orders.filter((order) => (slug ? order.slug === slug : true));
  } catch {
    // Inclui quota ao migrar: nao deixar o legado com tokens sem prazo.
    forgetOrders(storage);
    return [];
  }
}

/** `null` exige remover os tokens vencidos/ilegíveis do armazenamento. */
function decodeHistoryEnvelope(parsed: unknown, now: number): unknown[] | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const envelope = parsed as Record<string, unknown>;
  if (
    typeof envelope.expiresAt !== 'number' ||
    !Number.isFinite(envelope.expiresAt) ||
    now >= envelope.expiresAt
  ) {
    return null;
  }
  return Array.isArray(envelope.orders) ? envelope.orders : null;
}

/**
 * Guarda um pedido recem-enviado. Mais novo primeiro, cinco no maximo.
 *
 * DEDUPLICA POR TOKEN. O envio pode ser reapresentado pela mesma tela (retry de
 * rede que na verdade chegou, `popstate` voltando para a confirmacao), e sem
 * isto o mesmo pedido ocuparia duas das cinco vagas — expulsando um pedido real
 * do historico por causa de um toque duplo.
 */
export function rememberOrder(
  order: PastOrder,
  storage: MemoryStore | null = deviceStorage(),
  now: number = Date.now(),
): void {
  if (!storage) return;
  const clean = sanitizeOrder(order);
  if (!clean) return;
  try {
    const current = readOrders(undefined, storage, now).filter(
      (existing) => existing.token !== clean.token,
    );
    // Um pedido novo renova os noventa dias; leituras comuns nao renovam.
    storage.setItem(
      KEY,
      JSON.stringify({
        orders: [clean, ...current].slice(0, MAX_ORDERS),
        savedAt: now,
        expiresAt: now + HISTORY_TTL_MS,
      }),
    );
  } catch {
    // Cota estourada ou armazenamento bloqueado. Silencioso de proposito: isto
    // roda no instante em que o pedido acabou de dar certo, e um erro na tela
    // ali faria o cliente achar que o pedido falhou.
  }
}

/** O gesto de esquecer, igual ao da identidade. Apaga a lista inteira. */
export function forgetOrders(
  storage: MemoryStore | null = deviceStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(KEY);
  } catch {
    // Mesmo motivo de `rememberOrder`.
  }
}

/**
 * Uma linha que o "pedir de novo" NAO pode somar sozinho.
 *
 * Carrega o rascunho para o configurador abrir ja preenchido com o que
 * SOBREVIVEU no cardapio de hoje — e o cliente confirmar o resto.
 */
export type ReviewLine = {
  productId: string;
  /** Nome de HOJE, para a tela dizer qual item precisa de confirmacao. */
  name: string;
  quantity: number;
  note: string | null;
  /** Escolhas que ainda existem e estao disponiveis. */
  modifiers: Array<{ modifierId: string; quantity: number }>;
};

/**
 * O PEDIDO ANTIGO VIRA SACOLA — contra o cardapio de HOJE.
 *
 * Esta e a funcao inteira de "pedir de novo", e o que ela faz de mais
 * importante e o que ela RECUSA a fazer: nao restaura preco, nao restaura nome
 * e nao restaura complemento a partir do historico. Tudo isso e relido do
 * cardapio atual.
 *
 * O motivo e o mesmo que existe no servidor (`assertPricesUnchanged`): o preco
 * tem UMA fonte. Um "pedir de novo" que devolvesse o preco de marco somaria uma
 * sacola de marco na tela e receberia a conta de agosto no envio — e a
 * divergencia apareceria no pior lugar, depois de o cliente ja ter se
 * comprometido.
 *
 * TRES SAIDAS, separadas, porque cada uma pede uma resposta diferente da tela:
 *
 *   - `lines`: a configuracao guardada continua valida item a item — entra na
 *     sacola com nome e preco de hoje;
 *   - `missing`: item esgotado ou fora do cardapio. Nao volta e a tela diz o
 *     nome, senao o cliente confere o total, acha estranho e nao tem como
 *     descobrir o que mudou;
 *   - `review`: o item existe, mas a CONFIGURACAO guardada nao se sustenta no
 *     cardapio de hoje — opcao aposentada, grupo que virou obrigatorio, teto
 *     que baixou. Ela NAO entra na sacola por conta propria: entrar sem o
 *     bacon que o cliente pediu (ou sem o ponto da carne que agora e
 *     obrigatorio) e vender um lanche diferente do que ele acha que somou. A
 *     linha volta como rascunho e o configurador abre para ele confirmar — a
 *     mesma regra que a reconciliacao da sacola ja aplica (`reconcileLines`
 *     marca `invalid` e remove), so que aqui com o caminho de conserto aberto.
 */
export function rebuildCart(
  order: Pick<PastOrder, 'lines'>,
  available: Map<string, MenuItem>,
): {
  lines: Array<Omit<CartLine, 'modifierSummary'>>;
  missing: string[];
  review: ReviewLine[];
} {
  const lines: Array<Omit<CartLine, 'modifierSummary'>> = [];
  const missing: string[] = [];
  const review: ReviewLine[] = [];

  for (const line of order.lines) {
    const item = available.get(line.productId);
    if (!item || !item.available) {
      // O nome guardado e usado SO aqui, para a tela conseguir dizer o que
      // ficou de fora. Ele nunca volta para a sacola.
      missing.push(line.name || line.productId);
      continue;
    }

    const options = new Map(
      item.modifierGroups
        .flatMap((group) => group.options)
        .map((option) => [option.id, option] as const),
    );
    const modifiers = line.modifiers.filter((choice) => {
      const option = options.get(choice.modifierId);
      return Boolean(option?.available);
    });

    // A validacao e a MESMA do configurador e da reconciliacao (min/max por
    // grupo, `required` valendo minimo 1): uma segunda conta aqui divergiria
    // da que decide o botao "Adicionar".
    const dropped = modifiers.length !== line.modifiers.length;
    const satisfied = allSatisfied(groupStates(item, fromChoices(modifiers)));
    if (dropped || !satisfied) {
      review.push({
        productId: item.id,
        name: item.name,
        quantity: line.quantity,
        note: line.note,
        modifiers,
      });
      continue;
    }

    lines.push({
      productId: item.id,
      // Nome e preco de HOJE, nunca os guardados.
      name: item.name,
      priceCents: configuredUnitCents(item, fromChoices(modifiers)),
      quantity: line.quantity,
      note: line.note,
      modifiers,
    });
  }

  return { lines, missing, review };
}
