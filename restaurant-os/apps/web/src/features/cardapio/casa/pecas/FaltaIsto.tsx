import { useEffect, useRef } from "react";
import { useCasa } from "../casa-contexto";
import { anelQuandoOCampoChegar } from "../movimento/veredito";
import "./pecas.css";

/*
 * "FALTA ISTO" (conceito 4.0 e 4.3): o botao tracejado com verbo ("Falta:
 * categoria", com a seta no texto) que nunca morre. Leva o foco ao campo
 * (`data-campo`, pela casa: o campo pode estar num pedaco que ainda chega) e
 * a caixa dele acende o anel ambar de 3 px por 1100 ms. Tracejado quer dizer
 * "falta, e voce pode por aqui agora".
 * Comentario sem acento (catraca de i18n).
 */

export type FaltaIstoProps = {
  /** "Falta: categoria" (ja traduzido, com a seta). */
  rotulo: string;
  /** O `data-campo` que recebe o foco. */
  campo: string;
};

export function FaltaIsto({ rotulo, campo }: FaltaIstoProps) {
  const { campos } = useCasa();
  const desistir = useRef<(() => void) | null>(null);
  useEffect(() => () => desistir.current?.(), []);
  return (
    <button
      type="button"
      className="cdk-missing"
      onClick={() => {
        desistir.current?.();
        desistir.current = anelQuandoOCampoChegar(campo);
        campos.focar(campo);
      }}
    >
      {rotulo}
    </button>
  );
}
