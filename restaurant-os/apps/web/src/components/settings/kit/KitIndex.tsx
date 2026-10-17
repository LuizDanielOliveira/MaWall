import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Search, X } from "lucide-react";
import { searchKitIndex, type KitIndexEntry } from "./kit-index";

/*
 * O INDICE COM BUSCA (o `SettingsIndex` da Loja publica): abre por "/" ou pelo
 * ultimo item do trilho, foca a busca FORA do evento da tecla (senao a barra
 * digitada cairia no campo), Esc fecha, e cada item abre o painel e a aba
 * certos. Para as abas com muitos ajustes; a aba pequena nao precisa dele.
 *
 * Recebe abrir e fechar por prop (e nao pelo contexto da casca): ele e um
 * chunk proprio, e importar o contexto dividiria esse modulo num terceiro
 * chunk que a rota inteira baixaria.
 */
export function KitIndex({
  entries,
  onOpen,
  onClose,
  active = true,
}: {
  entries: readonly KitIndexEntry[];
  onOpen: (panel: string, tab: string | null) => void;
  onClose: () => void;
  active?: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!active) return;
    const frame = window.requestAnimationFrame(() =>
      search.current?.focus({ preventScroll: true }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [active]);
  const found = searchKitIndex(entries, query);
  return (
    <section
      className="skit-index"
      data-motion-state={active ? "open" : "closing"}
      aria-hidden={!active || undefined}
      inert={!active || undefined}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (!active || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <header className="skit-index__head">
        <h2 id={titleId}>{t("settings.kit.index.title")}</h2>
        <label className="skit-index__search">
          <Search size={18} aria-hidden="true" />
          <input
            ref={search}
            type="search"
            value={query}
            aria-label={t("settings.kit.index.search")}
            placeholder={t("settings.kit.index.search")}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="skit-btn skit-btn--icon skit-btn--ghost"
          aria-label={t("settings.kit.index.close")}
          onClick={onClose}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="skit-index__main">
        <p className="skit-index__result" role="status">
          {t("settings.kit.index.result", { count: found.length })}
        </p>
        <ul className="skit-index__grid">
          {found.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                className="skit-index__item"
                onClick={() => onOpen(entry.panel, entry.tab ?? null)}
              >
                <strong>{entry.label}</strong>
                {entry.value ? <small>{entry.value}</small> : null}
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
