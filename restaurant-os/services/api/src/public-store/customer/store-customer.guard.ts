import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import type { ResolvedStore } from '../public-store-resolver.service';
import type { StoreRequest } from '../public-store.guard';
import {
  customerLoginUnavailable,
  sessionInvalid,
} from './store-customer.errors';

/**
 * A SESSAO DO CLIENTE — token opaco, hash no banco, tenant literal na busca.
 *
 * O bearer e 32 bytes aleatorios em base64url; o banco guarda so o SHA-256.
 * Um dump nao vira acesso a nenhuma conta, pelo mesmo desenho do token de
 * acompanhamento (`hashTrackingToken`).
 */
export const SESSION_TOKEN_BYTES = 32;

/**
 * Janela DESLIZANTE (S-07): 30 dias sem uso e a sessao morre mesmo antes da
 * validade absoluta (`CUSTOMER_SESSION_DAYS`). Tablet de restaurante e
 * celular de familia trocam de mao; um token que sobrevive 90 dias parado num
 * aparelho esquecido e uma credencial a mais na rua.
 */
export const SESSION_SLIDING_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000;

/**
 * `lastSeenAt` so e reescrito quando esta mais velho que isto. A tela de
 * acompanhamento faz polling; gravar a cada leitura seria um UPDATE por
 * requisicao na tabela de sessao de todo cliente logado.
 */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60_000;

export type CustomerAccountBinding = {
  accountId: string;
  sessionId: string;
};

export type CustomerRequest = StoreRequest & {
  customerAccount?: CustomerAccountBinding;
};

export function newSessionToken() {
  const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
  return { token, hash: hashSessionToken(token) };
}

export function hashSessionToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Le `Authorization: Bearer <token>` sem lancar. Header ausente, esquema
 * diferente, token vazio ou comprido demais devolvem `null` — para a rota
 * anonima com Bearer OPCIONAL (`POST /quote`, `POST /orders`) isso significa
 * "visitante sem conta", nunca um 401.
 */
export function bearerTokenOf(authorization: unknown): string | null {
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer\s+([A-Za-z0-9_-]{16,128})\s*$/.exec(authorization);
  return match ? match[1] : null;
}

/**
 * QUEM RESOLVE O BEARER — usado pelo guard das rotas da conta E pelo
 * controller do storefront (`POST /quote`, `POST /orders`), onde o Bearer e
 * opcional e um token ruim nao pode derrubar o pedido de um visitante.
 *
 * UM predicado por linha, e cada um tem spec proprio (S-07):
 *   1. a sessao existe no TENANT DA LOJA (o `tenantId` literal no `where`; um
 *      token da loja da esquina simplesmente nao e encontrado);
 *   2. `session.tenantId === store.tenantId` — redundante com o `where` de
 *      proposito: se um dia a consulta perder o filtro, esta linha continua
 *      recusando, e o spec que a cobre fica vermelho antes;
 *   3. nao revogada;
 *   4. dentro da validade absoluta;
 *   5. dentro da janela deslizante de uso.
 *
 * Toda falha devolve `null` — quem chama decide se isso e 401 (rota da conta)
 * ou "sem conta" (rota anonima). O motivo nunca sai: distinguir "revogado" de
 * "vencido" de "de outra loja" so ajudaria quem esta testando tokens.
 */
@Injectable()
export class StoreCustomerSessionResolver {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(
    store: Pick<ResolvedStore, 'tenantId'>,
    authorization: unknown,
    now: Date = new Date(),
    touchSession = true,
  ): Promise<CustomerAccountBinding | null> {
    const token = bearerTokenOf(authorization);
    if (!token) return null;
    const tokenHash = hashSessionToken(token);

    const session = await this.prisma.storeCustomerSession.findFirst({
      where: { tenantId: store.tenantId, tokenHash },
      select: {
        id: true,
        tenantId: true,
        accountId: true,
        expiresAt: true,
        lastSeenAt: true,
        revokedAt: true,
        deviceSessionId: true,
        deviceSession: { select: { revokedAt: true, expiresAt: true } },
      },
    });
    if (!session) return null;
    if (session.tenantId !== store.tenantId) return null;
    if (session.revokedAt !== null) return null;
    if (
      session.deviceSessionId &&
      (!session.deviceSession ||
        session.deviceSession.revokedAt !== null ||
        session.deviceSession.expiresAt <= now)
    )
      return null;
    if (session.expiresAt.getTime() <= now.getTime()) return null;
    if (
      now.getTime() - session.lastSeenAt.getTime() >
      SESSION_SLIDING_WINDOW_MS
    ) {
      return null;
    }

    if (
      touchSession &&
      now.getTime() - session.lastSeenAt.getTime() > SESSION_TOUCH_INTERVAL_MS
    ) {
      // `revokedAt: null` no `where`: uma revogacao concorrente (logout,
      // "encerrar sessoes" do admin) nao pode ser desfeita por um carimbo de
      // uso que chegou um instante depois.
      await this.prisma.storeCustomerSession.updateMany({
        where: { tenantId: store.tenantId, id: session.id, revokedAt: null },
        data: { lastSeenAt: now },
      });
    }

    return { accountId: session.accountId, sessionId: session.id };
  }

  /**
   * O mesmo caminho, devolvendo SO o id da conta ou `null` — a forma que o
   * controller do storefront passa para baixo (`accountId | null`).
   */
  async resolveAccountId(
    store: Pick<ResolvedStore, 'tenantId'>,
    authorization: unknown,
  ): Promise<string | null> {
    const binding = await this.resolve(store, authorization);
    return binding?.accountId ?? null;
  }
}

/** Marca a rota que exige sessao. Sem a marca o guard so confere o setting da filial. */
export const CUSTOMER_SESSION_REQUIRED = 'store-customer:session-required';
export const RequireCustomerSession = () =>
  SetMetadata(CUSTOMER_SESSION_REQUIRED, true);

/**
 * A conta vinculada pelo `StoreCustomerGuard`. O handler NUNCA le o header por
 * conta propria — o mesmo contrato do `@CurrentStore()`.
 */
export const CurrentCustomer = createParamDecorator(
  (_data: unknown, context: ExecutionContext): CustomerAccountBinding => {
    const request = context.switchToHttp().getRequest<CustomerRequest>();
    if (!request.customerAccount) {
      throw new Error('StoreCustomerGuard nao rodou antes do handler');
    }
    return request.customerAccount;
  },
);

/**
 * A porta das rotas da conta. Roda DEPOIS do `ReleaseCapabilityGuard`
 * (capacidade `PUBLIC_CUSTOMER_LOGIN`) e do `PublicStoreGuard` (loja
 * resolvida, tenant vinculado), e faz duas coisas:
 *
 *   1. exige que a FILIAL tenha ligado o login (`publicCustomerLoginEnabled`),
 *      com o MESMO 404 da capacidade desligada — a loja que nao ligou nao
 *      denuncia que a rota existe;
 *   2. nas rotas marcadas com `@RequireCustomerSession()`, resolve o Bearer e
 *      vincula `request.customerAccount`; token ruim de qualquer especie e
 *      401 uniforme.
 *
 * Nunca toca o `authVersion` do staff (`jwt-auth.guard.ts`): a sessao do
 * cliente e outro objeto, outra tabela, outra revogacao.
 */
@Injectable()
export class StoreCustomerGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: StoreCustomerSessionResolver,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CustomerRequest>();
    const store = request.store;
    if (!store) {
      throw new Error('PublicStoreGuard nao rodou antes do StoreCustomerGuard');
    }

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { publicCustomerLoginEnabled: true },
    });
    if (!settings?.publicCustomerLoginEnabled) throw customerLoginUnavailable();

    const required =
      this.reflector.getAllAndOverride<boolean>(CUSTOMER_SESSION_REQUIRED, [
        context.getHandler(),
        context.getClass(),
      ]) === true;
    if (!required) return true;

    const binding = await this.sessions.resolve(
      store,
      request.headers?.authorization,
    );
    if (!binding) throw sessionInvalid();
    request.customerAccount = binding;
    return true;
  }
}
