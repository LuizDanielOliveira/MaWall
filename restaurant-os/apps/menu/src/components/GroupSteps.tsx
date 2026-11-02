import type { GroupState } from '../state/modifiers';
import { tp } from '../strings-catalog';
import { Icon } from './Icon';

/*
 * ETAPAS DO PEDIDO (02/11/2026). Na meia a meia da Caserita o grupo
 * "Massa e borda" ficava DEPOIS de 56 sabores: o cliente escolhia as metades,
 * tocava em Adicionar, o botao estava apagado e nada dizia que faltava algo la
 * embaixo. As etapas ficam fixas no topo, cada uma diz se esta pronta, e um
 * toque leva ate ela. Com um grupo so, nao ha o que navegar e nada aparece.
 */

/** O grupo na tela: o mesmo atributo que as etapas e o rodape procuram. */
export const GROUP_ANCHOR = 'data-group-anchor';

export function firstPending(states: readonly GroupState[]): GroupState | null {
  return states.find((state) => !state.satisfied) ?? null;
}

/** Proxima etapa pendente DEPOIS desta, na ordem da tela. */
export function nextPendingAfter(states: readonly GroupState[], groupId: string): GroupState | null {
  const index = states.findIndex((state) => state.group.id === groupId);
  return states.slice(index + 1).find((state) => !state.satisfied) ?? null;
}

export function scrollToGroup(groupId: string): void {
  if (typeof document === 'undefined') return;
  const target = [...document.querySelectorAll<HTMLElement>(`[${GROUP_ANCHOR}]`)].find((element) => element.getAttribute(GROUP_ANCHOR) === groupId);
  if (!target) return;
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  target.classList.add('is-attention');
  setTimeout(() => target.classList.remove('is-attention'), 1400);
}

/** Leva a proxima etapa a vista depois que o React desenhou a escolha. */
export function advanceTo(state: GroupState | null): void {
  if (!state) return;
  setTimeout(() => scrollToGroup(state.group.id), 180);
}

export function GroupSteps({ states }: { states: readonly GroupState[] }) {
  if (states.length < 2) return null;
  return <nav className="shop-steps" aria-label={tp.product.stepsLabel}>
    <ol>{states.map((state, index) => {
      const status = state.satisfied && state.min > 0 ? tp.product.ready : state.min > 0 ? tp.product.required : tp.product.optional;
      return <li key={state.group.id}><button type="button" className={`shop-steps__chip${state.satisfied && state.min > 0 ? ' is-done' : ''}${!state.satisfied ? ' is-pending' : ''}`} onClick={() => scrollToGroup(state.group.id)}>
        <span className="shop-steps__n" aria-hidden="true">{state.satisfied && state.min > 0 ? <Icon name="check" /> : index + 1}</span>
        <span className="shop-steps__label"><strong>{state.group.name}</strong><small>{status}</small></span>
      </button></li>;
    })}</ol>
  </nav>;
}

/** Rodape: em vez de so "complete as escolhas", diz QUAL e leva ate ela. */
export function PendingJump({ id, states }: { id: string; states: readonly GroupState[] }) {
  const pending = firstPending(states);
  return <p id={id} className="shop-product__pending" aria-live="polite">
    {pending ? <button type="button" className="shop-product__pendingjump" onClick={() => scrollToGroup(pending.group.id)}>{tp.product.pendingGroup(pending.group.name)}<Icon name="chevron-down" /></button> : tp.product.choose}
  </p>;
}
