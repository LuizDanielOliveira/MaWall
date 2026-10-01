import '../shop-payment-card.css';

export const BRAND_LABEL: Record<string, string> = { visa: 'Visa', master: 'Mastercard', amex: 'American Express', elo: 'Elo', hipercard: 'Hipercard' };
const known = Object.keys(BRAND_LABEL);
const keyOf = (brand: string) => ({ mastercard: 'master', americanexpress: 'amex' }[brand.toLowerCase().replace(/\s/g, '')] ?? brand.toLowerCase());

/** Local vector marks, selected exclusively from provider metadata. */
export function PaymentBrand({ brand }: { brand: string }) {
  const key = keyOf(brand);
  return <span className="shop-payment-brand" aria-hidden="true" data-payment-brand={key}>
    {key === 'master' ? <svg viewBox="0 0 48 30"><circle cx="18" cy="15" r="12" fill="#eb001b" /><circle cx="30" cy="15" r="12" fill="#f79e1b" /><path d="M24 4.6a12 12 0 0 0 0 20.8 12 12 0 0 0 0-20.8" fill="#ff5f00" /></svg>
      : key === 'visa' ? <svg viewBox="0 0 56 30"><rect width="56" height="30" rx="4" fill="#fff" /><text x="28" y="21" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="20" fontWeight="800" fontStyle="italic" letterSpacing="-1" fill="#1434cb">VISA</text></svg>
      : key === 'amex' ? <svg viewBox="0 0 48 30"><rect width="48" height="30" rx="4" fill="#006fcf" /><rect x="3" y="3" width="42" height="24" rx="2" fill="none" stroke="#fff" strokeOpacity=".6" /><text x="24" y="20" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="11" fontWeight="800" fill="#fff">AMEX</text></svg>
      : key === 'elo' ? <svg viewBox="0 0 48 30"><rect width="48" height="30" rx="4" fill="#121212" /><circle cx="11" cy="10" r="3" fill="#ffcb05" /><circle cx="11" cy="20" r="3" fill="#00a4e0" /><circle cx="19" cy="15" r="3" fill="#ef4123" /><text x="34" y="21" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="15" fontWeight="700" fill="#fff">elo</text></svg>
      : key === 'hipercard' ? <svg viewBox="0 0 54 30"><rect width="54" height="30" rx="4" fill="#b3131b" /><text x="27" y="20" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="10" fontStyle="italic" fontWeight="700" fill="#fff">Hipercard</text></svg>
      : <span>{BRAND_LABEL[key] ?? brand}</span>}
  </span>;
}

export function BrandStrip({ active }: { active: string | null }) {
  const selected = active ? keyOf(active) : null;
  return <span className="shop-cardpay__brands" aria-hidden="true">{known.map(key => <span key={key} className={`shop-cardpay__brand${selected === key ? ' is-on' : selected ? ' is-dim' : ''}`}><PaymentBrand brand={key} /></span>)}{active && selected && !known.includes(selected) ? <span className="shop-cardpay__brand is-on shop-cardpay__brand--chip"><PaymentBrand brand={active} /></span> : null}</span>;
}
