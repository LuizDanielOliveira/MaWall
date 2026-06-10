import { Save, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Category } from '../../lib/api';

export function CategoryForm({
  category,
  saving,
  onSave,
  onCancel,
}: {
  category: Category | null;
  saving: boolean;
  onSave: (input: {
    name: string;
    sortOrder: number;
    isActive: boolean;
  }) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(category?.name ?? '');
    setSortOrder(String(category?.sortOrder ?? 0));
    setIsActive(category?.isActive ?? true);
    setError(null);
  }, [category]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const order = Number(sortOrder);

    if (name.trim().length < 2) {
      setError('Informe um nome para a categoria.');
      return;
    }

    if (!Number.isInteger(order) || order < 0) {
      setError('A ordem precisa ser um número inteiro positivo.');
      return;
    }

    const saved = await onSave({
      name: name.trim(),
      sortOrder: order,
      isActive,
    });

    if (!saved) {
      setError('Não foi possível salvar a categoria.');
    }
  }

  return (
    <aside className="menu-form-panel menu-category-form-panel">
      <header>
        <div>
          <span>{category ? 'Editar categoria' : 'Nova categoria'}</span>
          <h3>{category?.name ?? 'Organizar produtos'}</h3>
        </div>
        <button type="button" onClick={onCancel} aria-label="Fechar formulário">
          <X size={17} />
        </button>
      </header>

      <form onSubmit={submit} className="menu-category-form">
        <label>
          Nome
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ex.: Bebidas"
            autoFocus
          />
        </label>

        <label>
          Ordem de exibição
          <input
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
            type="number"
            min="0"
            step="1"
          />
        </label>

        <label className="menu-category-active">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
          />
          <span>
            <strong>Categoria ativa</strong>
            <small>Produtos desta categoria podem aparecer no pedido</small>
          </span>
        </label>

        {!isActive && (
          <div className="menu-form-warning">
            Os produtos serão preservados, mas deixarão de aparecer em novos
            pedidos enquanto a categoria estiver inativa.
          </div>
        )}

        {error && <div className="menu-form-error">{error}</div>}

        <footer>
          <button type="button" onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={16} />
            {saving ? 'Salvando...' : 'Salvar categoria'}
          </button>
        </footer>
      </form>
    </aside>
  );
}
