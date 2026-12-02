/**
 * A LENTE DE MARCA do app do dono, em regra pura.
 *
 * Mesma ideia do painel (`lib/brand-lens.tsx`): e uma lente, nao uma conta. O
 * login e a filial seguem os mesmos; so o recorte das leituras muda. `null` e
 * "Todas as marcas" e `"none"` e a loja principal (os pedidos sem marca), o
 * mesmo `none` que o servidor aceita em `brandId`.
 *
 * O app do dono NAO monta o `BrandLensProvider` do painel: ele mora dentro do
 * `OperationalDashboard` e puxaria o menu visual dele. Aqui a escolha e um
 * estado proprio, guardado no aparelho por pessoa e filial.
 */

export const OWNER_LENS_MAIN = "none";

/** Chave do aparelho: a marca escolhida volta ao reabrir o app. */
export function ownerLensStorageKey(user) {
  return `ros.dono.marca.${user?.tenantId ?? "-"}.${user?.branchId ?? "-"}.${user?.id ?? "-"}`;
}

/**
 * As opcoes da lente: "Todas" primeiro, as marcas ativas na ordem da lista e a
 * loja principal por ultimo. Uma marca so (ou nenhuma) nao tem o que escolher.
 *
 * @param {readonly any[] | null | undefined} brands
 * @returns {{ id: string | null, name: string | null, logoUrl: string | null, main: boolean }[]}
 */
export function ownerLensOptions(brands) {
  const real = (Array.isArray(brands) ? brands : []).filter(
    (brand) => brand?.id && brand.id !== OWNER_LENS_MAIN && brand.isActive !== false,
  );
  if (real.length === 0) return [];
  return [
    { id: null, name: null, logoUrl: null, main: false },
    ...real.map((brand) => ({
      id: brand.id,
      name: brand.name,
      logoUrl: brand.logoUrl ?? null,
      main: false,
    })),
    { id: OWNER_LENS_MAIN, name: null, logoUrl: null, main: true },
  ];
}

/**
 * A marca que vale de fato. Sem permissao, sem lista ou com uma marca que nao
 * existe mais (apagada, desligada), a lente volta para "Todas".
 *
 * @param {string | null} stored
 * @param {readonly any[] | null | undefined} brands
 * @param {boolean} canChoose
 */
export function resolveOwnerLens(stored, brands, canChoose) {
  if (!canChoose || stored === null || stored === undefined || stored === "") return null;
  const options = ownerLensOptions(brands);
  return options.some((option) => option.id === stored) ? stored : null;
}

/** Ha o que escolher? (o botao da lente so existe entao). */
export function ownerLensSelectable(brands, canChoose) {
  return canChoose === true && ownerLensOptions(brands).length >= 3;
}
