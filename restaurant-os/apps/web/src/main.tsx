import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./i18n";
import { Providers } from "./app/providers";
import "./styles.css";
import "./theme-ember.css";
import "./theme-command.css";
import "./components/floor-map/salon.css";
import "./customers.css";
import "./admin.css";
import "./settings.css";
import "./reports.css";
import "./alerts.css";
import "./login.css";
import "./mfa.css";
import "./documents.print.css";
import "./design-system.css";
import "./ui/components.css";
import "./waiter/waiter.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Providers />
  </StrictMode>,
);
