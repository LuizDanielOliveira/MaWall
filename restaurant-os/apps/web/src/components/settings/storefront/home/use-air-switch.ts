import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { StorefrontBrand } from "../../../../lib/api";
import { MAIN_STORE_ID, useBrandLens } from "../../../../lib/brand-lens";
import {
  storefrontAdminApi,
  type StorefrontBrandPartnerResult,
  type StorefrontBrandPartnerStore,
  type StorefrontBrandWithPartners,
} from "../../../../lib/storefront-admin-api";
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
 *
 * Marca com loja no iFood: a pergunta traz a caixa "Fechar tambem no iFood por
 * 7 dias", ja marcada (decisao do dono) — desligar so o link deixava o iFood
 * vendendo com a cozinha achando que a marca parou. Religar reabre sem
 * perguntar, e o que o parceiro respondeu fica numa nota no cartao.
 */

/** O que o parceiro respondeu na ultima gravacao: fica no cartao ate a proxima. */
export type PartnerOutcome = {
  closing: boolean;
  stores: StorefrontBrandPartnerResult[];
};

/**
 * O CACHE E O LUGAR DA NOTA, e nao um estado do componente: desligar a marca
 * troca o Inicio pela jornada e desmonta o heroi que apertou a chave. Com
 * `useState`, a resposta do iFood sumia junto, justamente quando o dono
 * precisava saber se a loja fechou. Por marca: trocar de marca nao a mistura.
 */
export const partnerOutcomeKey = (brandId: string | null) => [
  "storefront-brand-partner-outcome",
  brandId,
];

export function usePartnerOutcome(brandId: string | null) {
  const { data = null } = useQuery<PartnerOutcome | null>({
    queryKey: partnerOutcomeKey(brandId),
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
  });
  return data;
}

/** As lojas da marca no parceiro, ou nenhuma quando a resposta nao as trouxe. */
export function brandPartnerStores(
  brand: StorefrontBrand | null,
): StorefrontBrandPartnerStore[] {
  const stores = (brand as StorefrontBrandWithPartners | null)?.partnerStores;
  return Array.isArray(stores) ? stores : [];
}

type BrandCommand = ReturnType<typeof useStorefrontCommand>;

/*
 * O CICLO NA CHAVE DO COMANDO.
 *
 * `useStorefrontCommand` guarda o UUID da tentativa pelo TEXTO da chave e so o
 * solta no sucesso: e o que faz repetir o MESMO gesto cair no mesmo recibo. So
 * que desligar, ligar e desligar de novo tambem escreve o mesmo texto. Com o
 * primeiro desligar perdido na rede (ele pode ter gravado), o terceiro gesto
 * reusava o UUID, o servidor devolvia o recibo velho sem gravar nada e a marca
 * ficava no ar com a tela achando que saiu. O ciclo sobe quando o gesto muda de
 * sentido: repetir no mesmo sentido mantem a chave; voltar, nunca.
 */
function useBrandCycle() {
  const last = useRef(new Map<string, { isActive: boolean; cycle: number }>());
  return (brandId: string, isActive: boolean) => {
    const seen = last.current.get(brandId);
    const cycle = !seen
      ? 0
      : seen.isActive === isActive
        ? seen.cycle
        : seen.cycle + 1;
    last.current.set(brandId, { isActive, cycle });
    return cycle;
  };
}

/**
 * Chama so a rota do parceiro e escreve a nota: a segunda metade do gesto e o
 * botao de repetir. Sem resposta (rede, sessao, tela desmontada), a nota diz que
 * o iFood nao fechou em vez de sumir: a marca ja esta gravada, e o silencio aqui
 * e o dono achando que a loja fechou. A linha que ja tinha dado certo fica.
 */
export function usePartnerStoresCall(command: BrandCommand) {
  const client = useQueryClient();
  const cycleOf = useBrandCycle();
  return async function callPartnerStores(
    brandId: string,
    stores: Array<StorefrontBrandPartnerStore | StorefrontBrandPartnerResult>,
    closing: boolean,
    cycle = cycleOf(brandId, !closing),
  ) {
    const answer = await command.run(
      `brand:${brandId}:partner:${closing ? "close" : "reopen"}:${cycle}`,
      (token, options) =>
        closing
          ? storefrontAdminApi.closeBrandPartnerStores(token, brandId, options)
          : storefrontAdminApi.reopenBrandPartnerStores(
              token,
              brandId,
              options,
            ),
    );
    // A nota da loja ja conta a falha: o aviso generico so a esconderia.
    if (!answer) command.setError(null);
    const rows = answer
      ? answer.partnerStores
      : stores.map((store) =>
          "done" in store && store.done
            ? store
            : {
                ...store,
                done: false,
                until: null,
                pausedByOther: false,
                error: null,
              },
        );
    const next: PartnerOutcome | null = rows.length
      ? { closing, stores: rows }
      : null;
    client.setQueryData(partnerOutcomeKey(brandId), next);
  };
}

/**
 * Ligar ou desligar a marca, de qualquer tela: primeiro o `updateBrand`, e so se
 * ele gravou, a rota do iFood. Sao duas chamadas de proposito: o PATCH roda na
 * transacao do recibo, e o iFood lento a estourava, com a marca voltando a ficar
 * ligada e a pausa de 7 dias ficando la. Devolve se a marca gravou; quem chama
 * so atualiza a lista depois disto, porque atualizar troca o Inicio pela jornada
 * e desmontaria esta tela com a chamada do iFood em voo.
 */
export function useBrandLive(command: BrandCommand) {
  const client = useQueryClient();
  const cycleOf = useBrandCycle();
  const callPartnerStores = usePartnerStoresCall(command);
  return async function setBrandLive(
    brand: StorefrontBrand,
    isActive: boolean,
    closeIfood: boolean,
  ) {
    client.setQueryData(partnerOutcomeKey(brand.id), null);
    const cycle = cycleOf(brand.id, isActive);
    const saved = await command.run(
      `brand:${brand.id}:active:${isActive}:${cycle}`,
      (token, options) =>
        storefrontAdminApi.updateBrand(token, brand.id, { isActive }, options),
    );
    if (!saved) return false;
    // Religar reabre sem perguntar (nao tira venda de ninguem); desligar so
    // fecha quando a caixa da pergunta ficou marcada.
    const stores = brandPartnerStores(brand);
    if (stores.length && (isActive || closeIfood)) {
      await callPartnerStores(brand.id, stores, !isActive, cycle);
    }
    return true;
  };
}

export function useAirSwitch() {
  const engine = useStorefrontEngine();
  const lens = useBrandLens();
  const client = useQueryClient();
  const command = useStorefrontCommand(engine.token);
  const switchBrand = useBrandLive(command);
  const active = lens.activeBrand;
  const brand = active && active.id !== MAIN_STORE_ID ? active : null;
  const brandId = brand?.id ?? null;
  const partnerStores = brandPartnerStores(brand);
  const offByMain = Boolean(brand) && !engine.mainData.enabled;
  const [asking, setAsking] = useState(false);
  const [closePartners, setClosePartners] = useState(true);
  const partnerOutcome = usePartnerOutcome(brandId);
  const setPartnerOutcome = (next: PartnerOutcome | null) =>
    client.setQueryData(partnerOutcomeKey(brandId), next);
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
  async function setBrandLive(isActive: boolean, closeIfood: boolean) {
    if (!brand) return;
    if (await switchBrand(brand, isActive, closeIfood)) {
      await client.invalidateQueries({ queryKey: ["storefront-brands"] });
    }
  }
  return {
    enabled,
    asking,
    keep,
    brandId,
    brandName: brand?.name ?? null,
    /** Lojas que esta chave desliga juntas; 0 quando nao ha marcas. */
    allCount: brand || !active ? 0 : lens.brands.length,
    offByMain,
    mainName: lens.brands.find((item) => item.id === MAIN_STORE_ID)?.name,
    /** As lojas da marca no iFood, pelo nome: a caixa da pergunta as lista. */
    partnerNames: partnerStores.map((store) => store.displayName),
    closePartners,
    setClosePartners,
    partnerOutcome,
    error: command.error,
    disabled:
      !engine.canManage ||
      engine.update.isPending ||
      command.busy ||
      offByMain ||
      !hasStoreAddress(engine.data),
    onToggle(value: boolean) {
      setPartnerOutcome(null);
      if (!value) {
        // A caixa volta marcada a cada pergunta: e a decisao padrao.
        setClosePartners(true);
        setAsking(true);
        return;
      }
      if (brand) void setBrandLive(true, false);
      else engine.update.mutate({ enabled: true });
    },
    confirmOff(override?: { closeIfood?: boolean }) {
      // A caixa so vale quando a pergunta foi mostrada. Situacao pergunta com
      // a caixa dela e manda a resposta aqui, em vez de ler `asking`.
      const closeIfood = override?.closeIfood ?? (asking && closePartners);
      setAsking(false);
      if (brand) void setBrandLive(false, closeIfood);
      else engine.update.mutate({ enabled: false });
    },
    cancel() {
      setAsking(false);
    },
  };
}
