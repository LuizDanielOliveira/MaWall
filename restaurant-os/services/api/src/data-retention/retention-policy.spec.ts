import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  MONEY_COMMAND_SCOPES,
  MONEY_COMMAND_SCOPE_NAMES,
} from '../domain-events/money-command-scopes';
import {
  PERSONAL_DATA_MODELS,
  REBUILDABLE_PROJECTION_MODELS,
  RETENTION_RESOURCES,
  resourcesForClass,
  validateRetentionPolicy,
} from './retention-policy';
import { classesPurgaveis } from './retention.monitor';

describe('retention policy', () => {
  it('is internally valid and has unique resource keys', () => {
    expect(() => validateRetentionPolicy()).not.toThrow();
    expect(new Set(RETENTION_RESOURCES.map((item) => item.key)).size).toBe(
      RETENTION_RESOURCES.length,
    );
  });

  it('only permits purge for disposable or reconstructable resources', () => {
    const deletable = RETENTION_RESOURCES.filter(
      (resource) => resource.disposition === 'DELETE',
    ).map((resource) => resource.model);

    expect(deletable).toEqual([
      'AiPromptLog',
      'OperationalMetricSnapshot',
      // 29/08/2026 — resumo AGREGADO do uso da API do iFood: contadores por
      // janela, sem payload e sem dado de cliente. Entra em DELETE (e na
      // MESMA classe do vizinho acima) porque e a unica forma de o prazo de
      // 90 dias efetivamente RODAR — ver a armadilha de `classesPurgaveis`.
      'IfoodApiUsageDaily',
      'OutboxEvent',
      'IdempotencyKey',
      'KafkaInboxAttempt',
      // 29/08/2026 — dado pessoal de cliente final, que ate esta data nao
      // aparecia em NENHUMA linha desta politica.
      'PublicOrderTicket',
      'DeliveryOrder',
      'DeliveryProofPhoto',
      'CourierRunToken',
    ]);
    expect(deletable).not.toContain('AuditLog');
    expect(deletable).not.toContain('EventStoreEntry');
    expect(deletable).not.toContain('InboxMessage');
    expect(deletable).not.toContain('AiActionExecution');
    expect(deletable).not.toContain('AiDecisionLog');
  });

  it('keeps projections outside retention deletion', () => {
    const managedModels = new Set(
      RETENTION_RESOURCES.map((resource) => resource.model),
    );
    for (const projection of REBUILDABLE_PROJECTION_MODELS) {
      expect(managedModels.has(projection)).toBe(false);
    }
  });

  it('minimizes prompt logs and archives private chat atomically', () => {
    expect(resourcesForClass('AI_RAW')).toEqual([
      expect.objectContaining({
        model: 'AiPromptLog',
        retentionDays: 30,
        disposition: 'DELETE',
      }),
      expect.objectContaining({
        model: 'AiChatConversation',
        retentionDays: 180,
        disposition: 'ARCHIVE_ONLY',
      }),
      expect.objectContaining({
        model: 'AiChatMessage',
        retentionDays: 180,
        disposition: 'ARCHIVE_ONLY',
      }),
    ]);
  });

  it('never purges ambiguous, financial or explicitly reconciled commands', () => {
    const policy = RETENTION_RESOURCES.find(
      ({ key }) => key === 'idempotency-expired',
    );
    expect(policy).toMatchObject({ model: 'IdempotencyKey' });
    expect(policy?.extraPredicate).toContain('"status" = \'COMPLETED\'');
    expect(policy?.extraPredicate).toContain('RECONCILED_NO_REEXECUTE');

    // A guarda de dinheiro sai de MONEY_COMMAND_SCOPES, e nao de uma string
    // escrita aqui: era exatamente uma copia a mao (`bill.register-payment%`)
    // que envelheceu e deixou de casar com o escopo REAL da rota HTTP.
    for (const name of MONEY_COMMAND_SCOPE_NAMES) {
      expect(policy?.extraPredicate).toContain(`"scope" NOT LIKE '%${name}%'`);
    }
    expect(MONEY_COMMAND_SCOPE_NAMES).toContain('bill.payment.register');
  });

  it('protege o escopo PARTICIONADO que o kernel realmente grava', () => {
    const policy = RETENTION_RESOURCES.find(
      ({ key }) => key === 'idempotency-expired',
    );
    // O kernel prefixa `branch:<filial>:` antes de persistir. O padrao antigo
    // (`'bill.register-payment%'`) ancorava no INICIO da string, entao protegia
    // ZERO linha do caminho vivo; o novo (`'%...%'`) tolera a particao.
    // Semantica do LIKE em texto puro, sem inventar um motor: `'x%'` e
    // startsWith, `'%x%'` e includes. A prova contra o Postgres de verdade esta
    // em bills/waiter-payment-command.integration.spec.ts.
    const written =
      'branch:11111111-2222-3333-4444-555555555555:bill.payment.register';
    expect(written.startsWith('bill.register-payment')).toBe(false);
    expect(written.includes(MONEY_COMMAND_SCOPES.registerPayment)).toBe(true);
    expect(policy?.extraPredicate).toContain(
      '"scope" NOT LIKE \'%bill.payment.register%\'',
    );
  });

  it('purges somente tentativas Kafka ja confirmadas em quarentena', () => {
    expect(
      RETENTION_RESOURCES.find(({ key }) => key === 'kafka-inbox-quarantined'),
    ).toMatchObject({
      model: 'KafkaInboxAttempt',
      timestampColumn: 'quarantinedAt',
      retentionDays: 30,
      disposition: 'DELETE',
      extraPredicate:
        '"status" = \'QUARANTINED\' AND "quarantinedAt" IS NOT NULL',
    });
  });

  it('catalogs Onda 3 integration and commercial evidence explicitly', () => {
    const managed = new Set(RETENTION_RESOURCES.map(({ model }) => model));
    for (const model of [
      'IntegrationExternalRecord',
      'IntegrationSyncRun',
      'IntegrationWebhookReceipt',
      'IntegrationReconciliationAssessment',
      'IntegrationReconciliationIssue',
      'IntegrationMapping',
      'TenantSubscription',
      'BillingInvoice',
      'BillingPayment',
      'BillingEventReceipt',
      'UsageEvent',
      'UsageReservation',
    ]) {
      expect(managed.has(model)).toBe(true);
    }
  });

  it('catalogs private AI conversations without enabling isolated purge', () => {
    const chat = RETENTION_RESOURCES.filter((resource) =>
      resource.model.startsWith('AiChat'),
    );
    expect(chat.map(({ model }) => model)).toEqual([
      'AiChatConversation',
      'AiChatMessage',
      'AiChatConversationShare',
    ]);
    expect(
      chat.every(({ disposition }) => disposition === 'ARCHIVE_ONLY'),
    ).toBe(true);
    expect(
      chat.every(
        ({ containsPotentialPersonalData }) => containsPotentialPersonalData,
      ),
    ).toBe(true);
  });

  /*
   * ===================================================================
   * DADO PESSOAL DE CLIENTE FINAL (29/08/2026)
   * ===================================================================
   *
   * As provas abaixo sao escritas PELA FALHA. A primeira e a que importa: ate
   * 28/08 a politica cobria 31 recursos e nenhum guardava dado de cliente. Um
   * `toContain` teria passado verde com a lista antiga; a assercao e sobre a
   * COBERTURA de cada modelo medido, um a um.
   */
  it('cobre os quatro modelos que acumulavam dado pessoal para sempre', () => {
    const byModel = new Map(
      RETENTION_RESOURCES.map((resource) => [resource.model, resource]),
    );
    for (const model of [
      'PublicOrderTicket',
      'DeliveryOrder',
      'Customer',
      'DeliveryProofPhoto',
    ]) {
      const resource = byModel.get(model);
      expect(resource).toBeDefined();
      expect(resource?.containsPotentialPersonalData).toBe(true);
      expect(resource?.retentionDays).toBeGreaterThan(0);
      expect(resource?.rationale.length).toBeGreaterThan(80);
    }
  });

  it('deixa o relogio diario purgar PERSONAL_INTAKE e nunca o cadastro', () => {
    // `classesPurgaveis()` (retention.monitor.ts) deriva da disposicao: uma
    // classe so entra se TODOS os recursos forem DELETE. Separar as duas
    // classes e o que faz o ticket publico ser varrido sem que o cadastro do
    // cliente entre junto.
    const purgaveis = classesPurgaveis();
    expect(purgaveis).toContain('PERSONAL_INTAKE');
    expect(purgaveis).not.toContain('PERSONAL_REGISTRY');

    expect(
      resourcesForClass('PERSONAL_INTAKE').every(
        ({ disposition }) => disposition === 'DELETE',
      ),
    ).toBe(true);
    expect(
      resourcesForClass('PERSONAL_REGISTRY').every(
        ({ disposition }) => disposition === 'ARCHIVE_ONLY',
      ),
    ).toBe(true);
  });

  it('nao deixa a purga esbarrar nas chaves estrangeiras que restringem dinheiro', () => {
    // Sem o predicado, o DELETE levantaria violacao de FK na primeira linha
    // paga que vencesse o prazo (PaymentCharge/RefundIntent sao Restrict) — e
    // como a purga roda em transacao Serializable, o lote INTEIRO do tenant
    // cairia todo dia, com o relogio apenas somando `failures`.
    const ticket = RETENTION_RESOURCES.find(
      ({ key }) => key === 'public-order-ticket',
    );
    expect(ticket?.extraPredicate).toContain('"PaymentCharge"');
    expect(ticket?.extraPredicate).toContain('"RefundIntent"');
    expect(ticket?.extraPredicate).toContain('"publicOrderTicketId" = t."id"');

    const delivery = RETENTION_RESOURCES.find(
      ({ key }) => key === 'delivery-order',
    );
    expect(delivery?.extraPredicate).toContain('"RefundIntent"');
    expect(delivery?.extraPredicate).toContain('"deliveryOrderId" = t."id"');
  });

  it('arma o prazo das tabelas que ainda nao tem escritor', () => {
    // `CourierRunToken` e `DeliveryProofPhoto` nao tem accessor Prisma nenhum
    // no repositorio inteiro (medido em 29/08/2026): sao tabelas MORTAS
    // desenhadas para guardar posicao de entregador e foto da porta do
    // cliente. A decisao foi declarar prazo em vez de derrubar a tabela — o
    // dia em que alguem ligar a funcionalidade, o prazo ja existe.
    for (const key of ['courier-run-token', 'delivery-proof-photo']) {
      const resource = RETENTION_RESOURCES.find((item) => item.key === key);
      expect(resource?.disposition).toBe('DELETE');
      expect(resource?.containsPotentialPersonalData).toBe(true);
      expect(resource?.retentionDays).toBeLessThanOrEqual(90);
    }
  });

  it('mantem o inventario de dado pessoal apontando para prazos reais', () => {
    expect(() => validateRetentionPolicy()).not.toThrow();

    const keys = new Set(RETENTION_RESOURCES.map(({ key }) => key));
    for (const declaration of PERSONAL_DATA_MODELS) {
      if (declaration.retentionKey === null) {
        // Lacuna e permitida — invisivel nao e. Toda linha sem prazo carrega o
        // motivo escrito, e e ele que vira pauta do dono.
        expect(declaration.note.length).toBeGreaterThan(40);
        continue;
      }
      expect(keys.has(declaration.retentionKey)).toBe(true);
    }
  });

  it('nao deixa um modelo com dado pessoal ficar fora do inventario', () => {
    // A catraca: um recurso da politica marcado como dado pessoal e que
    // pertenca a uma PESSOA (e nao a um log tecnico) precisa aparecer no
    // inventario. Sem isto, adicionar uma tabela de telefone ao sistema volta
    // a ser uma mudanca que nao reprova nada.
    const inventoried = new Set(PERSONAL_DATA_MODELS.map(({ model }) => model));
    for (const key of [
      'customer',
      'customer-note',
      'public-order-ticket',
      'delivery-order',
      'delivery-proof-photo',
      'courier-run-token',
    ]) {
      const resource = RETENTION_RESOURCES.find((item) => item.key === key);
      expect(resource).toBeDefined();
      expect(inventoried.has(resource!.model)).toBe(true);
    }
  });

  it('mantem o documento do inventario em sincronia com o codigo', () => {
    // Um documento de inventario que pode divergir do codigo nao e inventario:
    // e uma foto antiga. `docs/lgpd-baseline-operacional.md` (13/07) descrevia
    // CATEGORIAS e por isso nunca ficou vermelho quando uma tabela nova de
    // telefone entrou. Este teste faz o documento reprovar.
    const doc = readFileSync(
      resolve(__dirname, '../../../../docs/lgpd-inventario-dados-pessoais.md'),
      'utf8',
    );
    for (const declaration of PERSONAL_DATA_MODELS) {
      expect(doc).toContain(`\`${declaration.model}\``);
    }
  });

  /*
   * ===================================================================
   * HOMOLOGACAO IFOOD — LOG DE OPERACAO CRITICA (29/08/2026)
   * ===================================================================
   *
   * Criterio literal do modulo Shipping: "Logging: registrar todas as
   * operacoes criticas com orderId, eventId, timestamp e status. Manter logs
   * por minimo 30 dias." O `ProviderCommandJournal` E esse registro e, ate
   * 29/08/2026, nao tinha NENHUMA linha nesta politica: cumpria os 30 dias
   * por acidente (nada o apagava) e nao havia prazo declarado para mostrar ao
   * analista. Este teste reprova a volta ao estado anterior.
   */
  it('declara prazo para o diario de comandos do parceiro (30 dias minimos da homologacao)', () => {
    const journal = RETENTION_RESOURCES.find(
      ({ key }) => key === 'provider-command-journal',
    );
    expect(journal).toBeDefined();
    expect(journal?.model).toBe('ProviderCommandJournal');
    expect(journal?.table).toBe('ProviderCommandJournal');
    expect(journal?.dataClass).toBe('INTEGRATION_HISTORY');
    // Nunca DELETE: `FAILED` no diario significa efeito DESCONHECIDO no
    // provedor, e apagar isso apagaria a prova de contestacao.
    expect(journal?.disposition).toBe('ARCHIVE_ONLY');
    // Muito acima do piso de 30 dias do criterio, e igual aos vizinhos.
    expect(journal?.retentionDays).toBeGreaterThanOrEqual(30);
    expect(journal?.retentionDays).toBe(365);
    expect(journal?.rationale.length).toBeGreaterThan(80);
  });

  /*
   * ===================================================================
   * RESUMO DIARIO DO USO DA API DO IFOOD (29/08/2026)
   * ===================================================================
   *
   * A tabela existe para responder um e-mail de "uso indevido" do parceiro COM
   * PROVA (a janela viva e de 24 h em memoria e um deploy a apaga) e para
   * atender o minimo de 30 dias do criterio Shipping.
   */
  it('declara prazo executavel para o resumo diario de uso da API do iFood', () => {
    const usage = RETENTION_RESOURCES.find(
      ({ key }) => key === 'ifood-api-usage-daily',
    );
    expect(usage).toBeDefined();
    expect(usage?.model).toBe('IfoodApiUsageDaily');
    expect(usage?.timestampColumn).toBe('createdAt');
    expect(usage?.retentionDays).toBe(90);
    expect(usage?.disposition).toBe('DELETE');
    expect(usage?.containsPotentialPersonalData).toBe(false);
    // Tres vezes o minimo de 30 dias do Shipping, e alem dos 15 dias corridos
    // de prazo de correcao da politica de uso indevido.
    expect(usage!.retentionDays!).toBeGreaterThanOrEqual(30);
    expect(usage?.rationale.length).toBeGreaterThan(80);
  });

  it('A ARMADILHA: o prazo do resumo de uso precisa RODAR, e nao so estar escrito', () => {
    // `classesPurgaveis()` so elege a classe quando TODOS os seus recursos sao
    // DELETE. A proposta original punha esta tabela em INTEGRATION_HISTORY,
    // onde as sete vizinhas sao ARCHIVE_ONLY: o DELETE nunca rodaria E a
    // classe inteira sairia de qualquer purga futura — a politica passaria a
    // declarar 90 dias que o relogio jamais aplicaria.
    const usage = RETENTION_RESOURCES.find(
      ({ key }) => key === 'ifood-api-usage-daily',
    );
    expect(usage?.dataClass).toBe('OPERATIONAL_SNAPSHOT');
    expect(usage?.dataClass).not.toBe('INTEGRATION_HISTORY');
    expect(classesPurgaveis()).toContain('OPERATIONAL_SNAPSHOT');
    expect(
      resourcesForClass('OPERATIONAL_SNAPSHOT').every(
        ({ disposition }) => disposition === 'DELETE',
      ),
    ).toBe(true);
  });

  it('mantem o diario coerente com as demais tabelas de integracao', () => {
    const integration = resourcesForClass('INTEGRATION_HISTORY');
    const journal = integration.find(
      ({ model }) => model === 'ProviderCommandJournal',
    );
    expect(journal).toBeDefined();
    // Nenhum recurso de integracao pode ser purgavel: a classe inteira e
    // ARCHIVE_ONLY, e o diario nao pode ser a excecao que abre a porta.
    expect(
      integration.every(({ disposition }) => disposition === 'ARCHIVE_ONLY'),
    ).toBe(true);
  });
});
