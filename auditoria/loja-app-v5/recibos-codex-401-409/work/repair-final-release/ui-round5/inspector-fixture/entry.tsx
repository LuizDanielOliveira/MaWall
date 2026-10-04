import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import '@source/design-system/v2/tokens.css';
import '@source/design-system/v2/foundations.css';
import '@source/styles.css';
import '@source/theme-ember.css';
import '@source/theme-command.css';
import '@source/design-system.css';
import '@source/ui/components.css';
import '@source/design-system/v2/design-100.css';
import '@source/features/shell/operations-shell-v2.css';
import '@source/components/menu/menu-workspace.css';
import core from '@source/i18n/locales/pt-BR';
import menu from '@source/i18n/locales/parts/pt-BR.menu';
import { ProductInspector } from '@source/components/menu/ProductInspector';
import { advanceAuthenticationTransition } from '@source/lib/authorization-session';
import { configureFormatting } from '@source/ui/formatters';
import { actor } from './mock-context';

document.documentElement.dataset.theme = 'light';
await i18n.use(initReactI18next).init({ lng: 'pt-BR', resources: { 'pt-BR': { translation: { ...core, ...menu } } }, interpolation: { escapeValue: false } });
configureFormatting({ locale: 'pt-BR', currency: 'BRL', timeZone: 'America/Sao_Paulo' });
advanceAuthenticationTransition(actor);
const query = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const product = { id: 'fixture-travessa', tenantId: actor.tenantId, branchId: actor.branchId, name: 'Travessa de peixe meio a meio · LOCAL', sku: 'LOCAL-ONLY', builderKind: 'HALF_AND_HALF', priceCents: 5000, costCents: 2000, updatedAt: '2026-10-01T12:00:00Z', modifierGroups: [], isActive: true, isAvailable: false };
const state = { state: 'PAUSED', issues: [], checksPassed: 6, marginPercent: 60, explanation: { key: 'menu.state.badge.paused' } };
function Fixture() {
  const [mobile, setMobile] = React.useState(matchMedia('(max-width:760px)').matches);
  const [open, setOpen] = React.useState(true);
  const [saves, setSaves] = React.useState(0);
  React.useEffect(() => {
    const media = matchMedia('(max-width:760px)');
    const resize = () => setMobile(media.matches);
    const saved = () => setSaves(count => count + 1);
    media.addEventListener('change', resize); window.addEventListener('fixture-saved', saved);
    return () => { media.removeEventListener('change', resize); window.removeEventListener('fixture-saved', saved); };
  }, []);
  return <div className="app-shell app-shell-refined ros-operations-shell ros-nav-v3" data-ui-version="2">
    {!mobile && <aside className="ros-rail" aria-label="Navegação local"><div className="ros-rail-top"><button type="button" className="ros-rail-btn">M</button></div><nav className="ros-rail-center"><button type="button" className="ros-rail-btn">C</button></nav><div className="ros-rail-foot">Local</div></aside>}
    <main className="app-main"><header className="app-topbar"><strong>Catálogo · fixture local</strong></header>
      <div className="app-content"><div className="app-section-swap"><section className="mw-workspace">
        <aside className="mw-rail">Categorias</aside><main className="mw-main"><p role="status">Dados locais em RAM · {saves} alterações locais</p><button type="button" onClick={() => setOpen(true)}>Abrir travessa local</button></main>
        {open && <ProductInspector token="[REDIGIDO:segredo]" product={product} state={state} station={null} canManage canViewInventory={false} canManageInventory={false} busy={false} onEdit={() => {}} onToggleAvailability={() => {}} onToggleActive={() => {}} onDuplicate={() => {}} onClose={() => setOpen(false)} />}
      </section></div></div>
    </main>
    {mobile && <nav className="ros-bottom-bar" aria-label="Navegação inferior local">{['Início','Pedidos','Catálogo','Mesas','Mais'].map(label => <button type="button" key={label}>{label}</button>)}</nav>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={query}><Fixture /></QueryClientProvider>);
