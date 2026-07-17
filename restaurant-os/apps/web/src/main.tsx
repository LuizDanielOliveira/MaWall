import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/manrope";
import "./i18n";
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Providers />
  </StrictMode>,
);
