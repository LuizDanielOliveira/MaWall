import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Aurora OS identity fonts (design-aurora-os). Space Grotesk = display,
// Hanken Grotesk = UI/body, JetBrains Mono = tabular/mono. Self-hosted like
// the rest of the app; the V2 font tokens point at these families.
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/hanken-grotesk";
import "@fontsource-variable/jetbrains-mono";
import { initI18n } from "./i18n";
import { awaitBootFonts } from "./lib/boot-fonts";
import { Providers } from "./app/providers";
import {
  SafeErrorBoundary,
  BootstrapFailure,
} from "./components/errors/SafeErrorBoundary";
import { config } from "./lib/config";
import { prepareRum } from "./lib/rum-bootstrap";
import type { RumSample } from "./lib/rum";
import { installStaleBundleRecovery } from "./lib/stale-bundle-recovery";
import "./design-system/v2";
import { initTheme } from "./design-system/v2/theme";
import "./styles.css";
import "./theme-ember.css";
import "./theme-command.css";
import "./design-system.css";
import "./ui/components.css";
import "./design-system/v2/design-100.css";
// Modo leve (Mac, ou quem escolheu em Configuracoes): so casa com
// `html[data-ros-power="lite"]`. Ver lib/power-mode.js e o porque medido na
// propria folha.
import "./design-system/power-lite.css";

initTheme();
// O modulo do modo leve e baixado no Mac (`navigator.platform` e "MacIntel"
// tambem no chip Apple; quem separa e o proprio modulo) ou quando o aparelho
// ja escolheu Ligado/Desligado em Configuracoes > Personalizacao. Windows e
// Linux no automatico nao pagam um byte dele — o script de Entregas mora perto
// do teto por rota. Corre em paralelo ao boot, sem segura-lo.
let powerChoice: string | null = null;
try {
  powerChoice = localStorage.getItem("ros-power");
} catch {
  // Armazenamento bloqueado: so o automatico.
}
if (/^Mac/.test(navigator.platform) || powerChoice) {
  void import("./lib/power-mode")
    .then(({ startPowerMode }) => startPowerMode())
    .catch(() => undefined);
}
// Restore an explicit recovery navigation before the router reads its URL.
// Background preload failures never reload an active form or order.
installStaleBundleRecovery();

/*
 * A MEDIDA DE CAMPO ARMA ANTES DO PRIMEIRO RENDER.
 *
 * `PerformanceObserver` com `buffered: true` recupera o que aconteceu antes de
 * ele existir, mas so enquanto o navegador ainda guarda o buffer. Armar depois
 * do render arriscaria perder justamente o LCP da primeira tela — a unica
 * medida que responde "o painel abriu rapido no tablet do salao?".
 *
 * `credentials: "omit"` e `keepalive`, e NAO `navigator.sendBeacon`: o
 * sendBeacon envia sempre com credenciais e nao aceita cabecalho, entao o
 * cookie de sessao do painel faria o `CsrfOriginGuard` do servidor exigir
 * `x-csrf-token` e responder 403 em silencio — a medida sumiria sem ninguem
 * perceber. `keepalive` da a mesma garantia de entrega no descarregamento.
 *
 * Sem opt-in, nem o runtime das metricas e baixado. Quando habilitado, o boot
 * aguarda os observadores junto do idioma/fontes, com prazo finito: falha de
 * telemetria nao impede abrir o produto nem arma um coletor depois do render.
 */
const rumReady = prepareRum((amostra: RumSample) => {
  try {
    void fetch(`${config.apiUrl}/public/v1/rum`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(amostra),
      credentials: "omit",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* `fetch` ausente, aba morrendo: observabilidade nunca derruba a tela. */
  }
}, {
  VITE_RUM_SAMPLE_RATE: import.meta.env.VITE_RUM_SAMPLE_RATE,
  MODE: import.meta.env.MODE,
  DEV: import.meta.env.DEV,
});

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("ROOT_ELEMENT_MISSING");
}
const root = createRoot(rootElement);

// O catalogo do idioma base registra ANTES do primeiro render — nenhum
// componente ve chave crua e o entry nao carrega os dois idiomas inteiros.
// As fontes da tela de boot sao pedidas JUNTO, e o primeiro render espera as
// duas coisas: o boot nunca pinta com a fonte de reserva para trocar no
// quadro seguinte (ver lib/boot-fonts.ts). A espera de fonte tem teto e nunca
// falha, entao so o idioma decide entre o painel e a tela de falha.
void Promise.all([initI18n(), awaitBootFonts(), rumReady])
  .then(() => {
    root.render(
      <StrictMode>
        <SafeErrorBoundary surface="application" bootstrap>
          <Providers />
        </SafeErrorBoundary>
      </StrictMode>,
    );
  })
  .catch(async (error: unknown) => {
    // A failed locale also has a first render; finish or abandon telemetry first.
    await rumReady;
    root.render(
      <StrictMode>
        <SafeErrorBoundary surface="i18n-bootstrap" bootstrap onRetry={() => window.location.reload()}>
          <BootstrapFailure error={error} />
        </SafeErrorBoundary>
      </StrictMode>,
    );
  });
