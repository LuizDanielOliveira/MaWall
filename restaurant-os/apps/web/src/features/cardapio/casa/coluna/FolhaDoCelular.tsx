import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../ui/components/Button";
import { useDialogLifecycle } from "../../../../ui/dialog-lifecycle";

/*
 * A FOLHA DO CELULAR (conceito 9, "Ver como o cliente ve"): na janela de
 * celular a coluna vira uma folha que sobe de baixo (520 ms, a curva da
 * gaveta), com o espelho na largura cheia, a faixa "Quem recebe" e a linha de
 * alcance no pe. Fecha com "Fechar", com o Esc, tocando no veu ou arrastando a
 * alca para baixo. O foco fica dentro dela e volta a quem abriu
 * (`useDialogLifecycle`). Portal com `data-ui-version="2"` e
 * `data-ui-scope="portal"`. Leve e reduzido: sem subida.
 * Pedaco sob demanda (a coluna importa so o tipo das props): baixa quando a
 * folha abre, na janela de celular.
 * Comentario sem acento (catraca de i18n).
 */

/** Arrastar a alca mais do que isto para baixo fecha a folha. */
const ARRASTO_QUE_FECHA = 96;

export type PropsDaFolhaDoCelular = {
  titulo: string;
  dica: string;
  aoFechar: () => void;
  corpo: ReactNode;
  pe: ReactNode;
};

export default function FolhaDoCelular({ titulo, dica, aoFechar, corpo, pe }: PropsDaFolhaDoCelular) {
  const { t } = useTranslation();
  const folha = useRef<HTMLDivElement>(null);
  const inicio = useRef<number | null>(null);
  const [arrasto, setArrasto] = useState(0);
  useDialogLifecycle(folha, aoFechar);

  const aoApertar = (evento: PointerEvent<HTMLDivElement>) => {
    inicio.current = evento.clientY;
    evento.currentTarget.setPointerCapture?.(evento.pointerId);
  };
  const aoMover = (evento: PointerEvent<HTMLDivElement>) => {
    if (inicio.current === null) return;
    setArrasto(Math.max(0, evento.clientY - inicio.current));
  };
  const aoSoltar = () => {
    if (inicio.current === null) return;
    inicio.current = null;
    if (arrasto > ARRASTO_QUE_FECHA) aoFechar();
    else setArrasto(0);
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="cdm-folha-celular" data-ui-version="2" data-ui-scope="portal">
      <span className="cdm-folha-celular__veu" aria-hidden="true" onClick={aoFechar} />
      <div
        ref={folha}
        className="cdm-folha-celular__folha"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cdm-folha-titulo"
        tabIndex={-1}
        data-arrastando={arrasto > 0 ? "" : undefined}
        style={arrasto > 0 ? { transform: `translateY(${arrasto}px)` } : undefined}
      >
        <div
          className="cdm-folha-celular__alca"
          role="presentation"
          title={t("cardapio.casa.coluna.acao.arrastar")}
          onPointerDown={aoApertar}
          onPointerMove={aoMover}
          onPointerUp={aoSoltar}
          onPointerCancel={aoSoltar}
        />
        <div className="cdm-folha-celular__cabeca">
          <div className="cdm-folha-celular__nome">
            <h2 id="cdm-folha-titulo" className="cdm-folha-celular__titulo">
              {titulo}
            </h2>
            <p className="cdm-folha-celular__dica">{dica}</p>
          </div>
          <Button variant="ghost" iconLeft={<X size={16} aria-hidden="true" />} onClick={aoFechar} data-autofocus="">
            {t("cardapio.casa.coluna.acao.fechar")}
          </Button>
        </div>
        <div className="cdm-folha-celular__corpo">{corpo}</div>
        <div className="cdm-folha-celular__pe">{pe}</div>
      </div>
    </div>,
    document.body,
  );
}
