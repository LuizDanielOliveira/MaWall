import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { StudioPreviewApp } from './StudioPreviewApp';
import { configureFormatting } from './ui/formatters';
import { initI18n, ensureLocalePart } from './i18n';

// This standalone demo has no authenticated branch or settings provider.
// Production obtains its regionalization from the active branch instead.
configureFormatting({ locale: 'pt-BR', currency: 'BRL', timeZone: 'America/Sao_Paulo' });

void initI18n().then(() => ensureLocalePart('salonStudio')).then(() => {
  createRoot(window.document.getElementById('root')!).render(<StrictMode><StudioPreviewApp /></StrictMode>);
});
