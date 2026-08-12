import {
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import type { SignOptions } from 'jsonwebtoken';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { UsersService } from '../users/users.service';
import type { JwtPayload } from './auth.types';
import type { VerifyMfaFactorDto } from './dto/mfa.dto';
import { parseDurationMs } from './duration.util';
import { MfaService } from './mfa.service';
import { isSuperAdminEmail } from './super-admin';

type TokenSubject = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  authVersion: number;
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
    this.logger.warn(
      `Login falhou (${reason}) para "${email}" de ${ip ?? '?'}`,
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
        metadata: { email, reason, ip: ip ?? null },
      })
      .catch(() => {
        /* auditoria é best-effort — nunca deve quebrar o fluxo de login */
      });
  }

  /**
   * Incrementa o contador de senha errada e, no limite, arma o lockout da
   * conta. O contador é best-effort: falha de banco aqui nunca transforma o
   * 401 em 500. O rate-limit por IP (5/min) segue como primeira barreira.
   */
  private async registerFailedPasswordAttempt(
    user: { id: string; tenantId: string; branchId: string | null },
    email: string,
    ip?: string,
  ) {
    const maxAttempts = this.configService.get<number>(
      'LOGIN_LOCKOUT_MAX_ATTEMPTS',
      10,
    );
    const lockMinutes = this.configService.get<number>(
      'LOGIN_LOCKOUT_DURATION_MINUTES',
      15,
    );

    let lockedNow = false;
    try {
      const updated = await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: { increment: 1 } },
        select: { failedLoginAttempts: true },
      });
      if (updated.failedLoginAttempts >= maxAttempts) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginAttempts: 0,
            loginLockedUntil: new Date(Date.now() + lockMinutes * 60_000),
          },
        });
        lockedNow = true;
      }
    } catch {
      /* best-effort */
    }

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
    actOnBehalfOf?: { sub: string; email: string },
  ) {
    const payload: JwtPayload = {
      sub: subject.id,
      tenantId: subject.tenantId,
      branchId: subject.branchId,
      email: subject.email,
      authVersion: subject.authVersion,
      amr: secondFactor ? ['pwd', 'mfa'] : ['pwd'],
      ...(secondFactor ? { mfaVerifiedAt: secondFactor.verifiedAt } : {}),
      ...(actOnBehalfOf ? { act: actOnBehalfOf } : {}),
    };

    const expiresIn = this.configService.get<string>(
      'JWT_ACCESS_EXPIRES_IN',
      '15m',
    ) as SignOptions['expiresIn'];

    return this.jwtService.signAsync(payload, {
      secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn,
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

  /** Gera, persiste (hash) e devolve o refresh token cru. */
  private async issueRefreshToken(userId: string) {
    const raw = randomBytes(48).toString('hex');
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: this.hashRefreshToken(raw),
        expiresAt: new Date(Date.now() + this.refreshTtlMs()),
      },
    });
    return raw;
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
    this.tenantContext.bindTenant(user.tenantId);

    // Lockout por conta: checado ANTES de verificar a senha para que, durante
    // a janela de bloqueio, o atacante não receba feedback de acerto/erro.
    if (user.loginLockedUntil && user.loginLockedUntil.getTime() > Date.now()) {
      await this.logFailedLogin(email, 'account_locked', ip, user);
      throw new UnauthorizedException(
        'Conta temporariamente bloqueada por excesso de tentativas. Tente novamente mais tarde.',
      );
    }

    // Uma identidade convidada existe para permitir RBAC/auditoria, mas ainda
    // nao possui credencial escolhida pelo titular. Nao conte a tentativa como
    // senha errada: o unico caminho valido e o link de ativacao.
    if (user.passwordConfiguredAt === null) {
      // Mesmo custo e mesma resposta do caminho de senha errada: uma identidade
      // convidada nao pode ser distinguivel de uma inexistente nem de uma ativa.
      await argon2.verify(await decoyHash(), password).catch(() => false);
      await this.logFailedLogin(email, 'activation_pending', ip, user);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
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

    const accessToken = await this.signAccessToken(user);
    const refreshToken = await this.issueRefreshToken(user.id);
    const authUser = await this.usersService.findAuthUserById(user.id);

    await this.auditLogService
      .create({
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.id,
        action: 'auth.login',
        entity: 'auth',
        entityId: user.id,
        metadata: { email: user.email, ip: ip ?? null },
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
    this.tenantContext.bindTenant(completed.user.tenantId);
    const accessToken = await this.signAccessToken(completed.user, {
      verifiedAt: completed.verifiedAt,
    });
    const refreshToken = await this.issueRefreshToken(completed.user.id);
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
   * Impersonação pelo super-admin: emite um par de tokens para `targetUserId`
   * (qualquer tenant). SEMPRE auditado. O controller (super-admin guard) seta os
   * cookies — o super-admin passa a "ser" o usuário até deslogar.
   */
  async impersonate(targetUserId: string, actor: JwtPayload, reason?: string) {
    const target = await this.prisma.user.findUnique({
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
    });

    if (!target) {
      throw new UnauthorizedException('Usuário alvo não encontrado.');
    }

    if (target.status !== 'ACTIVE') {
      throw new UnauthorizedException('Usuario alvo inativo ou bloqueado.');
    }

    // Uma sessão impersonada jamais pode nascer com privilégio de plataforma.
    // Isso também evita encadear impersonações entre super-admins.
    if (
      isSuperAdminEmail(
        target.email,
        this.configService.get<string>('SUPER_ADMIN_EMAILS'),
      )
    ) {
      throw new ForbiddenException(
        'Contas da plataforma não podem ser impersonadas.',
      );
    }

    // A sessão nasce marcada com o ator real. Sem isso, tudo que o super-admin
    // fizer aqui dentro fica indistinguível de ação do próprio cliente.
    const accessToken = await this.signAccessToken(target, undefined, {
      sub: actor.sub,
      email: actor.email,
    });
    const refreshToken = await this.issueRefreshToken(target.id);

    // Auditoria de acesso privilegiado é obrigatória: falha fechada.
    await this.auditLogService.create({
      tenantId: target.tenantId,
      branchId: target.branchId,
      userId: target.id,
      action: 'platform.impersonation_started',
      entity: 'User',
      entityId: target.id,
      metadata: {
        impersonatedByUserId: actor.sub,
        impersonatedByEmail: actor.email,
        targetEmail: target.email,
        reason: reason?.trim() || 'support_access',
      },
    });

    return {
      accessToken,
      refreshToken,
      user: { id: target.id, name: target.name, email: target.email },
    };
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
          include: { user: { select: { tenantId: true } } },
        }),
    );

    if (!stored) {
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
    this.tenantContext.bindTenant(stored.user.tenantId);

    // findAuthUserById devolve null se o usuário foi desativado/bloqueado.
    const authUser = await this.usersService.findAuthUserById(stored.userId);
    if (!authUser) {
      await this.prisma.refreshToken.deleteMany({ where: { tokenHash } });
      throw new UnauthorizedException('Sessão expirada');
    }
    this.tenantContext.bindTenant(authUser.tenantId);

    // Rotaciona com compare-and-SET: continua atômico (refresh concorrente vira
    // 401, não 500), mas MARCA em vez de apagar — é a marca que permite detectar
    // reuso no futuro. Apagar destruía a evidência.
    const rotated = await this.prisma.refreshToken.updateMany({
      where: {
        id: stored.id,
        tokenHash,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { revokedAt: new Date() },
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

    if (rotated.count !== 1) {
      throw new UnauthorizedException('Sessao expirada');
    }

    const accessToken = await this.signAccessToken(authUser);
    const refreshToken = await this.issueRefreshToken(authUser.id);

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
    await this.prisma.$transaction([
      this.prisma.refreshToken.deleteMany({ where: { userId } }),
      this.prisma.user.update({
        where: { id: userId },
        data: { authVersion: { increment: 1 } },
      }),
    ]);

    if (!auditAction) return;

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

  async getMe(userId: string) {
    const user = await this.usersService.findAuthUserById(userId);

    if (!user) {
      throw new UnauthorizedException('Usuário não encontrado');
    }

    return {
      ...user,
      isSuperAdmin: isSuperAdminEmail(
        user.email,
        this.configService.get<string>('SUPER_ADMIN_EMAILS'),
      ),
    };
  }
}
