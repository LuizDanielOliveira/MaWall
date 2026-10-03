import { useTranslation } from "react-i18next";
import { Smartphone, TriangleAlert } from "lucide-react";
import { PHONE_MAX_LINES, type PhoneFit, type PhoneSurfaceId } from "./phone-lines";

/*
 * A LINHA "NO CELULAR" DOS TEXTOS QUE A LOJA MOSTRA (R4, E12).
 *
 * Duas pecas, alimentadas pela MESMA medida (`usePhoneLines`, no campo):
 *
 *  - o CHIP, na linha do rotulo, ao lado do contador de caracteres: o numero
 *    de linhas no celular, ao vivo, enquanto o dono digita. Fica na linha que
 *    ja existe: o editor do banner e o do Clube nao podem crescer (a gaveta
 *    nao rola — lei da aba), e um numero por campo nao merece uma linha;
 *  - o AVISO, embaixo do campo, so quando passa de duas linhas: diz o que
 *    fazer ("O maximo e 2", curta para nao virar duas linhas no editor do
 *    Clube, a gaveta mais apertada). Ate la, a mesma frase existe
 *    so para o leitor de tela, e o campo aponta para ela por
 *    `aria-describedby`.
 *
 * "2 linhas (no limite)" (revisao de UX da R4, m7): com 2 linhas e a ultima
 * passando de 85% da largura, o chip avisa que o iPhone do cliente pode
 * quebrar em 3 — a conta e feita no navegador de quem administra.
 *
 * Nunca e toast nem bloqueia o salvar (regra do dono): o aviso mora no
 * proprio campo, e o campo continua salvando. Sem regiao viva de proposito: o
 * numero muda a cada tecla, e o leitor de tela le a frase no foco do campo.
 */

/**
 * O numero no rotulo. Visual: quem le a tela ouve a frase do `PhoneLinesNote`.
 * `below` e a copia que mora embaixo do campo e so aparece quando a coluna
 * do campo e estreita demais para rotulo, numero e contador numa linha (a
 * chamada e o titulo do banner do Clube lado a lado no celular): ali o numero
 * desce em vez de quebrar o rotulo em duas linhas (consulta de conteiner em
 * `storefront-panels.css`).
 */
export function PhoneLinesChip({
  fit,
  surface,
  below = false,
}: {
  fit: PhoneFit | null;
  surface: PhoneSurfaceId;
  below?: boolean;
}) {
  const { t } = useTranslation();
  if (fit === null) return null;
  const { lines, edge } = fit;
  const over = lines > PHONE_MAX_LINES;
  return (
    <span
      className={[
        "sfx-lines-chip",
        below ? "sfx-lines-chip--below" : "",
        over ? "is-over" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-hidden="true"
      data-phone-lines={lines}
      data-phone-edge={edge || undefined}
      data-phone-surface={surface}
    >
      {over ? (
        <TriangleAlert size={13} aria-hidden="true" />
      ) : (
        <Smartphone size={13} aria-hidden="true" />
      )}
      {t(edge ? "storefrontV5.phoneLines.chipEdge" : "storefrontV5.phoneLines.chip", { count: lines })}
    </span>
  );
}

/** A frase: visivel so quando passa de duas linhas; antes, so para o leitor de tela. */
export function PhoneLinesNote({
  id,
  fit,
  surface,
}: {
  id?: string;
  fit: PhoneFit | null;
  surface: PhoneSurfaceId;
}) {
  const { t } = useTranslation();
  if (fit === null) return null;
  const { lines, edge } = fit;
  if (lines <= PHONE_MAX_LINES)
    return (
      <span id={id} className="sr-only">
        {t(edge ? "storefrontV5.phoneLines.fitsEdge" : "storefrontV5.phoneLines.fits", { count: lines })}
      </span>
    );
  return (
    <p
      id={id}
      className="sfx-lines is-over"
      data-phone-lines={lines}
      data-phone-surface={surface}
    >
      <TriangleAlert size={14} aria-hidden="true" />
      <span>{t("storefrontV5.phoneLines.over", { count: lines })}</span>
    </p>
  );
}
