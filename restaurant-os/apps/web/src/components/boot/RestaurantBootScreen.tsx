import { useTranslation } from "react-i18next";
import "./restaurant-boot-screen.css";

type RestaurantBootScreenProps = {
  routePath?: string;
  phase?: "session" | "route" | "redirect";
};

/** Mapeia a rota para o grupo de mensagens do boot (chaves i18n em boot.messages.*). */
const routeMessageKeys: Array<{
  match: (path: string) => boolean;
  key: string;
}> = [
  { match: (path) => path.startsWith("/app/floor"), key: "floor" },
  { match: (path) => path.startsWith("/app/kitchen"), key: "kitchen" },
  { match: (path) => path.startsWith("/app/bar"), key: "bar" },
  { match: (path) => path.startsWith("/app/delivery"), key: "delivery" },
  { match: (path) => path.startsWith("/waiter"), key: "waiter" },
  { match: (path) => path.startsWith("/platform"), key: "platform" },
];

function messageKeyFor(
  routePath: string,
  phase: RestaurantBootScreenProps["phase"],
) {
  if (phase === "session") return "session";
  if (phase === "redirect") return "redirect";
  return (
    routeMessageKeys.find(({ match }) => match(routePath))?.key ?? "default"
  );
}

export function RestaurantBootScreen({
  routePath = "/",
  phase = "route",
}: RestaurantBootScreenProps) {
  const { t } = useTranslation();
  const messageKey = messageKeyFor(routePath, phase);

  return (
    <main
      className="ros-boot-screen"
      data-boot-phase={phase}
      aria-busy="true"
      aria-label={t("boot.loadingAria")}
    >
      <div className="ros-boot-grid" aria-hidden="true" />

      <header className="ros-boot-brand" aria-label="Restaurant OS">
        <svg
          className="ros-boot-mini-mark"
          viewBox="0 0 48 48"
          aria-hidden="true"
        >
          <path d="M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z" />
          <path d="M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z" />
          <path d="M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z" />
          <path d="M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z" />
          <circle cx="24" cy="24" r="5.5" />
        </svg>
        <span>
          <strong>Restaurant OS</strong>
          <small>Operating intelligence</small>
        </span>
      </header>

      <section className="ros-boot-stage" role="status" aria-live="polite">
        <div className="ros-boot-symbol" aria-hidden="true">
          <span className="ros-boot-orbit ros-boot-orbit-one" />
          <span className="ros-boot-orbit ros-boot-orbit-two" />
          <svg viewBox="0 0 120 120">
            <g className="ros-boot-station ros-boot-station-one">
              <path d="M18 50V35c0-9.4 7.6-17 17-17h16v19H40v13H18Z" />
            </g>
            <g className="ros-boot-station ros-boot-station-two">
              <path d="M69 18h16c9.4 0 17 7.6 17 17v16H83V40H69V18Z" />
            </g>
            <g className="ros-boot-station ros-boot-station-three">
              <path d="M102 70v15c0 9.4-7.6 17-17 17H69V83h11V70h22Z" />
            </g>
            <g className="ros-boot-station ros-boot-station-four">
              <path d="M51 102H35c-9.4 0-17-7.6-17-17V69h19v11h14v22Z" />
            </g>
            <circle className="ros-boot-core-ring" cx="60" cy="60" r="19" />
            <circle className="ros-boot-core" cx="60" cy="60" r="9" />
          </svg>
        </div>

        <p className="ros-boot-eyebrow">
          {t(`boot.messages.${messageKey}.eyebrow`)}
        </p>
        <h1>{t(`boot.messages.${messageKey}.title`)}</h1>
        <p className="ros-boot-detail">
          {t(`boot.messages.${messageKey}.detail`)}
        </p>

        <div className="ros-boot-progress" aria-hidden="true">
          <span />
        </div>
      </section>

      <footer className="ros-boot-footer" aria-hidden="true">
        <span>BR / 01</span>
        <span>{t("app.brand.tagline")}</span>
        <span>TLS</span>
      </footer>
    </main>
  );
}
