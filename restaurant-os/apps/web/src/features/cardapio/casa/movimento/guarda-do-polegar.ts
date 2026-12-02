import { useEffect, useState } from "react";
import { rosMotion } from "../../../../design-system/v2/motion-config";

/*
 * A GUARDA DO POLEGAR (conceito 11): um botao que acabou de mudar de lugar so
 * aceita toque 300 ms depois (o `arm` da casa, --ros-duration-arm), para o
 * segundo toque nao cair na acao errada. A chave muda quando o botao muda de
 * lugar ou de sentido ("Cancelar envio" que nasce ao lado de "Trocar foto",
 * o Desfazer que nasce depois de gravar); devolve se ele ja aceita o toque.
 * Quem usa a guarda escreve `aria-disabled` enquanto ela segura e ignora o
 * clique: o botao nunca fica `disabled` (o foco nao pula).
 * Cada aparicao arma de novo: a mesma chave que volta (o segundo envio da
 * mesma foto, "Cancelar envio" de novo ao lado de "Trocar foto") espera os
 * 300 ms outra vez.
 * Comentario sem acento (catraca de i18n).
 */

/** Quanto a guarda segura, em ms (o espelho JS de --ros-duration-arm). */
export const GUARDA_DO_POLEGAR_MS = Math.round(rosMotion.duration.arm * 1000);

export function useGuardaDoPolegar(chave: string | number | null): boolean {
  const [pronta, setPronta] = useState<string | number | null>(null);
  useEffect(() => {
    setPronta(null);
    if (chave === null) return;
    const prazo = window.setTimeout(() => setPronta(chave), GUARDA_DO_POLEGAR_MS);
    return () => window.clearTimeout(prazo);
  }, [chave]);
  return chave !== null && pronta === chave;
}
