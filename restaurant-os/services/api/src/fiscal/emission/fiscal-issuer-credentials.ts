import type { FiscalSefazEnvironment } from '../documents/fiscal-document.vocabulary';
import type { FocusNfeCredential } from './focus-nfe.port';

/**
 * O TOKEN DE EMISSAO DA EMPRESA NA FOCUS (nota fiscal, passo F3).
 *
 * Uma conta do MaWall na Focus para todos os restaurantes (D2): cada filial
 * e uma EMPRESA la, com um token por ambiente da SEFAZ. O token e segredo e
 * so mora em variavel de ambiente, nunca no banco nem no chat (T2):
 *
 *   FOCUS_NFE_TOKEN_HOMOLOGACAO_<id da empresa>
 *   FOCUS_NFE_TOKEN_PRODUCAO_<id da empresa>
 *
 * O id da empresa e o `issuerCompanyRef` do perfil fiscal (o que a API de
 * empresas devolveu, so digitos). Sem a variavel, a nota nao sai e fica
 * explicada como "conta da nota no provedor nao esta pronta" (dono: MAWALL).
 *
 * O cofre de segredos da casa pode substituir esta leitura sem mudar o
 * servico: e uma porta.
 */
export interface FiscalIssuerCredentials {
  tokenFor(input: {
    companyRef: string | null;
    environment: FiscalSefazEnvironment;
  }): FocusNfeCredential | null;
}

export const FISCAL_ISSUER_CREDENTIALS = Symbol('FISCAL_ISSUER_CREDENTIALS');

const COMPANY_REF = /^[0-9]{1,18}$/u;
const TOKEN = /^[A-Za-z0-9_-]{8,200}$/u;

/** O nome da variavel do token de uma empresa num ambiente. */
export function focusTokenVariable(
  companyRef: string,
  environment: FiscalSefazEnvironment,
): string {
  return `FOCUS_NFE_TOKEN_${environment}_${companyRef}`;
}

export class EnvFiscalIssuerCredentials implements FiscalIssuerCredentials {
  constructor(private readonly getValue: (key: string) => unknown) {}

  tokenFor(input: {
    companyRef: string | null;
    environment: FiscalSefazEnvironment;
  }): FocusNfeCredential | null {
    if (!input.companyRef || !COMPANY_REF.test(input.companyRef)) return null;
    if (
      input.environment !== 'HOMOLOGACAO' &&
      input.environment !== 'PRODUCAO'
    ) {
      return null;
    }
    const value = this.getValue(
      focusTokenVariable(input.companyRef, input.environment),
    );
    const token = typeof value === 'string' ? value.trim() : '';
    return TOKEN.test(token) ? { token } : null;
  }
}
