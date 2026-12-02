/**
 * Tipos da camada de dados do app do dono: os do servidor vem do contrato
 * (`../contract`), nunca redeclarados aqui.
 */
export type {
  ChannelKey,
  ChannelState,
  Iso,
  OwnerBootstrap,
  OwnerCan,
  OwnerHome,
  OwnerNeed,
  OwnerPauseRequest,
  OwnerReopenRequest,
  OwnerStore,
  OwnerStoreChannel,
  OwnerStoreIssue,
  OwnerStores,
  OwnerStoreWriteResult,
  StoreId,
} from "../contract";

import type { ChannelKey, StoreId } from "../contract";

/** Um canal de uma loja: a unidade de toda escrita e de todo retorno. */
export type StorePair = { storeId: StoreId; channel: ChannelKey };

/** O prazo de uma pausa, como vai no corpo. */
export type PauseTiming = { minutes: number } | { untilClose: true };
