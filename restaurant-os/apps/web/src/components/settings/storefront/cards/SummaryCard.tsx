import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { STOREFRONT_PANELS, type StorefrontPanelId } from "../areas";
import { useStorefrontShell } from "../shell-context";
import { StorefrontIcon } from "../storefront-icons";
import "../storefront-cards.css";

/*
 * O CARTAO DO QUADRO (SPEC §5, `SummaryCard`): titulo do painel, um pedaco do
 * que o cliente ve (`children`), o valor atual e um selo — e o cartao inteiro
 * abre o painel. O botao do titulo e o alvo (o `::after` dele cobre o cartao),
 * entao o cartao e UM alvo para o teclado e para o leitor de tela, com o nome
 * do painel; os botoes internos (`.sfx-card__inner`) ficam por cima.
 *
 * API estavel para os quadros das areas (Agentes B e C): `panel` e
 * obrigatorio; o resto e opcional e so acrescenta. Extensoes da Onda 1 (B):
 * `sub={false}` tira a linha secundaria (o cartao ja mostra o bastante),
 * `statusInHead` leva o selo para o cabecalho (cartoes largos do desenho) e
 * `note` poe uma frase curta a esquerda do rodape e `brief` e a linha que o
 * cartao mostra no CELULAR, onde a miniatura some e o cartao vira uma linha.
 */
export function SummaryCard({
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
  brief,
}: {
  panel: StorefrontPanelId;
  /** O valor atual em uma linha ("Aberta ate 23:00", "3 ativos"). */
  value?: ReactNode;
  /** Linha secundaria; sem ela, a pergunta do painel; `false` tira a linha. */
  sub?: ReactNode | false;
  /** Selo de estado no rodape do cartao (ou no cabecalho). */
  status?: ReactNode;
  /** O pedaco do que o cliente ve (miniatura, chips, frase). */
  children?: ReactNode;
  /** Ocupa 2 ou 3 colunas do quadro. */
  span?: 2 | 3;
  /** A aba em que o painel abre. */
  tab?: string;
  /** Texto do "Editar ›" quando outro verbo serve melhor. */
  go?: string;
  /** O selo mora no cabecalho, ao lado do titulo. */
  statusInHead?: boolean;
  /** Frase curta a esquerda do rodape. */
  note?: ReactNode;
  /** O valor em uma linha so para o celular (a miniatura some la). */
  brief?: ReactNode;
}) {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  const def = STOREFRONT_PANELS[panel];
  const open = shell.route.panel === panel;
  return (
    <article
      className={[
        "sfx-card",
        `sfx-tone--${def.area}`,
        span ? `sfx-card--span${span}` : "",
        open ? "is-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-card={panel}
    >
      <div className="sfx-card__head">
        <span className="sfx-card__ic">
          <StorefrontIcon name={def.icon} />
        </span>
        <h3 className="sfx-card__title">
          <button
            type="button"
            className="sfx-card__open"
            aria-haspopup="dialog"
            onClick={() => shell.openPanel(panel, tab ?? null)}
          >
            {t(`storefrontV5.panels.${panel}.title`)}
          </button>
        </h3>
        {statusInHead && status ? (
          <span className="sfx-card__hstatus">{status}</span>
        ) : null}
      </div>
      {children ? <div className="sfx-card__vis">{children}</div> : null}
      {value ? <p className="sfx-card__val">{value}</p> : null}
      {brief ? <p className="sfx-card__brief">{brief}</p> : null}
      {sub === false ? null : (
        <p className="sfx-card__sub">
          {sub ?? t(`storefrontV5.panels.${panel}.question`)}
        </p>
      )}
      <div className="sfx-card__foot">
        {statusInHead ? null : status}
        {note ? <span className="sfx-card__note">{note}</span> : null}
        <span className="sfx-card__go" aria-hidden="true">
          <span className="sfx-card__go-label">
            {go ?? t("storefrontV5.shell.board.edit")}
          </span>
          <ChevronRight size={15} aria-hidden="true" />
        </span>
      </div>
    </article>
  );
}
