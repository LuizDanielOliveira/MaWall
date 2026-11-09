import { useEffect, useRef } from "react";

/*
 * O POUSO DO NOVO PEDIDO ("Troco R$ 21,10", "Falta receber R$ 28,90") fica no
 * proprio pedido ate o proximo pouso ou ate o operador ABRIR esse pedido e
 * sair dele. Nunca some por relogio: o troco que some antes de o caixa ver e
 * dinheiro sem referencia (M4). As duas telas (Pedidos e Tela de Tudo) usam
 * a mesma regra: `landed` e o pedido do pouso, `open` e o pedido aberto agora.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
export function useLandingSeen(landed: string | null, open: string | null, clear: () => void) {
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!landed) {
      seen.current = null;
      return;
    }
    if (open === landed) seen.current = landed;
    else if (seen.current === landed) clear();
  }, [clear, landed, open]);
}
