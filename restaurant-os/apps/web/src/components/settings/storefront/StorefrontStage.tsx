import { MAIN_STORE_ID, useBrandLens } from "../../../lib/brand-lens";
import { useTranslation } from "react-i18next";
import { LoaderCircle, Smartphone, TriangleAlert } from "lucide-react";
import type { StorefrontPanelId } from "./areas";
import { AREA_BOARDS } from "./boards";
import { useStorefrontEngine } from "./engine-context";
import type { PanelChromeEntry } from "./panel-chrome";
import { useStorefrontShell } from "./shell-context";
import { journeyMode, linkSignal, storeStatus } from "./signals";
import { statusText } from "./status-text";
import { StorefrontDrawer } from "./StorefrontDrawer";
import { SettingsIndex } from "./index/SettingsIndex";
import { useSignalInputs } from "./use-signals";

/*
 * O PALCO (SPEC §2): o cabecalho da area e, embaixo, o quadro OU o indice — e
 * por cima deles a gaveta do painel, encostada na previa, que nunca e coberta.
 * O quadro divide a altura que existe; quem rola, quando precisa, e o corpo da
 * gaveta, nunca a pagina (salvo o reflow abaixo de 700 px de altura).
 */
export function StorefrontStage({
  mounted,
  chromes,
  publish,
  pending,
  onKeepEditing,
  onConfirmDiscard,
  onShowPreview,
}: {
  mounted: StorefrontPanelId[];
  chromes: Partial<Record<StorefrontPanelId, PanelChromeEntry>>;
  publish: (panel: StorefrontPanelId, entry: PanelChromeEntry | null) => void;
  pending: null | { run: () => void };
  onKeepEditing: () => void;
  onConfirmDiscard: () => void;
  onShowPreview: () => void;
}) {
  const { t, i18n } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const area = shell.route.area;
  const status = storeStatus(inputs);
  const { activeBrand } = useBrandLens();
  const journey = area === "inicio" && journeyMode(engine.data);
  const firstTime = linkSignal(engine.data) === "noslug";
  const Board = AREA_BOARDS[area];
  const drawer = (
    <StorefrontDrawer
      mounted={mounted}
      chromes={chromes}
      publish={publish}
      pending={pending}
      onKeepEditing={onKeepEditing}
      onConfirmDiscard={onConfirmDiscard}
    />
  );
  // Celular: o Inicio e a area moram em `mobile/StorefrontMobile`; o palco so
  // hospeda o que vira folha cheia por cima deles — o indice e a gaveta.
  if (shell.mobile)
    return (
      <div className={`sfx-stage sfx-stage--sheets sfx-tone--${area}`}>
        {shell.route.index ? <SettingsIndex /> : null}
        {drawer}
      </div>
    );
  return (
    <section
      className={`sfx-stage sfx-tone--${area}`}
      aria-labelledby="sfx-area-title"
    >
      <header className="sfx-ahead">
        <div className="sfx-ahead__text">
          <h2 id="sfx-area-title">
            {journey && firstTime
              ? t("storefrontV5.shell.stage.journeyTitle")
              : t(`storefrontV5.areas.${area}.label`)}
          </h2>
          <p>
            {journey
              ? firstTime
                ? t("storefrontV5.shell.stage.journeyQuestion")
                : t("storefrontV5.shell.stage.offQuestion")
              : t(`storefrontV5.areas.${area}.question`)}
          </p>
            {area === "inicio" && activeBrand ? (
              <p className="sfx-brand-note">
                <span>{t("shell.brand.homeShared")}</span>
                {activeBrand.id === MAIN_STORE_ID ? null : (
                  <button
                    type="button"
                    className="sfx-btn sfx-btn--ghost"
                    onClick={() => shell.openPanel("marcas")}
                  >
                    {t("shell.brand.panelEditBrand", { name: activeBrand.name })}
                  </button>
                )}
              </p>
            ) : null}
        </div>
        <div className="sfx-ahead__right">
          {area !== "inicio" ? (
            <span className={`sfx-pill sfx-pill--lg sfx-pill--${status.tone}`}>
              <span
                className={`sfx-dot sfx-dot--${status.tone}`}
                aria-hidden="true"
              />
              {statusText(t, i18n.language, status, inputs.now)}
            </span>
          ) : null}
          <button
            type="button"
            className="sfx-btn sfx-ahead__preview"
            onClick={onShowPreview}
          >
            <Smartphone size={16} aria-hidden="true" />
            <span className="sfx-ahead__preview-label">
              {t("storefrontV5.shell.preview.show")}
            </span>
          </button>
        </div>
      </header>

      <div className="sfx-stage__body">
        {engine.transitionBlocked ? (
          <p className="sfx-session" role="status">
            <LoaderCircle className="sfx-spin" size={16} aria-hidden="true" />
            {t("storefrontV5.shell.stage.session")}
          </p>
        ) : engine.failure && !shell.route.panel ? (
          <p className="sfx-failure" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />
            {engine.failure}
          </p>
        ) : null}
        <div
          className="sfx-boardwrap"
          inert={engine.transitionBlocked || undefined}
          data-session={engine.transitionBlocked ? "true" : undefined}
        >
          {shell.route.index ? <SettingsIndex /> : <Board />}
        </div>
        {drawer}
      </div>
    </section>
  );
}
