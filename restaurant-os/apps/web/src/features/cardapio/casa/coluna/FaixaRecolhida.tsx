import { PanelRightOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../ui/components/Button";
import type { PontosDoAlcance } from "./alcance";
import { marcasQueAcendem, type MarcaDaFaixa } from "./objeto-da-coluna";

/*
 * A FAIXA RECOLHIDA (conceito 4.0): com conteiner de 1120 a 1239 a coluna
 * encolhe em 56 (Produtos, Sabores, Categorias e Producao nascem assim). O
 * botao de 44 que mostra o celular de volta, "Celular" embaixo e, empilhados,
 * os pontos da faixa "Quem recebe": eles continuam acendendo depois de cada
 * gravacao (todos os cheios, em fila: a mesma animacao de grupo da faixa
 * aberta), e a frase de alcance vai para um `aria-live` (com `data-alcance`,
 * o que a regua da bancada le). A frase chega pronta de `textoDoAlcance`
 * (alcance.ts), a mesma conta que o teste prova. A grade da casca
 * (casa-cardapio.css) da a faixa de 56 a este `aside`.
 * Comentario sem acento (catraca de i18n).
 */

export function FaixaRecolhida({
  marcas,
  pontos,
  acender,
  frase,
  aoMostrar,
}: {
  marcas: readonly MarcaDaFaixa[];
  pontos: PontosDoAlcance;
  acender: number;
  /** A frase de alcance, ja traduzida (vazia sem mudanca). */
  frase: string;
  aoMostrar: () => void;
}) {
  const { t } = useTranslation();
  const acendem = marcasQueAcendem(marcas, pontos);
  return (
    <aside className="cdk-preview cdm-recolhida" aria-labelledby="cdm-recolhida-rotulo">
      <Button
        variant="ghost"
        className="cdm-icone"
        aria-label={t("cardapio.casa.coluna.acao.mostrar")}
        title={t("cardapio.casa.coluna.acao.mostrar")}
        iconLeft={<PanelRightOpen size={20} aria-hidden="true" />}
        onClick={aoMostrar}
      />
      <small id="cdm-recolhida-rotulo" className="cdm-recolhida__rotulo">
        {t("cardapio.casa.coluna.acao.celular")}
      </small>
      <span className="cdm-pilha" aria-hidden="true">
        {marcas.map((marca) => {
          const fila = acender > 0 ? acendem.indexOf(marca) : -1;
          return (
            <span
              key={`${marca}-${fila >= 0 ? acender : "parado"}`}
              className="cdm-ponto"
              data-marca={marca}
              data-forma={pontos[marca]}
              data-acende={fila >= 0 ? "" : undefined}
              style={fila >= 0 ? { animationDelay: `calc(${fila} * var(--ros-stagger))` } : undefined}
            />
          );
        })}
      </span>
      <p className="ros-sr-only" aria-live="polite" data-alcance="">
        {frase}
      </p>
    </aside>
  );
}
