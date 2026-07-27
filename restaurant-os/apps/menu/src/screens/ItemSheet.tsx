import { useEffect, useRef, useState } from 'react';
import type { MenuItem } from '../api';
import { money, t } from '../strings';

const NOTE_MAX = 140;

export function ItemSheet({
  item,
  currency,
  onClose,
  onAdd,
}: {
  item: MenuItem;
  currency: string;
  onClose: () => void;
  onAdd: (quantity: number, note: string | null) => void;
}) {
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const sheetRef = useRef<HTMLDivElement>(null);

  // Esc fecha, e o foco vai para dentro da folha. Sem isso o leitor de tela
  // continua lendo o cardápio atrás, e o teclado não tem saída.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    sheetRef.current?.focus();
    // Trava o corpo: sem isso o cardápio rola por baixo da folha no iOS.
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  const total = item.priceCents * quantity;

  return (
    <>
      <div className="shop-sheet-backdrop" onClick={onClose} />
      <div
        ref={sheetRef}
        className="shop-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={item.name}
        tabIndex={-1}
      >
        <div className="shop-sheet__inner">
          <div className="shop-sheet__grip" aria-hidden="true" />

          {item.imageUrl ? (
            <img
              className="shop-sheet__hero"
              src={item.imageUrl}
              alt=""
              decoding="async"
            />
          ) : null}

          <h2 className="shop-sheet__title">{item.name}</h2>
          {item.description ? (
            <p className="shop-sheet__desc">{item.description}</p>
          ) : null}

          <label className="shop-field">
            <span className="shop-field__label">{t.item.noteLabel}</span>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value.slice(0, NOTE_MAX))}
              placeholder={t.item.notePlaceholder}
              rows={2}
              maxLength={NOTE_MAX}
            />
            <p className="shop-field__hint">{t.item.noteHint}</p>
          </label>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.75rem',
              marginTop: '1.25rem',
            }}
          >
            <div className="shop-stepper">
              <button
                type="button"
                onClick={() => setQuantity((value) => Math.max(1, value - 1))}
                disabled={quantity <= 1}
                aria-label={t.item.decrease}
              >
                −
              </button>
              <span className="shop-stepper__value" aria-live="polite">
                {quantity}
              </span>
              <button
                type="button"
                onClick={() => setQuantity((value) => Math.min(20, value + 1))}
                disabled={quantity >= 20}
                aria-label={t.item.increase}
              >
                +
              </button>
            </div>

            {/* O preço vive DENTRO do botão: o cliente confirma sabendo quanto
                está somando, sem procurar o número noutro canto da tela. */}
            <button
              type="button"
              className="shop-btn shop-btn--primary"
              style={{ flex: 1 }}
              onClick={() => onAdd(quantity, note.trim() || null)}
            >
              {t.item.add}
              <span className="shop-btn__spacer" />
              {money(total, currency)}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
