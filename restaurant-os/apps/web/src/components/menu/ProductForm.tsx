import { Save, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  Category,
  KitchenStation,
  Product,
  ProductInput,
  ProductType,
} from '../../lib/api';
import {
  formatMenuMoney,
  moneyInputValue,
  parseMenuMoney,
} from './menu.utils';

export function ProductForm({
  product,
  categories,
  stations,
  saving,
  onSave,
  onCancel,
}: {
  product: Product | null;
  categories: Category[];
  stations: KitchenStation[];
  saving: boolean;
  onSave: (input: ProductInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [stationId, setStationId] = useState('');
  const [type, setType] = useState<ProductType>('SIMPLE');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState('0,00');
  const [cost, setCost] = useState('0,00');
  const [prepTime, setPrepTime] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isAvailable, setIsAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(product?.name ?? '');
    setDescription(product?.description ?? '');
    setCategoryId(product?.categoryId ?? '');
    setStationId(product?.kitchenStationId ?? '');
    setType(product?.type ?? 'SIMPLE');
    setSku(product?.sku ?? '');
    setPrice(moneyInputValue(product?.priceCents ?? 0));
    setCost(moneyInputValue(product?.costCents ?? 0));
    setPrepTime(
      product?.preparationTimeMinutes === null ||
        product?.preparationTimeMinutes === undefined
        ? ''
        : String(product.preparationTimeMinutes),
    );
    setImageUrl(product?.imageUrl ?? '');
    setIsActive(product?.isActive ?? true);
    setIsAvailable(product?.isAvailable ?? true);
    setError(null);
  }, [product]);

  const marginPreview = useMemo(() => {
    const priceCents = parseMenuMoney(price);
    const costCents = parseMenuMoney(cost);
    if (priceCents < 0 || costCents < 0) return null;
    const value = priceCents - costCents;
    const percentage =
      priceCents > 0 ? Math.round((value / priceCents) * 100) : null;
    return { value, percentage };
  }, [cost, price]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    const priceCents = parseMenuMoney(price);
    const costCents = parseMenuMoney(cost);
    const preparationTimeMinutes = prepTime.trim()
      ? Number(prepTime)
      : null;

    if (name.trim().length < 2) {
      setError('Informe um nome para o produto.');
      return;
    }

    if (priceCents < 0) {
      setError('O preço não pode ser negativo.');
      return;
    }

    if (costCents < 0) {
      setError('O custo não pode ser negativo.');
      return;
    }

    if (
      preparationTimeMinutes === null ||
      !Number.isInteger(preparationTimeMinutes) ||
      preparationTimeMinutes < 1
    ) {
      setError(
        'Informe o tempo de preparo (mín. 1 min) — ele controla o timer da cozinha/bar.',
      );
      return;
    }

    const saved = await onSave({
      name: name.trim(),
      description: description.trim() || null,
      categoryId: categoryId || null,
      kitchenStationId: stationId || null,
      type,
      sku: sku.trim() || null,
      priceCents,
      costCents,
      preparationTimeMinutes,
      imageUrl: imageUrl.trim() || null,
      isActive,
      isAvailable: isActive && isAvailable,
    });

    if (!saved) {
      setError('Revise os dados e tente novamente.');
    }
  }

  const needsStation = type !== 'SERVICE' && !stationId;

  return (
    <aside className="menu-form-panel">
      <header>
        <div>
          <span>{product ? 'Editar produto' : 'Novo produto'}</span>
          <h3>{product?.name ?? 'Cadastro do cardápio'}</h3>
        </div>
        <button type="button" onClick={onCancel} aria-label="Fechar formulário">
          <X size={17} />
        </button>
      </header>

      <form onSubmit={submit} className="menu-product-form">
        <label className="is-wide">
          Nome
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ex.: Burger clássico"
            autoFocus
          />
        </label>

        <label className="is-wide">
          Descrição
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Descrição interna do produto"
            rows={3}
          />
        </label>

        <label>
          Categoria
          <select
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="">Sem categoria</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
                {category.isActive ? '' : ' (inativa)'}
              </option>
            ))}
          </select>
        </label>

        <label>
          Estação de preparo
          <select
            value={stationId}
            onChange={(event) => setStationId(event.target.value)}
          >
            <option value="">Sem estação</option>
            {stations.map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
                {station.isActive ? '' : ' (inativa)'}
              </option>
            ))}
          </select>
        </label>

        <label>
          Tipo
          <select
            value={type}
            onChange={(event) => setType(event.target.value as ProductType)}
          >
            <option value="SIMPLE">Simples</option>
            <option value="COMBO">Combo</option>
            <option value="SERVICE">Serviço</option>
          </select>
        </label>

        <label>
          SKU
          <input
            value={sku}
            onChange={(event) => setSku(event.target.value)}
            placeholder="Código interno opcional"
          />
        </label>

        <label>
          Preço de venda
          <input
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            inputMode="decimal"
            placeholder="0,00"
          />
        </label>

        <label>
          Custo estimado
          <input
            value={cost}
            onChange={(event) => setCost(event.target.value)}
            inputMode="decimal"
            placeholder="0,00"
          />
        </label>

        <label>
          Tempo de preparo (min) *
          <input
            value={prepTime}
            onChange={(event) => setPrepTime(event.target.value)}
            inputMode="numeric"
            type="number"
            min="1"
            step="1"
            required
            placeholder="ex.: 5"
          />
        </label>

        <label className="is-wide">
          URL da imagem
          <input
            value={imageUrl}
            onChange={(event) => setImageUrl(event.target.value)}
            placeholder="https://..."
          />
        </label>

        {marginPreview && (
          <div className="menu-margin-preview is-wide">
            <span>Margem estimada</span>
            <strong>
              {formatMenuMoney(marginPreview.value)}
              {marginPreview.percentage === null
                ? ''
                : ` · ${marginPreview.percentage}%`}
            </strong>
          </div>
        )}

        {needsStation && (
          <div className="menu-form-warning is-wide">
            <TriangleAlert size={16} />
            <span>
              Produto comum sem estação não poderá ser vendido até receber um
              destino de produção.
            </span>
          </div>
        )}

        <div className="menu-form-switches is-wide">
          <label>
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => {
                setIsActive(event.target.checked);
                if (!event.target.checked) setIsAvailable(false);
              }}
            />
            <span>
              <strong>Produto ativo</strong>
              <small>Faz parte do cardápio atual</small>
            </span>
          </label>
          <label>
            <input
              type="checkbox"
              checked={isAvailable}
              disabled={!isActive}
              onChange={(event) => setIsAvailable(event.target.checked)}
            />
            <span>
              <strong>Disponível agora</strong>
              <small>Pode aparecer em novos pedidos</small>
            </span>
          </label>
        </div>

        {error && <div className="menu-form-error is-wide">{error}</div>}

        <footer className="is-wide">
          <button type="button" onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={16} />
            {saving ? 'Salvando...' : 'Salvar produto'}
          </button>
        </footer>
      </form>
    </aside>
  );
}
