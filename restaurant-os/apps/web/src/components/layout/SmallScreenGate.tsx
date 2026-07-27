import { useTranslation } from "react-i18next";
import { ArrowRight, MonitorSmartphone, Smartphone } from "lucide-react";
import { RestaurantOsMark } from "../../design-system/v2/BrandMark";
import {
  ADMIN_MIN_WIDTH,
  type ViewportAccess,
} from "../../lib/viewport-gate";
import { dashboardSectionPath } from "../../lib/dashboard-route";
import "./small-screen-gate.css";

type SmallScreenGateProps = {
  access: ViewportAccess;
  /** Largura observada, exibida como diagnostico discreto para o operador. */
  width: number;
};

/**
 * Tela de contencao do shell administrativo em largura de celular.
 *
 * O celular e territorio do modo garcom: quem precisa comandar a operacao em pe
 * usa /waiter, que foi desenhado para isso. Aqui oferecemos as duas saidas
 * legitimas — o app do garcom e as secoes de consulta — em vez de um shell
 * operacional espremido que erra o toque e esconde a informacao.
 */
export function SmallScreenGate({ access, width }: SmallScreenGateProps) {
  const { t } = useTranslation();
  const isLargeSurface = access.reason === "large-screen-surface";

  return (
    <main
      className="ros-screen-gate"
      data-gate-reason={access.reason ?? "unknown"}
    >
      <div className="ros-screen-gate-grid" aria-hidden="true" />

      <header className="ros-screen-gate-brand">
        <RestaurantOsMark className="ros-screen-gate-mark" />
        <span>
          <strong>Restaurant OS</strong>
          <small>{t("viewportGate.brandTagline")}</small>
        </span>
      </header>

      <section className="ros-screen-gate-stage">
        <p className="ros-screen-gate-eyebrow">
          <MonitorSmartphone size={13} aria-hidden="true" />
          {t("viewportGate.eyebrow")}
        </p>

        <h1 className="ros-screen-gate-title">{t("viewportGate.title")}</h1>

        <p className="ros-screen-gate-detail">
          {isLargeSurface
            ? t("viewportGate.detailLargeSurface")
            : t("viewportGate.detailOperational")}
        </p>

        {access.offerWaiter ? (
          <a className="ros-screen-gate-cta" href="/waiter/tables">
            <Smartphone size={16} aria-hidden="true" />
            <span>
              <strong>{t("viewportGate.waiterCta")}</strong>
              <small>{t("viewportGate.waiterCtaHint")}</small>
            </span>
            <ArrowRight size={16} aria-hidden="true" />
          </a>
        ) : null}

        <nav
          className="ros-screen-gate-consultation"
          aria-label={t("viewportGate.consultationAria")}
        >
          <p className="ros-screen-gate-consultation-label">
            {t("viewportGate.consultationLabel")}
          </p>
          <ul>
            {access.allowedSections.map((section) => (
              <li key={section}>
                <a href={dashboardSectionPath(section)}>
                  {t(`nav.${section}.label`)}
                  <ArrowRight size={13} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </section>

      <footer className="ros-screen-gate-foot">
        {t("viewportGate.diagnostic", {
          width: Math.round(width),
          minimum: ADMIN_MIN_WIDTH,
        })}
      </footer>
    </main>
  );
}
