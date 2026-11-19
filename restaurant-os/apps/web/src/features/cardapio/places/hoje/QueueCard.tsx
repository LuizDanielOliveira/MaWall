import { CheckCircle2 } from "lucide-react";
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
      <footer>{footer}</footer>
    </section>
  );
}

export function QueueRow({
  product,
  slot,
  action,
  error,
  rowKey,
}: {
  product: Product;
  slot: ReactNode;
  action: ReactNode;
  error?: string | null;
  rowKey: string;
}) {
  return (
    <div className={`cdp-qi${error ? " has-err" : ""}`} data-queue-row={rowKey}>
      <span className="cdp-qth">
        <ProductPhoto product={product} />
      </span>
      <b className="cdp-qt">{product.name}</b>
      <div className="cdp-qs">{slot}</div>
      <div className="cdp-qa">{action}</div>
      {error && (
        <small className="cdp-err cdp-qe" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
