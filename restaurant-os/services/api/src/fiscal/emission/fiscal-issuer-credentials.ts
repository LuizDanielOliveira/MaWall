import type { FiscalSefazEnvironment } from '../documents/fiscal-document.vocabulary';
import type {
  FiscalIssuerPort,
  FocusCompanyTokens,
  FocusNfeCredential,
} from './focus-nfe.port';

/**
 * O TOKEN DE EMISSAO DA EMPRESA NA FOCUS (nota fiscal, passo F3).
 *
 * Uma conta do MaWall na Focus para todos os restaurantes (D2): cada filial
 * e uma EMPRESA la, com um token por ambiente da SEFAZ. O token e segredo:
 * vem da conta principal para memoria privada ou de variavel explicita,
 * nunca do banco nem do chat (T2). As variaveis opcionais continuam validas:
 *
 *   FOCUS_NFE_TOKEN_HOMOLOGACAO_<id da empresa>
 *   FOCUS_NFE_TOKEN_PRODUCAO_<id da empresa>
 *
 * O id da empresa e o `issuerCompanyRef` do perfil fiscal (o que a API de
 * empresas devolveu, so digitos). O resolvedor automatico exige que a
 * resposta traga o MESMO id e CNPJ do perfil antes de usar o segredo.
 *
 * O cofre de segredos da casa pode substituir esta leitura sem mudar o
 * servico: e uma porta.
 */
export interface FiscalIssuerCredentials {
  tokenFor(input: {
    companyRef: string | null;
    environment: FiscalSefazEnvironment;
    /** Obrigatorio para resolver pela conta principal; nunca inferido do id. */
    expectedCnpj?: string | null;
  }): FocusNfeCredential | null | Promise<FocusNfeCredential | null>;
}

export const FISCAL_ISSUER_CREDENTIALS = Symbol('FISCAL_ISSUER_CREDENTIALS');

const COMPANY_REF = /^[0-9]{1,18}$/u;
const TOKEN = /^[A-Za-z0-9_-]{8,200}$/u;
const CNPJ = /^[0-9A-Z]{12}[0-9]{2}$/u;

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
    expectedCnpj?: string | null;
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

/**
 * Variavel especifica continua prioritaria. Sem ela, le a empresa pela
 * conta principal e mantem os tokens somente em memoria privada por 60s.
 * O id E o CNPJ da resposta precisam casar com o cadastro desta filial.
 * Nenhum token vai para resposta HTTP, banco, log ou recibo de comando.
 */
export class FocusFiscalIssuerCredentials implements FiscalIssuerCredentials {
  readonly #env: EnvFiscalIssuerCredentials;
  readonly #cache = new Map<
    string,
    { tokens: FocusCompanyTokens; expires: number }
  >();
  readonly #pending = new Map<string, Promise<FocusCompanyTokens | null>>();
  #master: string | null = null;

  constructor(
    private readonly getValue: (key: string) => unknown,
    private readonly issuer: Pick<FiscalIssuerPort, 'getCompany'>,
    private readonly now: () => number = Date.now,
  ) {
    this.#env = new EnvFiscalIssuerCredentials(getValue);
  }

  async tokenFor(input: {
    companyRef: string | null;
    environment: FiscalSefazEnvironment;
    expectedCnpj?: string | null;
  }): Promise<FocusNfeCredential | null> {
    const explicit = this.#env.tokenFor(input);
    if (explicit) return explicit;
    if (
      !input.companyRef ||
      !COMPANY_REF.test(input.companyRef) ||
      !input.expectedCnpj ||
      !CNPJ.test(input.expectedCnpj) ||
      !['HOMOLOGACAO', 'PRODUCAO'].includes(input.environment)
    )
      return null;
    const rawMaster = this.getValue('FOCUS_NFE_MAIN_TOKEN');
    const master = typeof rawMaster === 'string' ? rawMaster.trim() : '';
    if (!TOKEN.test(master)) return null;
    if (this.#master !== master) {
      this.#cache.clear();
      this.#pending.clear();
      this.#master = master;
    }
    const key = `${input.companyRef}:${input.expectedCnpj}`;
    const cached = this.#cache.get(key);
    let tokens: FocusCompanyTokens | null;
    if (cached && cached.expires > this.now()) {
      tokens = cached.tokens;
    } else {
      this.#cache.delete(key);
      let pending = this.#pending.get(key);
      if (!pending) {
        if (this.#pending.size >= 32) return null;
        pending = this.lookup(master, input.companyRef, input.expectedCnpj);
        this.#pending.set(key, pending);
      }
      try {
        tokens = await pending;
        if (this.#master !== master) return null;
        if (tokens && this.#master === master) {
          while (this.#cache.size >= 128) {
            const oldest: unknown = this.#cache.keys().next().value;
            if (typeof oldest !== 'string') break;
            this.#cache.delete(oldest);
          }
          this.#cache.set(key, { tokens, expires: this.now() + 60_000 });
        }
      } finally {
        if (this.#pending.get(key) === pending) this.#pending.delete(key);
      }
    }
    const token =
      input.environment === 'PRODUCAO'
        ? tokens?.production
        : tokens?.homologation;
    return token && TOKEN.test(token) ? { token } : null;
  }

  private async lookup(
    master: string,
    companyRef: string,
    expectedCnpj: string,
  ) {
    try {
      const snapshot = await this.issuer.getCompany(
        { token: master },
        companyRef,
      );
      if (
        snapshot.dryRun ||
        snapshot.id !== companyRef ||
        snapshot.cnpj !== expectedCnpj
      )
        return null;
      return snapshot.tokens;
    } catch {
      // Conta ausente, rede ou negacao: prontidao mostra pendencia tratavel.
      // A mensagem/corpo original pode conter credenciais; nunca e logado.
      return null;
    }
  }
}
