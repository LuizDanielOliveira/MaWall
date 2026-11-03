import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef } from "react";
import { BrandMenu } from "../components/layout/BrandMenu";
import { useBrandLens } from "./brand-lens";
import { playBrandSwitch } from "./brand-switch-motion";
import { ensureLocalePart } from "../i18n";

// Os textos do assistente chegam junto com ele: nenhum quadro com chave crua.
const NewBrandWizard = lazy(async () => {
  const [module] = await Promise.all([
    import("../components/brands/NewBrandWizard"),
    ensureLocalePart("brands"),
  ]);
  return { default: module.NewBrandWizard };
});

/** O que aparece por cima do painel: a onda da troca, o menu e o assistente. */
export function BrandLensLayer({
  token,
  anchor,
  canViewReports,
  wizardOpen,
  onTextReady,
  onCloseWizard,
}: {
  token: string;
  anchor: HTMLElement | null;
  canViewReports: boolean;
  wizardOpen: boolean;
  onTextReady: () => void;
  onCloseWizard: () => void;
}) {
  const client = useQueryClient();
  const lens = useBrandLens();

  useEffect(() => {
    let current = true;
    void ensureLocalePart("brands").then(() => {
      if (current) onTextReady();
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A animacao responde so a troca feita pela pessoa: trocar de tela nao passa aqui.
  const played = useRef(lens.switchCount);
  useEffect(() => {
    if (played.current === lens.switchCount) return;
    played.current = lens.switchCount;
    playBrandSwitch();
  }, [lens.switchCount]);

  return (
    <>
      {lens.enabled ? (
        <div className="ros-brand-layer" data-ui-version="2">
          <span className="ros-brand-wash" data-brand-wash aria-hidden="true" />
          {anchor ? (
            <BrandMenu
              anchor={anchor}
              token={token}
              canViewReports={canViewReports}
            />
          ) : null}
        </div>
      ) : null}
      {wizardOpen ? (
        <Suspense fallback={null}>
          <NewBrandWizard
            token={token}
            onClose={onCloseWizard}
            onCreated={async (brandId) => {
              await client.invalidateQueries({
                queryKey: ["storefront-brands"],
              });
              void client.invalidateQueries({ queryKey: ["categories"] });
              lens.selectBrand(brandId);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
