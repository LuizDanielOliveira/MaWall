import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { useKitShell } from "./kit-context";

/*
 * O CARTAO DO QUADRO (o `SummaryCard` da Loja publica, sem o registro dela):
 * titulo do painel, um pedaco do que muda (`children`, a miniatura), o valor
 * atual e um selo — e o cartao INTEIRO abre o painel. O botao do titulo e o
 * alvo (o `::after` dele cobre o cartao), entao o cartao e UM alvo para o
 * teclado e para o leitor de tela, com o nome do painel.
 */
export function KitCard({
  panel,
  value,
  sub,
  status,
  children,
  span,
  tab,
  go,
  statusInHead = false,
  note,
}: {
  panel: string;
  /** O valor atual em uma linha ("Sao Paulo · 19:41"). */
  value?: ReactNode;
  /** Linha secundaria; sem ela, a pergunta do painel; `false` tira a linha. */
  sub?: ReactNode | false;
  /** Selo de estado no rodape do cartao (ou no cabecalho). */
  status?: ReactNode;
  /** A miniatura: o pedaco do que muda com este ajuste. */
  children?: ReactNode;
  span?: 2 | 3;
  tab?: string;
  /** Texto do "Editar ›" quando outro verbo serve melhor. */
  go?: string;
  statusInHead?: boolean;
  note?: ReactNode;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const def = shell.def.panels[panel];
  if (!def) return null;
  const area = shell.def.areas.find((item) => item.id === def.area);
  const Icon = def.icon;
  const open = shell.route.panel === panel;
  return (
    <article
      className={[
        "skit-card",
        `skit-tone--${area?.tone ?? "brand"}`,
        span ? `skit-card--span${span}` : "",
        open ? "is-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-card={panel}
    >
      <div className="skit-card__head">
        <span className="skit-card__ic" aria-hidden="true">
          <Icon size={18} />
        </span>
        <h3 className="skit-card__title">
          <button
            type="button"
            className="skit-card__open"
            aria-haspopup={shell.inlinePanels ? undefined : "dialog"}
            onClick={() => shell.openPanel(panel, tab ?? null)}
          >
            {t(`${shell.def.i18n}.panels.${panel}.title`)}
          </button>
        </h3>
        {statusInHead && status ? (
          <span className="skit-card__hstatus">{status}</span>
        ) : null}
      </div>
      {children ? <div className="skit-card__vis">{children}</div> : null}
      {value ? <p className="skit-card__val">{value}</p> : null}
      {sub === false ? null : (
        <p className="skit-card__sub">
          {sub ?? t(`${shell.def.i18n}.panels.${panel}.question`)}
        </p>
      )}
      <div className="skit-card__foot">
        {statusInHead ? null : status}
        {note ? <span className="skit-card__note">{note}</span> : null}
        <span className="skit-card__go" aria-hidden="true">
          {go ?? t("settings.kit.board.edit")}
          <ChevronRight size={15} aria-hidden="true" />
        </span>
      </div>
    </article>
  );
}

/** O quadro de uma area: divide a altura que existe, nunca cresce alem dela. */
export function KitBoard({
  area,
  className,
  children,
}: {
  area: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={["skit-board", className].filter(Boolean).join(" ")}
      data-board={area}
    >
      {children}
    </div>
  );
}
