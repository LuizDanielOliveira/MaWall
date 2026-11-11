import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  MONEY_COMMAND_SCOPES,
  MONEY_COMMAND_SCOPE_NAMES,
} from '../domain-events/money-command-scopes';
import {
  assertPersonalDataInventory,
  assertScopeHomogeneity,
  globalDataClasses,
  PERSONAL_DATA_MODELS,
  REBUILDABLE_PROJECTION_MODELS,
  RETENTION_RESOURCES,
  type PersonalDataModelDeclaration,
  type RetentionResourcePolicy,
  resourcesForClass,
  validateRetentionPolicy,
} from './retention-policy';
import {
  classesPurgaveis,
  classesPurgaveisGlobais,
  classesPurgaveisPorTenant,
} from './retention.monitor';

const SCHEMA = readFileSync(
  resolve(__dirname, '../../prisma/schema.prisma'),
  'utf8',
);

function blocoDoModelo(model: string): string {
  const inicio = SCHEMA.indexOf(`\nmodel ${model} {`);
  if (inicio < 0) throw new Error(`Modelo ausente no schema: ${model}`);
  const fim = SCHEMA.indexOf('\n}', inicio);
  return SCHEMA.slice(inicio, fim);
}

function temColuna(bloco: string, coluna: string): boolean {
  return new RegExp(`^\\s+${coluna}\\s`, 'm').test(bloco);
}

type SondaDeRecurso = Pick<
  RetentionResourcePolicy,
  'model' | 'timestampColumn' | 'branchScoped' | 'scope'
>;

/**
 * As colunas que o SQL do motor NOMEIA e o schema nao tem.
 *
 * `resourceStats`, `archiveResource` e `deleteResourceBatch` montam a clausa
 * de escopo a partir de `retentionResourceScopePredicate`. No escopo de
 * TENANT ela nomeia `t."tenantId"` (e `t."branchId"`, salvo
 * `branchScoped: false`). Coluna ausente nao e erro de dado: e erro de PARSE,
 * que derruba a varredura inteira daquele tenant antes de comparar uma data.
 */
function colunasFaltantes(resource: SondaDeRecurso): string[] {
  const bloco = blocoDoModelo(resource.model);
  const exigidas = [resource.timestampColumn];
  if ((resource.scope ?? 'TENANT') === 'TENANT') {
    exigidas.push('tenantId');
    if (resource.branchScoped !== false) exigidas.push('branchId');
  }
  return exigidas.filter((coluna) => !temColuna(bloco, coluna));
}

/**
 * A METADE NOVA DO GUARDA (30/08/2026): colunas de escopo que o recurso
 * GLOBAL nao pode ter.
 *
 * Um recurso global cuja tabela TENHA `tenantId` e um recurso classificado
 * errado: ele deveria ser varrido conta a conta e passaria a ser apagado uma
 * vez so, para todos os clientes de uma vez, numa transacao sem dono. E o
 * espelho exato do defeito antigo, e sem esta metade o guarda so protegeria um
 * dos dois lados.
 */
function colunasDeEscopoProibidas(resource: SondaDeRecurso): string[] {
  if ((resource.scope ?? 'TENANT') !== 'GLOBAL') return [];
  const bloco = blocoDoModelo(resource.model);
  return ['tenantId', 'branchId'].filter((coluna) => temColuna(bloco, coluna));
}

describe('retention policy', () => {
  it('declara os campos pessoais do recebimento e preserva a mesma guarda da evidencia financeira da entrega', () => {
    const declaration = PERSONAL_DATA_MODELS.find(
      (entry) => entry.model === 'BillReceiptDeclaration',
    );
    expect(declaration).toMatchObject({
      subject: 'EMPLOYEE',
      fields: [
        'declaredBy',
        'declaredByName',
        'reviewedBy',
        'reviewedByName',
        'note',
        'proofReference',
        'reviewNote',
      ],
      retentionKey: 'bill-receipt-declaration',
    });
    const receipt = RETENTION_RESOURCES.find(
      (entry) => entry.key === declaration?.retentionKey,
    );
    const courier = RETENTION_RESOURCES.find(
      (entry) => entry.key === 'delivery-door-declaration',
    );
    expect(receipt).toMatchObject({
      dataClass: courier?.dataClass,
      retentionDays: courier?.retentionDays,
      disposition: 'ARCHIVE_ONLY',
      containsPotentialPersonalData: true,
    });
    expect(classesPurgaveis()).not.toContain('AUDIT');
  });
  it('keeps password identities and credential recovery envelopes out of generic archives', () => {
    expect(
      RETENTION_RESOURCES.find((row) => row.key === 'store-customer-account')
        ?.extraPredicate,
    ).toBe('"passwordHash" IS NULL AND "recoveryEmail" IS NULL');
    expect(
      RETENTION_RESOURCES.find(
        (row) => row.key === 'store-customer-payment-profile',
      )?.extraPredicate,
    ).toBe('"providerRecoveryEmailRef" IS NULL');
    expect(
      RETENTION_RESOURCES.find((row) => row.key === 'store-customer-address')
        ?.extraPredicate,
    ).toContain('"passwordHash" IS NOT NULL');
  });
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
      'ShiftHandoff',
      'MediaUploadIntent',
      'AiPromptLog',
      'AiChatAttachment',
      'OperationalMetricSnapshot',
      // 29/08/2026 — resumo AGREGADO do uso da API do iFood: contadores por
      // janela, sem payload e sem dado de cliente. Entra em DELETE (e na
      // MESMA classe do vizinho acima) porque e a unica forma de o prazo de
      // 90 dias efetivamente RODAR — ver a armadilha de `classesPurgaveis`.
      'IfoodApiUsageDaily',
      'OutboxEvent',
      'IdempotencyKey',
      'KafkaInboxAttempt',
      // 30/08/2026 — journal de envio com cerca de idempotencia, irmao dos
      // dois acima. Guarda o endereco de e-mail do destinatario.
      'EmailDeliveryAttempt',
      // 29/08/2026 — dado pessoal de cliente final, que ate esta data nao
      // aparecia em NENHUMA linha desta politica.
      'PublicOrderTicket',
      'DeliveryOrder',
      // 28/09/2026 (Entregas V3 4.4, D10) — o texto livre da ocorrencia da
      // entrega: o fio sai antes da ocorrencia, as duas so depois de encerrada.
      'DeliveryIncidentEntry',
      'DeliveryIncident',
      // 28/09/2026 (Entregas V3 5.2) — o plano da corrida: o aplicado em 730
      // dias e a previa nao aplicada em 7, a mesma tabela em dois recursos.
      'DeliveryRunPlanRevision',
      'DeliveryRunPlanRevision',
      'DeliveryProofPhoto',
      'CourierRunToken',
      'CourierDeliveryTrace',
      // 30/08/2026 — as quatro tabelas de dado pessoal que ficaram com
      // `retentionKey: null` na onda anterior e agora tem prazo que RODA.
      'Reservation',
      'WaitlistEntry',
      'ChannelDriverRequest',
      'ChannelReview',
      // 30/08/2026 — o primeiro recurso de escopo GLOBAL do motor: dado de
      // quem tentou se cadastrar e nunca virou cliente.
      'SignupAttempt',
      // 29/09/2026 (Loja App v5) — a conta do cliente da loja publica: o
      // desafio de login (1 dia), o endereco salvo (180 dias de inatividade
      // da conta) e a sessao vencida (30 dias). A CONTA em si NAO esta aqui,
      // de proposito: e ARCHIVE_ONLY e anonimizada, nunca apagada.
      'StoreCustomerOtp',
      'StoreCustomerAddress',
      'StoreCustomerAuthToken',
      'StoreCustomerSession',
      'StoreCustomerDeviceSession',
    ]);
    expect(deletable).not.toContain('StoreCustomerAccount');
    expect(deletable).not.toContain('LoyaltyLedgerEntry');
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
        model: 'AiRestaurantMemory',
        retentionDays: null,
        disposition: 'ARCHIVE_ONLY',
      }),
      expect.objectContaining({
        model: 'AiChatMessage',
        retentionDays: 180,
        disposition: 'ARCHIVE_ONLY',
      }),
    ]);
  });

  it('purges sanitized attachments in an independent class without purging conversations', () => {
    expect(resourcesForClass('AI_ATTACHMENT')).toEqual([
      expect.objectContaining({
        model: 'AiChatAttachment',
        retentionDays: 180,
        disposition: 'DELETE',
      }),
    ]);
    expect(classesPurgaveisPorTenant()).toContain('AI_ATTACHMENT');
    expect(classesPurgaveisPorTenant()).not.toContain('AI_RAW');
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

  /*
   * A NOTA FISCAL (NFC-e, passo F2, 16/10/2026): cinco anos, so arquivo, no
   * molde do razao comercial. A prova e escrita pela falha: um recurso fiscal
   * que virasse DELETE, encurtasse o prazo ou mudasse de classe, e uma tabela
   * fiscal NOVA que entrasse no schema sem prazo, reprovam aqui.
   */
  it('guarda a nota fiscal por 1.825 dias, so arquivo, como o razao comercial', () => {
    const fiscais = RETENTION_RESOURCES.filter(({ model }) =>
      /^FiscalDocument(?!Mirror)/.test(model),
    );
    expect(
      fiscais.map(({ key, model, dataClass, retentionDays, disposition }) => ({
        key,
        model,
        dataClass,
        retentionDays,
        disposition,
      })),
    ).toEqual([
      {
        key: 'fiscal-document',
        model: 'FiscalDocument',
        dataClass: 'COMMERCIAL_LEDGER',
        retentionDays: 1_825,
        disposition: 'ARCHIVE_ONLY',
      },
      {
        key: 'fiscal-document-attempt',
        model: 'FiscalDocumentAttempt',
        dataClass: 'COMMERCIAL_LEDGER',
        retentionDays: 1_825,
        disposition: 'ARCHIVE_ONLY',
      },
      {
        key: 'fiscal-document-event',
        model: 'FiscalDocumentEvent',
        dataClass: 'COMMERCIAL_LEDGER',
        retentionDays: 1_825,
        disposition: 'ARCHIVE_ONLY',
      },
    ]);

    // O molde: a classe inteira e cinco anos e arquivo, e o relogio nunca a
    // purga (`classesPurgaveis` so libera classe toda DELETE).
    expect(
      resourcesForClass('COMMERCIAL_LEDGER')
        .filter(({ retentionDays }) => retentionDays === 1_825)
        .every(({ disposition }) => disposition === 'ARCHIVE_ONLY'),
    ).toBe(true);
    expect(classesPurgaveis()).not.toContain('COMMERCIAL_LEDGER');

    // Toda tabela fiscal do schema tem prazo: a lista acima e o schema
    // concordam nos dois sentidos (o espelho da Nuvem Fiscal e outro assunto).
    const noSchema = [...SCHEMA.matchAll(/\nmodel (FiscalDocument\w*) \{/g)]
      .map(([, modelo]) => modelo)
      .filter((modelo) => modelo !== 'FiscalDocumentMirror')
      .sort();
    expect(noSchema).toEqual(fiscais.map(({ model }) => model).sort());

    // O unico dado pessoal e o CPF/CNPJ do destinatario, na nota; a
    // tentativa e o diario nao o copiam. (A declaracao da coluna no
    // inventario e cobrada pela varredura do schema, abaixo.)
    expect(
      fiscais.map(({ model, containsPotentialPersonalData }) => [
        model,
        containsPotentialPersonalData,
      ]),
    ).toEqual([
      ['FiscalDocument', true],
      ['FiscalDocumentAttempt', false],
      ['FiscalDocumentEvent', false],
    ]);
  });

  it('preserves private fiscal configuration, calculation and exact dispatch bytes with the fiscal ledger', () => {
    for (const model of [
      'FiscalConfigurationRevision',
      'FiscalConfigurationActivation',
      'FiscalCalculationRevision',
      'FiscalEmissionDispatch',
    ]) {
      expect(
        RETENTION_RESOURCES.find((row) => row.model === model),
      ).toMatchObject({
        dataClass: 'COMMERCIAL_LEDGER',
        retentionDays: 1_825,
        disposition: 'ARCHIVE_ONLY',
        containsPotentialPersonalData: true,
      });
      expect(
        PERSONAL_DATA_MODELS.find((row) => row.model === model)?.fields.length,
      ).toBeGreaterThan(0);
    }
  });

  it('catalogs private AI conversations without enabling isolated purge', () => {
    const chat = RETENTION_RESOURCES.filter(
      (resource) =>
        resource.model.startsWith('AiChat') &&
        resource.model !== 'AiChatAttachment',
    );
    expect(chat.map(({ model }) => model)).toEqual([
      'AiChatConversation',
      'AiChatAction',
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

  it('mantem armado o prazo curto da posicao do entregador e da foto da porta', () => {
    // Em 29/08/2026 `CourierRunToken` e `DeliveryProofPhoto` nao tinham
    // accessor Prisma nenhum: eram tabelas desenhadas e nunca ligadas, e a
    // decisao foi declarar o prazo em vez de derrubar a tabela. O dia previsto
    // chegou para a primeira em 18/09/2026 — o portal do entregador
    // (`CourierLinkService`) passou a escrever posicao e link — e o prazo ja
    // estava la. A foto da porta continua sem escritor. Este caso e a
    // catraca que impede os dois prazos de afrouxarem quando a funcionalidade
    // liga.
    for (const key of ['courier-run-token', 'delivery-proof-photo']) {
      const resource = RETENTION_RESOURCES.find((item) => item.key === key);
      expect(resource?.disposition).toBe('DELETE');
      expect(resource?.containsPotentialPersonalData).toBe(true);
      expect(resource?.retentionDays).toBeLessThanOrEqual(90);
    }
  });

  /*
   * ===================================================================
   * O PRAZO DO LINK CORTA POR ATIVIDADE, NAO POR NASCIMENTO (18/09/2026)
   * ===================================================================
   *
   * A justificativa de 29/08 dizia que "a linha viva e recriada pelo uso" e
   * concluia que `createdAt` media a atividade. Ela NAO e recriada:
   * `CourierLinkService.issue` faz `updateMany` NA MESMA LINHA — e por isso
   * que o reenvio nao troca o link que ja esta na conversa do motoboy — e
   * `createdAt` fica onde estava.
   *
   * O dia que isso quebrava: link emitido no dia 0, reenviado no dia 20 (vale
   * ate o dia 50). No dia 30 a purga apaga a linha por `createdAt` e o link
   * que o entregador tem no WhatsApp passa a dar 404 no meio da rota — com o
   * prazo do proprio link ainda correndo.
   *
   * `updatedAt` e o `@updatedAt` do Prisma: o envio, a batida de posicao e
   * cada abertura do portal o empurram. Ele MEDE A ATIVIDADE, pelo mesmo
   * argumento que deu `startsAt` a `Reservation` — e, como `issue` renova
   * `expiresAt` e `updatedAt` no mesmo gesto, a linha nunca fica elegivel
   * antes de o link vencer.
   */
  it('corta o link do entregador por atividade, e nunca antes de ele vencer', () => {
    const link = RETENTION_RESOURCES.find(
      ({ key }) => key === 'courier-run-token',
    );
    expect(link?.timestampColumn).toBe('updatedAt');
    expect(link?.retentionDays).toBe(30);

    // A justificativa nao pode voltar a descrever codigo que nao existe.
    expect(link?.rationale).not.toMatch(/recriada pelo uso/i);
    expect(link?.rationale).toMatch(/updatedAt/);

    // E o inventario em codigo conta a mesma historia.
    const inventario = PERSONAL_DATA_MODELS.find(
      ({ model }) => model === 'CourierRunToken',
    );
    expect(inventario?.note).toMatch(/updatedAt/);
    expect(inventario?.note).not.toMatch(/createdAt/);
  });

  it('mantem o documento do inventario descrevendo o corte real do link', () => {
    const doc = readFileSync(
      resolve(__dirname, '../../../../docs/lgpd-inventario-dados-pessoais.md'),
      'utf8',
    );
    // A tabela de prazos dizia "o prazo por `createdAt` apaga o link parado".
    // Enquanto o corte for por atividade, o documento precisa dizer isso.
    expect(doc).toMatch(
      /CourierRunToken`?\s*\|\s*30 dias\s*\|[^|\r\n]*updatedAt/,
    );
    expect(doc).not.toMatch(/prazo por `createdAt` apaga o link parado/);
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

  /*
   * ===================================================================
   * A VARREDURA DO SCHEMA (02/09/2026, achado LGPD-04)
   * ===================================================================
   *
   * O BURACO QUE ESTE CASO FECHA. Todos os guardas acima conferem o que JA foi
   * declarado: o prazo existe, a coluna de corte existe, o documento cita o
   * modelo. Nenhum deles olha para o SCHEMA atras de coluna pessoal que ninguem
   * declarou — e foi exatamente assim que `Order.fulfillmentNote` atravessou
   * quatro meses. Ela recebe o endereco no aceite do link publico e a
   * rua/complemento/referencia no canal de marketplace, e nao existia no
   * inventario, nem no plano de anonimizacao, nem na eliminacao do titular, nem
   * no documento de acesso. A suite inteira ficava verde.
   *
   * O SENTIDO E O INVERSO DOS OUTROS: aqui o schema acusa o codigo. Toda coluna
   * de TEXTO ou COORDENADA, num modelo JA classificado como portador de dado
   * pessoal, cujo nome carrega um radical de dado pessoal, precisa estar
   * declarada — ou ter excecao ESCRITA aqui, com o motivo.
   *
   * POR QUE SO NOS MODELOS JA CLASSIFICADOS. Varrer o schema inteiro por
   * radical produziria dezenas de falsos (`Product.name`, `Category.name`,
   * `Branch.name`) e um teste que grita sempre e um teste que ninguem le. O
   * recorte e a fronteira que interessa: a tabela ja e sabidamente de gente, e
   * o defeito e a coluna esquecida DENTRO dela.
   */
  it('nao deixa coluna pessoal NAO DECLARADA dentro de modelo ja classificado', () => {
    /** Radicais de dado pessoal em nome de coluna. */
    const RADICAIS =
      /(address|phone|email|document|cpf|cnpj|name|note|latitude|longitude|birth)/i;
    /** Tipos que podem CARREGAR o dado. Um `Int` de contagem nunca carrega. */
    const TIPOS = new Set(['String', 'Json', 'Float', 'Decimal', 'Bytes']);

    /**
     * AS EXCECOES, com o motivo escrito. Uma linha aqui e uma DECISAO, e nao um
     * silenciamento: quem acrescentar uma sem motivo esta escrevendo a proxima
     * `fulfillmentNote`.
     */
    const EXCECOES: Record<string, string> = {
      'FiscalCalculationRevision.documentId':
        'UUID da nota fiscal referenciada, nao numero de documento pessoal; CPF/CNPJ estao em content, declarado',
      'FiscalEmissionDispatch.documentId':
        'UUID da nota fiscal referenciada, nao numero de documento pessoal; destinatario esta em requestBody, declarado',
      // Ja e limpa pela eliminacao individual do entregador —
      // `COURIER_EXTRA_CLEARED_FIELDS` em courier-data-subject.service.ts:85 a
      // zera de proposito FORA da comparacao com o plano, para que a rota
      // individual limpe mais do que a anonimizacao de conta.
      'Courier.notes':
        'zerada por COURIER_EXTRA_CLEARED_FIELDS na eliminacao do proprio entregador',
      // `Supplier` e pessoa JURIDICA: a nota e sobre a relacao comercial
      // ("entrega as tercas", "pedir nota com IE"), nao sobre um titular.
      'Supplier.notes': 'fornecedor e pessoa juridica, nao titular de dado',
      // O motivo OPERACIONAL da supressao ("bounce permanente em 12/07"). O
      // dado pessoal desta tabela e o e-mail, que ja esta declarado.
      'EmailSuppression.notes':
        'motivo operacional da supressao; o dado pessoal da tabela e o e-mail, ja declarado',
      // Ajustes do pedido (11/11/2026): o NOME DO ACRESCIMO ("Embalagem",
      // "Taxa extra"), escolhido numa lista curta da tela; nao nomeia gente.
      'Order.surchargeName':
        'rotulo do acrescimo do pedido (Embalagem, Taxa extra), nao dado de pessoa',
    };

    const naoDeclaradas: string[] = [];
    for (const declaracao of PERSONAL_DATA_MODELS) {
      const bloco = blocoDoModelo(declaracao.model);
      const declaradas = new Set<string>(declaracao.fields);
      for (const linha of bloco.split('\n')) {
        const campo = /^\s+(\w+)\s+(\w+)/.exec(linha);
        if (!campo) continue;
        const [, coluna, tipo] = campo;
        if (!TIPOS.has(tipo.replace('?', ''))) continue;
        if (!RADICAIS.test(coluna)) continue;
        if (declaradas.has(coluna)) continue;
        const chave = `${declaracao.model}.${coluna}`;
        if (EXCECOES[chave]) continue;
        naoDeclaradas.push(chave);
      }
    }

    expect(naoDeclaradas).toEqual([]);
  });

  /*
   * ===================================================================
   * A OUTRA METADE DA VARREDURA (03/09/2026) — A TABELA QUE NINGUEM CLASSIFICOU
   * ===================================================================
   *
   * O QUE A METADE ACIMA NAO ALCANCA. Ela varre DENTRO dos modelos que ja estao
   * em `PERSONAL_DATA_MODELS`, e por isso e cega para o caso mais comum de
   * amanha: uma tabela NOVA. Quem acrescentar `model ClienteVip { phone String
   * }` sem escrever uma linha de declaracao nao aparece na varredura de cima —
   * o laco dela comeca em `PERSONAL_DATA_MODELS`, e o modelo novo nao esta la.
   * O resultado seria exatamente a historia de `Order.fulfillmentNote` outra
   * vez, so que num nivel acima: dado pessoal no banco, prazo nenhum declarado,
   * suite inteira verde.
   *
   * O QUE ESTE CASO EXIGE. Toda coluna de texto ou coordenada, em QUALQUER
   * modelo do schema, cujo nome carregue um radical de dado pessoal, obriga o
   * modelo a estar declarado em `PERSONAL_DATA_MODELS` — e declarar ali nao e
   * de graca: `assertPersonalDataInventory` exige `retentionKey` valido,
   * `coveredByResourceKey` que aponte para uma purga que REALMENTE apaga, ou
   * uma `note` escrita dizendo por que nao ha relogio. Ou seja: a coluna nova
   * so entra acompanhada da resposta "por quanto tempo ela fica".
   *
   * POR QUE O RADICAL AQUI E MAIS ESTREITO QUE O DE CIMA, e a diferenca e
   * medida e nao gosto. Rodar o radical largo (com `name` e `note`) contra os
   * 139 modelos nao classificados devolve dezenas de `Product.name`,
   * `Category.name`, `Printer.name` — um teste que grita sempre e um teste que
   * alguem desliga. O radical estreito devolvia QUATRO linhas, as quatro do
   * `Branch`, e as quatro sao a mesma decisao escrita abaixo. Em 16/10/2026 o
   * emitente da nota fiscal (`BranchFiscalProfile`) somou seis, pela MESMA
   * decisao: dado do restaurante, nao de um titular. Dez excecoes de um motivo
   * so continuam sendo um teste que se le.
   *
   * A SEGUNDA REDE, para o que o radical estreito perderia: uma coluna cujo
   * nome COMECA com o ator ("customerName", "recipientNotes") tambem obriga a
   * declaracao, porque ali o ambiguo `name` deixa de ser ambiguo — ninguem
   * chama a coluna de nome de um produto de `customerName`. Hoje ela devolve
   * zero, e e assim que uma rede preventiva deve nascer.
   */
  it('nao deixa MODELO NAO CLASSIFICADO carregar coluna de dado pessoal', () => {
    /**
     * Radicais que so nomeiam dado de GENTE, em qualquer tabela. `name` e
     * `note` ficam de fora de proposito — ver o comentario acima.
     */
    const RADICAIS_DIRETOS =
      /(phone|email|cpf|cnpj|birth|postal|latitude|longitude|address|document|taxid)/i;
    /** O ator no comeco do nome desfaz a ambiguidade de `name`/`note`. */
    const ATOR_NO_COMECO =
      /^(customer|client|guest|courier|driver|supplier|employee|staff|subject|recipient|payer|holder|buyer|contact)[A-Z]/;
    const NOME_OU_NOTA = /(Name|Note|Notes)$/;
    /** Tipos que podem CARREGAR o dado. Um `Int` de contagem nunca carrega. */
    const TIPOS = new Set(['String', 'Json', 'Float', 'Decimal', 'Bytes']);

    /**
     * AS EXCECOES, com o motivo escrito — mesma disciplina da varredura acima.
     *
     * As quatro primeiras sao a MESMA decisao: `Branch` e o CONTROLADOR, e nao um
     * titular. O endereco, as coordenadas e o telefone dali sao os do
     * restaurante, publicados de proposito no perfil publico da loja (o aviso
     * de privacidade do checkout identifica o controlador justamente com eles).
     * Dado de pessoa juridica que a propria empresa publica nao tem prazo de
     * eliminacao a declarar.
     */
    const EXCECOES: Record<string, string> = {
      'Branch.addressLabel': 'endereco do restaurante (controlador), publicado',
      'Branch.latitude': 'coordenada do restaurante (controlador), publicada',
      'Branch.longitude': 'coordenada do restaurante (controlador), publicada',
      'Branch.publicStoreContactPhone':
        'telefone do restaurante (controlador), publicado no perfil da loja',
      'ProductionPrintDispatch.documentType':
        'tipo operacional fechado por CHECK (KITCHEN_TICKET, BAR_TICKET, ORDER_RECEIPT); nao e documento de identidade nem armazena o conteudo impresso',
      // 16/10/2026 (nota fiscal, F1) — a MESMA decisao, um passo adiante: o
      // emitente da NFC-e e o restaurante. CNPJ e endereco sao impressos em
      // TODA nota, por obrigacao legal, e a SEFAZ os publica na consulta da
      // chave; nao ha prazo de eliminacao que a lei deixe cumprir enquanto a
      // filial emite. Nem o MEI muda a resposta: o endereco que ele cadastra
      // no CNPJ e o do estabelecimento, o mesmo que vai na nota.
      'BranchFiscalProfile.cnpj':
        'CNPJ do emitente (o restaurante, controlador), impresso em toda nota',
      'BranchFiscalProfile.addressStreet':
        'endereco do emitente (o restaurante, controlador), impresso em toda nota',
      'BranchFiscalProfile.addressNumber':
        'endereco do emitente (o restaurante, controlador), impresso em toda nota',
      'BranchFiscalProfile.addressComplement':
        'endereco do emitente (o restaurante, controlador), impresso em toda nota',
      'BranchFiscalProfile.addressDistrict':
        'endereco do emitente (o restaurante, controlador), impresso em toda nota',
      'BranchFiscalProfile.addressPostalCode':
        'CEP do emitente (o restaurante, controlador), impresso em toda nota',
      // 16/10/2026 (nota fiscal, F2) — falso positivo do radical `document`:
      // e o id interno (uuid) da nota fiscal a que a tentativa e o evento
      // pertencem, e nao o documento de uma pessoa. O CPF/CNPJ do consumidor
      // mora em `FiscalDocument.recipientTaxId`, e essa coluna esta cobrada
      // por esta mesma varredura (ela NAO tem excecao aqui).
      'FiscalDocumentAttempt.documentId':
        'id interno da nota fiscal (uuid), nao documento de pessoa',
      'FiscalDocumentEvent.documentId':
        'id interno da nota fiscal (uuid), nao documento de pessoa',
      // 31/10/2026 (PagBank Connect) — a identidade do TITULAR DA CONTA DE
      // RECEBIMENTO do proprio estabelecimento (controlador), que o PagBank
      // exige em todo pedido. Nao e dado de cliente final; vive enquanto a
      // filial mantem a conta, como o CNPJ do emitente na nota.
      'PaymentProviderAccount.accountEmail':
        'e-mail da conta PagBank do estabelecimento (controlador), nao do cliente',
      'PaymentProviderAccount.accountTaxId':
        'CPF/CNPJ do titular da conta PagBank do estabelecimento (controlador)',
    };

    const declarados = new Set(
      PERSONAL_DATA_MODELS.map((declaracao) => declaracao.model),
    );
    const semPolitica: string[] = [];
    for (const [, modelo, corpo] of SCHEMA.matchAll(
      /\nmodel (\w+) \{([\s\S]*?)\n\}/g,
    )) {
      if (declarados.has(modelo)) continue;
      for (const linha of corpo.split('\n')) {
        const campo = /^\s+(\w+)\s+(\w+)/.exec(linha);
        if (!campo) continue;
        const [, coluna, tipo] = campo;
        if (!TIPOS.has(tipo)) continue;
        const pessoal =
          RADICAIS_DIRETOS.test(coluna) ||
          (ATOR_NO_COMECO.test(coluna) && NOME_OU_NOTA.test(coluna));
        if (!pessoal) continue;
        const chave = `${modelo}.${coluna}`;
        if (EXCECOES[chave]) continue;
        semPolitica.push(chave);
      }
    }

    // Vazio, e nao "menor que N": um teto numerico aqui seria um orcamento de
    // dado pessoal sem prazo, e isso e exatamente o que nao se orca.
    expect(semPolitica).toEqual([]);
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

  /*
   * ===================================================================
   * OS QUATORZE EM BRANCO (30/08/2026)
   * ===================================================================
   *
   * A onda de 29/08 fechou quatro modelos e deixou QUATORZE com
   * `retentionKey: null`. As provas abaixo sao escritas pela falha de hoje: a
   * versao anterior deste arquivo passava inteira com os quatorze em branco,
   * porque a unica cobranca era "a nota tem mais de 40 caracteres" — e
   * "LACUNA CONHECIDA: ninguem decidiu" tem 40 caracteres.
   */
  it('nao deixa NENHUM modelo pessoal parado em lacuna sem decisao', () => {
    const semDecisao = PERSONAL_DATA_MODELS.filter(
      (declaracao) =>
        declaracao.retentionKey === null &&
        declaracao.coveredByResourceKey === undefined &&
        // As tres formas de decidir NAO ter relogio. Escolher uma e o ato que
        // separa "decidi, e eis por que" de "ainda nao olhei".
        !/^(SEM PRAZO|PERMANENTE POR DESENHO|PRAZO CURTO DEVIDO)/.test(
          declaracao.note,
        ),
    ).map((declaracao) => declaracao.model);

    expect(semDecisao).toEqual([]);
    // A formula antiga some junto: enquanto ela existir em qualquer linha, ha
    // uma decisao pendente disfarcada de documentacao.
    expect(
      PERSONAL_DATA_MODELS.filter((declaracao) =>
        declaracao.note.includes('LACUNA CONHECIDA'),
      ),
    ).toEqual([]);
  });

  it('fecha os cinco que ganharam prazo, com a coluna de corte de cada um', () => {
    const porModelo = new Map(
      RETENTION_RESOURCES.map((recurso) => [recurso.model, recurso]),
    );
    const esperado = [
      // `startsAt` e a diferenca que autorizou o relogio: mede ATIVIDADE (a
      // noite reservada), e nao o nascimento do registro. Cortar por
      // `createdAt` aqui poderia apagar reserva ANTES de ela acontecer.
      ['Reservation', 'startsAt', 730],
      ['WaitlistEntry', 'createdAt', 90],
      // A mesma idade da entrega: a linha COM vinculo ja morria por cascata
      // nesse prazo, e duas idades para o mesmo endereco nao teriam
      // explicacao.
      ['ChannelDriverRequest', 'createdAt', 730],
      // `publishedAt` e nulo quando o parceiro nao informa, e `NULL < corte`
      // nunca e verdadeiro: cortar por ele seria um prazo que nao anda
      // justamente para as avaliacoes mal formadas.
      ['ChannelReview', 'createdAt', 365],
      ['EmailDeliveryAttempt', 'createdAt', 365],
    ] as const;

    for (const [model, coluna, dias] of esperado) {
      const recurso = porModelo.get(model);
      expect(recurso).toBeDefined();
      expect(recurso?.timestampColumn).toBe(coluna);
      expect(recurso?.retentionDays).toBe(dias);
      expect(recurso?.disposition).toBe('DELETE');
      expect(recurso?.containsPotentialPersonalData).toBe(true);
      expect(recurso?.rationale.length).toBeGreaterThan(80);
    }
  });

  it('mantem PERSONAL_INTAKE purgavel depois de quadruplicar de tamanho', () => {
    // A armadilha de `classesPurgaveis()`: um unico ARCHIVE_ONLY entre os
    // novos recursos desligaria a purga da classe INTEIRA — o ticket publico e
    // a entrega, que ja rodavam, parariam sem que nada nesta politica dissesse
    // que pararam.
    expect(classesPurgaveis()).toContain('PERSONAL_INTAKE');
    expect(classesPurgaveis()).toContain('TECHNICAL_TRANSIENT');
    // 13 desde 28/09/2026: o fio e a ocorrencia da entrega (Entregas V3 4.4),
    // os dois DELETE, e o plano da corrida e a previa (Entregas V3 5.2).
    // 15 desde 29/09/2026 (Loja App v5): o desafio de login (1 dia) e o
    // endereco salvo da conta (180 dias de inatividade da conta), os dois
    // DELETE — a classe continua purgavel, e a conta em si ficou em
    // PERSONAL_REGISTRY como ARCHIVE_ONLY, pelo mesmo motivo do Customer.
    expect(resourcesForClass('PERSONAL_INTAKE')).toHaveLength(16);
    expect(
      resourcesForClass('PERSONAL_INTAKE').every(
        ({ disposition }) => disposition === 'DELETE',
      ),
    ).toBe(true);
    // E o cadastro continua fora, pelo mesmo motivo de 29/08.
    expect(classesPurgaveis()).not.toContain('PERSONAL_REGISTRY');
  });

  it('nunca apaga a filha antes da mae: as duas guardas de dinheiro da entrega', () => {
    const pedido = RETENTION_RESOURCES.find(
      ({ key }) => key === 'channel-driver-request',
    );
    // A guarda olha a coluna do VINCULO (`t."deliveryOrderId"`), e nao
    // `t."id"`: sem isso, o pedido de entregador de uma entrega estornada
    // (que a purga da entrega preserva) morreria por relogio, e o estorno
    // ficaria sem o `feeCents` que o explica.
    expect(pedido?.extraPredicate).toContain('"RefundIntent"');
    expect(pedido?.extraPredicate).toContain(
      '"deliveryOrderId" = t."deliveryOrderId"',
    );
    expect(pedido?.retentionDays).toBe(
      RETENTION_RESOURCES.find(({ key }) => key === 'delivery-order')
        ?.retentionDays,
    );
  });

  it('so deixa expirar envio de e-mail com desfecho terminal', () => {
    // A linha E a trava de duplicata (`claimAttempt` devolve DEDUPLICATED ao
    // encontrar a chave em SENT). Apagar uma linha PENDING no meio da corrida
    // faria o `finalize` gravar zero e a proxima tentativa criar chave nova —
    // duplicando exatamente o e-mail que a cerca existe para impedir.
    const envio = RETENTION_RESOURCES.find(
      ({ key }) => key === 'email-delivery-attempt',
    );
    expect(envio?.extraPredicate).toBe(`"status" <> 'PENDING'`);
    // Sem `branchScoped: false` o predicado de escopo nomearia uma coluna que
    // esta tabela nao tem, e a varredura falharia no parse todo dia.
    expect(envio?.branchScoped).toBe(false);
  });

  /*
   * ===================================================================
   * O SQL DO MOTOR CONTRA O SCHEMA DE VERDADE (30/08/2026)
   * ===================================================================
   *
   * Toda consulta do motor escreve `t."tenantId" = $1` literalmente, e o
   * predicado de escopo padrao nomeia `t."branchId"`. Uma coluna que nao
   * existe nao devolve zero linha: ela derruba a consulta no PARSE, dentro de
   * uma transacao Serializable, para todo tenant, todo dia — e a mensagem fala
   * de coluna, e nao de politica, entao ninguem a relaciona com a retencao.
   *
   * Ate hoje NADA conferia isso. `validateRetentionPolicy` so olhava o FORMATO
   * do identificador (`SAFE_IDENTIFIER`), que aprova qualquer palavra bem
   * formada, existente ou nao.
   */
  it('todo recurso da politica nomeia colunas que o schema realmente tem', () => {
    const quebrados = RETENTION_RESOURCES.map((recurso) => ({
      key: recurso.key,
      faltando: colunasFaltantes(recurso),
      proibidas: colunasDeEscopoProibidas(recurso),
    })).filter(
      ({ faltando, proibidas }) => faltando.length > 0 || proibidas.length > 0,
    );

    expect(quebrados).toEqual([]);
  });

  /*
   * ===================================================================
   * O GUARDA DAS DUAS METADES (evoluido em 30/08/2026)
   * ===================================================================
   *
   * Ate hoje ele dizia uma coisa so: "SignupAttempt nao pode virar recurso".
   * Depois que o motor ganhou escopo GLOBAL, ela PODE — mas so como recurso
   * global. Apagar o guarda teria trocado uma protecao por um buraco, entao
   * ele passou a afirmar as duas metades:
   *
   *   1. recurso de TENANT precisa ter `tenantId` (e `branchId`, salvo
   *      `branchScoped: false`) — senao a consulta cai no PARSE, todo dia,
   *      para todo cliente;
   *   2. recurso GLOBAL nao pode ter `tenantId` — senao ele e uma tabela de
   *      cliente sendo apagada de uma vez para todos, numa transacao sem dono.
   */
  it('O DETECTOR ACUSA os dois lados: tenant sem tenantId, e global COM tenantId', () => {
    // METADE 1 — a de ontem. Declarar SignupAttempt como recurso de TENANT
    // continua sendo o defeito que derruba a varredura de todos os clientes.
    expect(
      colunasFaltantes({
        model: 'SignupAttempt',
        timestampColumn: 'createdAt',
        branchScoped: false,
      }),
    ).toEqual(['tenantId']);
    expect(
      colunasFaltantes({
        model: 'EmailSuppression',
        timestampColumn: 'createdAt',
        branchScoped: false,
      }),
    ).toEqual(['tenantId']);

    // METADE 2 — a nova. Declarar uma tabela DE CLIENTE como global e o
    // defeito espelhado, e ele e pior: apagaria dado de todos os tenants numa
    // varredura que nao pertence a nenhum.
    expect(
      colunasDeEscopoProibidas({
        model: 'Reservation',
        timestampColumn: 'startsAt',
        scope: 'GLOBAL',
      }),
    ).toEqual(['tenantId', 'branchId']);
    expect(
      colunasDeEscopoProibidas({
        model: 'EmailDeliveryAttempt',
        timestampColumn: 'createdAt',
        scope: 'GLOBAL',
      }),
    ).toEqual(['tenantId']);

    // CONTROLES NEGATIVOS: o detector nao acusa quem esta certo — senao as
    // listas vazias do teste acima seriam vazias por ele estar quebrado.
    expect(
      colunasFaltantes({
        model: 'SignupAttempt',
        timestampColumn: 'createdAt',
        scope: 'GLOBAL',
      }),
    ).toEqual([]);
    expect(
      colunasDeEscopoProibidas({
        model: 'SignupAttempt',
        timestampColumn: 'createdAt',
        scope: 'GLOBAL',
      }),
    ).toEqual([]);
    expect(
      colunasFaltantes({ model: 'Reservation', timestampColumn: 'startsAt' }),
    ).toEqual([]);
  });

  it('SignupAttempt e recurso GLOBAL, sozinha na classe, e EmailSuppression continua sem prazo', () => {
    const signup = RETENTION_RESOURCES.find(
      ({ key }) => key === 'signup-attempt',
    );
    expect(signup?.model).toBe('SignupAttempt');
    expect(signup?.scope).toBe('GLOBAL');
    expect(signup?.retentionDays).toBe(90);
    expect(signup?.disposition).toBe('DELETE');
    // `branchScoped` num recurso global e contradicao: nao ha filial a escopar.
    expect(signup?.branchScoped).toBeUndefined();

    // A classe e so dela — e precisa ser: `purge()` roda uma vez por conta, e
    // uma classe mista apagaria o dado global na primeira conta da ordem
    // alfabetica, creditando as linhas no relatorio de um cliente qualquer.
    expect(resourcesForClass('PERSONAL_PROSPECT')).toHaveLength(1);
    expect(globalDataClasses()).toEqual(['PERSONAL_PROSPECT']);
    expect(classesPurgaveisGlobais()).toEqual(['PERSONAL_PROSPECT']);
    expect(classesPurgaveisPorTenant()).not.toContain('PERSONAL_PROSPECT');

    // EmailSuppression e irma dela (tambem `global`, tambem sem tenantId) e
    // NAO ganhou prazo: a parede que caiu era de mecanismo, e a ausencia aqui
    // sempre foi decisao. Dar prazo a esta tabela e voltar a enviar e-mail
    // para quem se opos.
    const modelos = new Set(RETENTION_RESOURCES.map(({ model }) => model));
    expect(modelos.has('EmailSuppression')).toBe(false);
    const supressao = PERSONAL_DATA_MODELS.find(
      ({ model }) => model === 'EmailSuppression',
    );
    expect(supressao?.retentionKey).toBeNull();
    expect(supressao?.note).toContain('PERMANENTE POR DESENHO');
  });

  it('so a tentativa que NUNCA virou conta e elegivel, e a guarda ancora no ProvisionAttempt', () => {
    /*
     * Uma tentativa apagada por engano leva embora a ORIGEM de um cliente
     * real. `status` e `provisionedAt` sao gravados DEPOIS do
     * provisionamento, num update separado — o proprio servico de cadastro
     * diz, em comentario, que "o que garante UM tenant e o ProvisionAttempt,
     * nao esta linha". Uma guarda apoiada so neles apagaria a origem de uma
     * conta cujo update de desfecho falhou ou perdeu corrida.
     */
    const signup = RETENTION_RESOURCES.find(
      ({ key }) => key === 'signup-attempt',
    );
    expect(signup?.extraPredicate).toContain('"ProvisionAttempt"');
    expect(signup?.extraPredicate).toContain(
      'pa."onboardingRunId" = t."onboardingRunId"',
    );
    // E os outros dois sinais entram como CONJUNCAO: basta um dizer "virou
    // conta" para a linha ficar.
    expect(signup?.extraPredicate).toContain(`t."status" <> 'PROVISIONED'`);
    expect(signup?.extraPredicate).toContain(`t."provisionedAt" IS NULL`);

    // O vinculo existe nas duas pontas e e unico dos dois lados — sem isso o
    // NOT EXISTS casaria a tentativa errada.
    expect(blocoDoModelo('SignupAttempt')).toMatch(
      /^\s+onboardingRunId\s+String\s+@unique/m,
    );
    expect(blocoDoModelo('ProvisionAttempt')).toMatch(
      /^\s+onboardingRunId\s+String\s+@unique/m,
    );
  });

  it('A PROVA DE QUE A PROVA PROVA: a politica recusa uma classe com dois escopos', () => {
    const global = RETENTION_RESOURCES.find(
      ({ key }) => key === 'signup-attempt',
    )!;
    const doTenant = RETENTION_RESOURCES.find(
      ({ key }) => key === 'public-order-ticket',
    )!;

    // Mistura na MESMA classe: o relogio varreria a classe uma vez por conta e
    // o recurso global morreria na primeira delas.
    expect(() =>
      assertScopeHomogeneity([
        doTenant,
        { ...global, dataClass: doTenant.dataClass },
      ]),
    ).toThrow(/mixes TENANT and GLOBAL scopes/);

    // `branchScoped` num recurso global e contradicao declarada.
    expect(() =>
      assertScopeHomogeneity([{ ...global, branchScoped: false }]),
    ).toThrow(/cannot declare branchScoped/);

    // Controle negativo: a politica de verdade passa.
    expect(() => assertScopeHomogeneity(RETENTION_RESOURCES)).not.toThrow();
  });

  /*
   * ===================================================================
   * COBERTURA POR CASCATA: "sem prazo proprio" nao e "sem prazo"
   * ===================================================================
   */
  it('declara a cobertura do resgate de cupom em vez de descreve-la', () => {
    const resgate = PERSONAL_DATA_MODELS.find(
      ({ model }) => model === 'CouponRedemption',
    );
    expect(resgate?.retentionKey).toBeNull();
    expect(resgate?.coveredByResourceKey).toBe('public-order-ticket');

    // A cascata que sustenta a declaracao existe no schema de verdade: sem o
    // `Cascade` (ou com `ticketId` opcional) a linha sobreviveria ao ticket e
    // a cobertura seria uma frase bonita.
    const bloco = blocoDoModelo('CouponRedemption');
    expect(bloco).toMatch(/^\s+ticketId\s+String\s*$/m);
    expect(bloco).toContain('CouponRedemption_ticket_scope_fkey');
    expect(bloco).toContain('onDelete: Cascade');
  });

  it('A PROVA DE QUE A PROVA PROVA: a cobertura por cascata reprova quando mente', () => {
    const base: PersonalDataModelDeclaration = {
      model: 'CouponRedemption',
      subject: 'CUSTOMER',
      fields: ['customerPhone'],
      retentionKey: null,
      note: 'SEM PRAZO PROPRIO — nota longa o bastante para passar do minimo.',
    };

    // 1. Chave de cobertura que nao existe.
    expect(() =>
      assertPersonalDataInventory(
        [{ ...base, coveredByResourceKey: 'ticket-que-nao-existe' }],
        RETENTION_RESOURCES,
      ),
    ).toThrow(/coverage by unknown retention key/);

    // 2. Cobertura por um recurso que NUNCA apaga: ARCHIVE_ONLY nao mata
    //    ninguem por cascata, entao a declaracao seria uma morte que nao vem.
    expect(() =>
      assertPersonalDataInventory(
        [{ ...base, coveredByResourceKey: 'customer' }],
        RETENTION_RESOURCES,
      ),
    ).toThrow(/which never deletes/);

    // 3. Prazo proprio E cobertura ao mesmo tempo: duas verdades sobre a mesma
    //    linha, e a segunda a ser lida venceria por acaso.
    expect(() =>
      assertPersonalDataInventory(
        [
          {
            ...base,
            retentionKey: 'public-order-ticket',
            coveredByResourceKey: 'public-order-ticket',
          },
        ],
        RETENTION_RESOURCES,
      ),
    ).toThrow(/both its own retention key and a covering resource/);

    // 4. E o validador aceita a declaracao verdadeira — senao os tres acima
    //    passariam por estar sempre quebrado.
    expect(() =>
      assertPersonalDataInventory(
        [{ ...base, coveredByResourceKey: 'public-order-ticket' }],
        RETENTION_RESOURCES,
      ),
    ).not.toThrow();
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

  /*
   * ===================================================================
   * DISPOSICOES QUE PROMETEM UM EXECUTOR (Loja App v5, 29/09/2026 —
   * revisao adversarial da onda 0, achado M4)
   * ===================================================================
   *
   * Tres disposicoes da conta do cliente eram prosa sem dono: a anonimizacao
   * da StoreCustomerAccount aos 730 d (ARCHIVE_ONLY — o motor nunca apaga), a
   * redacao do StoreOrderReview.comment aos 365 d (o motor nao redige coluna)
   * e a revogacao de sessoes que acompanha a primeira. Como o ticket com
   * dinheiro NUNCA e apagado (NO_MONEY_ATTACHED_TICKET), a cascata nao alcanca
   * a avaliacao dele — sem o executor, o comentario de todo pedido pago fica
   * para sempre, com o inventario dizendo que nao.
   *
   * A TRAVA. Toda declaracao com `executor` e conferida contra o disco:
   * enquanto o modulo nao existe, a pendencia precisa estar NOMEADA abaixo,
   * com onda e dono; no instante em que o arquivo aparecer, o simbolo tem de
   * estar declarado nele E a entrada tem de sair de EXECUTORES_PENDENTES. A
   * onda que entregar o servico sem o executor — ou o executor sem tirar a
   * pendencia — fica vermelha aqui, e nao no inventario seis meses depois.
   */
  const EXECUTORES_PENDENTES: ReadonlyMap<string, string> = new Map([
    // `StoreCustomerAccount` SAIU daqui em 29/09/2026 (Wave 1b / B2): o executor
    // `anonymizeInactiveAccounts` existe em
    // `public-store/customer/store-customer-account.service.ts` e o caso abaixo
    // passa a exigi-lo no disco.
    // `StoreOrderReview` SAIU daqui em 29/09/2026 (Wave 1b / B3): o executor
    // `redactExpiredComments` existe em
    // `public-store/reviews/store-order-review.service.ts` (job
    // `store-order-review.redact`, diario) e o caso abaixo passa a exigi-lo no
    // disco; a prova e `store-order-review.service.spec.ts`.
  ]);

  it('as disposicoes da conta do cliente que o motor nao executa NOMEIAM o executor', () => {
    for (const model of ['StoreCustomerAccount', 'StoreOrderReview']) {
      const declaration = PERSONAL_DATA_MODELS.find((d) => d.model === model);
      expect(declaration).toBeDefined();
      expect(declaration?.executor).toBeDefined();
      // Caminho relativo a services/api/src, um servico, e um metodo com nome
      // de verbo — a onda seguinte procura por ESTE nome.
      expect(declaration?.executor?.module).toMatch(
        /^public-store\/[a-z0-9/-]+\.service\.ts$/,
      );
      expect(declaration?.executor?.symbol).toMatch(/^[a-z][A-Za-z0-9]{6,}$/);
    }
  });

  it('todo executor declarado EXISTE no modulo — ou esta em EXECUTORES_PENDENTES com onda e dono', () => {
    const declared = PERSONAL_DATA_MODELS.filter(
      (d) => d.executor !== undefined,
    );
    expect(declared.length).toBeGreaterThanOrEqual(2);

    for (const declaration of declared) {
      const executor = declaration.executor!;
      const pending = EXECUTORES_PENDENTES.get(declaration.model);
      let source: string | null;
      try {
        source = readFileSync(
          resolve(__dirname, '..', executor.module),
          'utf8',
        );
      } catch {
        source = null;
      }

      if (source === null) {
        // Modulo ainda nao escrito: so passa com a pendencia nomeada.
        expect({ model: declaration.model, pending }).toEqual({
          model: declaration.model,
          pending: expect.stringMatching(/^Wave 1[bc] \/ B[1-3] — /) as unknown,
        });
        expect(pending).toContain(`#${executor.symbol}`);
        continue;
      }

      // O modulo existe: a pendencia tem de SAIR da lista...
      expect({ model: declaration.model, pending }).toEqual({
        model: declaration.model,
        pending: undefined,
      });
      // ...e o simbolo tem de ser DECLARADO nele (metodo ou funcao), nao so
      // citado num comentario.
      expect(source).toMatch(
        new RegExp(
          `^\\s*(?:export\\s+)?(?:public\\s+|private\\s+|protected\\s+)?(?:static\\s+)?(?:async\\s+)?(?:function\\s+)?${executor.symbol}\\s*[(<]`,
          'm',
        ),
      );
    }

    // Uma pendencia sem declaracao correspondente e lixo que esconde a trava.
    for (const model of EXECUTORES_PENDENTES.keys()) {
      expect(declared.some((d) => d.model === model)).toBe(true);
    }
  });

  // O caso da B2 (`anonymizeInactiveAccounts` anonimiza a conta parada ha
  // 730 d por `lastLoginAt` — lapide, nome/enderecos fora, sessoes revogadas,
  // EXPIRE do saldo, `erasedAt` — e nao toca a conta ativa) vive em
  // `public-store/customer/store-customer-account.service.spec.ts` e na
  // integracao `store-customer.integration.spec.ts`.
  // O caso da B3 (`redactExpiredComments` redige aos 365 d, carimba
  // `commentRedactedAt`, nao toca a recente nem o agregado) vive em
  // `public-store/reviews/store-order-review.service.spec.ts`.
});
