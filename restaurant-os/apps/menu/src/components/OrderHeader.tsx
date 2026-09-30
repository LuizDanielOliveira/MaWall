import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { to } from '../strings-order';
export function OrderHeader({ title, subtitle, onBack, badge }: { title: string; subtitle: string; onBack(): void; badge?: ReactNode }) {
  return <header className="shop-order__header"><button type="button" className="shop-order__back" aria-label={to.common.back} onClick={onBack}><Icon name="chevron-left" /></button>
    <div className="shop-order__heading"><h1 data-step-title="done" tabIndex={-1}>{title}</h1><p>{subtitle}</p></div>{badge}
  </header>;
}
