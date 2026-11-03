import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { StorefrontEngineContext } from "./engine-context";

/*
 * Em qual loja este item vale. As marcas vem do motor da aba; filial sem marca
 * nao ve o campo, e o item continua sendo da filial como sempre foi.
 */
export function BrandScopeField({
  value,
  onChange,
  none,
  disabled = false,
}: {
  value: string | null | undefined;
  onChange: (brandId: string | null) => void;
  /** O que a opcao vazia significa aqui. */
  none: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const brands = useContext(StorefrontEngineContext)?.brands ?? [];
  if (brands.length === 0) return null;
  return (
    <label className="sfx-field">
      <span className="sfx-field__label">
        {t("storefrontV5.ops.marcas.scope")}
      </span>
      <select
        className="sfx-brand-scope"
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">{none}</option>
        {brands.map((brand) => (
          <option key={brand.id} value={brand.id}>
            {brand.name}
          </option>
        ))}
      </select>
    </label>
  );
}
