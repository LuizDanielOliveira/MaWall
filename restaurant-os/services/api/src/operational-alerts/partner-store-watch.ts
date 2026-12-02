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
  /**
   * As lojas EM SUSPEITA (a ultima leitura disse nao aberta e o aviso ainda nao
   * abriu): o leitor aceita para elas so leitura bem nova e volta ao parceiro
   * no ciclo seguinte, para a segunda leitura que confirma — sem passar por
   * cima do piso de falha. Ausente = nenhuma. Subconjunto de `publicIds`.
   */
  recheckPublicIds?: readonly string[];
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
  /**
   * Quando a leitura saiu do PARCEIRO (epoch ms) — a parte mais velha dela,
   * status ou pausas —, e nao quando o leitor respondeu: ela pode vir do
   * cache. `null` quando nada foi lido (UNKNOWN). O motor usa para descartar a
   * leitura de antes da carencia de abertura e para so abrir o aviso com DUAS
   * leituras distintas.
   */
  fetchedAt: number | null;
  /**
   * CLOSED em que a UNICA validacao reprovada e o horario de funcionamento do
   * proprio parceiro (`opening-hours` no iFood): a loja esta fora do horario
   * DELA no parceiro, que pode nao ser o da filial (uma marca que so abre de
   * noite). Nao e anomalia. `false` em todo o resto, inclusive quando nao da
   * para saber (a 99Food nao diz o motivo nesses termos).
   */
  closedByPartnerHours: boolean;
};

/**
 * CARENCIA DE ABERTURA do vigia (app do dono, 21/11/2026): a loja so e cobrada
 * no parceiro depois de estar aberta pelo horario da filial ha 10 min
 * (`decideStoreOpen` valendo agora E 10 min atras), e uma leitura so vale se,
 * no instante em que saiu do parceiro, essa mesma condicao ja valia.
 *
 * Sem ela, a leitura CLOSED das 17:56 (certa: fora do horario) ainda era
 * "fresca" as 18:00:30, com a filial ja aberta, e saia um CRITICAL com push
 * que fechava sozinho minutos depois — todo dia, em toda loja. Os 10 min
 * cobrem tambem o parceiro, que abre a loja pelo relogio dele, e a reabertura
 * logo depois de uma pausa nossa que acabou.
 */
export const PARTNER_STORE_OPEN_GRACE_MS = 10 * 60_000;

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
