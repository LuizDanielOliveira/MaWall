import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ModifierGroup, ModifierGroupInput } from "../../lib/api";

export function ModifierGroupForm({
  group,
  saving,
  onSave,
  onCancel,
}: {
  group: ModifierGroup | null;
  saving: boolean;
  onSave: (input: ModifierGroupInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [minSelected, setMinSelected] = useState(0);
  const [maxSelected, setMaxSelected] = useState(1);
  const [isRequired, setIsRequired] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [sortOrder, setSortOrder] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(group?.name ?? "");
    setDescription(group?.description ?? "");
    setMinSelected(group?.minSelected ?? 0);
    setMaxSelected(group?.maxSelected ?? 1);
    setIsRequired(group?.isRequired ?? false);
    setIsActive(group?.isActive ?? true);
    setSortOrder(group?.sortOrder ?? 0);
    setError(null);
  }, [group]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const normalizedName = name.trim();
    const minimum = isRequired ? Math.max(1, minSelected) : minSelected;

    if (!normalizedName) {
      setError("Informe o nome do grupo.");
      return;
    }

    if (minimum < 0 || maxSelected < minimum) {
      setError("Revise o mínimo e o máximo de escolhas.");
      return;
    }

    const saved = await onSave({
      name: normalizedName,
      description: description.trim() || null,
      minSelected: minimum,
      maxSelected,
      isRequired,
      isActive,
      sortOrder,
    });

    if (saved) onCancel();
  }

  return (
    <form
      className="modifier-form-panel"
      onSubmit={(event) => void submit(event)}
    >
      <header>
        <div>
          <span>Grupo de escolhas</span>
          <h3>{group ? "Editar grupo" : "Novo grupo"}</h3>
        </div>
        <button type="button" onClick={onCancel} aria-label="Fechar formulário">
          <X size={17} />
        </button>
      </header>

      <label className="is-wide">
        Nome
        <input value={name} onChange={(event) => setName(event.target.value)} />
      </label>

      <label className="is-wide">
        Descrição interna
        <textarea
          rows={3}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>

      <div className="modifier-form-grid">
        <label>
          Mínimo
          <input
            type="number"
            min={0}
            value={minSelected}
            onChange={(event) => setMinSelected(Number(event.target.value))}
          />
        </label>
        <label>
          Máximo
          <input
            type="number"
            min={1}
            value={maxSelected}
            onChange={(event) => setMaxSelected(Number(event.target.value))}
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

      <div className="modifier-form-switches">
        <label>
          <input
            type="checkbox"
            checked={isRequired}
            onChange={(event) => {
              setIsRequired(event.target.checked);
              if (event.target.checked && minSelected < 1) setMinSelected(1);
            }}
          />
          <span>
            <strong>Escolha obrigatória</strong>
            <small>O item só pode ser adicionado depois da seleção.</small>
          </span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
          />
          <span>
            <strong>Grupo ativo</strong>
            <small>Disponível para novos pedidos.</small>
          </span>
        </label>
      </div>

      {error && <div className="modifier-form-error">{error}</div>}

      <footer>
        <button type="button" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="is-primary" disabled={saving}>
          <Check size={16} />
          {saving ? "Salvando..." : "Salvar grupo"}
        </button>
      </footer>
    </form>
  );
}
