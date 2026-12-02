import { useState, type CSSProperties, type PointerEvent } from "react";
import type { PropsDaMoldura } from "../espelho/EspelhoLoja";
import { TELA } from "./objeto-da-coluna";

/*
 * O RECORTE COM A SILHUETA DO APARELHO (`cdm-moldura`; conceito 4.9, a 1366):
 * quando o celular inteiro fica pequeno demais para editar, a coluna mostra a
 * tela da loja (a mesma `.sfs`, com as mesmas regras) so na faixa da folha da
 * loja, sem as margens laterais de 16 que nao tem texto, escalada pela
 * largura da coluna: 312 / 358 = 0,871 (nome do produto a 14,8 px), cortada
 * so embaixo. Os cantos de cima no raio da moldura vezes a escala e a ilha no
 * topo dao a silhueta. A tela fica com a altura do recorte (dividida pela
 * escala): a rolagem da loja acontece dentro do que se ve, e a barra de
 * adicionar do produto assenta no pe do recorte.
 * Os alvos de toque sao os do PhoneFrame (que e das Configuracoes e fica
 * intocado): o contorno tracejado com o rotulo no pouso do mouse e o toque
 * que abre a edicao, com a mesma conta de alvo dividido pela escala.
 * Na folha do celular o corte e zero: a tela inteira na largura cheia.
 * Comentario sem acento (catraca de i18n).
 */

type Caixa = { left: number; top: number; width: number; height: number; label: string };

/* O lapis do contorno (U+270E), escrito por codigo: arquivo de codigo so leva ASCII. */
const LAPIS = String.fromCharCode(0x270e);

export function MolduraRecorte({
  dark,
  style,
  label,
  children,
  screenRef,
  onHot,
  escala,
  corte,
  largura,
  altura,
}: PropsDaMoldura & {
  escala: number;
  /** Pixels de tela cortados de cada lado (16, ou 0 na folha do celular). */
  corte: number;
  /** A caixa do recorte, em pixels do painel. */
  largura: number;
  altura: number;
}) {
  const [caixa, setCaixa] = useState<Caixa | null>(null);
  const alturaDaTela = Math.max(1, Math.round(altura / escala));

  function alvoDe(alvo: EventTarget | null): HTMLElement | null {
    const tela = screenRef.current;
    const no = alvo as Element | null;
    if (!tela || typeof no?.closest !== "function") return null;
    const achado = no.closest<HTMLElement>("[data-hot]");
    return achado && tela.contains(achado) ? achado : null;
  }

  function aoMover(evento: PointerEvent<HTMLDivElement>) {
    const achado = alvoDe(evento.target);
    const tela = screenRef.current;
    if (!achado || !tela) {
      setCaixa(null);
      return;
    }
    const fora = tela.getBoundingClientRect();
    const dentro = achado.getBoundingClientRect();
    const proxima = {
      left: (dentro.left - fora.left) / escala,
      top: (dentro.top - fora.top) / escala,
      width: dentro.width / escala,
      height: dentro.height / escala,
      label: achado.dataset.hotLabel ?? "",
    };
    setCaixa((antes) =>
      antes && antes.left === proxima.left && antes.top === proxima.top && antes.width === proxima.width && antes.label === proxima.label
        ? antes
        : proxima,
    );
  }

  return (
    <div
      className="cdm-moldura"
      style={{ width: largura, height: altura, "--cdm-escala": escala } as CSSProperties}
      data-escala={escala.toFixed(3)}
      data-corte={corte}
    >
      <div
        className="cdm-moldura__tela"
        style={{ width: TELA.largura, height: alturaDaTela, transform: `translateX(${-corte * escala}px) scale(${escala})` }}
        onPointerMove={aoMover}
        onPointerLeave={() => setCaixa(null)}
        onClick={(evento) => {
          const achado = alvoDe(evento.target);
          if (!achado?.dataset.hot) return;
          onHot(achado.dataset.hot, achado.dataset.hotTab || null);
        }}
      >
        <div ref={screenRef} className={`sfs${dark ? " sfs--dark" : ""}`} style={{ ...style, height: alturaDaTela }} role="img" aria-label={label}>
          {children}
          <span className="cdm-moldura__ilha" aria-hidden="true" />
        </div>
        {caixa ? (
          <div
            className={`sfs-hotbox${caixa.top < 64 ? " is-below" : ""}${caixa.top < 64 && caixa.top + caixa.height > alturaDaTela - 84 ? " is-inside" : ""}`}
            style={{ left: caixa.left, top: caixa.top, width: caixa.width, height: caixa.height }}
            aria-hidden="true"
          >
            <span>{`${LAPIS} ${caixa.label}`}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
