import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { wallClock } from "../../../../lib/storefront-availability";
import { formatCurrency } from "../../../../ui/formatters";
import { STOREFRONT_AREAS, type StorefrontAreaId } from "../areas";
import { useStorefrontEngine } from "../engine-context";
import { useStorefrontShell } from "../shell-context";
import { sinapseLauncherYieldRef } from "../../../layout/sinapse-launcher-yield";
import { essentials } from "../signals";
import { StorefrontIcon } from "../storefront-icons";
import { useSignalInputs } from "../use-signals";
import {
  matchRange,
  matchesSearch,
  normalizeSearch,
  settingsIndexEntries,
  type SettingValue,
  type SettingsValueContext,
} from "./settings-index";

/*
 * O INDICE "TODAS AS CONFIGURACOES" (atalho "/"). Uma busca e um clique levam
 * ao painel e a aba certos — o caminho mais curto para quem sabe o NOME do
 * ajuste ("troco", "QR", "cupom"). Cada item mostra o valor ATUAL, e os
 * avancados vem em italico (SPEC §3). Fica no palco, ao lado do trilho e da
 * previa, e nao e modal: o trilho continua alcancavel.
 *
 * SEM ROLAGEM (SPEC §2): a lista e paginada pelo espaco que existe. A pagina
 * cabe na altura medida da grade — numa tela alta, 9 linhas de 2; no celular,
 * 7 — e "1–7 de 18 ‹ ›" diz onde se esta. Com zoom ou texto grande a medida
 * acompanha (o item mais alto decide), entao nada fica cortado.
 */
const GRID_GAP = 6;
const FALLBACK_ITEM = 48;

function usePageSize(
  grid: RefObject<HTMLUListElement | null>,
  dependency: unknown,
) {
  const [size, setSize] = useState(18);
  const measure = useCallback(() => {
    const node = grid.current;
    if (!node) return;
    const height = node.clientHeight;
    if (height <= 0) return;
    const columns = Math.max(
      1,
      getComputedStyle(node).gridTemplateColumns.split(" ").filter(Boolean)
        .length,
    );
    const first = node.querySelector<HTMLElement>(".sfx-index__item");
    const item = Math.max(first?.offsetHeight ?? 0, FALLBACK_ITEM);
    const rows = Math.max(
      1,
      Math.floor((height + GRID_GAP) / (item + GRID_GAP)),
    );
    setSize((current) =>
      current === rows * columns ? current : rows * columns,
    );
  }, [grid]);
  useLayoutEffect(() => {
    measure();
  }, [measure, dependency]);
  useEffect(() => {
    const node = grid.current;
    if (!node || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(node);
    return () => observer.disconnect();
  }, [grid, measure]);
  return size;
}

function Highlight({ text, needle }: { text: string; needle: string }) {
  const range = matchRange(text, needle);
  if (!range) return <>{text}</>;
  const [start, end] = range;
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

export function SettingsIndex() {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  const engine = useStorefrontEngine();
  const inputs = useSignalInputs();
  const [query, setQuery] = useState("");
  const [area, setArea] = useState<StorefrontAreaId>(shell.route.area);
  const [page, setPage] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  // O foco entra FORA do evento da tecla "/" (um quadro depois): focar um
  // campo dentro do keydown faz a propria barra cair no campo como texto
  // (ver `a-barra-tem-um-dono-so.contract.test.mjs`).
  useEffect(() => {
    const frame = window.requestAnimationFrame(() =>
      search.current?.focus({ preventScroll: true }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const context: SettingsValueContext = {
    data: engine.data,
    hours: inputs.hours,
    published: inputs.published,
    coupons: inputs.coupons,
    loyalty: engine.loyalty.data,
    paymentStates: inputs.paymentStates,
    storeName: engine.storeName,
    accentColor: engine.accentColor,
    essentialsDone: essentials(inputs).filter((item) => item.done === true)
      .length,
    now: inputs.now,
  };
  const valueText = (value: SettingValue | null): string =>
    value === null
      ? t("storefrontV5.shell.values.none")
      : "text" in value
        ? value.text
        : t(`storefrontV5.shell.values.${value.key}`, value.params);
  const entries = settingsIndexEntries().map((entry) => ({
    ...entry,
    label: t(entry.labelKey),
    valueText: valueText(
      entry.value(context, { money: formatCurrency, clock: wallClock }),
    ),
    areaLabel: t(`storefrontV5.areas.${entry.area}.label`),
    keywords: t(`storefrontV5.shell.index.keywords.${entry.key}`, {
      defaultValue: "",
    }),
  }));
  const counts = useMemo(() => {
    const result = new Map<StorefrontAreaId, number>();
    for (const entry of settingsIndexEntries())
      result.set(entry.area, (result.get(entry.area) ?? 0) + 1);
    return result;
  }, []);
  const needle = normalizeSearch(query);
  const shown = needle
    ? entries.filter((entry) =>
        matchesSearch(
          [entry.label, entry.valueText, entry.areaLabel, entry.keywords],
          needle,
        ),
      )
    : entries.filter((entry) => entry.area === area);
  const perPage = usePageSize(grid, `${needle}|${area}|${shown.length}`);
  const pages = Math.max(1, Math.ceil(shown.length / perPage));
  const current = Math.min(page, pages - 1);
  useEffect(() => setPage(0), [needle, area]);
  const visible = shown.slice(current * perPage, current * perPage + perPage);

  let pager: ReactNode = null;
  if (shown.length > perPage) {
    pager = (
      <div className="sfx-index__pager">
        <span role="status">
          {t("storefrontV5.shell.index.pager", {
            from: current * perPage + 1,
            to: Math.min(shown.length, current * perPage + perPage),
            total: shown.length,
          })}
        </span>
        <button
          type="button"
          className="sfx-btn sfx-btn--icon"
          aria-label={t("storefrontV5.shell.index.prev")}
          disabled={current === 0}
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="sfx-btn sfx-btn--icon"
          aria-label={t("storefrontV5.shell.index.next")}
          disabled={current >= pages - 1}
          onClick={() => setPage(current + 1)}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <section
      className="sfx-index"
      aria-labelledby="sfx-index-title"
      // No celular o indice e uma folha cheia, como a gaveta: o botao da
      // Sinapse cede o canto enquanto ela esta aberta (decisao do dono de
      // 02/10). Sem isto o circulo cobria o "›" da paginacao (bancada 80).
      ref={shell.mobile ? sinapseLauncherYieldRef : undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          shell.closeIndex();
        }
      }}
    >
      <header className="sfx-index__head">
        <h2 id="sfx-index-title">{t("storefrontV5.shell.index.title")}</h2>
        <label className="sfx-index__search">
          <Search size={18} aria-hidden="true" />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("storefrontV5.shell.index.placeholder")}
            aria-label={t("storefrontV5.shell.index.searchLabel")}
            autoComplete="off"
          />
        </label>
        <span className="sfx-index__count">
          {t("storefrontV5.shell.index.count", { count: entries.length })}
        </span>
        <button
          type="button"
          className="sfx-btn sfx-btn--icon sfx-btn--ghost sfx-index__close"
          aria-label={t("storefrontV5.shell.index.close")}
          onClick={() => shell.closeIndex()}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="sfx-index__body">
        {needle ? null : (
          <div
            className="sfx-index__areas"
            role="group"
            aria-label={t("storefrontV5.shell.index.areas")}
          >
            {STOREFRONT_AREAS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`sfx-index__area sfx-tone--${item.id}`}
                aria-pressed={item.id === area}
                onClick={() => setArea(item.id)}
              >
                <span className="sfx-navi__ic">
                  <StorefrontIcon name={item.icon} />
                </span>
                <span>{t(`storefrontV5.areas.${item.id}.label`)}</span>
                <em>{counts.get(item.id) ?? 0}</em>
              </button>
            ))}
          </div>
        )}
        <div className="sfx-index__main">
          {needle ? (
            <p className="sfx-index__result" role="status">
              {shown.length
                ? t("storefrontV5.shell.index.found", {
                    count: shown.length,
                    query: query.trim(),
                  })
                : t("storefrontV5.shell.index.empty", { query: query.trim() })}
            </p>
          ) : null}
          <ul className="sfx-index__grid" ref={grid}>
            {visible.map((entry) => (
              <li key={entry.key}>
                <button
                  type="button"
                  className={`sfx-index__item${entry.advanced ? " is-advanced" : ""}`}
                  data-index-key={entry.key}
                  onClick={() =>
                    entry.panel
                      ? shell.openPanel(entry.panel, entry.tab)
                      : shell.goArea(entry.area)
                  }
                >
                  <strong>
                    <Highlight text={entry.label} needle={needle} />
                  </strong>
                  <small>
                    {needle ? `${entry.areaLabel} · ` : null}
                    <Highlight text={entry.valueText} needle={needle} />
                  </small>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          {pager}
          <p className="sfx-index__foot">
            {t("storefrontV5.shell.index.foot")}
          </p>
        </div>
      </div>
    </section>
  );
}
