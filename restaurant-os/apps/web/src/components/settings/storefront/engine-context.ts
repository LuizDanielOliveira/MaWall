import { createContext, useContext } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type {
  Branch,
  CouponListPage,
  Product,
  StorefrontBrand,
  StorefrontConfig,
  StorefrontConfigInput,
  StorefrontGradientKey,
  StorefrontLoyalty,
  StorefrontOpeningHours,
  StorefrontPublishedState,
} from "../../../lib/api";
import type {
  StorefrontPaymentMethod,
  StorefrontPaymentState,
} from "../../../lib/storefront-payment-status";
import type {
  StorefrontBlockProps,
  StorefrontFieldState,
} from "../storefront-v5-fields";

/**
 * O rascunho de um banner ou story aberto no editor, como a previa o desenha.
 * Mora aqui (e nao na previa antiga) porque e dado do motor: a previa nova da
 * Onda 1 le o mesmo formato, e a antiga apenas o reexporta.
 */
export type StorefrontCampaignPreview = {
  id: string;
  title?: string;
  label?: string;
  eyebrow?: string | null;
  subtitle?: string | null;
  imageUrl?: string | null;
  focalX?: number | null;
  focalY?: number | null;
  gradientKey?: StorefrontGradientKey | null;
  emoji?: string | null;
};

/*
 * O MOTOR DE GRAVACAO, EXPOSTO — e so exposto.
 *
 * `StorefrontPanel.tsx` continua sendo o unico lugar que grava a configuracao
 * da filial: a fila por filial (`scope`), o descarte de respostas de outra
 * identidade, o rascunho que sobrevive a uma resposta lenta, o "sem rede quando
 * nada mudou". Nada disso mudou na troca do paginador pela casa nova (SPEC
 * §6.1). O que mudou e a SAIDA: em vez de o motor desenhar a tela inteira, ele
 * vira o `value` deste contexto, e a casca, os quadros e os paineis leem daqui.
 *
 * Regra para quem consome: gravar campo simples e `onCommit` (ou `update`
 * para os interruptores antigos); rascunho ao digitar e `onDraft`. Ninguem
 * chama `api.storefront.update` direto — fazer isso pularia a fila e a
 * identidade, e a tela voltaria a misturar filiais.
 */
export type StorefrontSaveStatus =
  | "session"
  | "error"
  | "saving"
  | "draft"
  | "saved"
  | "loaded";

export type StorefrontEngine = {
  token: string | null;
  /** Pode gravar agora: permissao E sessao confirmada. */
  canManage: boolean;
  canManageNetwork: boolean;
  canViewCatalog: boolean;
  canManageCustomers: boolean;
  canViewTables: boolean;
  canManageTables: boolean;
  branchId: string | null;
  /** Identidade de autorizacao: muda com filial, sessao ou permissoes. */
  saveIdentity: string;
  /** Sessao sendo confirmada (troca de filial, refresh): nada grava. */
  transitionBlocked: boolean;

  /**
   * O que esta GRAVADO, visto da loja em que se esta: dentro de uma marca, o
   * endereco, as fotos, o "no ar" e a nota sao os dela.
   */
  data: StorefrontConfig;
  /** A configuracao da filial, igual para todas as lojas: QR de mesa, por exemplo. */
  mainData: StorefrontConfig;
  /** O que a tela mostra: gravado + rascunho. */
  view: StorefrontConfig;
  draft: Partial<StorefrontConfigInput>;
  states: Partial<Record<keyof StorefrontConfigInput, StorefrontFieldState>>;
  failure: string | null;
  /**
   * A ultima recusa pertence a um campo que ja mostra o erro embaixo dele
   * (m2 da revisao de fidelidade): a faixa do topo da gaveta nao repete.
   */
  failureOwned?: boolean;
  saveStatus: StorefrontSaveStatus;
  /** Hora da ultima gravacao bem-sucedida nesta sessao da aba. */
  lastSavedAt: number | null;
  hasDraft: boolean;

  onDraft: (patch: Partial<StorefrontConfigInput>) => void;
  onCommit: (patch: Partial<StorefrontConfigInput>) => Promise<boolean>;
  update: {
    isPending: boolean;
    mutate: (patch: Partial<StorefrontConfigInput>) => void;
    mutateAsync: (
      patch: Partial<StorefrontConfigInput>,
    ) => Promise<StorefrontConfig>;
  };
  claim: { isPending: boolean; mutate: (slug: string) => void };
  /** As props que todo bloco antigo (`storefront-v5-fields`) espera. */
  blockProps: StorefrontBlockProps;

  /** Endereco do link em edicao (fica no motor: sobrevive ao fechar o painel). */
  slugDraft: string;
  setSlugDraft: (value: string) => void;

  storeName: string;
  publicLink: string | null;
  /** O endereco da loja em que se esta: o da marca ativa, ou o da filial. */
  publicSlug: string | null;
  linkFor: (slug: string) => string;
  accentColor: string | undefined;

  paymentStates: Record<StorefrontPaymentMethod, StorefrontPaymentState>;
  mediaPreview: Partial<Pick<StorefrontConfig, "logoUrl" | "coverUrl">>;
  onMediaPreview: (field: "logoUrl" | "coverUrl", url: string | null) => void;
  campaignPreview: {
    banner?: StorefrontCampaignPreview | null;
    story?: StorefrontCampaignPreview | null;
  };
  onCampaignPreview: (
    story: boolean,
    preview: StorefrontCampaignPreview | null,
  ) => void;
  /** Ha rascunho que a previa precisa marcar como "Rascunho". */
  previewDraft: boolean;

  branch: UseQueryResult<Branch>;
  published: UseQueryResult<StorefrontPublishedState>;
  /** A leitura publica que vale: sem erro. `undefined` = nao conferida. */
  publishedState: StorefrontPublishedState | undefined;
  /** As marcas desta filial; ausente sem permissao ou antes de carregar. */
  brands?: StorefrontBrand[];
  catalog: UseQueryResult<Product[]>;
  /** Sem o recorte da lente: a previa mostra a marca aberta no editor. */
  fullCatalog?: UseQueryResult<Product[]>;
  fullCoupons?: UseQueryResult<CouponListPage>;
  hours: UseQueryResult<StorefrontOpeningHours>;
  loyalty: UseQueryResult<StorefrontLoyalty>;
  coupons: UseQueryResult<CouponListPage>;

  /** Releitura da configuracao e da loja publicada (frete gratis, QR). */
  invalidate: () => void;
};

export const StorefrontEngineContext = createContext<StorefrontEngine | null>(
  null,
);
export const StorefrontEngineProvider = StorefrontEngineContext.Provider;

export function useStorefrontEngine(): StorefrontEngine {
  const engine = useContext(StorefrontEngineContext);
  if (!engine) throw new Error("STOREFRONT_ENGINE_MISSING");
  return engine;
}
