import { PERSONAL_DATA_MODELS } from './retention-policy';
import {
  assertOffboardingPlan,
  TENANT_ANONYMIZATION_MARKER,
  TENANT_OFFBOARDING_PLAN,
  tenantOffboardingRemainders,
  tenantOffboardingWriteTargets,
  validateTenantOffboardingPlan,
  type TenantOffboardingEntry,
} from './tenant-offboarding-plan';

/**
 * A FRONTEIRA DA ANONIMIZACAO, PROVADA PELA FALHA.
 *
 * O erro que esta lista existe para impedir nao e "apagar o que nao devia".
 * E o oposto, e ele e silencioso: alguem acrescenta uma coluna de telefone a
 * um modelo que o plano JA cobre, a anonimizacao roda, responde 200, e o
 * telefone continua no banco. Nenhum teste de comportamento pega isso, porque
 * o comportamento continua correto para as colunas que ele conhece.
 *
 * Por isso os casos abaixo atacam a COBERTURA, e nao o efeito.
 */

function clone(): TenantOffboardingEntry[] {
  return TENANT_OFFBOARDING_PLAN.map((entry) => ({
    ...entry,
    fields: [...entry.fields],
    preservedFields: entry.preservedFields
      ? [...entry.preservedFields]
      : undefined,
  }));
}

describe('plano de encerramento de conta', () => {
  it('decide sobre TODO modelo do inventario de dado pessoal, sem sobra nem falta', () => {
    const decided = TENANT_OFFBOARDING_PLAN.map((entry) => entry.model).sort();
    const inventoried = PERSONAL_DATA_MODELS.map((entry) => entry.model).sort();

    expect(decided).toEqual(inventoried);
    // 25 desde 28/09/2026: a ocorrencia da entrega e o fio dela (Entregas V3
    // 4.4), os dois com texto livre redigido, e o plano da corrida (Entregas
    // V3 5.2). 29 desde 29/09/2026 (Loja App v5): a conta do cliente da loja
    // publica (REDACT), o desafio de login, o endereco salvo e a avaliacao do
    // pedido (os tres DELETE). 16/10/2026 (nota fiscal, F2): o CPF/CNPJ do
    // destinatario da NFC-e (PRESERVE). 17/10/2026: declaracao de recebimento e
    // conferencia do caixa, preservada como evidencia financeira e explicitada
    // no relatorio de encerramento.
    // +1 inutilizacao: emitente, autoria e motivo preservados como prova fiscal.
    // +4 revisoes/ativacoes/calculo/dispatch privados: evidencia fiscal preservada.
    // +2 em 11/11/2026 (ajustes do pedido): o comprovante da aprovacao e a
    // conta (nome copiado de quem aprovou e motivo escrito), os dois REDACT.
    expect(decided).toHaveLength(44);
  });

  it('decide sobre TODA coluna pessoal declarada — tratada ou preservada, nunca esquecida', () => {
    const esquecidas: string[] = [];
    const plano = new Map(
      TENANT_OFFBOARDING_PLAN.map((entry) => [entry.model, entry]),
    );

    for (const declaration of PERSONAL_DATA_MODELS) {
      const entry = plano.get(declaration.model);
      const decididas = new Set([
        ...(entry?.fields ?? []),
        ...(entry?.preservedFields ?? []),
      ]);
      for (const field of declaration.fields) {
        if (!decididas.has(field)) {
          esquecidas.push(`${declaration.model}.${field}`);
        }
      }
    }

    expect(esquecidas).toEqual([]);
  });

  it('nunca nomeia uma coluna que o inventario nao declara como pessoal', () => {
    const inventario = new Map(
      PERSONAL_DATA_MODELS.map((entry) => [entry.model, entry.fields]),
    );
    const inventadas: string[] = [];

    for (const entry of TENANT_OFFBOARDING_PLAN) {
      const declaradas = inventario.get(entry.model) ?? [];
      for (const field of [...entry.fields, ...(entry.preservedFields ?? [])]) {
        if (!declaradas.includes(field)) {
          inventadas.push(`${entry.model}.${field}`);
        }
      }
    }

    expect(inventadas).toEqual([]);
  });

  it('exige razao escrita em toda decisao — preservar sem motivo e o mesmo que esquecer', () => {
    const semRazao = TENANT_OFFBOARDING_PLAN.filter(
      (entry) => entry.rationale.trim().length < 40,
    ).map((entry) => entry.model);

    expect(semRazao).toEqual([]);
  });

  it('nao deixa PRESERVE nem OUT_OF_TENANT_SCOPE fingir que trata coluna', () => {
    const contraditorias = TENANT_OFFBOARDING_PLAN.filter(
      (entry) =>
        (entry.disposition === 'PRESERVE' ||
          entry.disposition === 'OUT_OF_TENANT_SCOPE') &&
        entry.fields.length > 0,
    ).map((entry) => entry.model);

    expect(contraditorias).toEqual([]);
  });

  it('crava o que a anonimizacao ESCREVE e o que ela deliberadamente NAO toca', () => {
    expect(
      tenantOffboardingWriteTargets()
        .map((e) => e.model)
        .sort(),
    ).toEqual([
      'AiChatAttachment',
      'AiRestaurantMemory',
      'ApprovalGrant',
      'Bill',
      'ChannelDriverRequest',
      'ChannelOrderLink',
      'ChannelReview',
      'CouponRedemption',
      'Courier',
      'CourierDeliveryTrace',
      'CourierRunToken',
      'Customer',
      'CustomerNote',
      'DeliveryIncident',
      'DeliveryIncidentEntry',
      'DeliveryOrder',
      'DeliveryProofPhoto',
      'DeliveryRunPlanRevision',
      'EmailDeliveryAttempt',
      'Order',
      'ProvisionAttempt',
      'PublicOrderTicket',
      'Reservation',
      'ShiftHandoff',
      'StoreCustomerAccount',
      'StoreCustomerAddress',
      'StoreCustomerAuthToken',
      'StoreCustomerBranchContact',
      'StoreCustomerOtp',
      'StoreOrderReview',
      'User',
      'WaitlistEntry',
    ]);

    /*
     * ESTAS SOBRAS RESPONDEM "entao nao sobrou nada?". Evidencia financeira,
     * contraparte fiscal e reconciliacao PSP pendente ficam pelas razoes
     * declaradas. Duas tabelas nao tem `tenantId` e nao existe consulta
     * escopada por conta que as alcance. Desde 16/10/2026 a nota fiscal
     * (NFC-e) tambem fica, pela obrigacao fiscal: o CPF/CNPJ esta no
     * documento autorizado.
     */
    expect(
      tenantOffboardingRemainders()
        .map((e) => e.model)
        .sort(),
    ).toEqual([
      'BillReceiptDeclaration',
      'EmailSuppression',
      'FiscalCalculationRevision',
      'FiscalConfigurationActivation',
      'FiscalConfigurationRevision',
      'FiscalDocument',
      'FiscalEmissionDispatch',
      'FiscalNumberVoid',
      'SaasBillingCustomer',
      'SignupAttempt',
      'StoreCustomerPaymentProfile',
      'Supplier',
    ]);
  });

  it('preserva somente o envelope necessario para reconciliar a exclusao PSP pendente', () => {
    expect(
      TENANT_OFFBOARDING_PLAN.find(
        (entry) => entry.model === 'StoreCustomerPaymentProfile',
      ),
    ).toMatchObject({
      disposition: 'PRESERVE',
      fields: [],
      preservedFields: [
        'accountId',
        'providerCustomerId',
        'providerRecoveryEmailRef',
      ],
    });
  });

  it('o validador acusa modelo pessoal sem decisao de encerramento', () => {
    /*
     * O caso que MAIS importa e o que a leitura da lista nao pega: um modelo
     * novo entra no inventario e ninguem decide o que fazer com ele. O
     * validador precisa gritar, e nao presumir "preservar".
     */
    const falho = clone().filter((entry) => entry.model !== 'Customer');
    expect(() => rodarValidador(falho)).toThrow(
      /without a tenant offboarding decision: Customer/,
    );
  });

  it('o validador acusa coluna pessoal nova num modelo ja decidido', () => {
    const falho = clone();
    const alvo = falho.find((entry) => entry.model === 'Reservation');
    alvo!.fields = ['name'];
    alvo!.preservedFields = undefined;

    expect(() => rodarValidador(falho)).toThrow(
      /decides nothing about: phone, notes/,
    );
  });

  it('o validador acusa coluna que o inventario nao considera pessoal', () => {
    const falho = clone();
    const alvo = falho.find((entry) => entry.model === 'Order');
    alvo!.fields = [...alvo!.fields, 'totalCents'];

    expect(() => rodarValidador(falho)).toThrow(
      /names totalCents, which the inventory does not declare as personal/,
    );
  });

  it('o plano exportado passa no proprio validador', () => {
    expect(() => validateTenantOffboardingPlan()).not.toThrow();
  });

  it('o marcador diz o que aconteceu, e nao finge ser um nome', () => {
    expect(TENANT_ANONYMIZATION_MARKER).toContain('anonimizada');
    expect(TENANT_ANONYMIZATION_MARKER.startsWith('<')).toBe(true);
  });
});

/**
 * Reexecuta a MESMA regra do validador sobre um plano adulterado.
 *
 * Nao e copia: `validateTenantOffboardingPlan` delega a `assertOffboardingPlan`,
 * exportado justamente para isto. Uma segunda implementacao aqui divergiria em
 * silencio — o defeito que este arquivo existe para impedir.
 */
function rodarValidador(plan: TenantOffboardingEntry[]) {
  assertOffboardingPlan(plan);
}
