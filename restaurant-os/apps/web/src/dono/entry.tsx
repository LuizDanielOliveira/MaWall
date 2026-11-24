/**
 * ENTRADA DO APP DO DONO (`/dono` -> `dono.html`).
 *
 * Documento proprio, grafo proprio: nada de `main.tsx`, `Providers`,
 * `App.tsx`, `RealtimeProvider`, i18n do painel nem `styles.css`. O orcamento
 * desta entrada (JS e CSS) e cobrado a parte em `check:web:bundle`.
 *
 * A ORDEM DOS IMPORTS E CONTRATO: `./boot/start` vem primeiro e dispara as
 * leituras de bootstrap e home antes de o React ser avaliado.
 */
import "./boot/start";
import "../design-system/v2/tokens.css";
import "@fontsource-variable/hanken-grotesk";
import "@fontsource-variable/jetbrains-mono";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DonoRoot } from "./boot/DonoRoot";
import { early } from "./boot/early";
import { startLifecycle } from "./boot/lifecycle";
import { listenWorkerNavigation, registerWorkerAfterBoot } from "./boot/sw";
import { setRegion, textsReady } from "./i18n";

// As folhas do KIT (`styles/*.css`: base, pecas, movimento), todas na folha
// de entrada, em ordem alfabetica; uma folha nova da pasta entra sozinha.
import.meta.glob("./styles/*.css", { eager: true });

startLifecycle();
listenWorkerNavigation();
registerWorkerAfterBoot();
early
  .bootstrap()
  ?.then((bootstrap) => setRegion(bootstrap.region))
  .catch(() => undefined);

const container = document.getElementById("dono-root");
if (!container) throw new Error("DONO_ROOT_MISSING");
const root = createRoot(container);
// Em pt-BR resolve na hora; em ingles espera o texto para nao trocar no quadro seguinte.
void textsReady().finally(() => {
  root.render(
    <StrictMode>
      <DonoRoot />
    </StrictMode>,
  );
});
