import { Search, UserPlus, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type Customer } from "../../lib/api";

/** Vincula/troca/remove o cliente da sessão — busca por nome ou telefone. */
export function SessionCustomerPicker({
  token,
  customer,
  busy,
  onSelect,
}: {
  token: string;
  customer: Customer | null;
  busy: boolean;
  onSelect: (customerId: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Customer[]>([]);
  const [searching, setSearching] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    let active = true;
    setSearching(true);
    const id = window.setTimeout(async () => {
      try {
        const data = await api.customers(token, { search: term, limit: 6 });
        if (active) setResults(data);
      } catch {
        if (active) setResults([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(id);
    };
  }, [query, token]);

  if (customer) {
    return (
      <div className="tac-customer is-linked">
        <span className="tac-customer-avatar">
          <UserRound size={15} />
        </span>
        <div className="tac-customer-info">
          <strong>{customer.name}</strong>
          <small>{customer.phone ?? customer.email ?? "Cliente vinculado"}</small>
        </div>
        <button
          type="button"
          className="tac-customer-remove"
          disabled={busy}
          onClick={() => onSelect(null)}
          aria-label="Remover cliente"
          title="Remover cliente da mesa"
        >
          <X size={15} />
        </button>
      </div>
    );
  }

  return (
    <div className="tac-customer-search" ref={boxRef}>
      <label className="tac-customer-field">
        <Search size={14} />
        <input
          value={query}
          placeholder="Vincular cliente (nome ou telefone)"
          onChange={(event) => setQuery(event.target.value)}
          disabled={busy}
        />
      </label>
      {query.trim().length >= 2 && (
        <ul className="tac-customer-results">
          {searching && <li className="tac-customer-hint">Buscando…</li>}
          {!searching && results.length === 0 && (
            <li className="tac-customer-hint">Nenhum cliente encontrado.</li>
          )}
          {results.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  onSelect(item.id);
                  setQuery("");
                  setResults([]);
                }}
              >
                <UserPlus size={14} />
                <span>
                  <strong>{item.name}</strong>
                  {item.phone && <small>{item.phone}</small>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
