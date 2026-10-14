import { lazy, Suspense } from "react";
import { SINAPSE_MASCOT_ENABLED } from "./sinapse-mascot-enabled";
import "./sinapse-mark.css";

/*
 * O ICONE DA SINAPSE NO MENU.
 *
 * O mesmo personagem azul aparece com ou sem animacao. O mascote compacto
 * (SinapseNavMascot) chega sob demanda; enquanto ele carrega, ou se falhar,
 * fica seu quadro de repouso. Este arquivo mora no pedaco de entrada do app,
 * entao so carrega o minimo.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

// Sem rede o pedaco nao chega; o menu nao pode cair por causa de um enfeite.
function StaticNavIcon() {
  return <span className="ros-sinapse-mark" aria-hidden="true" />;
}

const LazyNavMascot = lazy(() =>
  import("./SinapseNavMascot")
    .then((module) => ({ default: module.SinapseNavMascot }))
    .catch(() => ({ default: StaticNavIcon })),
);

// So a flag literal vem do modulo puro: nao traz as URLs nem um chunk estatico
// para todas as rotas. O override local e o mesmo do hero, aplicado no reload.
function readMascotActive() {
  if (SINAPSE_MASCOT_ENABLED) return true;
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem("ros:sinapse-mascot") === "1"
    );
  } catch {
    return false;
  }
}

const mascotActive = readMascotActive();

export function SinapseNavIcon() {
  if (!mascotActive) return <StaticNavIcon />;
  return (
    <Suspense fallback={<StaticNavIcon />}>
      <LazyNavMascot />
    </Suspense>
  );
}
