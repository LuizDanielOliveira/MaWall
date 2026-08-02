export type RegulatedRailEnvironment = 'homologation' | 'production';
export type RailCertificationState =
  | 'UNVERIFIED'
  | 'HOMOLOGATION_CERTIFIED'
  | 'PRODUCTION_CERTIFIED';

export interface RegulatedRailProfile {
  enabled: boolean;
  environment: RegulatedRailEnvironment;
  certificationState: RailCertificationState;
}

export class RegulatedRailBlockedError extends Error {
  constructor(
    readonly code:
      | 'RAIL_DISABLED'
      | 'RAIL_HOMOLOGATION_REQUIRED'
      | 'RAIL_PRODUCTION_CERTIFICATION_REQUIRED',
    message: string,
  ) {
    super(message);
    this.name = 'RegulatedRailBlockedError';
  }
}

/**
 * Gate unico para qualquer efeito financeiro/fiscal regulado. Ter adapter e
 * credencial nao promove homologacao implicitamente: o estado certificado e
 * uma decisao operacional explicita e testavel.
 */
export function assertRegulatedRailReady(profile: RegulatedRailProfile) {
  if (!profile.enabled) {
    throw new RegulatedRailBlockedError(
      'RAIL_DISABLED',
      'Trilho regulado desabilitado; use o fluxo externo auditado.',
    );
  }
  if (
    profile.environment === 'production' &&
    profile.certificationState !== 'PRODUCTION_CERTIFIED'
  ) {
    throw new RegulatedRailBlockedError(
      'RAIL_PRODUCTION_CERTIFICATION_REQUIRED',
      'Producao exige homologacao/certificacao externa comprovada.',
    );
  }
  if (
    profile.environment === 'homologation' &&
    profile.certificationState === 'UNVERIFIED'
  ) {
    throw new RegulatedRailBlockedError(
      'RAIL_HOMOLOGATION_REQUIRED',
      'Homologacao ainda nao foi certificada.',
    );
  }
}

export interface TefAuthorizeRequest {
  transactionId: string;
  amountCents: number;
  method: 'CREDIT' | 'DEBIT';
  installments: number;
}

export interface TefAuthorization {
  transactionId: string;
  providerTransactionId: string;
  nsu: string;
  authorizationCode: string;
  brand: string;
  installments: number;
}

export interface TefPaymentAdapter {
  readonly provider: string;
  readonly profile: RegulatedRailProfile;
  authorize(request: TefAuthorizeRequest): Promise<TefAuthorization>;
  refund(input: {
    providerTransactionId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<{ providerRefundId: string }>;
}

/**
 * Fallback deliberado: nunca simula aprovacao de adquirente.
 *
 * Os metodos sao `async` de proposito, e nao apenas por estilo. A interface
 * promete `Promise<T>`; lancar SINCRONAMENTE de dentro de um metodo com essa
 * assinatura quebra todo chamador que monta cadeia em vez de usar `await`:
 * `adapter.authorize(...).catch(handle)` nunca chega ao `.catch`, e um
 * `Promise.all([...])` estoura antes de existir promise para rejeitar. O erro
 * sobe onde ninguem instalou tratamento — num trilho de pagamento, isso e a
 * diferenca entre recusar a transacao e derrubar a requisicao inteira.
 *
 * Com `async`, o mesmo `throw` vira rejeicao e o contrato passa a valer.
 */
export class DisabledTefPaymentAdapter implements TefPaymentAdapter {
  readonly provider = 'disabled';
  readonly profile: RegulatedRailProfile = {
    enabled: false,
    environment: 'homologation',
    certificationState: 'UNVERIFIED',
  };

  async authorize(): Promise<TefAuthorization> {
    assertRegulatedRailReady(this.profile);
    throw new Error('unreachable');
  }

  async refund(): Promise<{ providerRefundId: string }> {
    assertRegulatedRailReady(this.profile);
    throw new Error('unreachable');
  }
}
