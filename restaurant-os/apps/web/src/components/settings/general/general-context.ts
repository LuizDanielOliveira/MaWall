import { createContext, useContext } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { DeliveryConfig, DeliveryLocation } from "../../../lib/api";
import type { BranchSettingsEngine } from "../kit/branch-settings-engine";
import type { GeneralFields, OriginState, Regional } from "./general-model";

/*
 * O QUE OS QUADROS, OS PAINEIS E A PREVIA DA ABA GERAL LEEM. Um contexto so
 * porque o cartao do Inicio, o painel e a previa mostram o MESMO valor (o
 * gravado, ou o pedido que espera o "sim" da confirmacao no cartao).
 */
export type GeneralTabContext = {
  token: string;
  /** Fuso, moeda e idioma como `settings.config.ts` os declara. */
  fields: GeneralFields;
  canView: boolean;
  canManage: boolean;
  canReachDelivery: boolean;
  canManageDelivery: boolean;
  engine: BranchSettingsEngine;
  /** O que esta gravado na filial (null sem `settings.view` ou carregando). */
  regional: Regional | null;
  /** O gravado com a escolha que espera confirmacao por cima (a previa). */
  shown: Regional | null;
  pending: Partial<Regional> | null;
  setPending: (patch: Partial<Regional> | null) => void;
  now: Date;
  device: string | null;
  location: UseQueryResult<DeliveryLocation> | null;
  config: UseQueryResult<DeliveryConfig> | null;
  origin: OriginState;
  deliveryDirty: boolean;
  setDeliveryDirty: (part: "saida" | "faixas", dirty: boolean) => void;
};

export const GeneralContext = createContext<GeneralTabContext | null>(null);

export function useGeneral(): GeneralTabContext {
  const value = useContext(GeneralContext);
  if (!value) throw new Error("SETTINGS_GENERAL_CONTEXT_MISSING");
  return value;
}
