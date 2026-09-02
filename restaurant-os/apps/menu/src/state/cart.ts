import {
  MAX_PUBLIC_ORDER_CENTS,
  checkedAddCents,
  checkedMultiplyCents,
} from '@restaurant-os/money-core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MenuItem } from '../api';
import { reachedFunnelRung } from '../telemetry.ts';
import {
  allSatisfied,
  configuredUnitCents,
  fromChoices,
  groupStates,
  summarize,
} from './modifiers.ts';

export type CartLine = {
  productId: string;
  name: string;
  /** Preço UNITÁRIO já com os complementos: é o preço desta configuração. */
  priceCents: number;
  quantity: number;
  note: string | null;
  /** Escolhas do cliente. Só ids e quantidades — o preço é do servidor. */
  modifiers?: Array<{ modifierId: string; quantity: number }>;
  /** "Mal passado · 2× Bacon" — para a sacola distinguir duas linhas iguais. */
  modifierSummary?: string | null;
};

/** O que a reconciliação com o cardápio mudou — para a tela poder explicar. */
export type CartChange =
  | { kind: 'removed'; name: string }
  | { kind: 'invalid'; name: string }
  | { kind: 'repriced'; name: string; fromCents: number; toCents: number };

/**
 * Carrinho 100% local.
 *
 * Nada de sessão no servidor: o cliente não tem conta, e criar estado
 * persistente para um visitante anônimo seria uma tabela nova que enche de
 * lixo e uma superfície de escrita a mais.
 *
 * `localStorage` por loja, e não global: quem pede em dois restaurantes não vê
 * a sacola de um aparecer no outro.
 */
function storageKey(slug: string) {
  return `shop:cart:v1:${slug}`;
}

/**
 * A SACOLA NAO E PARA SEMPRE (§29.8).
 *
 * 24 horas contadas da ultima escrita: quem fechou a aba no meio do pedido
 * volta amanha e encontra a sacola; quem reabre o link semanas depois nao
 * encontra uma sacola-fantasma com precos que a reconciliacao vai reescrever
 * inteiros. A expiracao acontece NA LEITURA — nao existe timer nem varredura:
 * o envelope carrega o proprio vencimento e quem le decide.
 */
export const CART_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Le o envelope gravado, expirando na leitura.
 *
 * O formato ANTIGO (o array cru, sem carimbo) e aceito uma vez: a proxima
 * escrita — que acontece ja na montagem do hook — carimba `savedAt/expiresAt`
 * por cima. Tratar o array antigo como lixo apagaria a sacola de todo mundo no
 * dia do deploy, que e exatamente o tipo de perda que o TTL existe para evitar
 * em silencio. Envelope sem carimbo legivel nao e formato conhecido: vira
 * sacola vazia, como qualquer conteudo corrompido.
 */
export function decodeCartEnvelope(parsed: unknown, now: number): CartLine[] {
  if (Array.isArray(parsed)) return sanitizeCartLines(parsed);
  if (!parsed || typeof parsed !== 'object') return [];
  const envelope = parsed as Record<string, unknown>;
  if (
    typeof envelope.expiresAt !== 'number' ||
    !Number.isFinite(envelope.expiresAt) ||
    now >= envelope.expiresAt
  ) {
    return [];
  }
  return sanitizeCartLines(envelope.lines);
}

/** A escrita SEMPRE carimba: cada mexida na sacola renova as 24 horas. */
export function encodeCartEnvelope(
  lines: readonly CartLine[],
  now: number,
): string {
  return JSON.stringify({
    lines,
    savedAt: now,
    expiresAt: now + CART_TTL_MS,
  });
}

/**
 * A assinatura de uma CONFIGURAÇÃO: observação + complementos escolhidos.
 *
 * É o que decide se dois toques no mesmo produto somam na mesma linha ou viram
 * linhas separadas. Sem os complementos na assinatura, pedir um hambúrguer mal
 * passado e outro bem passado somaria os dois na primeira linha e a cozinha
 * receberia dois iguais.
 */
function configOf(line: {
  note?: string | null;
  modifiers?: Array<{ modifierId: string; quantity: number }>;
}): string {
  const choices = [...(line.modifiers ?? [])]
    // Ordenado: a ordem em que o cliente tocou não pode criar linhas distintas
    // para a mesma combinação.
    .sort((a, b) => a.modifierId.localeCompare(b.modifierId))
    .map((choice) => `${choice.modifierId}x${choice.quantity}`)
    .join(',');
  return `${line.note ?? ''}|${choices}`;
}

/** Leitura defensiva para storage antigo, adulterado ou parcialmente gravado. */
export function sanitizeCartLines(value: unknown): CartLine[] {
  if (!Array.isArray(value)) return [];
  const lines = value
    .slice(0, 50)
    .filter((line): line is CartLine => {
      if (!line || typeof line !== 'object' || Array.isArray(line)) return false;
      const item = line as Partial<CartLine>;
      if (
        typeof item.productId !== 'string' ||
        item.productId.length < 1 ||
        item.productId.length > 64 ||
        typeof item.name !== 'string' ||
        item.name.length < 1 ||
        item.name.length > 160 ||
        !Number.isSafeInteger(item.priceCents) ||
        Number(item.priceCents) < 0 ||
        Number(item.priceCents) > MAX_PUBLIC_ORDER_CENTS ||
        !Number.isSafeInteger(item.quantity) ||
        Number(item.quantity) < 1 ||
        Number(item.quantity) > 20 ||
        (item.note !== null &&
          item.note !== undefined &&
          (typeof item.note !== 'string' || item.note.length > 280)) ||
        (item.modifierSummary !== null &&
          item.modifierSummary !== undefined &&
          (typeof item.modifierSummary !== 'string' ||
            item.modifierSummary.length > 500))
      ) {
        return false;
      }
      if (item.modifiers === undefined) return true;
      if (!Array.isArray(item.modifiers) || item.modifiers.length > 20) return false;
      const ids = new Set<string>();
      return item.modifiers.every((choice) => {
        if (
          !choice ||
          typeof choice.modifierId !== 'string' ||
          choice.modifierId.length < 1 ||
          choice.modifierId.length > 64 ||
          !Number.isSafeInteger(choice.quantity) ||
          choice.quantity < 1 ||
          choice.quantity > 10 ||
          ids.has(choice.modifierId)
        ) {
          return false;
        }
        ids.add(choice.modifierId);
        return true;
      });
    });
  try {
    cartSubtotalCents(lines);
    return lines;
  } catch {
    return [];
  }
}

export function cartSubtotalCents(lines: readonly CartLine[]): number {
  return checkedAddCents(
    lines.map((line) => checkedMultiplyCents(line.priceCents, line.quantity)),
    { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS },
  );
}

function withinPublicTotal(lines: CartLine[]): boolean {
  try {
    cartSubtotalCents(lines);
    return true;
  } catch {
    return false;
  }
}

function validQuantity(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= 20;
}

/** Mutação pura usada pelo clique e pelo handler; nunca cria estado inválido. */
export function addCartLine(
  current: CartLine[],
  line: Omit<CartLine, 'quantity'>,
  quantity = 1,
): CartLine[] {
  const candidate: CartLine = {
    ...line,
    note: line.note ?? null,
    quantity,
  };
  if (!validQuantity(quantity) || sanitizeCartLines([candidate]).length !== 1) {
    return current;
  }
  const signature = configOf(line);
  const index = current.findIndex(
    (item) =>
      item.productId === line.productId && configOf(item) === signature,
  );
  if (index === -1) {
    const next = current.length >= 50 ? current : [...current, candidate];
    return withinPublicTotal(next) ? next : current;
  }
  const next = [...current];
  next[index] = {
    ...next[index],
    quantity: Math.min(20, current[index].quantity + quantity),
  };
  return withinPublicTotal(next) ? next : current;
}

export function setCartLineQuantity(
  current: CartLine[],
  index: number,
  quantity: number,
): CartLine[] {
  if (!Number.isSafeInteger(index) || index < 0 || index >= current.length) {
    return current;
  }
  if (!Number.isSafeInteger(quantity)) return current;
  if (quantity <= 0) {
    return current.filter((_, position) => position !== index);
  }
  if (quantity > 20) return current;
  const next = current.map((line, position) =>
    position === index ? { ...line, quantity } : line,
  );
  return withinPublicTotal(next) ? next : current;
}

export function replaceCartLine(
  current: CartLine[],
  index: number,
  line: Omit<CartLine, 'quantity'>,
  quantity: number,
): CartLine[] {
  const candidate: CartLine = {
    ...line,
    note: line.note ?? null,
    quantity,
  };
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= current.length ||
    !validQuantity(quantity) ||
    sanitizeCartLines([candidate]).length !== 1
  ) {
    return current;
  }
  const next = current.map((existing, position) =>
    position === index ? candidate : existing,
  );
  return withinPublicTotal(next) ? next : current;
}

export function restoreCartLine(
  current: CartLine[],
  index: number,
  line: CartLine,
): CartLine[] {
  if (
    current.length >= 50 ||
    !Number.isSafeInteger(index) ||
    sanitizeCartLines([line]).length !== 1
  ) {
    return current;
  }
  const next = [...current];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, line);
  return withinPublicTotal(next) ? next : current;
}

function read(slug: string): CartLine[] {
  try {
    const raw = localStorage.getItem(storageKey(slug));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return decodeCartEnvelope(parsed, Date.now());
  } catch {
    return [];
  }
}

/**
 * O cardapio de agora contra a sacola de antes.
 *
 * Puro e fora do hook porque e a unica regra do carrinho que fala de DINHEIRO
 * e a unica que o cliente le antes de se comprometer: sumiu um item, mudou um
 * preco. Dentro do `useCallback` ela nao tinha como ser medida sem montar
 * React, e uma regra de preco sem teste e uma divergencia esperando o dia em
 * que o total do botao e o total cobrado deixam de ser o mesmo numero.
 *
 * Recebe o ITEM inteiro, e nao o preco base. Ver o calculo abaixo.
 */
export function reconcileLines(
  lines: CartLine[],
  available: Map<string, MenuItem>,
): { lines: CartLine[]; changes: CartChange[] } {
  const changes: CartChange[] = [];
  const next: CartLine[] = [];

  for (const line of lines) {
    const item = available.get(line.productId);
    if (item === undefined) {
      changes.push({ kind: 'removed', name: line.name });
      continue;
    }
    const choices = line.modifiers ?? [];
    const optionById = new Map(
      item.modifierGroups.flatMap((group) =>
        group.options.map((option) => [option.id, option] as const),
      ),
    );
    const selection = fromChoices(choices);
    const choicesAreCurrent =
      new Set(choices.map((choice) => choice.modifierId)).size === choices.length &&
      choices.every((choice) => {
        const option = optionById.get(choice.modifierId);
        return (
          option?.available === true &&
          Number.isInteger(choice.quantity) &&
          choice.quantity >= 1 &&
          choice.quantity <= 10
        );
      });
    // Grupo requerido novo, opcao removida/esgotada ou teto reduzido: nao ha
    // escolha honesta que o cliente nao tenha feito. A linha sai e e anunciada.
    if (!choicesAreCurrent || !allSatisfied(groupStates(item, selection))) {
      changes.push({ kind: 'invalid', name: line.name });
      continue;
    }
    // O preco desta CONFIGURACAO, nao o preco base do produto. A linha nasce
    // com os complementos ja somados (ver `CartLine.priceCents`), entao
    // comparar com o base marcava toda linha com complemento pago como "mudou
    // de preco" e a REBAIXAVA ao base: alerta falso de uma queda que a loja
    // nunca fez, e sacola somando menos do que o servidor vai cobrar.
    const priceCents = configuredUnitCents(item, selection);
    if (priceCents !== line.priceCents) {
      changes.push({
        kind: 'repriced',
        name: line.name,
        fromCents: line.priceCents,
        toCents: priceCents,
      });
    }
    next.push({
      ...line,
      name: item.name,
      priceCents,
      modifierSummary: summarize(item, selection) || null,
    });
  }

  return { lines: next, changes };
}

export function useCart(slug: string) {
  const [lines, setLines] = useState<CartLine[]>(() => read(slug));
  // Espelho síncrono do estado. Existe para `removeAt` conseguir devolver a
  // linha removida NA HORA — ver o comentário lá.
  const linesRef = useRef(lines);
  linesRef.current = lines;

  useEffect(() => {
    setLines(read(slug));
  }, [slug]);

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey(slug),
        encodeCartEnvelope(lines, Date.now()),
      );
    } catch {
      // Aba anônima com armazenamento bloqueado: a sacola vive só em memória.
      // Perder a persistência não pode impedir o pedido.
    }
  }, [slug, lines]);

  const add = useCallback((line: Omit<CartLine, 'quantity'>, quantity = 1) => {
    /*
     * O PRIMEIRO DEGRAU DO MEIO DO FUNIL.
     *
     * Aqui e nao no componente porque `add` e o unico caminho por onde comida
     * entra na sacola: o cardapio, o configurador e a sugestao rapida chamam os
     * tres esta mesma funcao, e instrumentar os tres lugares garantiria que um
     * deles ficasse para tras na proxima tela nova.
     *
     * FORA do updater de proposito. `setLines` roda dentro do render e o React
     * o invoca duas vezes em desenvolvimento; efeito colateral la dentro
     * mandaria o sinal em dobro. Aqui e um manipulador de evento, que roda uma
     * vez por toque.
     *
     * Recusa por limite nao distorce a contagem: o degrau e enviado NO MAXIMO
     * UMA VEZ por carga de pagina (`reachedFunnelRung` deduplica), e a unica
     * chamada que conta e a primeira — feita com a sacola vazia, onde nenhum
     * limite recusa.
     */
    reachedFunnelRung('cart');
    // A função pura repete os limites do controle antes de tocar no estado.
    setLines((current) => addCartLine(current, line, quantity));
  }, []);

  const setQuantity = useCallback((index: number, quantity: number) => {
    setLines((current) => setCartLineQuantity(current, index, quantity));
  }, []);

  /**
   * Soma um passo à quantidade DENTRO do updater.
   *
   * Dois toques rápidos no "+" chegam antes de qualquer re-render; calcular
   * `quantidade + 1` fora daqui faria os dois partirem do mesmo número e um
   * deles sumiria. Chegando a zero, a linha sai — e o chamador mostra o
   * "Desfazer".
   */
  const stepQuantity = useCallback((index: number, delta: number) => {
    setLines((current) => {
      const line = current[index];
      if (!line || !Number.isSafeInteger(delta)) return current;
      return setCartLineQuantity(current, index, line.quantity + delta);
    });
  }, []);

  /**
   * Substitui uma linha inteira — o caminho da EDIÇÃO.
   *
   * Editar não pode virar "remove e adiciona": a linha voltaria para o fim da
   * sacola e o cliente perderia a referência de onde estava mexendo. Aqui ela
   * fica no lugar.
   */
  const replace = useCallback(
    (index: number, line: Omit<CartLine, 'quantity'>, quantity: number) => {
      setLines((current) => replaceCartLine(current, index, line, quantity));
    },
    [],
  );

  /**
   * Remove devolvendo o que foi removido e a posição.
   *
   * É o que permite o "Desfazer": sem a posição, restaurar jogaria o item para
   * o fim da lista, e o cliente veria a sacola se reorganizar sozinha depois de
   * um gesto que ele acabou de cancelar.
   *
   * Lê de uma REF, não de dentro do updater do `setLines`. O React adia o
   * updater, então ler ali devolvia `null` sempre — e o "Desfazer" nunca
   * aparecia. A ref carrega o valor mais recente no momento da chamada.
   */
  const removeAt = useCallback((index: number) => {
    const line = linesRef.current[index];
    if (!line) return null;
    setLines((current) => current.filter((_, position) => position !== index));
    return { line, index };
  }, []);

  const restore = useCallback((index: number, line: CartLine) => {
    setLines((current) => restoreCartLine(current, index, line));
  }, []);

  const clear = useCallback(() => setLines([]), []);

  /**
   * Remove do carrinho o que sumiu do cardápio.
   *
   * O cardápio pode mudar enquanto o cliente escolhe. Descobrir isso só no
   * envio seria a pior hora — o cliente já se comprometeu mentalmente com o
   * pedido.
   */
  const reconcile = useCallback((available: Map<string, MenuItem>) => {
    // Calculado FORA do updater, pela mesma razão de `removeAt`: o React adia o
    // updater, então um `changes` preenchido lá dentro volta vazio — e sob
    // StrictMode ele roda duas vezes e duplicaria cada aviso.
    const result = reconcileLines(linesRef.current, available);
    if (result.changes.length > 0) setLines(result.lines);
    // O chamador precisa CONTAR o que mudou para poder explicar. Remover em
    // silêncio é como o cliente chega ao checkout com um total diferente do
    // que somou de cabeça e nunca descobre por quê.
    return result.changes;
  }, []);

  const count = lines.reduce((total, line) => total + line.quantity, 0);
  const subtotalCents = cartSubtotalCents(lines);

  /*
   * OBJETO ESTAVEL ENQUANTO A SACOLA NAO MUDA (PERF-007, 02/09/2026).
   *
   * Ate aqui o `return` montava um objeto NOVO a cada render do `App` — e o
   * `App` re-renderiza por mais de vinte motivos que nada tem a ver com a
   * sacola. Quem recebe `cart` como prop via uma referencia diferente toda vez,
   * o que anula qualquer `memo` rio abaixo e transforma "abriu a gaveta de
   * informacoes" em "recalcule a vitrine inteira".
   *
   * As nove funcoes ja sao estaveis (`useCallback` sem dependencia); o que
   * faltava era o envelope. As dependencias sao as tres coisas que de fato
   * mudam: as linhas e os dois derivados delas.
   */
  return useMemo(
    () => ({
      lines,
      add,
      setQuantity,
      stepQuantity,
      replace,
      removeAt,
      restore,
      clear,
      reconcile,
      count,
      subtotalCents,
    }),
    [
      lines,
      add,
      setQuantity,
      stepQuantity,
      replace,
      removeAt,
      restore,
      clear,
      reconcile,
      count,
      subtotalCents,
    ],
  );
}
