import {
  BACKGROUND_JOB_DEFINITIONS,
  BackgroundJobName,
} from './background-jobs.types';

describe('background jobs priority contract', () => {
  it('mantem o plano critico em FIFO antes dos monitores longos', () => {
    const priorities = new Map(
      BACKGROUND_JOB_DEFINITIONS.map(({ name, priority }) => [name, priority]),
    );

    expect(priorities).toEqual(
      new Map([
        [BackgroundJobName.ProjectionCatchUp, 1],
        [BackgroundJobName.DeadlineScan, 1],
        [BackgroundJobName.OperationalLoadCapture, 20],
        [BackgroundJobName.OperationalAlertsScan, 10],
        [BackgroundJobName.PublicOrderExpire, 15],
        // Dinheiro parado (stuck-charges + estornos): mesma classe de urgencia
        // da expiracao do link — atras de projecao, deadline e alertas.
        [BackgroundJobName.PaymentReconcile, 15],
        [BackgroundJobName.SinapseOutcomeEvaluate, 5],
        [BackgroundJobName.SinapsePatternRefresh, 30],
        [BackgroundJobName.SinapseConsolidationRun, 40],
        [BackgroundJobName.SinapseInitiativeScan, 50],
        [BackgroundJobName.OutboxRelay, 1],
        [BackgroundJobName.WebhookDelivery, 5],
        [BackgroundJobName.IntegrationSync, 3],
        // B3 (Loja App v5): clube de pontos e retencao da avaliacao, na lane
        // critica (a unica que todo ambiente tem), atras de tudo o que ja
        // mora nela.
        [BackgroundJobName.LoyaltyReconcile, 45],
        [BackgroundJobName.StoreOrderReviewRedact, 60],
        // PK-30: a caixa de entrada da Mini, atras do dinheiro parado.
        [BackgroundJobName.CardMachineInboxSync, 20],
        // Nota fiscal F3: a emissao, atras da caixa de entrada da Mini.
        [BackgroundJobName.FiscalIssue, 25],
        // Pronto pelo tempo: o vigia do pronto vencido, logo atras do motor
        // de alertas e na frente do dinheiro parado.
        [BackgroundJobName.ReadyOverdueScan, 12],
      ]),
    );
    expect(
      BACKGROUND_JOB_DEFINITIONS.every(({ priority }) => priority > 0),
    ).toBe(true);
  });
});
