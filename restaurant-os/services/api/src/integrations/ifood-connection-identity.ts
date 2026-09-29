import type { IntegrationConnection } from '@prisma/client';
import type { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  ifoodCredentialFingerprint,
  IfoodProductionDenied,
  readIfoodCredentials,
} from './ifood-production-policy';

/**
 * IDENTIDADE EFETIVA DE UMA CONEXAO DO IFOOD (26/09/2026).
 *
 * O grant de producao repete tres coisas da conexao: o aplicativo da
 * credencial selada (`clientId`), a loja (`merchantId` da configuracao) e a
 * impressao digital da credencial (HMAC com `IFOOD_PRODUCTION_GRANT_KEY`).
 * Quando qualquer uma muda, o grant vivo deixa de descrever a fonte, o
 * agendador do polling o ignora (`hasGrant` devolve false, inclusive no
 * `catch`) e a loja para de receber pedido — sem erro, sem falha para contar.
 *
 * Ate aqui este calculo era um metodo privado de `IfoodProductionGrantsService`
 * e so o quadro do console e o agendador o faziam. O motor de alertas passou a
 * precisar da MESMA conta para dizer que o grant nao vale mais, e uma segunda
 * copia da regra seria uma segunda verdade. Por isso a funcao e livre de Nest:
 * recebe a conexao, o cofre e a chave, e devolve a identidade ou lanca
 * `IfoodProductionDenied` com o mesmo codigo de sempre. Nunca devolve o
 * `clientSecret`.
 */
export type IfoodConnectionIdentity = {
  clientId: string;
  merchantId: string;
  credentialFingerprint: string;
};

export type IfoodConnectionIdentitySource = Pick<
  IntegrationConnection,
  'tenantId' | 'branchId' | 'provider' | 'secretRef' | 'config'
>;

export async function resolveIfoodConnectionIdentity(
  connection: IfoodConnectionIdentitySource,
  secrets: Pick<SecretResolverService, 'resolve'>,
  grantKey: string,
): Promise<IfoodConnectionIdentity> {
  if (!connection.secretRef || connection.provider !== 'ifood')
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_SOURCE_INVALID');
  const raw = await secrets.resolve(connection.secretRef, {
    tenantId: connection.tenantId,
    branchId: connection.branchId,
    provider: 'ifood',
  });
  const config = ifoodConnectionConfig(connection);
  const credentials = readIfoodCredentials(raw, config);
  const merchantId = ifoodConfiguredMerchantId(config);
  if (!merchantId)
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_MERCHANT_MISSING');
  return {
    clientId: credentials.clientId,
    merchantId,
    credentialFingerprint: ifoodCredentialFingerprint(credentials, grantKey),
  };
}

/**
 * As ENTRADAS da identidade numa chave estavel, para quem a guarda em cache:
 * a ref do segredo e o que a leitura dela consulta na configuracao
 * (`merchantId`, e `clientId` quando o segredo e so o `clientSecret`), mais a
 * revisao e a versao do adapter, que o grant tambem repete. Duas conexoes com
 * a mesma chave tem a mesma identidade — e o cache compara ESTA chave, nunca
 * `updatedAt`: o polling escreve `lastHealthAt`/`lastSuccessfulSyncAt` a cada
 * 30 s, e `updatedAt` mudaria a cada tick, abrindo o cofre a cada varredura.
 *
 * Rewrap do mesmo segredo troca a `secretRef` sem bumpar a revisao: custa UMA
 * reconsulta e chega a mesma identidade. E deliberado — se a chave fosse so a
 * revisao, uma credencial trocada por fora do PATCH ficaria invisivel ate o
 * restart. A rotacao de `IFOOD_PRODUCTION_GRANT_KEY` muda toda impressao
 * digital, e hoje e var do Railway: redeploy = restart = cache vazio.
 */
export function ifoodConnectionIdentityKey(
  connection: Pick<
    IntegrationConnection,
    'secretRef' | 'config' | 'adapterVersion' | 'executionRevision'
  >,
): string {
  const config = ifoodConnectionConfig(connection);
  return [
    String(connection.executionRevision),
    String(connection.adapterVersion),
    connection.secretRef ?? '',
    ifoodConfiguredMerchantId(config),
    typeof config.clientId === 'string' ? config.clientId.trim() : '',
  ].join('\u0000');
}

function ifoodConnectionConfig(
  connection: Pick<IntegrationConnection, 'config'>,
): Record<string, unknown> {
  return (connection.config ?? {}) as Record<string, unknown>;
}

function ifoodConfiguredMerchantId(config: Record<string, unknown>): string {
  return typeof config.merchantId === 'string' ? config.merchantId.trim() : '';
}
