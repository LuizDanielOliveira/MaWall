import { CheckCircle2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../lib/api";
import { QUEUE_ROWS } from "../../model/hoje";
import { ProductPhoto } from "../produtos/ProductRow";

/*
 * UMA FILA DE HOJE, num molde unico para as tres: cabecalho com a contagem,
 * ate quatro linhas e o rodape colado no fundo. Os tres cartoes ficam na
 * mesma grade (mesma largura e altura) e cada linha tem o mesmo desenho: foto
 * e nome em cima; embaixo o campo ou o texto a esquerda e o botao de largura
 * fixa a direita. Com menos de quatro, o espaco que sobra e uma linha de
 * aviso do tamanho de uma linha (o cartao nao encolhe).
 * Comentario sem acento (catraca de i18n).
 */

export function QueueCard({
  title,
  count,
  allDone,
  footer,
  children,
  shown,
}: {
  title: string;
  count: number;
  /** O texto quando a fila esta vazia. */
  allDone: string;
  /** O rodape so aparece com fila (botao para o resto); `null` deixa o cartao sem rodape. */
  footer: ReactNode;
  children: ReactNode;
  /** Quantas linhas a fila mostra (no maximo quatro). */
  shown: number;
}) {
  const { t } = useTranslation();
  return (
    <section className="cdp-card cdp-q" aria-label={title}>
      <header>
        <h4>{title}</h4>
        <span className={`cdp-qn${count ? "" : " is-zero"}`}>{count}</span>
      </header>
      <div className="cdp-qrows">
        {children}
        {shown < QUEUE_ROWS && (
          <p className={`cdp-qok${shown ? "" : " is-all"}`}>
            {!shown && <CheckCircle2 aria-hidden="true" />}
            {shown ? t("cardapio.hoje.onlyThese", { count: shown }) : allDone}
          </p>
        )}
      </div>
      {footer && <footer>{footer}</footer>}
    </section>
  );
}

/*
 * O retorno de erro mora DENTRO do molde: a frase curta ocupa o lugar do
 * campo ou do texto de apoio (a linha nao cresce) e o X devolve o que estava
 * ali (o rascunho do campo fica guardado). O botao da direita segue valendo
 * para tentar de novo.
 */
export function QueueRow({
  product,
  slot,
  action,
  error,
  onDismiss,
  rowKey,
}: {
  product: Product;
  slot: ReactNode;
  action: ReactNode;
  /** A frase CURTA do erro (`shortErrorOf`), nunca o texto longo do servidor. */
  error?: string | null;
  onDismiss?: () => void;
  rowKey: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={`cdp-qi${error ? " has-err" : ""}`} data-queue-row={rowKey} data-flip-id={rowKey}>
      <span className="cdp-qth">
        <ProductPhoto product={product} />
      </span>
      <b className="cdp-qt">{product.name}</b>
      {error ? (
        <div className="cdp-qs is-err" role="alert">
          <small className="cdp-err">{error}</small>
          {onDismiss && (
            <button type="button" className="cdp-btn is-icon is-ghost" aria-label={t("cardapio.errors.dismiss")} onClick={onDismiss}>
              <X aria-hidden="true" />
            </button>
          )}
        </div>
      ) : (
        <div className="cdp-qs">{slot}</div>
      )}
      <div className="cdp-qa">{action}</div>
    </div>
  );
}
