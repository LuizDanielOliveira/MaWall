import { forwardRef, useEffect } from 'react';
import { t } from '../strings';

/**
 * BUSCA NO CARDÁPIO.
 *
 * Sempre visível, nunca escondida atrás de um ícone: num cardápio com cem itens
 * a busca é o caminho principal, não um recurso avançado. O contador ao lado do
 * campo responde "achou alguma coisa?" sem a pessoa precisar rolar para
 * descobrir.
 *
 * A tecla "/" foca o campo — atalho de teclado que quem usa desktop já espera —
 * mas só quando o foco não está em outro campo, senão digitar "/" numa
 * observação roubaria o cursor.
 */
export const MenuSearch = forwardRef<
  HTMLInputElement,
  {
    value: string;
    resultCount: number | null;
    onChange: (value: string) => void;
    placeholder?: string;
  }
>(function MenuSearch({ value, resultCount, onChange, placeholder = t.menu.searchPlaceholder }, ref) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) {
        return;
      }
      event.preventDefault();
      const node =
        typeof ref === 'object' && ref ? ref.current : null;
      node?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ref]);

  return (
    <div className="shop-search">
      <label className="shop-search__field">
        <span className="shop-sr">{placeholder}</span>
        <SearchGlyph />
        <input
          ref={ref}
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          enterKeyHint="search"
        />
        {value ? (
          <button
            type="button"
            className="shop-search__clear"
            onClick={() => onChange('')}
            aria-label={t.menu.searchClear}
          >
            <CloseGlyph />
          </button>
        ) : null}
      </label>

      {/* Live region: quem usa leitor de tela precisa saber quantos itens
          sobraram sem ter que varrer a lista inteira. */}
      {value ? (
        <p className="shop-search__count" role="status">
          {resultCount === 0
            ? t.menu.searchNone(value)
            : t.menu.searchCount(resultCount ?? 0)}
        </p>
      ) : null}
    </div>
  );
});

function SearchGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="10.8" cy="10.8" r="6.6" />
      <path d="M15.6 15.6l4.8 4.8" />
    </svg>
  );
}

function CloseGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M7.2 7.2l9.6 9.6M16.8 7.2l-9.6 9.6" />
    </svg>
  );
}
