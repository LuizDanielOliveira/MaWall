import type { Step } from './steps.ts';

/**
 * QUANDO REVALIDAR O CARDAPIO — a decisao, fora do componente.
 *
 * A reconciliacao (o que fazer com a sacola quando o cardapio novo chega) ja e
 * pura e testada em `reconcileLines`. Os GATILHOS nao eram: viviam em
 * listeners dentro de um `useEffect` e num handler de clique, e a unica prova
 * de que "voltar para a aba revalida" era ler o codigo. Esta funcao e a regra
 * inteira; o App so a consulta.
 *
 * Os tres gatilhos e o que cada um respeita:
 *
 *   - `focus` (a janela voltou ao foco) e `visibility` (a aba voltou a ficar
 *     visivel): revalidam SO com a pagina visivel e sem outra revalidacao em
 *     voo — o evento de foco dispara junto do de visibilidade e, sem a trava,
 *     cada retorno a aba custaria duas idas a rede;
 *   - `checkout` (o cliente tocou em Continuar): revalida SEMPRE. E o ultimo
 *     instante antes de o cliente digitar nome e telefone, e uma leitura em
 *     voo disparada por foco nao pode engolir a leitura que decide se a sacola
 *     ainda vale — o submit refaz a checagem e falha fechado de qualquer
 *     jeito, mas descobrir ali e descobrir depois de digitar tudo.
 *
 * No acompanhamento (`done`) nenhum gatilho revalida: a sacola ja virou
 * pedido, e o cardapio novo nao muda nada do que a tela mostra.
 */
export type MenuRefreshTrigger = 'focus' | 'visibility' | 'checkout';

export function shouldRefreshMenu(input: {
  trigger: MenuRefreshTrigger;
  step: Step;
  visibility: DocumentVisibilityState;
  inFlight: boolean;
}): boolean {
  if (input.step === 'done') return false;
  if (input.trigger === 'checkout') return true;
  if (input.inFlight) return false;
  return input.visibility === 'visible';
}
