import { authSecuritySignals } from './auth-security-signals';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { SignOptions } from 'jsonwebtoken';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { UsersService } from '../users/users.service';
import {
  isSupportSessionPayload,
  type JwtPayload,
  type SupportSessionPayload,
} from './auth.types';
import { requireDirectAccountSession } from './effective-actor';
import {
  hasExpiredProvisionalCredential,
  mustChangePassword,
  provisionalCredentialVerdict,
} from './provisional-credential';
import type { VerifyMfaFactorDto } from './dto/mfa.dto';
import { parseDurationMs } from './duration.util';
import {
  accountLockoutPolicy,
  registerFailedAuthAttempt,
} from './account-lockout';
import { MfaService } from './mfa.service';
import { isPlatformAccountEmail, isSuperAdminEmail } from './super-admin';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from './jwt.constants';

type TokenSubject = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  authVersion: number;
};

export type SupportSessionAuthorization = {
  reason: string;
  ticketId: string;
  consentGranted: true;
  consentReference: string;
};

type SupportSessionClaims = Pick<
  SupportSessionPayload,
  | 'act'
  | 'sessionKind'
  | 'supportSessionId'
  | 'supportTicketId'
  | 'supportScope'
>;

type SupportJournalEntry = {
  id: string;
  action: string;
  userId: string | null;
  metadata: unknown;
};

/**
 * Resposta ÚNICA para todo caminho de credencial recusada. Antes, o caminho de
 * ativação pendente devolvia 'Credenciais invalidas' (sem acento) enquanto os
 * demais devolviam 'Credenciais inválidas' — um corpo distinguível byte a byte
 * que revelava "esta conta existe e nunca foi ativada", justamente o alvo mais
 * fácil: sem MFA e sem titular observando. O motivo real vive no AuditLog.
 */
const INVALID_CREDENTIALS = 'Credenciais inválidas';

/**
 * Hash Argon2id descartável, gerado uma vez por processo, usado para pagar o
 * MESMO custo de verificação quando não há senha real para conferir.
 *
 * Sem isto, e-mail inexistente responde em ~1ms (uma query indexada) enquanto
 * senha errada responde em ~50-200ms (o KDF). Uma ordem de magnitude é
 * mensurável pela rede com poucas amostras e enumera o domínio inteiro —
 * uniformizar só a mensagem (acima) não fecha o vazamento.
 */
let decoyPasswordHash: Promise<string> | null = null;
function decoyHash(): Promise<string> {
  decoyPasswordHash ??= argon2.hash(randomBytes(32).toString('hex'));
  return decoyPasswordHash;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditLogService: AuditLogService,
    private readonly prisma: PrismaService,
    private readonly mfaService: MfaService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  /**
   * Registra uma tentativa de login malsucedida.
   * - Conta existente: grava na trilha de auditoria (tem tenantId/userId).
   * - E-mail desconhecido: só log de aplicação (sem tenant para amarrar a auditoria).
   */
  private async logFailedLogin(
    email: string,
    reason: string,
    ip?: string,
    user?: { id: string; tenantId: string; branchId: string | null } | null,
  ) {
    authSecuritySignals.record('login_failure');
    if (reason === 'invalid_password_lockout')
      authSecuritySignals.record('account_lockout');
    const emailRef = this.identityRef(email);
    const ipRef = ip ? this.identityRef(ip) : null;
    this.logger.warn(
      JSON.stringify({ event: 'auth.login_failed', reason, emailRef, ipRef }),
    );
    if (!user) return;
    await this.auditLogService
      .create({
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.id,
        action: 'auth.login_failed',
        entity: 'auth',
        entityId: user.id,
        metadata: { emailRef, reason, ipRef },
      })
      .catch(() => {
        /* auditoria é best-effort — nunca deve quebrar o fluxo de login */
      });
  }

  /**
   * Incrementa o contador de senha errada e, no limite, arma o lockout da
   * conta. O contador é best-effort: falha de banco aqui nunca transforma o
   * 401 em 500. O rate-limit por IP (5/min) segue como primeira barreira.
   *
   * A implementacao mora em `account-lockout.ts` desde 02/09/2026, porque o
   * segundo fator (`MfaService`) passou a usar o MESMO contador e o mesmo
   * teto: uma copia aqui e outra la divergiriam no dia em que o teto mudasse.
   */
  private async registerFailedPasswordAttempt(
    user: { id: string; tenantId: string; branchId: string | null },
    email: string,
    ip?: string,
  ) {
    const { lockedNow } = await registerFailedAuthAttempt(
      this.prisma,
      accountLockoutPolicy(this.configService),
      user,
    );

    await this.logFailedLogin(
      email,
      lockedNow ? 'invalid_password_lockout' : 'invalid_password',
      ip,
      user,
    );
  }

  private async signAccessToken(
    subject: TokenSubject,
    secondFactor?: { verifiedAt: number },
    supportSession?: SupportSessionClaims,
    expiresInOverride?: SignOptions['expiresIn'],
  ) {
    const payload: JwtPayload = {
      sub: subject.id,
      tenantId: subject.tenantId,
      branchId: subject.branchId,
      email: subject.email,
      authVersion: subject.authVersion,
      amr: secondFactor ? ['pwd', 'mfa'] : ['pwd'],
      ...(secondFactor ? { mfaVerifiedAt: secondFactor.verifiedAt } : {}),
      ...(supportSession ?? {}),
    };

    const expiresIn =
      expiresInOverride ??
      (this.configService.get<string>(
        'JWT_ACCESS_EXPIRES_IN',
        '15m',
      ) as SignOptions['expiresIn']);

    return this.jwtService.signAsync(payload, {
      secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn,
      // Separate legitimate sessions issued for the same account in the same
      // second; authenticated rate limits fingerprint the complete token.
      jwtid: randomUUID(),
    });
  }

  /** sha256 determinístico: o refresh token é aleatório de alta entropia. */
  private hashRefreshToken(raw: string) {
    return createHash('sha256').update(raw).digest('hex');
  }

  private refreshTtlMs() {
    return parseDurationMs(
      this.configService.get<string>('JWT_REFRESH_EXPIRES_IN', '7d'),
      7 * 24 * 60 * 60 * 1000,
    );
  }

  /** User is always locked before RefreshToken, including revocation paths. */
  private async assertSessionGeneration(
    tx: Prisma.TransactionClient,
    subject: TokenSubject,
  ) {
    const [user] = await tx.$queryRaw<
      Array<{
        authVersion: number;
        status: string;
        passwordConfiguredAt: Date | null;
        provisionalPasswordAt: Date | null;
      }>
    >(Prisma.sql`
      SELECT "authVersion", "status"::text AS "status",
        "passwordConfiguredAt", "provisionalPasswordAt"
      FROM "User"
      WHERE "id" = ${subject.id} AND "tenantId" = ${subject.tenantId}
      FOR UPDATE
    `);
    if (
      !user ||
      user.status !== UserStatus.ACTIVE ||
      user.authVersion !== subject.authVersion ||
      hasExpiredProvisionalCredential(user)
    ) {
      throw new UnauthorizedException('Sessão revogada.');
    }
  }

  /** Only called after the generation check, on the same locked transaction. */
  private async issueRefreshToken(
    tx: Prisma.TransactionClient,
    subject: TokenSubject,
  ) {
    const raw = randomBytes(48).toString('hex');
    await tx.refreshToken.create({
      data: {
        userId: subject.id,
        authVersion: subject.authVersion,
        tokenHash: this.hashRefreshToken(raw),
        expiresAt: new Date(Date.now() + this.refreshTtlMs()),
      },
    });
    return raw;
  }

  private async issueSession(
    subject: TokenSubject,
    mfa?: { verifiedAt: number },
  ) {
    // Signing can yield. Do not hold a DB lock while it runs, and never adopt
    // a newer generation than the password/factor that was verified.
    const accessToken = await this.signAccessToken(subject, mfa);
    const refreshToken = await this.prisma.$transaction(async (tx) => {
      await this.assertSessionGeneration(tx, subject);
      return this.issueRefreshToken(tx, subject);
    });
    return { accessToken, refreshToken };
  }

  async login(email: string, password: string, remember = false, ip?: string) {
    const user = await this.usersService.findByEmail(email);

    if (!user) {
      // Paga o custo do KDF mesmo sem usuário: o tempo de resposta não pode
      // revelar a existência da conta. O resultado é deliberadamente ignorado.
      await argon2.verify(await decoyHash(), password).catch(() => false);
      await this.logFailedLogin(email, 'unknown_email', ip);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    // A busca global por e-mail termina aqui. Toda leitura/escrita seguinte já
    // pertence inequivocamente ao tenant da identidade resolvida.
    this.tenantContext.bindAuthenticatedTenant(user.tenantId, user.branchId);

    // Lockout por conta: checado ANTES de verificar a senha para que, durante
    // a janela de bloqueio, o atacante não receba feedback de acerto/erro.
    if (user.loginLockedUntil && user.loginLockedUntil.getTime() > Date.now()) {
      await this.logFailedLogin(email, 'account_locked', ip, user);
      throw new UnauthorizedException(
        'Conta temporariamente bloqueada por excesso de tentativas. Tente novamente mais tarde.',
      );
    }

    /*
     * DOIS SIGNIFICADOS PARA O MESMO NULO, e a porta precisa separa-los.
     *
     * `passwordConfiguredAt` nulo sempre significou "o TITULAR nao escolheu
     * senha nenhuma", e a porta ficava fechada: uma identidade convidada existe
     * para RBAC e auditoria, e o unico caminho valido e o link de ativacao.
     *
     * Desde que a plataforma pode ENTREGAR a primeira credencial de um cliente
     * (`POST /platform/users/:id/password`), o nulo passou a admitir um segundo
     * caso: existe senha, ela e conhecida, e a troca esta pendente. Esse caso —
     * e SOMENTE ele, marcado por `provisionalPasswordAt` — abre a porta.
     *
     * A janela e curta de proposito (`provisional-credential.ts`): vencida, a
     * porta volta a fechar sozinha, e o compartilhamento do segredo entre
     * operador e cliente tem fim sem depender de ninguem lembrar.
     */
    if (user.passwordConfiguredAt === null) {
      const verdict = provisionalCredentialVerdict(user.provisionalPasswordAt);
      if (verdict !== 'USABLE') {
        // Mesmo custo e mesma resposta do caminho de senha errada: nem a
        // identidade convidada nem a credencial vencida podem ser
        // distinguiveis de uma conta inexistente ou ativa. A distincao entre
        // as duas vive na trilha, que so quem esta autenticado le.
        await argon2.verify(await decoyHash(), password).catch(() => false);
        await this.logFailedLogin(
          email,
          verdict === 'EXPIRED'
            ? 'provisional_credential_expired'
            : 'activation_pending',
          ip,
          user,
        );
        throw new UnauthorizedException(INVALID_CREDENTIALS);
      }
    }

    const passwordIsValid = await argon2.verify(user.passwordHash, password);

    if (!passwordIsValid) {
      await this.registerFailedPasswordAttempt(user, email, ip);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (user.failedLoginAttempts > 0 || user.loginLockedUntil) {
      await this.prisma.user
        .update({
          where: { id: user.id },
          data: { failedLoginAttempts: 0, loginLockedUntil: null },
        })
        .catch(() => {
          /* reset do contador é best-effort — nunca bloqueia um login válido */
        });
    }

    if (user.status !== 'ACTIVE') {
      await this.logFailedLogin(email, 'inactive_user', ip, user);
      throw new UnauthorizedException('Usuário inativo ou bloqueado');
    }

    const mfaChallenge = await this.mfaService.createLoginChallenge(
      user,
      remember,
      ip,
    );
    if (mfaChallenge) {
      return {
        mfaRequired: true as const,
        ...mfaChallenge,
      };
    }

    const { accessToken, refreshToken } = await this.issueSession(user);
    const authUser = await this.usersService.findAuthUserById(user.id);

    await this.auditLogService
      .create({
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.id,
        action: 'auth.login',
        entity: 'auth',
        entityId: user.id,
        metadata: {
          emailRef: this.identityRef(user.email),
          ipRef: ip ? this.identityRef(ip) : null,
        },
      })
      .catch(() => {
        /* auditoria é best-effort */
      });

    return {
      mfaRequired: false as const,
      accessToken,
      refreshToken,
      user: authUser
        ? {
            ...authUser,
            isSuperAdmin: isSuperAdminEmail(
              authUser.email,
              this.configService.get<string>('SUPER_ADMIN_EMAILS'),
            ),
            /*
             * O CONTRATO DA TROCA PENDENTE.
             *
             * Verdadeiro enquanto a senha em uso foi ENTREGUE pela plataforma e
             * o titular ainda nao escolheu a dele. A tela usa isto para levar a
             * pessoa direto a troca; o servidor nao depende disso para nada —
             * quem fecha a janela e o prazo da credencial provisoria, do lado
             * de ca, e nao a boa vontade do cliente.
             */
            mustChangePassword: mustChangePassword(user),
          }
        : authUser,
    };
  }

  async completeMfaLogin(challengeToken: string, factor: VerifyMfaFactorDto) {
    const completed = await this.tenantContext.runWithSystemScope(
      {
        name: 'identity-resolution',
        owner: 'AuthService.resolveIdentity',
        reason: 'Consumir desafio MFA global antes de conhecer o tenant',
      },
      () => this.mfaService.completeLoginChallenge(challengeToken, factor),
    );
    this.tenantContext.bindAuthenticatedTenant(
      completed.user.tenantId,
      completed.user.branchId,
    );
    const { accessToken, refreshToken } = await this.issueSession(
      completed.user,
      { verifiedAt: completed.verifiedAt },
    );
    const authUser = await this.usersService.findAuthUserById(
      completed.user.id,
    );
    if (!authUser) {
      throw new UnauthorizedException('Sessão revogada.');
    }

    return {
      accessToken,
      refreshToken,
      remember: completed.remember,
      user: {
        ...authUser,
        isSuperAdmin: isSuperAdminEmail(
          authUser.email,
          this.configService.get<string>('SUPER_ADMIN_EMAILS'),
        ),
      },
    };
  }

  async stepUp(actor: JwtPayload, factor: VerifyMfaFactorDto) {
    requireDirectAccountSession(actor);
    const authUser = await this.usersService.findAuthUserById(actor.sub);
    if (
      !authUser ||
      authUser.tenantId !== actor.tenantId ||
      authUser.branchId !== actor.branchId ||
      authUser.email.toLowerCase() !== actor.email.toLowerCase() ||
      authUser.authVersion !== actor.authVersion
    ) {
      throw new UnauthorizedException('Sessão revogada.');
    }

    const { verifiedAt } = await this.mfaService.stepUp(actor, factor);
    return {
      accessToken: await this.signAccessToken(authUser, { verifiedAt }),
      verifiedAt,
    };
  }

  /**
   * Impersonação access-only, curta e não renovável. O refresh do operador não
   * é substituído nem associado ao alvo; renovar a sessão encerra o acesso de
   * suporte e volta ao ator real.
   */
  async impersonate(
    targetUserId: string,
    actor: JwtPayload,
    authorization: SupportSessionAuthorization,
  ) {
    const grant = this.normalizeSupportAuthorization(authorization);
    const target = await this.tenantContext.runWithSystemScope(
      {
        name: 'identity-resolution',
        owner: 'AuthService.resolveIdentity',
        reason: 'Resolver o sujeito global da sessao de suporte',
      },
      () =>
        this.prisma.user.findUnique({
          where: { id: targetUserId },
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            email: true,
            name: true,
            status: true,
            authVersion: true,
          },
        }),
    );

    if (!target) {
      throw new UnauthorizedException('Usuário alvo não encontrado.');
    }

    if (target.status !== 'ACTIVE') {
      throw new UnauthorizedException('Usuario alvo inativo ou bloqueado.');
    }

    /*
     * Uma sessão impersonada jamais pode nascer com privilégio de plataforma.
     * Isso também evita encadear impersonações entre super-admins.
     *
     * `isPlatformAccountEmail`, e NÃO `isSuperAdminEmail`, desde 30/08/2026:
     * esta pergunta é "é conta de plataforma?" e precisa ser CEGA ao prazo da
     * concessão. Com o predicado que vence, a conta de um super-admin recém
     * expirado deixaria de ser recusada aqui e viraria alvo legítimo de
     * impersonação — o prazo, que existe para reduzir poder, teria aberto um
     * caminho de escalonamento que não existia antes dele. Ver o cabeçalho de
     * `super-admin.ts`.
     */
    if (
      isPlatformAccountEmail(
        target.email,
        this.configService.get<string>('SUPER_ADMIN_EMAILS'),
      )
    ) {
      throw new ForbiddenException(
        'Contas da plataforma não podem ser impersonadas.',
      );
    }

    // A sessão nasce marcada com o ator real. Sem isso, qualquer leitura fica
    // indistinguível de uma ação do próprio cliente.
    const ttlSeconds = this.configService.get<number>(
      'IMPERSONATION_ACCESS_TTL_SECONDS',
      300,
    );
    const supportSessionId = randomUUID();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1_000);
    const accessToken = await this.signAccessToken(
      target,
      undefined,
      {
        act: { sub: actor.sub },
        sessionKind: 'SUPPORT',
        supportSessionId,
        supportTicketId: grant.ticketId,
        supportScope: 'READ_ONLY',
      },
      `${ttlSeconds}s` as SignOptions['expiresIn'],
    );

    // O START é ao mesmo tempo auditoria e journal de autorização. Falha
    // fechada: sem registro consultável, o token nunca chega ao navegador.
    await this.tenantContext.runWithTenantScope(
      {
        tenantId: target.tenantId,
        branchId: target.branchId,
        source: 'http-jwt',
      },
      () =>
        this.auditLogService.create({
          tenantId: target.tenantId,
          branchId: target.branchId,
          userId: actor.sub,
          action: 'platform.support_session_started',
          entity: 'SupportSession',
          entityId: supportSessionId,
          metadata: {
            supportSessionId,
            actorUserId: actor.sub,
            actorTenantId: actor.tenantId,
            actorAuthVersion: actor.authVersion,
            subjectUserId: target.id,
            actorEmailRef: this.identityRef(actor.email),
            subjectEmailRef: this.identityRef(target.email),
            ticketId: grant.ticketId,
            reason: grant.reason,
            consentGranted: true,
            consentReference: grant.consentReference,
            consentRecordedAt: new Date().toISOString(),
            expiresAt: expiresAt.toISOString(),
            scope: 'READ_ONLY',
          },
        }),
    );

    return {
      accessToken,
      expiresInSeconds: ttlSeconds,
      user: { id: target.id, name: target.name, email: target.email },
      supportSession: {
        id: supportSessionId,
        actorUserId: actor.sub,
        subjectUserId: target.id,
        ticketId: grant.ticketId,
        expiresAt: expiresAt.toISOString(),
        scope: 'READ_ONLY' as const,
      },
    };
  }

  /**
   * Valida o journal em toda request support. O exp assinado é apenas uma das
   * travas: START, ausência de STOP e expiresAt persistido também precisam
   * conferir antes de o JwtAuthGuard vincular o tenant ao request.
   */
  async assertSupportSessionActive(payload: SupportSessionPayload) {
    const now = Date.now();
    if (payload.exp * 1_000 <= now) {
      throw new UnauthorizedException('Sessão de suporte encerrada.');
    }

    const journal = await this.readSupportSessionJournal(payload);
    const start = this.matchingSupportStart(payload, journal);
    const persistedExpiry = this.supportExpiry(start?.metadata);
    const stopped = journal.some(
      (entry) => entry.action === 'platform.support_session_stopped',
    );

    if (!start || !persistedExpiry || persistedExpiry <= now || stopped) {
      throw new UnauthorizedException('Sessão de suporte encerrada.');
    }

    if (!(await this.isCurrentSupportActor(payload.act.sub, start.metadata))) {
      throw new UnauthorizedException('Sessão de suporte encerrada.');
    }
  }

  /**
   * Revoga somente o supportSessionId apresentado. Não consulta nem altera
   * RefreshToken/User/authVersion do sujeito ou do ator.
   */
  async stopSupportSessionFromAccessToken(
    rawAccessToken: string | undefined,
    reason: 'explicit_stop' | 'logout' | 'refresh',
  ) {
    const payload = await this.verifySupportTokenForStop(rawAccessToken);
    if (!payload) return false;

    return this.tenantContext.runWithTenantScope(
      {
        tenantId: payload.tenantId,
        branchId: payload.branchId,
        source: 'http-jwt',
      },
      async () => {
        let journal = await this.readSupportSessionJournalWithinTenant(payload);
        const start = this.matchingSupportStart(payload, journal);
        if (!start) {
          throw new UnauthorizedException('Sessão de suporte inválida.');
        }

        if (
          journal.some(
            (entry) => entry.action === 'platform.support_session_stopped',
          )
        ) {
          return true;
        }

        try {
          await this.auditLogService.create({
            // O id determinístico torna retries concorrentes idempotentes entre
            // réplicas sem introduzir estado em memória ou alterar o schema.
            id: payload.supportSessionId,
            tenantId: payload.tenantId,
            branchId: payload.branchId,
            userId: payload.act.sub,
            action: 'platform.support_session_stopped',
            entity: 'SupportSession',
            entityId: payload.supportSessionId,
            metadata: {
              supportSessionId: payload.supportSessionId,
              actorUserId: payload.act.sub,
              subjectUserId: payload.sub,
              ticketId: payload.supportTicketId,
              reason,
              stoppedAt: new Date().toISOString(),
            },
          });
        } catch (error) {
          // Outra réplica pode ter vencido a corrida pelo mesmo id. Só absorve a
          // falha se o STOP realmente estiver persistido; qualquer outra falha
          // continua fechando o fluxo.
          journal = await this.readSupportSessionJournalWithinTenant(payload);
          if (
            journal.some(
              (entry) => entry.action === 'platform.support_session_stopped',
            )
          ) {
            return true;
          }
          throw error;
        }

        return true;
      },
    );
  }

  private normalizeSupportAuthorization(
    authorization: SupportSessionAuthorization,
  ): SupportSessionAuthorization {
    const reason = authorization?.reason?.trim();
    const ticketId = authorization?.ticketId?.trim();
    const consentReference = authorization?.consentReference?.trim();
    const validTicket =
      typeof ticketId === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._/-]{2,79}$/.test(ticketId);

    if (
      typeof reason !== 'string' ||
      reason.length < 12 ||
      reason.length > 500 ||
      !validTicket ||
      authorization?.consentGranted !== true ||
      typeof consentReference !== 'string' ||
      consentReference.length < 4 ||
      consentReference.length > 160
    ) {
      throw new BadRequestException({
        code: 'SUPPORT_SESSION_AUTHORIZATION_REQUIRED',
        message:
          'Ticket, motivo e referência de consentimento são obrigatórios.',
      });
    }

    return {
      reason,
      ticketId,
      consentGranted: true,
      consentReference,
    };
  }

  private async verifySupportTokenForStop(rawAccessToken?: string) {
    if (!rawAccessToken) return null;

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(rawAccessToken, {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        ignoreExpiration: true,
      });
    } catch {
      return null;
    }

    return isSupportSessionPayload(payload) ? payload : null;
  }

  private readSupportSessionJournal(payload: SupportSessionPayload) {
    return this.tenantContext.runWithTenantScope(
      {
        tenantId: payload.tenantId,
        branchId: payload.branchId,
        source: 'http-jwt',
      },
      () => this.readSupportSessionJournalWithinTenant(payload),
    );
  }

  private async readSupportSessionJournalWithinTenant(
    payload: SupportSessionPayload,
  ): Promise<SupportJournalEntry[]> {
    const entries = await this.prisma.auditLog.findMany({
      where: {
        tenantId: payload.tenantId,
        entity: 'SupportSession',
        entityId: payload.supportSessionId,
        action: {
          in: [
            'platform.support_session_started',
            'platform.support_session_stopped',
          ],
        },
      },
      select: { id: true, action: true, userId: true, metadata: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return entries;
  }

  private matchingSupportStart(
    payload: SupportSessionPayload,
    journal: SupportJournalEntry[],
  ) {
    return journal.find((entry) => {
      if (
        entry.action !== 'platform.support_session_started' ||
        entry.userId !== payload.act.sub
      ) {
        return false;
      }
      const metadata = this.jsonObject(entry.metadata);
      return (
        metadata?.supportSessionId === payload.supportSessionId &&
        metadata.actorUserId === payload.act.sub &&
        metadata.subjectUserId === payload.sub &&
        metadata.ticketId === payload.supportTicketId &&
        metadata.scope === payload.supportScope
      );
    });
  }

  private supportExpiry(metadata: unknown) {
    const expiresAt = this.jsonObject(metadata)?.expiresAt;
    if (typeof expiresAt !== 'string') return null;
    const value = Date.parse(expiresAt);
    return Number.isFinite(value) ? value : null;
  }

  private async isCurrentSupportActor(actorUserId: string, metadata: unknown) {
    const journal = this.jsonObject(metadata);
    const actorAuthVersion = journal?.actorAuthVersion;
    const actorTenantId = journal?.actorTenantId;
    if (
      !Number.isInteger(actorAuthVersion) ||
      typeof actorTenantId !== 'string' ||
      actorTenantId.length === 0
    ) {
      return false;
    }

    const actor = await this.tenantContext.runWithSystemScope(
      {
        name: 'identity-resolution',
        owner: 'AuthService.resolveIdentity',
        reason: 'Revalidar o ator da sessao support antes da leitura',
      },
      () =>
        this.prisma.user.findUnique({
          where: { id: actorUserId, tenantId: actorTenantId },
          select: { status: true, authVersion: true, email: true },
        }),
    );

    return (
      actor?.status === 'ACTIVE' &&
      actor.authVersion === actorAuthVersion &&
      isSuperAdminEmail(
        actor.email,
        this.configService.get<string>('SUPER_ADMIN_EMAILS'),
      )
    );
  }

  private jsonObject(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  /**
   * Rotação de refresh token: valida o token cru, revoga o antigo e emite um par
   * novo. Token inválido/expirado/revogado → 401.
   */
  async refresh(rawRefreshToken: string | undefined) {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Sessão expirada');
    }

    const tokenHash = this.hashRefreshToken(rawRefreshToken);
    // Busca SEM filtrar por revogado: um token já rotacionado sendo reapresentado
    // é a única evidência de roubo que este fluxo produz, e o filtro a descartava.
    const stored = await this.tenantContext.runWithSystemScope(
      {
        name: 'identity-resolution',
        owner: 'AuthService.resolveIdentity',
        reason: 'Resolver o refresh token global antes de conhecer seu tenant',
      },
      () =>
        this.prisma.refreshToken.findFirst({
          where: { tokenHash },
          include: { user: { select: { tenantId: true, branchId: true } } },
        }),
    );

    if (!stored || stored.authVersion < 1) {
      throw new UnauthorizedException('Sessão expirada');
    }

    if (stored.revokedAt) {
      // REUSO DETECTADO. Ou o legítimo repetiu um token já trocado (raro, e
      // inofensivo perder a sessão), ou alguém está usando um token roubado em
      // paralelo. Não dá para distinguir — então derrubamos a família inteira.
      await this.revokeAllSessions(
        stored.userId,
        'auth.refresh_reuse_detected',
      );
      throw new UnauthorizedException('Sessão expirada');
    }

    if (stored.expiresAt <= new Date()) {
      throw new UnauthorizedException('Sessão expirada');
    }

    // O refresh token herdou seu tenant da relação obrigatória com User.
    // A partir daqui, inclusive no caminho de limpeza de usuário inativo,
    // toda mutação volta ao TenantScope normal.
    this.tenantContext.bindAuthenticatedTenant(
      stored.user.tenantId,
      stored.user.branchId,
    );

    // findAuthUserById devolve null se o usuário foi desativado/bloqueado.
    const authUser = await this.usersService.findAuthUserById(stored.userId);
    if (!authUser || stored.authVersion !== authUser.authVersion) {
      await this.prisma.refreshToken.deleteMany({ where: { tokenHash } });
      throw new UnauthorizedException('Sessão expirada');
    }
    this.tenantContext.bindAuthenticatedTenant(
      authUser.tenantId,
      authUser.branchId,
    );

    // Rotaciona com compare-and-SET: continua atômico (refresh concorrente vira
    // 401, não 500), mas MARCA em vez de apagar — é a marca que permite detectar
    // reuso no futuro. Apagar destruía a evidência.
    const accessToken = await this.signAccessToken(authUser);
    const refreshToken = await this.prisma.$transaction(async (tx) => {
      await this.assertSessionGeneration(tx, authUser);
      const rotated = await tx.refreshToken.updateMany({
        where: {
          id: stored.id,
          tokenHash,
          authVersion: authUser.authVersion,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date() },
      });
      if (rotated.count !== 1) {
        throw new UnauthorizedException('Sessão expirada');
      }
      // CAS and successor commit together. A failed create leaves the old
      // token usable; revocation cannot interleave between these two writes.
      return this.issueRefreshToken(tx, authUser);
    });

    // Limpeza oportunista: marcar em vez de apagar faria a tabela crescer sem
    // teto. Só remove o que já expirou e não serve mais nem como evidência.
    await this.prisma.refreshToken
      .deleteMany({
        where: {
          userId: stored.userId,
          expiresAt: { lt: new Date(Date.now() - this.refreshTtlMs()) },
        },
      })
      .catch(() => {
        /* melhor-esforço: limpeza nunca derruba um refresh válido */
      });

    return {
      accessToken,
      refreshToken,
      user: authUser
        ? {
            ...authUser,
            isSuperAdmin: isSuperAdminEmail(
              authUser.email,
              this.configService.get<string>('SUPER_ADMIN_EMAILS'),
            ),
          }
        : authUser,
    };
  }

  /**
   * Derruba TODAS as sessões do usuário: apaga os refresh tokens e incrementa
   * `authVersion`, o que invalida na hora todo access token já emitido (o
   * JwtAuthGuard compara a versão contra o banco a cada requisição).
   *
   * Usado pelo logout e pela detecção de reuso de refresh token. No segundo
   * caso a auditoria é obrigatória: é o único registro de que houve suspeita de
   * credencial roubada.
   */
  private async revokeAllSessions(userId: string, auditAction?: string) {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'identity-resolution',
        owner: 'AuthService.resolveIdentity',
        reason: 'Revogar globalmente todas as sessões de uma identidade',
      },
      () => this.revokeAllSessionsWithinSystemScope(userId, auditAction),
    );
  }

  private async revokeAllSessionsWithinSystemScope(
    userId: string,
    auditAction?: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { authVersion: { increment: 1 } },
      });
      await tx.refreshToken.deleteMany({ where: { userId } });
    });

    if (!auditAction) return;
    if (auditAction === 'auth.refresh_reuse_detected')
      authSecuritySignals.record('refresh_reuse');

    const user = await this.prisma.user
      .findUnique({
        where: { id: userId },
        select: { tenantId: true, branchId: true },
      })
      .catch(() => null);
    if (!user) return;

    await this.auditLogService
      .create({
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId,
        action: auditAction,
        entity: 'auth',
        entityId: userId,
        metadata: {
          reason:
            'refresh token ja rotacionado foi reapresentado; todas as sessoes foram revogadas',
        },
      })
      .catch(() => {
        /* auditoria é best-effort — nunca impede a revogação em si */
      });
  }

  async logout(rawRefreshToken: string | undefined) {
    if (rawRefreshToken) {
      const tokenHash = this.hashRefreshToken(rawRefreshToken);
      const stored = await this.tenantContext.runWithSystemScope(
        {
          name: 'identity-resolution',
          owner: 'AuthService.resolveIdentity',
          reason: 'Resolver o refresh token global apresentado no logout',
        },
        () =>
          this.prisma.refreshToken.findFirst({
            where: { tokenHash },
            select: { userId: true },
          }),
      );

      if (stored) {
        // Logout é global e deliberadamente invalida JWTs e refresh tokens de
        // todas as sessões do usuário. Sessões por dispositivo virão depois.
        await this.revokeAllSessions(stored.userId);
      }
    }
    return { success: true };
  }

  async getMe(payload: JwtPayload) {
    const user = await this.usersService.findAuthUserById(payload.sub);

    if (!user) {
      throw new UnauthorizedException('Usuário não encontrado');
    }

    const supportSession = isSupportSessionPayload(payload)
      ? {
          id: payload.supportSessionId,
          actorUserId: payload.act.sub,
          subjectUserId: payload.sub,
          subjectName: user.name,
          subjectEmail: user.email,
          ticketId: payload.supportTicketId,
          expiresAt: new Date(payload.exp * 1_000).toISOString(),
          scope: payload.supportScope,
        }
      : undefined;

    /*
     * A TROCA PENDENTE PRECISA SOBREVIVER AO RECARREGAMENTO DA PAGINA.
     *
     * `mustChangePassword` nasce na resposta do login, e uma tela que so o
     * lesse ali perderia o aviso no primeiro F5 — justamente na sessao em que
     * a senha ainda e a que o operador da plataforma digitou. A leitura extra
     * e por chave composta (tenant + id) e traz dois timestamps.
     *
     * Durante uma sessao de suporte o sujeito e o CLIENTE, e a resposta e sobre
     * ele: o operador nao pode ser levado a trocar a senha de quem esta
     * impersonando (e `requireDirectAccountSession` ja recusa isso na rota).
     */
    const credential = await this.prisma.user.findUnique({
      where: { tenantId_id: { tenantId: user.tenantId, id: user.id } },
      select: { passwordConfiguredAt: true, provisionalPasswordAt: true },
    });

    return {
      ...user,
      isSuperAdmin: isSuperAdminEmail(
        user.email,
        this.configService.get<string>('SUPER_ADMIN_EMAILS'),
      ),
      mustChangePassword: credential ? mustChangePassword(credential) : false,
      ...(supportSession ? { supportSession } : {}),
    };
  }

  private identityRef(value: string) {
    return pseudonymousOperationalRef(
      value,
      this.configService.get<string>('LOG_PSEUDONYM_KEY'),
    );
  }
}
