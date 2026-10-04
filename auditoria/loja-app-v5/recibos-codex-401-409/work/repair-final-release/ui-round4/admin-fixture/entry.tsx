import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/hanken-grotesk';
import '@fontsource-variable/jetbrains-mono';
import '@source/design-system/v2/tokens.css';
import '@source/design-system/v2/foundations.css';
import '@source/design-system/v2/theme-transition.css';
import '@source/styles.css';
import '@source/theme-ember.css';
import '@source/theme-command.css';
import '@source/design-system.css';
import '@source/ui/components.css';
import '@source/design-system/v2/design-100.css';
import '@source/settings.css';
import '@source/features/shell/operations-shell-v2.css';
import core from '@source/i18n/locales/pt-BR';
import settings from '@source/i18n/locales/parts/pt-BR.settings';
import storefront from '@source/i18n/locales/parts/pt-BR.storefrontV5';
import { StorefrontPanel } from '@source/components/settings/StorefrontPanel';
import { SettingsSectionNavigation } from '@source/components/settings/SettingsSectionNavigation';
import { configureFormatting } from '@source/ui/formatters';

document.documentElement.dataset.theme='light';
await i18n.use(initReactI18next).init({ lng:'pt-BR', resources:{'pt-BR':{translation:{...core,...settings,...storefront}}}, interpolation:{escapeValue:false} });
configureFormatting({locale:'pt-BR',currency:'BRL',timeZone:'America/Sao_Paulo'});
const query = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300000 }, mutations: { retry: false } } });
function Fixture() {
  const [saves,setSaves]=React.useState(0);
  React.useEffect(()=> { const handler=()=>setSaves(count=>count+1); window.addEventListener('fixture-saved',handler); return()=>window.removeEventListener('fixture-saved',handler);},[]);
  return <div className="app-shell ros-operations-shell ros-nav-v3" data-ui-version="2" style={{display:'block', minHeight:'100dvh'}}>
    <main className="app-main"><header className="app-topbar" style={{minHeight:70,display:'flex',justifyContent:'space-between',gap:10}}><strong>Configurações • Design</strong><small role="status">Teste local · {saves} alterações locais · nenhum dado de produção</small></header>
      <div className="app-content"><div className="set-page" data-settings-active="storefront"><div className="set-shell">
        <SettingsSectionNavigation compact title="Configurações" sectionLabel="Loja online" changeLabel="Trocar área"><button type="button" aria-current="page" onClick={()=>{}}>Loja online</button></SettingsSectionNavigation>
        <div className="set-body"><StorefrontPanel token="[REDIGIDO:segredo]" canManage /></div>
      </div></div></div>
    </main></div>;
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={query}><Fixture /></QueryClientProvider>);
