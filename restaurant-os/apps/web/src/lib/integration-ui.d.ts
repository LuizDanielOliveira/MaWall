import type {
  IntegrationConnectionStatus,
  IntegrationMode,
  IntegrationProvider,
} from "./api";

export type IntegrationWizardDraft = {
  brandId?: string;
  provider: string;
  displayName: string;
  externalAccountRef: string;
  secret: string;
  sourceRef: string;
  clientId: string;
  documentIds: string;
  merchantId: string;
  /** Percentual da comissao do canal como digitado ("12,5"); "" = nao configurar. */
  commissionPercent: string;
};

export function buildIntegrationConnectionPayload(draft: IntegrationWizardDraft, scopedSecretRef?: string, providers?: readonly IntegrationProvider[]): {
  provider: string;
  displayName: string;
  mode: IntegrationMode;
  externalAccountRef?: string;
  secretRef?: string;
  config?: Record<string, unknown>;
};
/**
 * "12,5" => 1250 (bps inteiros, Math.round). `null` = campo vazio ("nao
 * configurada" — nunca vira zero); `NaN` = texto invalido.
 */
export function parseCommissionPercent(input: string | null | undefined): number | null;
/** `null`/`undefined` validos (estado "sem comissao"); inteiro 0..5000 valido. */
export function isCommissionBpsValid(bps: number | null | undefined): boolean;
/** 1250 => "12,5"; `null`/`undefined` => "". */
export function commissionBpsToPercentText(bps: number | null | undefined): string;

export type IfoodFeePresetId = "basic" | "delivery" | "flex";
export type ChannelFeeConfigKey =
  | "commissionBps"
  | "commissionBpsIfoodDelivery"
  | "paymentFeeBps";
export type ChannelFeeValues = {
  [K in ChannelFeeConfigKey]?: number | null;
};
/**
 * Planos oficiais do iFood como ponto de partida EDITAVEL (bps inteiros).
 * `null` = o preset nao opina sobre o campo.
 */
export const IFOOD_FEE_PRESETS: ReadonlyArray<
  { id: IfoodFeePresetId } & Record<ChannelFeeConfigKey, number | null>
>;
export const CHANNEL_FEE_CONFIG_KEYS: readonly ChannelFeeConfigKey[];
/**
 * PATCH de config com APENAS as chaves alteradas e validas; `{}` = nada a
 * salvar; `null` = algum valor invalido (a tela bloqueia o envio).
 */
export function buildChannelFeeConfigPatch(
  configured: ChannelFeeValues | null | undefined,
  next: ChannelFeeValues,
): Partial<Record<ChannelFeeConfigKey, number>> | null;
export function isIntegrationDataStale(value: string | null | undefined, now?: number): boolean;
export function canRunIntegrationOperations(status: IntegrationConnectionStatus): boolean;
export function integrationRequiresSealedSecret(provider: string): boolean;
export function isIntegrationConfigReady(draft: IntegrationWizardDraft): boolean;
/** Motivo do PUT da matriz pelo botao "Usar o padrao do piloto". */
export const IFOOD_PILOT_AUTHORITY_REASON: string;
