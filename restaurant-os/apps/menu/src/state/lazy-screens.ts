import { lazy } from 'react';

/**
 * AS TRÊS TELAS QUE NINGUÉM BAIXA ANTES DE ESCOLHER COMIDA.
 *
 * `CheckoutScreen` (970 linhas), `AddressStep` (982) e `DoneScreen` (822) somam
 * 2.774 linhas que **só existem depois** de a pessoa ter decidido pedir. Até
 * aqui elas viajavam no mesmo pacote do cardápio: quem abria o link pelo
 * Instagram, olhava o preço e fechava a aba — a maioria — pagava o download do
 * fechamento inteiro para não usar nada dele.
 *
 * POR QUE ISTO NÃO CONTRARIA `vite.config.ts`. O comentário de lá diz que
 * "nesta escala, dividir custa mais em ida-e-volta de rede do que economiza em
 * bytes". Era verdade: quando foi escrito, o pacote tinha 66 KB e as telas eram
 * pequenas. Com 92 KB e um fluxo onde duas telas de mil linhas só aparecem
 * depois de uma decisão do cliente, a conta virou — e `manualChunks: undefined`
 * continua valendo, porque ele governa agrupamento MANUAL; `import()` dinâmico
 * segue produzindo pedaço próprio.
 *
 * A OBJEÇÃO REAL do comentário — uma ida à rede no pior momento possível, que é
 * na hora de pagar — é resolvida por `prefetchCheckout`, não ignorada.
 */
export const CheckoutScreen = lazy(() =>
  import('../screens/CheckoutScreen').then((m) => ({
    default: m.CheckoutScreen,
  })),
);

export const AddressStep = lazy(() =>
  import('../screens/AddressStep').then((m) => ({ default: m.AddressStep })),
);

export const DoneScreen = lazy(() =>
  import('../screens/DoneScreen').then((m) => ({ default: m.DoneScreen })),
);

/** Já foi pedido? Buscar de novo é desperdício, não erro. */
let asked = false;

/**
 * BUSCA O FECHAMENTO NO MOMENTO EM QUE ELE DEIXA DE SER HIPOTÉTICO.
 *
 * O gatilho é o PRIMEIRO item entrando na sacola — não a abertura da loja (aí
 * não teria dividido nada) e não o toque em "Ver pedido" (aí a espera cairia
 * exatamente em cima do gesto). Entre um e outro há, no mínimo, o tempo de a
 * pessoa escolher o segundo item; num 3G ruim isso é mais que suficiente para
 * um pedaço desta ordem de tamanho.
 *
 * Falha em silêncio de propósito: se a rede cair aqui, o `React.lazy` tenta de
 * novo quando a tela for realmente montada, e é lá — dentro do
 * `PublicErrorBoundary`, que preserva a sacola e os dados já digitados — que o
 * cliente merece ver o erro. Um aviso agora seria sobre uma tela que ele ainda
 * nem pediu.
 */
export function prefetchCheckout(): void {
  if (asked) return;
  asked = true;
  void import('../screens/CheckoutScreen').catch(() => {
    // Nao houve pedido de tela nenhuma ainda: o `lazy` refaz na montagem.
    asked = false;
  });
}
