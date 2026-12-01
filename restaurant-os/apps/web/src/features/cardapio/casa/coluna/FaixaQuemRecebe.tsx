import { useTranslation } from "react-i18next";
import type { PontosDoAlcance } from "./alcance";
import { marcasQueAcendem, NOME_DA_MARCA, SENTIDO_DA_FORMA, type MarcaDaFaixa } from "./objeto-da-coluna";

/*
 * A FAIXA "QUEM RECEBE" (`cdm-quem`; conceito 3.4, 4.9 e 11, cena 4). Duas
 * funcoes num controle so:
 *   - escolhe o objeto da coluna: tocar numa marca mostra aquele objeto ate a
 *     pessoa trocar de lugar (`aria-pressed` na marca do objeto a vista);
 *   - diz ate onde a ultima mudanca chegou: o ponto de 8 de cada marca e
 *     cheio, vazado, tracejado ou apagado (`data-forma`, que a regua
 *     `__alcance` da bancada le).
 * Caixa de 52 como o segmentado do kit, de 3 a 5 marcas de 44 de largura
 * igual. Quando a gravacao volta do servidor, os pontos de todos os que
 * receberam (os cheios) acendem em fila de 36 ms na mola (escala 1, 1,4, 1):
 * a fila e uma animacao de grupo (conceito 11, cena 4), que conta como um
 * elemento no teto de 3 da casa; a frase de alcance entra junto (o segundo).
 * Comentario sem acento (catraca de i18n).
 */

export function FaixaQuemRecebe({
  marcas,
  apertada,
  pontos,
  acender,
  aoEscolher,
}: {
  marcas: readonly MarcaDaFaixa[];
  apertada: MarcaDaFaixa;
  pontos: PontosDoAlcance;
  /** Muda a cada gravacao aceita (0 ao montar: nada acende ao abrir a tela). */
  acender: number;
  aoEscolher: (marca: MarcaDaFaixa) => void;
}) {
  const { t } = useTranslation();
  const acendem = marcasQueAcendem(marcas, pontos);
  return (
    <div className="cdm-quem" role="group" aria-label={t("cardapio.casa.coluna.faixa.rotulo")}>
      {marcas.map((marca) => {
        const forma = pontos[marca];
        const fila = acender > 0 ? acendem.indexOf(marca) : -1;
        return (
          <button
            key={marca}
            type="button"
            className="cdm-quem__marca"
            aria-pressed={marca === apertada}
            data-marca={marca}
            data-forma={forma}
            onClick={() => aoEscolher(marca)}
          >
            <span
              key={fila >= 0 ? `acende-${acender}` : "parado"}
              className="cdm-ponto"
              data-marca={marca}
              data-forma={forma}
              data-acende={fila >= 0 ? "" : undefined}
              style={fila >= 0 ? { animationDelay: `calc(${fila} * var(--ros-stagger))` } : undefined}
              aria-hidden="true"
            />
            <span className="cdm-quem__nome">{t(NOME_DA_MARCA[marca])}</span>
            <span className="ros-sr-only">{t(SENTIDO_DA_FORMA[forma])}</span>
          </button>
        );
      })}
    </div>
  );
}
