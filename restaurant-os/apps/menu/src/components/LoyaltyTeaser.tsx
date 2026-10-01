import { useShopShell } from "../state/shop-shell";
import type { CSSProperties } from "react";
import { loyaltyTeaserPresentation, readableAccentText } from "../loyalty-teaser";
import { Icon } from "./Icon";
import "../shop-loyalty-teaser.css";
export function LoyaltyTeaser() {
  const shell = useShopShell();
  const program = shell.store?.loyalty;
  if (!program || !shell.store?.capabilities.loyalty) return null;
  const design = loyaltyTeaserPresentation(shell.store.loyaltyTeaser);
  if (!design.enabled) return null;
  const balance = shell.account?.loyalty?.points;
  const style = {
    '--club-from': design.backgroundFrom, '--club-to': design.backgroundTo,
    '--club-text': design.textColor, '--club-accent': design.accentColor,
    '--club-button-text': readableAccentText(design.accentColor),
  } as CSSProperties;
  return <aside className="shop-club-teaser" data-custom-art={Boolean(design.imageUrl)} style={style} aria-label={program.name}>
    <div className="shop-club-teaser__copy">
      <span className="shop-club-teaser__eyebrow"><Icon name="spark" />{design.eyebrow}</span>
      <h3>{design.title}</h3>
      {design.description ? <p className="shop-club-teaser__description">{design.description}</p> : null}
      {design.showRate && Number.isFinite(program.pointsPerReal) && program.pointsPerReal > 0 ?
        <span className="shop-club-teaser__rate">R$ 1 = {program.pointsPerReal.toLocaleString('pt-BR')} {program.pointsPerReal === 1 ? 'ponto' : 'pontos'}</span> : null}
    </div>
    <img className="shop-club-teaser__art" src={design.imageUrl ?? '/assets/club-rewards-v1.webp'}
      width={512} height={512} alt="" aria-hidden="true" loading="lazy" decoding="async" draggable={false}
      onError={(event) => { if (design.imageUrl) event.currentTarget.src = '/assets/club-rewards-v1.webp'; }} />
    <div className="shop-club-teaser__footer">
      {design.showPoints && typeof balance === 'number' && Number.isFinite(balance) ?
        <span className="shop-club-teaser__balance">Seu saldo<strong>{Math.max(0, balance).toLocaleString('pt-BR')} pontos</strong></span> :
        <span className="shop-club-teaser__invitation">Mais sabor.<br />Mais vantagens.</span>}
      <button type="button" onClick={() => shell.goTo({ step: design.destination === 'COUPONS' ? 'coupons' : 'account' })}>
        {design.buttonLabel}<Icon name="chevron-right" />
      </button>
    </div>
  </aside>;
}
