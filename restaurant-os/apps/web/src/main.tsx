import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Aurora OS identity fonts (design-aurora-os). Space Grotesk = display,
// Hanken Grotesk = UI/body, JetBrains Mono = tabular/mono. Self-hosted like
// the rest of the app; the V2 font tokens point at these families.
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/hanken-grotesk";
import "@fontsource-variable/jetbrains-mono";
import { initI18n } from "./i18n";
import { Providers } from "./app/providers";
import {
  SafeErrorBoundary,
  SafeFailureScreen,
} from "./components/errors/SafeErrorBoundary";
import { reportClientError } from "./lib/client-error-telemetry";
import { installStaleBundleRecovery } from "./lib/stale-bundle-recovery";
import "./design-system/v2";
import { initTheme } from "./design-system/v2/theme";
import "./styles.css";
import "./theme-ember.css";
import "./theme-command.css";
import "./mfa.css";
import "./design-system.css";
import "./ui/components.css";
import "./design-system/v2/design-100.css";

initTheme();
// Deploy no meio do servico: o SW novo (skipWaiting/clientsClaim) apaga os
// chunks com hash antigo enquanto a aba continua rodando o JS velho. Registrar
// isto antes do primeiro render cobre tambem os imports que nao passam pelo
// boundary de rota.
installStaleBundleRecovery();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("ROOT_ELEMENT_MISSING");
}
const root = createRoot(rootElement);

// O catalogo do idioma base registra ANTES do primeiro render — nenhum
// componente ve chave crua e o entry nao carrega os dois idiomas inteiros.
void initI18n()
  .then(() => {
    root.render(
      <StrictMode>
        <SafeErrorBoundary surface="application" bootstrap>
          <Providers />
        </SafeErrorBoundary>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => {
    const diagnostic = reportClientError(error, "i18n-bootstrap");
    root.render(
      <StrictMode>
        <SafeFailureScreen
          diagnostic={diagnostic}
          bootstrap
          onRetry={() => window.location.reload()}
        />
      </StrictMode>,
    );
  });
