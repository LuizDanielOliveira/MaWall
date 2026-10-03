import { useId } from "react";
import { useTranslation } from "react-i18next";
import { BadgeCheck, ChevronRight } from "lucide-react";
import { useStorefrontShell } from "../shell-context";
import { essentials } from "../signals";
import { useSignalInputs } from "../use-signals";
import { Ring } from "./Ring";

/*
 * PRONTA PARA VENDER (P6): o anel dos 8 essenciais (SPEC §5) e, faltando
 * algo, os DOIS proximos itens como botoes que abrem o painel e a aba certos.
 * A seta do cabecalho abre o painel "Pronta para vender" com os 8.
 *
 * So conta o que impede ou estraga a primeira venda; leitura que nao chegou
 * nao e "falta" (e "nao conferido", no painel).
 */
export function ReadinessTile() {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const titleId = useId();
  const list = essentials(inputs);
  const done = list.filter((item) => item.done === true).length;
  const missing = list.filter((item) => item.done === false);
  return (
    <section
      className="sfx-tile sfx-tile--ready"
      aria-labelledby={titleId}
      data-tile="ready"
    >
      <div className="sfx-tile__h">
        <span className="sfx-tile__ic" aria-hidden="true">
          <BadgeCheck size={18} />
        </span>
        <h3 id={titleId} className="sfx-tile__title">
          {t("storefrontV5.home.ready.title")}
        </h3>
        <button
          type="button"
          className="sfx-btn sfx-btn--icon sfx-btn--ghost"
          aria-label={t("storefrontV5.home.ready.open")}
          onClick={() => shell.openPanel("pronta")}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="sfx-ready">
        <Ring
          done={done}
          total={list.length}
          tone={missing.length ? "warn" : "ok"}
        />
        <div className="sfx-ready__t">
          {missing.length ? (
            <>
              <b>
                {t("storefrontV5.home.ready.missingLive", {
                  count: missing.length,
                })}
              </b>
              {missing.slice(0, 2).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="sfx-todo"
                  onClick={() => shell.openPanel(item.panel, item.tab)}
                >
                  <span className="sfx-todo__ck" aria-hidden="true" />
                  <span className="sfx-todo__t">
                    {t(`storefrontV5.shell.essentials.${item.id}`)}
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ))}
            </>
          ) : (
            <>
              <b>
                {done === list.length
                  ? t("storefrontV5.home.ready.allDone")
                  : t("storefrontV5.home.ready.nothingMissing")}
              </b>
              <span className="sfx-ready__list">
                {list
                  .map((item) => t(`storefrontV5.home.ready.short.${item.id}`))
                  .join(" · ")}
              </span>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
