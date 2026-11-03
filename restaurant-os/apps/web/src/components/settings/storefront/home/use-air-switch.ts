import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { MAIN_STORE_ID, useBrandLens } from "../../../../lib/brand-lens";
import { storefrontAdminApi } from "../../../../lib/storefront-admin-api";
import { useStorefrontCommand } from "../../storefront-admin-command";
import { useStorefrontEngine } from "../engine-context";
import { hasStoreAddress } from "../signals";

/*
 * A CHAVE "LOJA NO AR" DO INICIO (computador e celular), num lugar so.
 *
 * Desligar e a unica chave da aba que zera as vendas: a pergunta aparece no
 * proprio heroi, com o foco em "Manter no ar" (SPEC §10), e so o "Tirar do
 * ar" grava. Ligar nao pergunta — ligar nao tira venda de ninguem. A gravacao
 * passa pelo motor (`update`), a mesma fila de todo campo da aba; a chave
 * mostra o que esta GRAVADO, nunca o clique.
 *
 * Com marcas, sao duas chaves: dentro de uma marca, a dela; na loja principal, a
 * da filial, que desliga TODAS as lojas de uma vez e por isso diz isso.
 */
export function useAirSwitch() {
  const engine = useStorefrontEngine();
  const lens = useBrandLens();
  const client = useQueryClient();
  const command = useStorefrontCommand(engine.token);
  const active = lens.activeBrand;
  const brand = active && active.id !== MAIN_STORE_ID ? active : null;
  const offByMain = Boolean(brand) && !engine.mainData.enabled;
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const enabled = engine.data.enabled;
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  // Se a loja saiu do ar por outro caminho (painel Situacao, outra aba), a
  // pergunta perdeu o sentido.
  useEffect(() => {
    if (!enabled) setAsking(false);
  }, [enabled]);
  async function setBrandLive(isActive: boolean) {
    if (!brand) return;
    const saved = await command.run(
      `brand:${brand.id}:active:${isActive}`,
      (token, options) =>
        storefrontAdminApi.updateBrand(token, brand.id, { isActive }, options),
    );
    if (saved) {
      await client.invalidateQueries({ queryKey: ["storefront-brands"] });
    }
  }
  return {
    enabled,
    asking,
    keep,
    brandName: brand?.name ?? null,
    /** Lojas que esta chave desliga juntas; 0 quando nao ha marcas. */
    allCount: brand || !active ? 0 : lens.brands.length,
    offByMain,
    mainName: lens.brands.find((item) => item.id === MAIN_STORE_ID)?.name,
    error: command.error,
    disabled:
      !engine.canManage ||
      engine.update.isPending ||
      command.busy ||
      offByMain ||
      !hasStoreAddress(engine.data),
    onToggle(value: boolean) {
      if (!value) {
        setAsking(true);
        return;
      }
      if (brand) void setBrandLive(true);
      else engine.update.mutate({ enabled: true });
    },
    confirmOff() {
      setAsking(false);
      if (brand) void setBrandLive(false);
      else engine.update.mutate({ enabled: false });
    },
    cancel() {
      setAsking(false);
    },
  };
}
