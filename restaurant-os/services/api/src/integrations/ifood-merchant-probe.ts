/**
 * A sonda de posse da loja no iFood quando o app so tem Order e Events.
 *
 * O "Verificar acesso" prova a posse pelo `GET /merchant/v1.0/merchants`
 * (INT-IFOOD-001). O aplicativo de producao aprovado em 22/09/2026 nao tem o
 * modulo Merchant homologado, entao esse GET pode responder 403/404 sem dizer
 * nada sobre a loja. Este arquivo concentra o vocabulario dessa situacao —
 * os codigos, o desfecho gravado na conexao e o DTO que a tela le — para que
 * adapter, servico de conexoes, grants e polling falem a mesma lingua.
 *
 * PURO: nenhuma dependencia de Nest ou Prisma. E o que permite testar a
 * derivacao sem banco e usar as mesmas constantes nos specs.
 */

/** `GET /merchants` recusado por MODULO (403/404), com o token OAuth ja obtido. */
export const IFOOD_MERCHANT_MODULE_REFUSED = 'IFOOD_MERCHANT_MODULE_REFUSED';
/** A loja nao autorizou o app: 403 no `GET events:polling` de uma conexao com dispensa. */
export const IFOOD_MERCHANT_NOT_AUTHORIZED = 'IFOOD_MERCHANT_NOT_AUTHORIZED';
/** `merchantProbeWaiver` enviado fora do estado que o admite. */
export const IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE =
  'IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE';
/** Conexao DRAFT por recusa de modulo: o grant so entra COM a dispensa. */
export const IFOOD_MERCHANT_WAIVER_REQUIRED = 'IFOOD_MERCHANT_WAIVER_REQUIRED';
/** Gestao nao passa com a consulta de lojas recusada: a dispensa e so de Orders. */
export const IFOOD_MANAGEMENT_PROBE_REQUIRED =
  'IFOOD_PRODUCTION_MANAGEMENT_PROBE_REQUIRED';

/** Tamanho minimo do motivo da dispensa (contrato fixo com a web). */
export const MERCHANT_PROBE_WAIVER_REASON_MIN = 20;
export const MERCHANT_PROBE_WAIVER_REASON_MAX = 2000;

/** O que fica gravado em `IntegrationConnection.ifoodMerchantProbe`. */
export type StoredIfoodMerchantProbe =
  'OWNED' | 'MODULE_REFUSED' | 'NOT_OWNED' | 'FAILED';

/** O que a tela le: o gravado, ou `UNKNOWN` quando nunca sondado. */
export type IfoodMerchantProbe = StoredIfoodMerchantProbe | 'UNKNOWN';

const STORED_PROBES: ReadonlySet<string> = new Set<StoredIfoodMerchantProbe>([
  'OWNED',
  'MODULE_REFUSED',
  'NOT_OWNED',
  'FAILED',
]);

/**
 * Traduz o desfecho de um Verificar acesso para o valor gravado.
 *
 * Retorna `undefined` quando a sonda de merchants NAO chegou a acontecer
 * (401 do token, segredo invalido, politica de producao): nesses casos o
 * ultimo desfecho REAL da sonda continua valendo, e a coluna nao muda.
 */
export function merchantProbeFromTestOutcome(
  code: string | null,
): StoredIfoodMerchantProbe | undefined {
  if (code === null) return 'OWNED';
  switch (code) {
    case IFOOD_MERCHANT_MODULE_REFUSED:
      return 'MODULE_REFUSED';
    case 'IFOOD_MERCHANT_NOT_OWNED':
      return 'NOT_OWNED';
    case 'IFOOD_MERCHANT_PROBE_FAILED':
      return 'FAILED';
    default:
      return undefined;
  }
}

export function readIfoodMerchantProbe(
  value: string | null | undefined,
): IfoodMerchantProbe {
  return value && STORED_PROBES.has(value)
    ? (value as StoredIfoodMerchantProbe)
    : 'UNKNOWN';
}

/**
 * Os dois campos novos do DTO da conexao (contrato fixo com a web):
 * `merchantProbe` e `merchantAuthorizationConfirmedAt`.
 */
export function ifoodMerchantProbeDto(row: {
  provider: string;
  ifoodMerchantProbe?: string | null;
  merchantAuthorizationConfirmedAt?: Date | null;
}): {
  merchantProbe: IfoodMerchantProbe;
  merchantAuthorizationConfirmedAt: Date | null;
} {
  return {
    merchantProbe:
      row.provider === 'ifood'
        ? readIfoodMerchantProbe(row.ifoodMerchantProbe)
        : 'UNKNOWN',
    merchantAuthorizationConfirmedAt:
      row.provider === 'ifood'
        ? (row.merchantAuthorizationConfirmedAt ?? null)
        : null,
  };
}

/**
 * A conexao esta sob recusa POR MODULO: o erro corrente (o rascunho recem-
 * sondado) ou o desfecho gravado da sonda. A mesma leitura para `issue()`, que
 * decide, e para o quadro do console, que preve o que `issue()` faria.
 */
export function ifoodMerchantModuleRefused(connection: {
  lastErrorCode?: string | null;
  ifoodMerchantProbe?: string | null;
}): boolean {
  return (
    connection.lastErrorCode === IFOOD_MERCHANT_MODULE_REFUSED ||
    connection.ifoodMerchantProbe === 'MODULE_REFUSED'
  );
}

/**
 * Sob recusa por modulo, so a renovacao de um grant vivo que JA tem a dispensa
 * passa sem outra: o modulo nao voltou por conta propria, e a dispensa gravada
 * continua valendo. Sair do DRAFT e sempre um ato explicito do dono.
 */
export function ifoodRenewalKeepsWaiver(
  status: string,
  liveGrant?: { merchantProbeWaiverAt?: Date | null } | null,
): boolean {
  return status !== 'DRAFT' && Boolean(liveGrant?.merchantProbeWaiverAt);
}

/** O corpo opcional do grant. Validado em `IfoodProductionGrantsService.issue`. */
export interface MerchantProbeWaiverInput {
  reason: string;
}

/**
 * Normaliza o motivo da dispensa ou devolve `null` quando o campo nao veio.
 * Lanca a mensagem (sem HTTP) para quem chama embrulhar na excecao certa.
 */
export function normalizeMerchantProbeWaiver(
  input: unknown,
): { reason: string } | null {
  if (input === undefined || input === null) return null;
  const reason =
    input && typeof input === 'object' && 'reason' in input
      ? input.reason
      : undefined;
  if (
    typeof reason !== 'string' ||
    reason.trim().length < MERCHANT_PROBE_WAIVER_REASON_MIN ||
    reason.length > MERCHANT_PROBE_WAIVER_REASON_MAX
  ) {
    throw new Error(
      `merchantProbeWaiver.reason precisa ter entre ${MERCHANT_PROBE_WAIVER_REASON_MIN} e ${MERCHANT_PROBE_WAIVER_REASON_MAX} caracteres.`,
    );
  }
  return { reason: reason.trim() };
}
