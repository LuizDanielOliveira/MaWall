import { DialogPresence } from "../../ui/dialog-presence";
import { Suspense, useEffect, useState } from "react";
import {
  useEffectiveFeatureFlags,
} from "../../app/use-effective-feature-flags";
import { useAuth } from "../../auth/use-auth";
import type { HelpAudience } from "../../../../../packages/help-catalog/dist/index.js";
import { enabledHelpFlags } from "./help-feature";
import { HelpButton } from "./HelpButton";
import { retryableLazyComponent } from "../../lib/retryable-lazy";

/*
 * O PAINEL CHEGA DEPOIS DO CLIQUE, e nao junto com o botao.
 *
 * Este componente e montado por quatro telas, e uma delas (`RecoveryCodesPage`)
 * pertence ao fluxo de login — ou seja, entra no chunk de ENTRADA, o que todo
 * mundo baixa antes de ver qualquer coisa. Enquanto o `import` do `HelpDrawer`
 * era estatico, ele arrastava junto o catalogo inteiro de ajuda (`catalog.js` +
 * `procedures.js`, 90 KiB brutos) para dentro dessa primeira carga.
 *
 * Medido: a expansao do catalogo levou o entry de 164,53 KiB para 177,66 KiB
 * comprimidos, contra um teto de 165 — e o gate que teria barrado isso estava
 * quebrado por outro motivo no mesmo dia, entao ninguem viu.
 *
 * O conteudo so serve depois que alguem clica no "?". Trazer aqui e o mesmo
 * desenho que `OperationalDashboard` ja usava para o proprio painel; a diferenca
 * e que agora as duas portas de ajuda do produto se comportam igual.
 */
const HelpDrawer = retryableLazyComponent(() =>
  import("./HelpDrawer").then((module) => ({ default: module.HelpDrawer })),
);

export function StandaloneHelpEntry({
  pageId,
  audience,
  compact = true,
  className,
}: Readonly<{
  pageId?: string;
  audience: HelpAudience;
  compact?: boolean;
  className?: string;
}>) {
  const { user } = useAuth();
  const { status, isEnabled } = useEffectiveFeatureFlags();
  const [open, setOpen] = useState(false);
  const enabled = status === "ready" && isEnabled("HELP_CENTER_ENABLED");

  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      <HelpButton compact={compact} className={className} onClick={() => setOpen(true)} />
      <DialogPresence>{open ? (
        // `fallback={null}` porque o painel abre por cima da tela: um esqueleto
        // aqui piscaria no lugar onde o conteudo aparece um quadro depois.
        <Suspense fallback={null}>
          <HelpDrawer
            open
            onClose={() => setOpen(false)}
            pathname={typeof window === "undefined" ? "/" : window.location.pathname}
            pageId={pageId}
            audience={audience}
            permissions={user?.permissions ?? []}
            flags={enabledHelpFlags(enabled)}
          />
        </Suspense>
      ) : null}</DialogPresence>
    </>
  );
}
