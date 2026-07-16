import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Modifier, ModifierInput } from "../../lib/api";
import { moneyInputValue, parseMenuMoney } from "../menu/menu.utils";

export function ModifierForm({
  modifier,
  saving,
  onSave,
  onCancel,
  formId,
  chromeless = false,
}: {
  modifier: Modifier | null;
  saving: boolean;
  onSave: (input: ModifierInput) => Promise<boolean>;
  onCancel: () => void;
  formId?: string;
  chromeless?: boolean;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("0,00");
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(modifier?.name ?? "");
    setDescription(modifier?.description ?? "");
    setPrice(moneyInputValue(modifier?.priceCents ?? 0));
    setSortOrder(modifier?.sortOrder ?? 0);
    setIsActive(modifier?.isActive ?? true);
    setError(null);
  }, [modifier]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const priceCents = parseMenuMoney(price);

    if (!name.trim()) {
      setError("Informe o nome da opção.");
      return;
    }

    if (priceCents < 0) {
      setError("Informe um preço adicional válido.");
      return;
    }

    const saved = await onSave({
      name: name.trim(),
      description: description.trim() || null,
      priceCents,
      sortOrder,
      isActive,
    });

    if (saved) onCancel();
  }

  return (
    <form
      id={formId}
      className="modifier-option-form"
      onSubmit={(event) => void submit(event)}
    >
      {!chromeless && (
        <header>
          <strong>{modifier ? "Editar opção" : "Nova opção"}</strong>
          <button type="button" onClick={onCancel} aria-label="Fechar formulário">
            <X size={15} />
          </button>
        </header>
      )}

      <div className="modifier-option-form-grid">
        <label>
          Nome
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          Preço adicional
          <input
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
        </label>
        <label>
          Ordem
          <input
            type="number"
            min={0}
            value={sortOrder}
            onChange={(event) => setSortOrder(Number(event.target.value))}
          />
        </label>
      </div>

      <label>
        Descrição interna
        <input
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>

      <label className="modifier-inline-switch">
        <input
          type="checkbox"
          checked={isActive}
          onChange={(event) => setIsActive(event.target.checked)}
        />
        Disponível em novos pedidos
      </label>

      {error && <div className="modifier-form-error">{error}</div>}

      {!chromeless && (
        <footer>
          <button type="button" onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Check size={15} />
            {saving ? "Salvando..." : "Salvar opção"}
          </button>
        </footer>
      )}
    </form>
  );
}
