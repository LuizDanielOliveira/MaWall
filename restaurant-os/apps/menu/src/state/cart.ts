import { useCallback, useEffect, useState } from 'react';

export type CartLine = {
  productId: string;
  name: string;
  priceCents: number;
  quantity: number;
  note: string | null;
};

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

export function useCart(slug: string) {
  const [lines, setLines] = useState<CartLine[]>(() => read(slug));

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
      // Mesma observação = mesma linha. Observações diferentes viram linhas
      // separadas, senão "sem cebola" contaminaria o hambúrguer do irmão.
      const index = current.findIndex(
        (item) =>
          item.productId === line.productId && item.note === (line.note ?? null),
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

  const clear = useCallback(() => setLines([]), []);

  /**
   * Remove do carrinho o que sumiu do cardápio.
   *
   * O cardápio pode mudar enquanto o cliente escolhe. Descobrir isso só no
   * envio seria a pior hora — o cliente já se comprometeu mentalmente com o
   * pedido.
   */
  const reconcile = useCallback((available: Map<string, number>) => {
    setLines((current) =>
      current
        .filter((line) => available.has(line.productId))
        .map((line) => ({
          ...line,
          priceCents: available.get(line.productId) ?? line.priceCents,
        })),
    );
  }, []);

  const count = lines.reduce((total, line) => total + line.quantity, 0);
  const subtotalCents = lines.reduce(
    (total, line) => total + line.priceCents * line.quantity,
    0,
  );

  return { lines, add, setQuantity, clear, reconcile, count, subtotalCents };
}
