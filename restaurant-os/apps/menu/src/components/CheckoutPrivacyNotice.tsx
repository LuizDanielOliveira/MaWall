import { Icon } from './Icon';
import '../shop-checkout-privacy.css';

/** Informative notice only. Opening it neither accepts terms nor changes consent. */
export function CheckoutPrivacyNotice({ onOpen }: { onOpen(): void }) {
  return <button type="button" className="shop-co__privacy-link shop-checkout-privacy"
    aria-label="Abrir aviso de privacidade" aria-haspopup="dialog" onClick={onOpen}>
    <Icon name="info" />
    <span className="shop-checkout-privacy__copy">
      <strong>Aviso de privacidade</strong>
      <span className="shop-co__privacy-summary">Dados usados para concluir o pedido.</span>
    </span>
    <Icon name="chevron-right" />
  </button>;
}
