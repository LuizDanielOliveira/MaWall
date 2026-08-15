import { useTranslation } from "react-i18next";
import type { DashboardSection } from "../../lib/dashboard-route";
import { SECTION_ACCESS } from "../../lib/section-access";
import "./safe-error-boundary.css";

type Props = {
  section: DashboardSection;
  reason: string | null;
  fullScreen?: boolean;
};

// Cada razao conhecida fala a verdade sobre o bloqueio: "capability" e modulo
// desligado no ambiente (nao e o usuario), "profile" e o recorte da visao de
// operacao sobre uma secao que o RBAC ate permite. Qualquer outra razao —
// inclusive a defensiva "unknown-section", que nunca chega a renderizar aqui
// porque uma secao fora do manifesto nao tem telemetry nem rotulo — cai no
// texto de permissao, o fechamento padrao.
const REASON_COPY: Record<string, { title: string; body: string }> = {
  capability: {
    title: "sectionAccess.capability.title",
    body: "sectionAccess.capability.body",
  },
  profile: {
    title: "sectionAccess.profile.title",
    body: "sectionAccess.profile.body",
  },
};

// O titulo de permissao continua sendo o "Acesso restrito" compartilhado; so o
// corpo e proprio, porque settings.noPermission pertence a tela de
// Configuracoes e mentia ("as configuracoes") nas demais secoes.
const PERMISSION_COPY = {
  title: "common.accessRestricted",
  body: "sectionAccess.permission.body",
};

function AccessCard({ section, reason }: Omit<Props, "fullScreen">) {
  const { t } = useTranslation();
  const definition = SECTION_ACCESS[section];
  const copy = REASON_COPY[reason ?? "permission"] ?? PERMISSION_COPY;
  return (
    <section
      className="ros-safe-error__card"
      role="status"
      data-http-status="403"
      data-access-reason={reason ?? "permission"}
      data-access-surface={definition.telemetry}
    >
      <p className="ros-safe-error__eyebrow">Restaurant OS · 403</p>
      <h1>{t(copy.title)}</h1>
      <p>{t(copy.body)}</p>
      <dl className="ros-safe-error__reference">
        <div>
          <dt>{t("common.section")}</dt>
          <dd>{t(`nav.${section}.label`)}</dd>
        </div>
      </dl>
    </section>
  );
}

/** Mantem a rota que o operador tentou abrir, sem montar chunk, query ou dado. */
export function SectionAccessDenied({
  section,
  reason,
  fullScreen = false,
}: Props) {
  if (fullScreen) {
    return (
      <main className="ros-safe-error" data-access-denied="true">
        <AccessCard section={section} reason={reason} />
      </main>
    );
  }
  return <AccessCard section={section} reason={reason} />;
}
