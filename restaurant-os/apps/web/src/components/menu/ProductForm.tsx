import { Save, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  Category,
  KitchenStation,
  ProductInput,
  ProductType,
} from '../../lib/api';
import { moneyInputErrorKey } from '../../ui/formatters';
import type { ProductFormValues } from './menu.types';
import {
  formatMenuMoney,
  moneyInputValue,
  parseMenuMoney,
} from './menu.utils';

/**
 * O formulario nao conhece IDENTIDADE.
 *
 * `values` diz o que exibir e `editing` diz o que o botao vai fazer — duas
 * perguntas diferentes, e confundi-las era o bug de duplicar: a copia chegava
 * com valores preenchidos e SEM produto no servidor, e um formulario que
 * deduzia "existe produto porque tem valores" ou abria em branco ou salvava por
 * cima de um id vazio.
 */
export function ProductForm({
  values,
  editing,
  categories,
  stations,
  saving,
  onSave,
  onCancel,
}: {
  values: ProductFormValues | null;
  editing: boolean;
  categories: Category[];
  stations: KitchenStation[];
  saving: boolean;
  onSave: (input: ProductInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const product = values;
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [stationId, setStationId] = useState('');
  const [type, setType] = useState<ProductType>('SIMPLE');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState(() => moneyInputValue(0));
  const [cost, setCost] = useState(() => moneyInputValue(0));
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
    const parsedPrice = parseMenuMoney(price);
    const parsedCost = parseMenuMoney(cost);
    if (!parsedPrice.ok || !parsedCost.ok) return null;
    const priceCents = parsedPrice.cents;
    const costCents = parsedCost.cents;
    const value = priceCents - costCents;
    const percentage =
      priceCents > 0 ? Math.round((value / priceCents) * 100) : null;
    return { value, percentage };
  }, [cost, price]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    const parsedPrice = parseMenuMoney(price);
    const parsedCost = parseMenuMoney(cost);
    const preparationTimeMinutes = prepTime.trim()
      ? Number(prepTime)
      : null;

    if (name.trim().length < 2) {
      setError(t('menu.productForm.errors.nameRequired'));
      return;
    }

    if (!parsedPrice.ok) {
      setError(t(moneyInputErrorKey(parsedPrice.code)));
      return;
    }

    if (!parsedCost.ok) {
      setError(t(moneyInputErrorKey(parsedCost.code)));
      return;
    }
    const priceCents = parsedPrice.cents;
    const costCents = parsedCost.cents;

    if (
      preparationTimeMinutes === null ||
      !Number.isInteger(preparationTimeMinutes) ||
      preparationTimeMinutes < 1
    ) {
      setError(t('menu.productForm.errors.prepTimeRequired'));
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
      setError(t('menu.productForm.errors.saveFailed'));
    }
  }

  const needsStation = type !== 'SERVICE' && !stationId;

  return (
    <aside className="menu-form-panel">
      <header>
        <div>
          <span>
            {editing
              ? t('menu.productForm.editTitle')
              : t('menu.productForm.newTitle')}
          </span>
          <h3>{product?.name ?? t('menu.productForm.fallbackTitle')}</h3>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={t('menu.common.closeForm')}
        >
          <X size={17} />
        </button>
      </header>

      <form onSubmit={submit} className="menu-product-form">
        <label className="is-wide">
          {t('menu.productForm.name')}
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('menu.productForm.namePlaceholder')}
            autoFocus
          />
        </label>

        <label className="is-wide">
          {t('menu.productForm.description')}
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t('menu.productForm.descriptionPlaceholder')}
            rows={3}
          />
        </label>

        <label>
          {t('menu.productForm.category')}
          <select
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="">{t('menu.productForm.noCategory')}</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
                {category.isActive ? '' : t('menu.productForm.inactiveSuffix')}
              </option>
            ))}
          </select>
        </label>

        <label>
          {t('menu.productForm.station')}
          <select
            value={stationId}
            onChange={(event) => setStationId(event.target.value)}
          >
            <option value="">{t('menu.productForm.noStation')}</option>
            {stations.map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
                {station.isActive ? '' : t('menu.productForm.inactiveSuffix')}
              </option>
            ))}
          </select>
        </label>

        <label>
          {t('menu.productForm.type')}
          <select
            value={type}
            onChange={(event) => setType(event.target.value as ProductType)}
          >
            <option value="SIMPLE">{t('menu.productType.simple')}</option>
            <option value="COMBO">{t('menu.productType.combo')}</option>
            <option value="SERVICE">{t('menu.productType.service')}</option>
          </select>
        </label>

        <label>
          {t('menu.productForm.sku')}
          <input
            value={sku}
            onChange={(event) => setSku(event.target.value)}
            placeholder={t('menu.productForm.skuPlaceholder')}
          />
        </label>

        <label>
          {t('menu.productForm.price')}
          <input
            value={price}
            onChange={(event) => setPrice(event.target.value.slice(0, 128))}
            inputMode="decimal"
            placeholder={moneyInputValue(0)}
            aria-invalid={!parseMenuMoney(price).ok}
          />
        </label>

        <label>
          {t('menu.productForm.cost')}
          <input
            value={cost}
            onChange={(event) => setCost(event.target.value.slice(0, 128))}
            inputMode="decimal"
            placeholder={moneyInputValue(0)}
            aria-invalid={!parseMenuMoney(cost).ok}
          />
        </label>

        <label>
          {t('menu.productForm.prepTime')}
          <input
            value={prepTime}
            onChange={(event) => setPrepTime(event.target.value)}
            inputMode="numeric"
            type="number"
            min="1"
            step="1"
            required
            placeholder={t('menu.productForm.prepTimePlaceholder')}
          />
        </label>

        <label className="is-wide">
          {t('menu.productForm.imageUrl')}
          <input
            value={imageUrl}
            onChange={(event) => setImageUrl(event.target.value)}
            placeholder="https://..."
          />
        </label>

        {marginPreview && (
          <div className="menu-margin-preview is-wide">
            <span>{t('menu.productForm.marginPreview')}</span>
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
            <span>{t('menu.productForm.stationWarning')}</span>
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
              <strong>{t('menu.productForm.activeLabel')}</strong>
              <small>{t('menu.productForm.activeHint')}</small>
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
              <strong>{t('menu.productForm.availableLabel')}</strong>
              <small>{t('menu.productForm.availableHint')}</small>
            </span>
          </label>
        </div>

        {error && <div className="menu-form-error is-wide">{error}</div>}

        <footer className="is-wide">
          <button type="button" onClick={onCancel}>
            {t('menu.common.cancel')}
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={16} />
            {saving ? t('menu.common.saving') : t('menu.productForm.save')}
          </button>
        </footer>
      </form>
    </aside>
  );
}
