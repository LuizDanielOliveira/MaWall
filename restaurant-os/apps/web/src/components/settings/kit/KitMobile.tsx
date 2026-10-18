import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Eye, Search } from "lucide-react";
import { RemoteDataBoundary } from "../../remote-data/RemoteDataBoundary";
import { useKitShell } from "./kit-context";
import { KitCrumb } from "./KitNav";
import {
  kitPanelsOfArea,
  kitRemoteCovers,
  type KitIssues,
  type KitRemote,
} from "./kit-types";

/*
 * O CELULAR (390 px), tres camadas como na Loja publica:
 *  1. Inicio — a migalha, o resumo de gravacao, o heroi da aba, os cartoes do
 *     Inicio em linha (com o VALOR ATUAL) e um ladrilho por area;
 *  2. Area — os cartoes da area em linha;
 *  3. Painel — a gaveta vira folha cheia (KitDrawer).
 * Nada aqui grava: cada linha abre o MESMO painel do quadro do computador.
 *
 * A LEITURA REMOTA APARECE AQUI TAMBEM. O celular nao desenha o quadro do
 * computador, e era so no quadro que a fronteira de leitura morava: com a
 * leitura falhada o Inicio mostrava tres linhas sem valor sob um "Tudo salvo"
 * (verificacao de 11/10/2026, M2). A casca entrega `remote` e o heroi e as
 * linhas da area que depende dele ficam dentro da MESMA fronteira do quadro:
 * carregando, falhou com "tentar", velha ou sem rede, dito na tela.
 */
export function KitMobile({
  settingsNav,
  crumbNote,
  saveSummary,
  hero,
  issues,
  panelValue,
  onShowPreview,
  hasIndex,
  notes,
  remote,
}: {
  settingsNav?: ReactNode;
  crumbNote?: string | null;
  saveSummary: ReactNode;
  hero?: ReactNode;
  issues?: (area: string) => KitIssues | null;
  panelValue?: (panel: string) => ReactNode;
  onShowPreview?: () => void;
  hasIndex: boolean;
  /** Falha de leitura, so leitura: o que o palco mostra acima do quadro. */
  notes?: ReactNode;
  remote?: KitRemote | null;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const { def } = shell;
  const [start, ...rest] = def.areas;
  if (!start) return null;
  const area = shell.route.area;
  const framed = (content: ReactNode) =>
    remote && kitRemoteCovers(remote, { area }) ? (
      <RemoteDataBoundary
        state={remote.state}
        updatedAt={remote.updatedAt}
        surface={remote.surface}
        onRetry={remote.onRetry}
        blockInteractionWhenStale
      >
        {content}
      </RemoteDataBoundary>
    ) : (
      content
    );
  if (area !== start.id) {
    return (
      <div
        className={`skit-marea skit-tone--${def.areas.find((item) => item.id === area)?.tone ?? "brand"}`}
      >
        <header className="skit-mahead">
          <button
            type="button"
            className="skit-btn skit-btn--icon skit-btn--ghost"
            aria-label={t("settings.kit.mobile.back")}
            onClick={() => shell.goArea(start.id)}
          >
            <ChevronDown
              size={20}
              className="skit-ic-back"
              aria-hidden="true"
            />
          </button>
          <div className="skit-mahead__t">
            <h2 id={`skit-${def.id}-area-title`}>
              {t(`${def.i18n}.areas.${area}.label`)}
            </h2>
            <p>{t(`${def.i18n}.areas.${area}.question`)}</p>
          </div>
          {onShowPreview ? (
            <button
              type="button"
              className="skit-btn skit-btn--icon"
              aria-label={t("settings.kit.preview.show")}
              onClick={onShowPreview}
            >
              <Eye size={18} aria-hidden="true" />
            </button>
          ) : null}
        </header>
        {notes}
        {framed(<PanelRows area={area} panelValue={panelValue} />)}
      </div>
    );
  }
  return (
    <div className="skit-mhome">
      <div className="skit-mtop">
        <KitCrumb settingsNav={settingsNav} note={crumbNote} />
        {saveSummary}
      </div>
      {notes}
      {framed(
        <>
          {hero}
          <PanelRows area={start.id} panelValue={panelValue} />
        </>,
      )}
      {rest.length ? (
        <nav className="skit-mgrid" aria-label={t("settings.kit.nav.group")}>
          {rest.map((item) => {
            const Icon = item.icon;
            const found = issues?.(item.id) ?? null;
            return (
              <button
                key={item.id}
                type="button"
                className={`skit-mtile skit-tone--${item.tone ?? "brand"}`}
                data-area={item.id}
                onClick={() => shell.goArea(item.id)}
              >
                <span className="skit-navi__ic" aria-hidden="true">
                  <Icon size={18} />
                </span>
                <span className="skit-mtile__t">
                  <b>{t(`${def.i18n}.areas.${item.id}.label`)}</b>
                  {found?.count ? (
                    <small>
                      <span
                        className={`skit-dot skit-dot--${found?.count ? found.tone : "ok"}`}
                        aria-hidden="true"
                      />
                      {found?.count
                        ? t("settings.kit.mobile.areaIssues", {
                            count: found.count,
                          })
                        : t("settings.kit.mobile.areaOk")}
                    </small>
                  ) : null}
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            );
          })}
        </nav>
      ) : null}
      {onShowPreview || hasIndex ? (
        <div className="skit-mfoot">
          {onShowPreview ? (
            <button
              type="button"
              className="skit-btn skit-btn--primary"
              onClick={onShowPreview}
            >
              <Eye size={16} aria-hidden="true" />
              {t("settings.kit.preview.show")}
            </button>
          ) : null}
          {hasIndex ? (
            <button
              type="button"
              className="skit-btn skit-btn--icon"
              aria-label={t("settings.kit.nav.index")}
              aria-keyshortcuts="/"
              onClick={() => shell.openIndex()}
            >
              <Search size={18} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PanelRows({
  area,
  panelValue,
}: {
  area: string;
  panelValue?: (panel: string) => ReactNode;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const { def } = shell;
  const panels = kitPanelsOfArea(def, area);
  if (!panels.length) return null;
  return (
    <ul
      className="skit-mlist"
      aria-label={t(`${def.i18n}.areas.${area}.label`)}
    >
      {panels.map((id) => {
        const panel = def.panels[id];
        const Icon = panel.icon;
        return (
          <li key={id}>
            <button
              type="button"
              className="skit-mcard"
              data-panel={id}
              aria-haspopup="dialog"
              onClick={() => shell.openPanel(id)}
            >
              <span className="skit-mcard__ic" aria-hidden="true">
                <Icon size={22} />
              </span>
              <span className="skit-mcard__t">
                <b>{t(`${def.i18n}.panels.${id}.title`)}</b>
                <small>{panelValue?.(id)}</small>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
