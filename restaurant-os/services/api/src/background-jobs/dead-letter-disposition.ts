import { BackgroundJobName } from './background-jobs.types';

/**
 * A FRONTEIRA do descarte automatico da fila de mortos.
 *
 * O classificador (`dead-letter-classifier.ts`) responde uma pergunta
 * TEMPORAL: o instante que este envelope representava ja passou? Ele nao
 * responde — nem poderia, olhando so o envelope — a segunda pergunta, que e
 * de PRODUTO: esta tarefa pode sumir da fila sem ninguem olhar?
 *
 * As duas juntas sao a condicao do automatico. Uma sozinha nao basta:
 * "expirado" tambem vale para uma conciliacao de pagamento que ninguem
 * conferiu, e "auto-superavel" tambem vale para um tique que falhou ha dois
 * minutos e ainda merece uma segunda chance.
 *
 * O criterio de `SELF_SUPERSEDING`, e ele e estreito de proposito: o proximo
 * tique da MESMA tarefa refaz o trabalho inteiro a partir da fonte de verdade
 * de agora — a tabela de outbox, o checkpoint da projecao, o estado atual das
 * mesas. O envelope da DLQ nao carrega o trabalho; ele e o RECIBO de uma
 * tentativa que falhou. Para essas tarefas, jogar o recibo fora nao perde
 * nada, porque o trabalho ja foi refeito milhares de vezes desde entao.
 *
 * Fora dessa classe ficam, por decisao explicita e nao por esquecimento:
 *
 * - `MONEY` — cobranca, estorno, liberacao de pedido pago. Dinheiro nunca sai
 *   da fila em silencio, nem expirado: a fila e o ultimo lugar onde alguem
 *   ainda pode notar que uma varredura de dinheiro parou de rodar.
 * - `HUMAN_ONLY` — entrega a TERCEIRO (webhook de parceiro, sincronizacao de
 *   marketplace). O proximo tique tambem refaz, mas o desfecho depende do
 *   estado de outra empresa, e uma falha repetida ai e exatamente o tipo de
 *   sinal que merece um par de olhos antes de virar poeira.
 *
 * O `satisfies Record<BackgroundJobName, ...>` abaixo e a catraca: tarefa nova
 * no contrato sem disposicao declarada NAO compila. A alternativa — um mapa
 * parcial com fallback — deixaria a decisao mais importante deste arquivo ser
 * tomada por omissao.
 */
export const DeadLetterDisposition = {
  /** O proximo tique refaz o trabalho inteiro a partir do estado de agora. */
  SelfSuperseding: 'SELF_SUPERSEDING',
  /** Toca dinheiro. Nunca sai da fila sem humano, nem expirado. */
  Money: 'MONEY',
  /** Qualquer outra coisa: a decisao continua sendo de gente. */
  HumanOnly: 'HUMAN_ONLY',
} as const;

export type DeadLetterDisposition =
  (typeof DeadLetterDisposition)[keyof typeof DeadLetterDisposition];

export const DEAD_LETTER_DISPOSITIONS = {
  // Le o checkpoint e recompoe as projecoes do event store a partir dele.
  [BackgroundJobName.ProjectionCatchUp]: DeadLetterDisposition.SelfSuperseding,
  // Varre os prazos PENDENTES de agora; um prazo perdido continua na tabela.
  [BackgroundJobName.DeadlineScan]: DeadLetterDisposition.SelfSuperseding,
  // Fotografia da carga operacional. Fotografia velha nao serve para nada.
  [BackgroundJobName.OperationalLoadCapture]:
    DeadLetterDisposition.SelfSuperseding,
  // Reavalia as regras de alerta sobre o estado atual, a cada minuto.
  [BackgroundJobName.OperationalAlertsScan]:
    DeadLetterDisposition.SelfSuperseding,
  // Bomba sobre a tabela de outbox: a linha nao publicada continua PENDING e
  // o proximo tique a pega. O envelope da DLQ nao carrega o evento.
  [BackgroundJobName.OutboxRelay]: DeadLetterDisposition.SelfSuperseding,
  [BackgroundJobName.SinapseOutcomeEvaluate]:
    DeadLetterDisposition.SelfSuperseding,
  [BackgroundJobName.SinapsePatternRefresh]:
    DeadLetterDisposition.SelfSuperseding,
  [BackgroundJobName.SinapseConsolidationRun]:
    DeadLetterDisposition.SelfSuperseding,
  [BackgroundJobName.SinapseInitiativeScan]:
    DeadLetterDisposition.SelfSuperseding,

  // DINHEIRO. `payment.reconcile` varre cobranca presa e executa estorno;
  // `public-order.expire` reconcilia cobranca do link publico e LIBERA pedido
  // ja pago antes de expirar. Envelope de qualquer um dos dois na fila
  // significa que uma varredura de dinheiro falhou cinco vezes seguidas — e
  // isso e para uma pessoa ler, nao para a maquina limpar.
  [BackgroundJobName.PaymentReconcile]: DeadLetterDisposition.Money,
  [BackgroundJobName.PublicOrderExpire]: DeadLetterDisposition.Money,

  // Entrega a terceiro: o desfecho depende do sistema de outra empresa.
  [BackgroundJobName.WebhookDelivery]: DeadLetterDisposition.HumanOnly,
  [BackgroundJobName.IntegrationSync]: DeadLetterDisposition.HumanOnly,

  // Loja App v5 / B3. As duas sao varreduras que o proximo tique refaz
  // INTEIRAS a partir do banco: o credito e idempotente pelo indice parcial,
  // a reversao e a expiracao por CAS, a redacao pelo `commentRedactedAt` nulo.
  // Um envelope perdido nao perde nada — o tique seguinte acha o mesmo
  // trabalho pendente. Pontos sao money-equivalentes no drill de restore, mas
  // aqui a pergunta e outra: "a maquina pode limpar este envelope sem que um
  // humano leia?" — pode, porque nao ha efeito que dependa dele.
  [BackgroundJobName.LoyaltyReconcile]: DeadLetterDisposition.SelfSuperseding,
  [BackgroundJobName.StoreOrderReviewRedact]:
    DeadLetterDisposition.SelfSuperseding,

  // PK-30: a caixa de entrada da Mini e um espelho da conta do Mercado Pago.
  // A passada seguinte (a proxima tela aberta, ou o tique de 5 min) le a
  // mesma janela de novo, e o `upsert` pela chave do pagamento nao duplica.
  // Nenhum dinheiro se move aqui: o vinculo e sempre um toque (ou o PK-31).
  [BackgroundJobName.CardMachineInboxSync]:
    DeadLetterDisposition.SelfSuperseding,

  // Nota fiscal F3: a passada seguinte acha a mesma conta sem nota (ou a nota
  // no meio) a partir do banco, e o reenvio usa o MESMO `ref` (a Focus
  // responde a nota que existe). O envelope perdido nao perde nota nenhuma, e
  // nenhum dinheiro se move aqui.
  [BackgroundJobName.FiscalIssue]: DeadLetterDisposition.SelfSuperseding,

  // Pronto pelo tempo: o vigia do pronto vencido rele, a cada tique, as
  // comandas vivas e os avisos abertos de agora. O envelope nao carrega
  // pedido nenhum, e o efeito e so o aviso da Central (nunca status nem
  // dinheiro): o tique seguinte refaz tudo.
  [BackgroundJobName.ReadyOverdueScan]: DeadLetterDisposition.SelfSuperseding,
} as const satisfies Record<BackgroundJobName, DeadLetterDisposition>;

/**
 * Fail-closed: nome fora do contrato (inclusive o literal `unknown` que os
 * envelopes legados carregam) volta como decisao humana. Automatizar o que o
 * contrato nao reconhece seria automatizar o desconhecido.
 */
export function deadLetterDisposition(
  sourceJobName: string,
): DeadLetterDisposition {
  return (
    (DEAD_LETTER_DISPOSITIONS as Record<string, DeadLetterDisposition>)[
      sourceJobName
    ] ?? DeadLetterDisposition.HumanOnly
  );
}

export function isSelfSupersedingBackgroundJob(sourceJobName: string): boolean {
  return (
    deadLetterDisposition(sourceJobName) ===
    DeadLetterDisposition.SelfSuperseding
  );
}
