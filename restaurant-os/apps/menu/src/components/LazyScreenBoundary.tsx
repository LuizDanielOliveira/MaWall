import { Suspense, type ComponentProps } from "react";
import { PublicErrorBoundary } from "./PublicErrorBoundary";
import { t } from "../strings";

/**
 * A espera entre tocar e a tela chegar.
 *
 * Quase sempre invisível: o pedaço do fechamento já foi buscado quando o
 * primeiro item entrou na sacola. Ela existe para o caso em que não foi — rede
 * caindo no meio, aba aberta direto no `/fechar` por um link colado — e diz
 * "carregando" com as palavras que o resto da loja já usa, em vez de piscar uma
 * tela branca sem explicação.
 *
 * `role="status"` e não `alert`: é progresso, não problema.
 */
export function ScreenLoading() {
  return (
    <main className="shop-skel-form" id="conteudo-principal" aria-busy="true">
      {/* A FORMA do que vem (B-03): cabeçalho de passo com o círculo do
          voltar, dois blocos-cartão com campos e o CTA — a geometria real do
          fechamento, para a troca esqueleto→tela não mover nada de lugar. */}
      <div className="shop-skel-head">
        <div className="shop-skeleton shop-skeleton--circle" />
        <div className="shop-skeleton shop-skeleton--title" />
      </div>
      <div className="shop-skel-block">
        <div className="shop-skeleton shop-skeleton--label" />
        <div className="shop-skeleton shop-skeleton--field" />
        <div className="shop-skeleton shop-skeleton--field" />
      </div>
      <div className="shop-skel-block">
        <div className="shop-skeleton shop-skeleton--label" />
        <div className="shop-skeleton shop-skeleton--field" />
      </div>
      <div className="shop-skeleton shop-skeleton--cta" />
      <span className="shop-sr" role="status">
        {t.a11y.loading}
      </span>
    </main>
  );
}

/** Keep one stable error/retry boundary around the shared screen skeleton. */
export function LazyScreenBoundary({
  surface,
  resetKey,
  contactPhone,
  children,
}: ComponentProps<typeof PublicErrorBoundary>) {
  return (
    <PublicErrorBoundary
      surface={surface}
      resetKey={resetKey}
      contactPhone={contactPhone}
    >
      <Suspense fallback={<ScreenLoading />}>{children}</Suspense>
    </PublicErrorBoundary>
  );
}
