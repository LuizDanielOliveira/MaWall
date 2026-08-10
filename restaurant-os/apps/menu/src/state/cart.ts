import { useCallback, useEffect, useRef, useState } from 'react';
import type { MenuItem } from '../api';
import { extraCents, fromChoices } from './modifiers.ts';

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

function read(slug: string): CartLine[] {
  try {
    const raw = localStorage.getItem(storageKey(slug));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Validação na leitura: o conteúdo pode ter sido escrito por uma versão
    // anterior do app, ou editado à mão. Linha malformada é descartada em
    // silêncio — melhor perder um item do que quebrar a tela.
    return parsed.filter(
      (line): line is CartLine =>
        !!line &&
        typeof line === 'object' &&
        typeof (line as CartLine).productId === 'string' &&
        typeof (line as CartLine).priceCents === 'number' &&
        Number.isFinite((line as CartLine).priceCents) &&
        typeof (line as CartLine).quantity === 'number' &&
        (line as CartLine).quantity > 0,
    );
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
    // O preco desta CONFIGURACAO, nao o preco base do produto. A linha nasce
    // com os complementos ja somados (ver `CartLine.priceCents`), entao
    // comparar com o base marcava toda linha com complemento pago como "mudou
    // de preco" e a REBAIXAVA ao base: alerta falso de uma queda que a loja
    // nunca fez, e sacola somando menos do que o servidor vai cobrar.
    const priceCents =
      item.priceCents + extraCents(item, fromChoices(line.modifiers ?? []));
    if (priceCents !== line.priceCents) {
      changes.push({
        kind: 'repriced',
        name: line.name,
        fromCents: line.priceCents,
        toCents: priceCents,
      });
    }
    next.push({ ...line, priceCents });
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
      localStorage.setItem(storageKey(slug), JSON.stringify(lines));
    } catch {
      // Aba anônima com armazenamento bloqueado: a sacola vive só em memória.
      // Perder a persistência não pode impedir o pedido.
    }
  }, [slug, lines]);

  const add = useCallback((line: Omit<CartLine, 'quantity'>, quantity = 1) => {
    setLines((current) => {
      // Mesma observação E mesmos complementos = mesma linha. Qualquer
      // diferença vira linha separada, senão "sem cebola" contaminaria o
      // hambúrguer do irmão — e o "bem passado" viraria "mal passado".
      const signature = configOf(line);
      const index = current.findIndex(
        (item) =>
          item.productId === line.productId && configOf(item) === signature,
      );
      if (index === -1) {
        return [...current, { ...line, note: line.note ?? null, quantity }];
      }
      const next = [...current];
      next[index] = {
        ...next[index],
        quantity: next[index].quantity + quantity,
      };
      return next;
    });
  }, []);

  const setQuantity = useCallback((index: number, quantity: number) => {
    setLines((current) =>
      quantity <= 0
        ? current.filter((_, position) => position !== index)
        : current.map((line, position) =>
            position === index ? { ...line, quantity } : line,
          ),
    );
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
      if (!line) return current;
      const next = line.quantity + delta;
      if (next <= 0) {
        return current.filter((_, position) => position !== index);
      }
      return current.map((existing, position) =>
        position === index
          ? { ...existing, quantity: Math.min(20, next) }
          : existing,
      );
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
      setLines((current) =>
        current.map((existing, position) =>
          position === index
            ? { ...line, note: line.note ?? null, quantity }
            : existing,
        ),
      );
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
    setLines((current) => {
      const next = [...current];
      next.splice(Math.min(index, next.length), 0, line);
      return next;
    });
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
  const subtotalCents = lines.reduce(
    (total, line) => total + line.priceCents * line.quantity,
    0,
  );

  return {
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
  };
}
