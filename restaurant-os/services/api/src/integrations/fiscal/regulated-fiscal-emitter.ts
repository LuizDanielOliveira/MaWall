import {
  assertRegulatedRailReady,
  type RegulatedRailProfile,
} from '../../payments/regulated-payment-rail';

export interface FiscalEmissionResult {
  providerDocumentId: string;
  status: 'PROCESSING' | 'AUTHORIZED' | 'REJECTED';
  accessKey?: string;
  rejectionCode?: string;
}

export interface FiscalEmitter {
  readonly provider: string;
  readonly profile: RegulatedRailProfile;
  issueNfce(input: {
    reference: string;
    idempotencyKey: string;
    payload: Record<string, unknown>;
  }): Promise<FiscalEmissionResult>;
  cancelNfce(input: {
    providerDocumentId: string;
    reason: string;
    idempotencyKey: string;
  }): Promise<FiscalEmissionResult>;
}

/**
 * Default seguro do sistema: composicao pode ser exercitada, mas emissao ou
 * cancelamento jamais "fingem" sucesso sem adapter homologado.
 */
export class DisabledFiscalEmitter implements FiscalEmitter {
  readonly provider = 'disabled';
  readonly profile: RegulatedRailProfile = {
    enabled: false,
    environment: 'homologation',
    certificationState: 'UNVERIFIED',
  };

  // `async` pelo mesmo motivo do trilho de pagamento: a interface promete
  // `Promise<T>`, e lancar sincronamente faria o erro escapar de qualquer
  // `.catch()` encadeado. Num trilho fiscal isso trocaria "documento recusado,
  // trate a pendencia" por uma requisicao derrubada sem registro.
  async issueNfce(): Promise<FiscalEmissionResult> {
    assertRegulatedRailReady(this.profile);
    throw new Error('unreachable');
  }

  async cancelNfce(): Promise<FiscalEmissionResult> {
    assertRegulatedRailReady(this.profile);
    throw new Error('unreachable');
  }
}
