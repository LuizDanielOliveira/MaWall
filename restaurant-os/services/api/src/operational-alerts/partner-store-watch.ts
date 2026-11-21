/**
 * VIGIA DA LOJA NO PARCEIRO — o registro de PROCESSO entre quem sabe ler o
 * estado da loja no iFood/99Food e o motor de alertas (app do dono, S2,
 * 20/11/2026).
 *
 * Quem sabe ler e o `ChannelMerchantService` (adapter, credencial, cache de
 * status e de pausas, escopo da conexao). O motor nao pode injeta-lo: importar
 * `IntegrationsModule` em `OperationalAlertsModule` fecha o ciclo que o
 * proprio modulo de alertas explica. O desenho e o mesmo do escoamento
 * imediato (`registerImmediateCommandDrain` em
 * `integrations/channel-availability.service.ts`): o lado que sabe REGISTRA
 * uma funcao no boot, o outro PERGUNTA quando precisa.
 *
 * Este arquivo nao importa nada de proposito: e o unico ponto que os dois
 * modulos conhecem, e um import aqui dentro traria de volta o ciclo que ele
 * existe para evitar.
 *
 * Sem leitor registrado (um processo que montou o motor sem as integracoes)
 * a pergunta devolve `null`, e quem pergunta PULA a checagem: nem alerta
 * falso, nem alerta aberto fechado por falta de quem olhe.
 */

/**
 * O estado da loja no parceiro, nos quatro valores da central por loja
 * (`partnerStateOf`, `public-store/storefront-stores.service.ts`).
 * `UNKNOWN` = nao sabemos (sem resposta, modulo nao homologado, erro): nunca
 * vira "fechada" nem "aberta" de brinde.
 */
export type PartnerStoreState = 'OPEN' | 'CLOSED' | 'PAUSED' | 'UNKNOWN';

/** As lojas que o motor quer saber, todas da MESMA filial. */
export type PartnerStoreWatchScope = {
  tenantId: string;
  branchId: string;
  /** `IntegrationConnection.publicId` das conexoes vigiadas. */
  publicIds: readonly string[];
};

/** O que o leitor devolve por conexao pedida (uma linha por `publicId`). */
export type PartnerStoreReading = {
  connectionPublicId: string;
  /** `IntegrationConnection.provider` (`ifood`, `ninetynine-food`); `null` se a conexao nem foi lida. */
  provider: string | null;
  brandId: string | null;
  state: PartnerStoreState;
  /**
   * O porque, quando ha: em CLOSED a frase do parceiro (validacao), em PAUSED
   * a descricao da pausa, em UNKNOWN o codigo do erro. Nunca inventado.
   */
  reason: string | null;
  /** ISO do fim da pausa, quando o parceiro informa. So em PAUSED. */
  pausedUntil: string | null;
  /**
   * A pausa VIVA foi criada pelo MaWall (Integracoes, app do dono, pausa da
   * marca ou da loja principal). So faz sentido em PAUSED; `false` nos outros.
   */
  pausedByUs: boolean;
};

export type PartnerStoreReader = (
  scope: PartnerStoreWatchScope,
) => Promise<PartnerStoreReading[]>;

let reader: PartnerStoreReader | null = null;

/** Registra (ou troca) o leitor deste processo. */
export function registerPartnerStoreReader(next: PartnerStoreReader): void {
  reader = next;
}

/**
 * Tira o leitor, mas so se ainda for ESTE: um modulo que desliga depois de
 * outro ter registrado o seu nao pode apagar o leitor alheio.
 */
export function unregisterPartnerStoreReader(own: PartnerStoreReader): void {
  if (reader === own) reader = null;
}

/** O leitor deste processo, ou `null` quando ninguem registrou. */
export function partnerStoreReader(): PartnerStoreReader | null {
  return reader;
}
