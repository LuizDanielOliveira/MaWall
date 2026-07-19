import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/manrope";
// Aurora OS identity fonts (design-aurora-os). Space Grotesk = display,
// Hanken Grotesk = UI/body, JetBrains Mono = tabular/mono. Self-hosted like
// the rest of the app; the V2 font tokens point at these families.
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/hanken-grotesk";
import "@fontsource-variable/jetbrains-mono";
import { initI18n } from "./i18n";
import { Providers } from "./app/providers";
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

// O catalogo do idioma base registra ANTES do primeiro render — nenhum
// componente ve chave crua e o entry nao carrega os dois idiomas inteiros.
void initI18n().then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Providers />
    </StrictMode>,
  );
});
