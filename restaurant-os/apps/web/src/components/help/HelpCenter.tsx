import { BookOpen, ListChecks, Search } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  helpText,
  searchHelp,
  type HelpLocale,
  type HelpPage,
  type HelpSearchHit,
} from "../../../../../packages/help-catalog/dist/index.js";
import {
  useEffectiveFeatureFlags,
} from "../../app/use-effective-feature-flags";
import { DialogState } from "../ui";
import { HelpArticle } from "./HelpArticle";
import { enabledHelpFlags } from "./help-feature";
import "./help.css";

type Category = "all" | "dashboard" | "waiter" | "kds" | "platform" | "auth";

/**
 * A ORDEM DO SERVICO, e nao a ordem do alfabeto.
 *
 * A lista era ordenada por `pageId`, o que punha `auth.login` no topo — e como
 * o primeiro item tambem e o artigo que abre por padrao, a Central de Ajuda
 * abria explicando como fazer LOGIN para alguem que ja esta logado, no meio do
 * turno. Aqui a ordem segue o dia do restaurante: abrir o caixa, atender a
 * mesa, mandar para a producao, cobrar, fechar. Quem procura ajuda esta quase
 * sempre numa dessas cinco.
 */
const ORDEM_DE_SERVICO: readonly string[] = [
  "dashboard.floor",
  "dashboard.tables",
  "dashboard.cash",
  "dashboard.billing",
  "dashboard.orders",
  "dashboard.kitchen",
  "dashboard.bar",
  "dashboard.sell",
  "dashboard.alerts",
  "dashboard.menu",
  "dashboard.inventory",
  "dashboard.delivery",
];

function localeOf(language: string): HelpLocale {
  return language.startsWith("en") ? "en-US" : "pt-BR";
}

function categoryOf(page: HelpPage): Exclude<Category, "all"> {
  const root = page.pageId.split(".", 1)[0];
  return root === "waiter" || root === "kds" || root === "platform" || root === "auth"
    ? root
    : "dashboard";
}

function resultKey(hit: HelpSearchHit): string {
  return `${hit.page.pageId}:${hit.surface?.surfaceId ?? "page"}:${hit.action?.actionId ?? "none"}`;
}

export function HelpCenter({
  permissions,
  headingLevel = "h2",
}: Readonly<{
  permissions: readonly string[];
  headingLevel?: "h1" | "h2";
}>) {
  const { t, i18n } = useTranslation();
  const { isEnabled } = useEffectiveFeatureFlags();
  const locale = localeOf(i18n.language);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("all");
  const [selected, setSelected] = useState<HelpSearchHit | null>(null);
  const deferredQuery = useDeferredValue(query.trim());
  const enabled = isEnabled("HELP_CENTER_ENABLED");
  const flags = useMemo(() => enabledHelpFlags(enabled), [enabled]);
  const allResults = useMemo(
    () =>
      searchHelp(deferredQuery, {
        locale,
        context: { permissions, flags },
        limit: 100,
      }),
    [deferredQuery, flags, locale, permissions],
  );
  const results = useMemo(() => {
    const filtered = allResults.filter(
      (hit) => category === "all" || categoryOf(hit.page) === category,
    );
    /*
      SEM BUSCA, QUEM TEM PASSO A PASSO VEM NA FRENTE.

      A ordem anterior era alfabetica por `pageId`, o que colocava `auth.login`
      no topo — e como o primeiro item tambem e o artigo que abre por padrao, a
      Central de Ajuda abria mostrando a pagina de LOGIN, que nao tem
      procedimento nenhum, para alguem que ja esta logado. A primeira
      impressao da tela era a frase "o passo a passo desta area ainda nao foi
      escrito".

      Com busca digitada a ordem do buscador manda: ali o que importa e a
      relevancia do termo, nao a existencia de procedimento.
    */
    if (deferredQuery) return filtered;
    return [...filtered].sort((a, b) => {
      const peso = (hit: HelpSearchHit) => {
        const posicao = ORDEM_DE_SERVICO.indexOf(hit.page.pageId);
        if (posicao >= 0) return posicao;
        // Depois das telas de servico vem quem tem passo a passo; por ultimo,
        // quem ainda so tem referencia estrutural.
        return hit.page.procedures.length > 0 ? 100 : 200;
      };
      return peso(a) - peso(b);
    });
  }, [allResults, category, deferredQuery]);
  const categories: readonly Category[] = [
    "all",
    "dashboard",
    "waiter",
    "kds",
    "platform",
    "auth",
  ];
  const firstPageHit = results.find((hit) => !hit.surface && !hit.action) ?? results[0] ?? null;
  const article = selected ?? firstPageHit;
  const Heading = headingLevel;

  if (!enabled) return null;

  return (
    <section className="help-center" aria-labelledby="help-center-title">
      <header className="help-center__hero">
        <span className="help-kicker">
          <BookOpen size={14} aria-hidden="true" />
          {t("help.kicker")}
        </span>
        <Heading id="help-center-title">{t("help.title")}</Heading>
        <p>{t("help.subtitle")}</p>
        <label className="help-search help-search--hero">
          <span className="sr-only">{t("help.searchLabel")}</span>
          <Search size={19} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(null);
            }}
            placeholder={t("help.searchPlaceholder")}
            autoComplete="off"
          />
        </label>
      </header>

      {/*
        O AVISO DE COBERTURA SAIU DAQUI — de proposito.

        Ele dizia "Cobertura mensuravel, conteudo humano bloqueado" e explicava
        que a publicacao dependia de responsavel e revisao por funcao. Isso e
        metadado do PROCESSO de documentacao, nao ajuda: quem abre esta tela
        esta no meio do servico procurando como transferir uma mesa, e a
        primeira coisa que lia era um alerta cor de perigo sobre o fluxo
        editorial interno. O efeito pratico era transformar a tela de ajuda em
        uma tela de aviso.

        O DADO NAO FOI PERDIDO: `contentStatus` e `HELP_CATALOG.blockers`
        continuam no catalogo e continuam alimentando `help-coverage.json`, que
        e onde a auditoria de cobertura pertence — publico diferente, ferramenta
        diferente.
      */}

      <nav className="help-categories" aria-label={t("help.categoriesAria")}>
        {categories.map((item) => (
          <button
            key={item}
            type="button"
            className={category === item ? "is-active" : ""}
            aria-pressed={category === item}
            onClick={() => {
              setCategory(item);
              setSelected(null);
            }}
          >
            {t(`help.categories.${item}`)}
          </button>
        ))}
      </nav>

      <div className="help-center__workspace">
        <section className="help-index" aria-labelledby="help-index-title">
          <div className="help-index__header">
            <h3 id="help-index-title">
              {deferredQuery ? t("help.results") : t("help.catalog")}
            </h3>
            <span aria-live="polite">{t("help.resultCount", { count: results.length })}</span>
          </div>
          {results.length === 0 ? (
            // "Tente outro termo" so faz sentido depois de um termo: sem
            // busca, a lista vazia e so uma area sem referencia ainda.
            deferredQuery ? (
              <DialogState
                kind="empty"
                title={t("help.noResults")}
                detail={t("help.noResultsDetail")}
              />
            ) : (
              <DialogState
                kind="empty"
                title={t("help.emptyCatalog")}
                detail={t("help.emptyCatalogDetail")}
              />
            )
          ) : (
            <ul>
              {results.map((hit) => (
                <li key={resultKey(hit)}>
                  <button
                    type="button"
                    className={resultKey(selected ?? firstPageHit ?? hit) === resultKey(hit) ? "is-active" : ""}
                    onClick={() => setSelected(hit)}
                  >
                    <strong>
                      {hit.action
                        ? helpText(hit.action.label, locale)
                        : hit.surface
                          ? helpText(hit.surface.label, locale)
                          : helpText(hit.page.title, locale)}
                    </strong>
                    {/*
                      O identificador tecnico (`dashboard.floor`) deixou de ser
                      a unica legenda: ele nao ajuda quem procura como se faz.
                      Quando ha passo a passo, a legenda diz isso — e a lista
                      passa a mostrar onde tem resposta pronta.
                    */}
                    <span>
                      {!hit.action && !hit.surface && hit.page.procedures.length > 0 ? (
                        <>
                          <ListChecks size={13} aria-hidden="true" />
                          {t("help.hasProcedures", {
                            count: hit.page.procedures.length,
                          })}
                        </>
                      ) : (
                        (hit.action?.actionId ??
                        hit.surface?.surfaceId ??
                        hit.page.pageId)
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="help-center__article">
          {article ? (
            <>
              <HelpArticle
                page={article.page}
                surface={article.surface}
                action={article.action}
                locale={locale}
              />
              {article.page.routePatterns.find((route) => !route.includes(":")) ? (
                <a
                  className="help-open-module"
                  href={article.page.routePatterns.find((route) => !route.includes(":"))}
                >
                  {t("help.openModule")}
                </a>
              ) : null}
            </>
          ) : (
            <DialogState
              kind="empty"
              title={t("help.noContext")}
              detail={t("help.noContextDetail")}
            />
          )}
        </div>
      </div>

      {/*
        O RODAPE DE BLOQUEADORES SAIU pelo mesmo motivo, e era pior: imprimia
        `HELP_CONTENT_OWNER_AND_REVIEW_REQUIRED` cru na tela do garcom. Um
        identificador de backlog nao diz nada a quem opera e ocupa o lugar de
        algo que diria.
      */}
    </section>
  );
}
