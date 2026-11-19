/*
 * AS PARTES DA PAGINA DO PRODUTO, como pilulas na barra fixa: a parte que
 * esta na tela fica marcada; o toque leva ate ela.
 * Comentario sem acento (catraca de i18n).
 */
export function SectionNav({
  label,
  items,
  current,
  onGo,
}: {
  label: string;
  items: readonly { id: string; label: string }[];
  current: string;
  onGo: (id: string) => void;
}) {
  return (
    <nav className="cdp-secnav" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-current={item.id === current ? "true" : undefined}
          onClick={() => onGo(item.id)}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}
