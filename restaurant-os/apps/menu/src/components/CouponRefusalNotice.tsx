import type { ReactNode, Ref } from 'react';
import { Icon } from './Icon';
import { couponRefusalText, type CouponRefusal } from '../state/coupon';
import { tco } from '../strings-coupons';
import { money } from '../format';
import { useOptionalShopShell } from '../state/shop-shell';
import '../shop-coupon-refusal.css';

/**
 * O CUPOM QUE NAO VALEU, NO LUGAR DELE (02/10/2026).
 *
 * Em 01/10/2026 o dono, logado, viu "BEMVINDO10 aplicado · Desconto de R$ 12,60"
 * na sacola e so o envio recusou, com uma frase generica e sem saida. Este
 * cartao e a resposta unica da sacola e do checkout: o codigo continua a vista
 * (a pessoa confere a digitacao), a etiqueta diz "Nao aplicado" — nunca
 * "aplicado" —, a linha de baixo diz POR QUE quando a conta dona recebeu o
 * motivo e a saida e sempre a mesma, tirar o cupom. A recusa ja foi anunciada
 * na regiao viva da casca; aqui nao ha `role` para nao falar duas vezes.
 *
 * A ACAO DO ENVIO RECUSADO MORA NUMA LINHA PROPRIA (revisao de UX da onda R0,
 * M1, 02/10/2026): dentro da coluna do texto ela ficava com ~155 px num
 * celular de 390 e quebrava em tres linhas, com o valor orfao. `removeRef`
 * deixa quem monta o cartao levar o foco ao "Remover" quando a recusa acaba de
 * nascer de um toque da pessoa (M4) — sem ele o formulario que sumiu deixava o
 * foco no `body`.
 */
export function CouponRefusalNotice({ refusal, onRemove, disabled = false, removeRef, children }: {
  refusal: CouponRefusal;
  onRemove?: () => void;
  disabled?: boolean;
  removeRef?: Ref<HTMLButtonElement>;
  /** A acao extra do envio recusado ("Remover cupom e fazer o pedido"). */
  children?: ReactNode;
}) {
  const store = useOptionalShopShell()?.store;
  const missing = refusal.missingCents && store ? money(refusal.missingCents, store) : null;
  return <div className="shop-coupon-refusal" data-reason={refusal.reason ?? 'GENERIC'}>
    <span className="shop-coupon-refusal__icon" aria-hidden="true"><Icon name="ticket" /></span>
    <div className="shop-coupon-refusal__body">
      <p className="shop-coupon-refusal__head"><code>{refusal.code}</code><span className="shop-coupon-refusal__badge">{tco.notApplied}</span></p>
      <p className="shop-coupon-refusal__why">{couponRefusalText(refusal.reason, missing)}</p>
    </div>
    {onRemove ? <button ref={removeRef} type="button" className="shop-coupon-refusal__remove" disabled={disabled} aria-label={tco.removeNamed(refusal.code)} onClick={onRemove}>{tco.removeShort}</button> : null}
    {children ? <div className="shop-coupon-refusal__actions">{children}</div> : null}
  </div>;
}

/**
 * O CUPOM QUE SAIU DA SACOLA POR PRAZO (onda R3, UX m10).
 *
 * A escolha vale 6 h (`CHOSEN_COUPON_TTL_MS`); depois disso ela deixava de
 * voltar calada. O mesmo cartao, em tom neutro (o cupom pode valer ainda — so
 * a escolha venceu), com o codigo, "Aplicar de novo" e "Dispensar".
 * `role="status"`: e a unica voz deste aviso, dito uma vez.
 */
export function CouponExpiredNotice({ code, onReapply, onDismiss, disabled = false }: {
  code: string;
  onReapply: () => void;
  onDismiss: () => void;
  disabled?: boolean;
}) {
  return <div className="shop-coupon-refusal is-pending" data-coupon-state="expired">
    <span className="shop-coupon-refusal__icon" aria-hidden="true"><Icon name="ticket" /></span>
    <div className="shop-coupon-refusal__body">
      <p className="shop-coupon-refusal__head"><code>{code}</code><span className="shop-coupon-refusal__badge">{tco.expiredBadge}</span></p>
      <p className="shop-coupon-refusal__why" role="status">{tco.expired}</p>
      <button type="button" className="shop-coupon-refusal__retry" disabled={disabled} onClick={onReapply}>{tco.reapply}</button>
    </div>
    <button type="button" className="shop-coupon-refusal__remove" disabled={disabled} aria-label={tco.dismissNamed(code)} onClick={onDismiss}>{tco.dismissShort}</button>
  </div>;
}

/**
 * O CUPOM ESCOLHIDO, AINDA SEM VEREDITO (02/10/2026).
 *
 * Escolhido no pop-up, na lista ou num banner — ou reperguntado depois do
 * login, da troca de modalidade ou do endereco. Ate a cotacao que pergunta por
 * ele chegar, a tela nao promete desconto nenhum: diz que esta conferindo (ou,
 * sem resposta, oferece conferir de novo) e deixa o codigo a vista, com a
 * mesma saida de sempre. Mesmo cartao da recusa, em tom neutro: nada deu
 * errado ainda. `role="status"` porque esta e a unica voz desta espera.
 */
export function CouponPendingNotice({ code, text, onRetry, onRemove, disabled = false }: {
  code: string;
  text: string;
  onRetry?: () => void;
  onRemove?: () => void;
  disabled?: boolean;
}) {
  return <div className="shop-coupon-refusal is-pending" data-coupon-state="pending">
    <span className="shop-coupon-refusal__icon" aria-hidden="true"><Icon name="ticket" /></span>
    <div className="shop-coupon-refusal__body">
      <p className="shop-coupon-refusal__head"><code>{code}</code><span className="shop-coupon-refusal__badge">{tco.selected}</span></p>
      <p className="shop-coupon-refusal__why" role="status">{text}</p>
      {onRetry ? <button type="button" className="shop-coupon-refusal__retry" disabled={disabled} onClick={onRetry}>{tco.recheck}</button> : null}
    </div>
    {onRemove ? <button type="button" className="shop-coupon-refusal__remove" disabled={disabled} aria-label={tco.removeNamed(code)} onClick={onRemove}>{tco.removeShort}</button> : null}
  </div>;
}
