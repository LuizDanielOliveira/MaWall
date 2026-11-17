import {
  DEAD_LETTER_DISPOSITIONS,
  DeadLetterDisposition,
  deadLetterDisposition,
  isSelfSupersedingBackgroundJob,
} from './dead-letter-disposition';
import { BackgroundJobName } from './background-jobs.types';

/**
 * A FRONTEIRA do descarte automatico, provada em vez de comentada.
 *
 * O classificador diz se um envelope ainda VALE (`EXPIRED` = o instante que
 * ele representava ja passou). Ele nao diz — nem pode — se a tarefa por tras
 * dele pode sumir da fila sem ninguem olhar. Essa segunda pergunta e uma
 * decisao de produto por TAREFA, e mora aqui.
 */
describe('dead-letter-disposition — a fronteira do descarte automatico', () => {
  it('declara uma disposicao para CADA tarefa do contrato', () => {
    const declared = Object.keys(DEAD_LETTER_DISPOSITIONS).sort();
    const contract = Object.values(BackgroundJobName).sort();
    expect(declared).toEqual(contract);
  });

  it('mantem dinheiro FORA do automatico, sem excecao', () => {
    const money = Object.entries(DEAD_LETTER_DISPOSITIONS)
      .filter(([, disposition]) => disposition === DeadLetterDisposition.Money)
      .map(([name]) => name)
      .sort();
    // As duas tarefas que tocam cobranca, estorno e liberacao de pedido pago.
    expect(money).toEqual(
      [
        BackgroundJobName.PaymentReconcile,
        BackgroundJobName.PublicOrderExpire,
      ].sort(),
    );
    for (const name of money) {
      expect(isSelfSupersedingBackgroundJob(name)).toBe(false);
    }
  });

  it('so classifica como auto-superavel tarefa que o proximo tique refaz inteira', () => {
    const automatic = Object.entries(DEAD_LETTER_DISPOSITIONS)
      .filter(
        ([, disposition]) =>
          disposition === DeadLetterDisposition.SelfSuperseding,
      )
      .map(([name]) => name)
      .sort();
    expect(automatic).toEqual(
      [
        BackgroundJobName.ProjectionCatchUp,
        BackgroundJobName.DeadlineScan,
        BackgroundJobName.OperationalLoadCapture,
        BackgroundJobName.OperationalAlertsScan,
        BackgroundJobName.OutboxRelay,
        BackgroundJobName.SinapseOutcomeEvaluate,
        BackgroundJobName.SinapsePatternRefresh,
        BackgroundJobName.SinapseConsolidationRun,
        BackgroundJobName.SinapseInitiativeScan,
        // B3: varreduras que o proximo tique refaz inteiras (indice parcial,
        // CAS e `commentRedactedAt` nulo decidem o que ainda falta).
        BackgroundJobName.LoyaltyReconcile,
        BackgroundJobName.StoreOrderReviewRedact,
        // PK-30: a caixa de entrada da Mini, espelho da conta do provedor que
        // a passada seguinte le de novo (o `upsert` pela chave nao duplica).
        BackgroundJobName.CardMachineInboxSync,
        // Nota fiscal F3: a passada seguinte acha a mesma conta no banco.
        BackgroundJobName.FiscalIssue,
        // Pronto pelo tempo: o vigia rele as comandas vivas e os avisos
        // abertos a cada tique; o efeito e so o aviso da Central.
        BackgroundJobName.ReadyOverdueScan,
      ].sort(),
    );
  });

  it('entrega a terceiro continua com olho humano', () => {
    expect(deadLetterDisposition(BackgroundJobName.WebhookDelivery)).toBe(
      DeadLetterDisposition.HumanOnly,
    );
    expect(deadLetterDisposition(BackgroundJobName.IntegrationSync)).toBe(
      DeadLetterDisposition.HumanOnly,
    );
  });

  it('tarefa fora do contrato NUNCA e automatica (fail-closed)', () => {
    expect(deadLetterDisposition('unknown')).toBe(
      DeadLetterDisposition.HumanOnly,
    );
    expect(deadLetterDisposition('tarefa.que.nao.existe')).toBe(
      DeadLetterDisposition.HumanOnly,
    );
    expect(isSelfSupersedingBackgroundJob('unknown')).toBe(false);
  });
});
