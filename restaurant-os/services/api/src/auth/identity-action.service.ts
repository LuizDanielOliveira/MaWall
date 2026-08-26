import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountActionTokenType, Prisma, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { persistedIpPseudonym } from '../observability/persisted-pseudonym';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import {
  isPrivilegedRoleKey,
  privilegedPasswordVerdict,
} from './password-policy';

type TokenIssue = {
  token: string;
  expiresAt: Date;
};

const GENERIC_ACCEPTED = {
  accepted: true as const,
  message:
    'Se a conta estiver ativa, as instrucoes de recuperacao serao enviadas.',
};

/**
 * A VERDADE quando nao ha por onde enviar nada.
 *
 * O DEFEITO QUE ISTO CORRIGE (medido em 15/08/2026). Em producao,
 * `requestPasswordReset` devolvia `GENERIC_ACCEPTED` — "as instrucoes de
 * recuperacao serao enviadas" — sem emitir token, sem transportador de e-mail e
 * sem nunca ter enviado coisa alguma. Um garcom que perdesse a senha as 19h de
 * uma sexta ficava esperando um e-mail que nao existe, sem motivo para procurar
 * o gerente, ate desistir. A tela nao estava quebrada: estava MENTINDO, que e
 * pior, porque a mentira consome o tempo em que a pessoa poderia estar
 * resolvendo o problema de verdade.
 *
 * POR QUE NAO VAZA EXISTENCIA DE CONTA — a razao de `GENERIC_ACCEPTED` existir.
 * Esta resposta e devolvida ANTES de qualquer consulta, e por isso nao depende
 * do e-mail recebido: mesmo corpo, mesmo codigo e mesmo custo de tempo para uma
 * conta ativa, uma conta suspensa e um endereco inventado. Ela e MAIS uniforme
 * que a anterior, que ainda chegava a resolver tenant e usuario no caminho de
 * desenvolvimento. Honestidade e nao-enumeracao nao estavam em conflito; o que
 * havia era uma promessa desnecessaria colada numa resposta uniforme.
 *
 * A SAIDA REAL EXISTE e esta nomeada na mensagem: um usuario com `user.manage`
 * (dono ou gerente) redefine a senha em Configuracoes > Usuarios
 * (`PATCH /users/:id/password`, com step-up). Nao e um consolo — e o caminho que
 * funciona hoje, e dizer qual e ele custa a mesma linha que a mentira custava.
 *
 * QUANDO O PROVEDOR DE E-MAIL CHEGAR, esta constante para de ser alcancada: o
 * caminho passa a existir e a resposta volta a ser `GENERIC_ACCEPTED`, agora
 * verdadeira. Ate la, `accepted: false` e o contrato — a tela le o booleano e
 * nao tem como exibir "enviamos" por engano.
 */
const RECOVERY_UNAVAILABLE = {
  accepted: false as const,
  code: 'PASSWORD_RESET_EMAIL_UNAVAILABLE' as const,
  message:
    'A recuperacao por e-mail ainda nao esta ativa neste servidor. ' +
    'Peca ao dono ou ao gerente para redefinir sua senha em Configuracoes, ' +
    'na aba de usuarios.',
};

@Injectable()
export class IdentityActionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  /**
   * Persiste somente o hash. O segredo cru e devolvido uma unica vez ao fluxo
   * que fara a entrega e jamais reaparece em consultas posteriores.
   */
  async issueWithin(
    tx: Prisma.TransactionClient,
    input: {
      userId: string;
      type: AccountActionTokenType;
      createdBy?: string | null;
      requestedIp?: string | null;
    },
  ): Promise<TokenIssue> {
    // Serializa a sequencia revoke+create por usuario/tipo. Sem este lock,
    // duas emissoes concorrentes poderiam revogar o mesmo snapshot e criar
    // dois segredos simultaneamente validos.
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`identity-action-issue:${input.userId}:${input.type}`}, 0)) IS NULL AS "locked"`,
    );
    const token = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + this.ttlMs(input.type));

    await tx.accountActionToken.updateMany({
      where: {
        userId: input.userId,
        type: input.type,
        consumedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    await tx.accountActionToken.create({
      data: {
        userId: input.userId,
        type: input.type,
        tokenHash: hashToken(token),
        expiresAt,
        createdBy: input.createdBy?.trim() || null,
        /*
         * PSEUDONIMO, e nao o endereco.
         *
         * A coluna guardava o IP em texto claro enquanto, DUAS LINHAS ABAIXO,
         * a mesma informacao ja entrava na auditoria pseudonimizada
         * (`requestedIpRef`). A trilha estava certa e a tabela estava errada,
         * sobre o mesmo dado, no mesmo fluxo — a assimetria que este bloco
         * fecha.
         *
         * `null` significa NAO REGISTRADO: sem chave estavel, um pseudonimo
         * gravado nao casaria com o proximo do mesmo endereco, e a coluna
         * passaria a afirmar remetentes distintos onde ha um so.
         */
        requestedIpRef: persistedIpPseudonym(
          input.requestedIp,
          'auth.account-action',
          this.config.get<string>('LOG_PSEUDONYM_KEY'),
        ),
      },
    });

    return { token, expiresAt };
  }

  actionUrl(issue: TokenIssue, type: AccountActionTokenType) {
    const configured =
      this.config.get<string>('FRONTEND_URL') ||
      this.config.get<string>('CORS_ORIGIN') ||
      'http://localhost:5173';
    const origin = configured.split(',')[0]?.trim() || 'http://localhost:5173';
    const url = new URL('/auth/set-password', origin);
    // Fragmentos nao viajam no request HTTP e, portanto, nao contaminam logs,
    // observabilidade, caches ou o cabecalho Referer.
    url.hash = new URLSearchParams({
      token: issue.token,
      mode: type === AccountActionTokenType.OWNER_INVITE ? 'invite' : 'reset',
    }).toString();
    return url.toString();
  }

  async issuePlatformResetLink(actorEmail: string, userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      // A operacao de plataforma e deliberadamente cross-tenant. Resolva
      // primeiro a raiz global (Tenant) e, depois, leia o usuario pela chave
      // composta para que a consulta tenant-scoped nunca dependa apenas do id.
      const tenant = await tx.tenant.findFirst({
        where: { users: { some: { id: userId } } },
        select: { id: true },
      });
      if (!tenant) throw new NotFoundException('Usuario nao encontrado.');
      const user = await tx.user.findUnique({
        where: {
          tenantId_id: { tenantId: tenant.id, id: userId },
        },
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          email: true,
          status: true,
        },
      });
      if (!user) throw new NotFoundException('Usuario nao encontrado.');
      if (user.status !== UserStatus.ACTIVE) {
        throw new BadRequestException(
          'Ative o usuario antes de emitir um link de recuperacao.',
        );
      }
      const issue = await this.issueWithin(tx, {
        userId,
        type: AccountActionTokenType.PASSWORD_RESET,
        createdBy: actorEmail,
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId,
        action: 'platform.user_password_reset_link_issued',
        entity: 'User',
        entityId: userId,
        metadata: {
          actorEmailRef: this.identityRef(actorEmail),
          targetEmailRef: this.identityRef(user.email),
          expiresAt: issue.expiresAt.toISOString(),
        },
      });
      return { user, issue };
    });

    return {
      success: true as const,
      email: result.user.email,
      expiresAt: result.issue.expiresAt,
      actionUrl: this.actionUrl(
        result.issue,
        AccountActionTokenType.PASSWORD_RESET,
      ),
    };
  }

  async requestPasswordReset(email: string, requestedIp?: string) {
    // Sem um transportador de e-mail instalado, emitir um token oculto seria
    // pior que nao emitir: qualquer terceiro poderia revogar repetidamente o
    // link administrativo legitimo de outra pessoa. O fluxo publico so cria
    // token quando o preview local foi explicitamente habilitado.
    const exposePreview =
      this.config.get<string>('NODE_ENV') !== 'production' &&
      this.config.get<string>('AUTH_ACTION_LINK_DEV_EXPOSE') === 'true';
    // A regra nao mudou — continua sem emitir token sem transportador. O que
    // mudou foi a FRASE: antes esta linha afirmava um envio que nunca ocorreu.
    // O `email` e ignorado de proposito daqui para tras; ler o parametro seria
    // a unica forma de a resposta variar, e e justamente o que nao pode.
    if (!exposePreview) return RECOVERY_UNAVAILABLE;

    return this.tenantContext.runWithSystemScope(
      {
        name: 'identity-action',
        owner: 'IdentityActionService.requestPasswordReset',
        reason: 'Resolver identidade global para recuperação pública de senha',
      },
      () => this.requestPasswordResetWithinSystemScope(email, requestedIp),
    );
  }

  private async requestPasswordResetWithinSystemScope(
    email: string,
    requestedIp?: string,
  ) {
    const normalized = email.trim().toLowerCase();
    // O e-mail e globalmente unico, mas User continua sendo tenant-scoped.
    // Descubra a raiz global e confirme a identidade dentro desse tenant.
    const tenant = await this.prisma.tenant.findFirst({
      where: { users: { some: { email: normalized } } },
      select: { id: true },
    });
    const user = tenant
      ? await this.prisma.user.findFirst({
          where: { tenantId: tenant.id, email: normalized },
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            status: true,
          },
        })
      : null;

    if (!user || user.status !== UserStatus.ACTIVE) return GENERIC_ACCEPTED;

    const issue = await this.prisma.$transaction(async (tx) => {
      const issued = await this.issueWithin(tx, {
        userId: user.id,
        type: AccountActionTokenType.PASSWORD_RESET,
        requestedIp,
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.id,
        action: 'auth.password_reset_requested',
        entity: 'User',
        entityId: user.id,
        metadata: {
          expiresAt: issued.expiresAt.toISOString(),
          requestedIpRef: requestedIp ? this.identityRef(requestedIp) : null,
        },
      });
      return issued;
    });

    // Nao existe provedor de e-mail no monorepo. Em dev/test a URL pode ser
    // explicitamente exposta para provar o fluxo; em producao a resposta segue
    // generica e o endpoint administrativo entrega um link manual auditado.
    return {
      ...GENERIC_ACCEPTED,
      previewUrl: this.actionUrl(issue, AccountActionTokenType.PASSWORD_RESET),
      expiresAt: issue.expiresAt,
    };
  }

  async complete(rawToken: string, password: string) {
    const normalizedToken = rawToken.trim();
    if (!/^[A-Za-z0-9_-]{48,256}$/.test(normalizedToken)) {
      throw invalidLink();
    }
    const tokenHash = hashToken(normalizedToken);

    return this.tenantContext.runWithSystemScope(
      {
        name: 'identity-action',
        owner: 'IdentityActionService.complete',
        reason: 'Consumir token global de ativação ou recuperação de conta',
      },
      () => this.completeWithinSystemScope(tokenHash, password),
    );
  }

  private async completeWithinSystemScope(tokenHash: string, password: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`identity-action:${tokenHash}`}, 0)) IS NULL AS "locked"`,
      );
      const action = await tx.accountActionToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            include: {
              roles: { include: { role: { select: { key: true } } } },
            },
          },
        },
      });
      const now = new Date();
      if (
        !action ||
        action.consumedAt ||
        action.revokedAt ||
        action.expiresAt <= now ||
        action.user.status !== UserStatus.ACTIVE
      ) {
        throw invalidLink();
      }

      if (password.length < 8 || password.length > 128) {
        throw new BadRequestException(
          'A senha deve ter entre 8 e 128 caracteres.',
        );
      }
      const privileged = action.user.roles.some(({ role }) =>
        isPrivilegedRoleKey(role.key),
      );
      if (privileged) {
        const verdict = privilegedPasswordVerdict(password, [
          action.user.email,
          action.user.name,
        ]);
        // Corpo estruturado, e nao so a frase: a tela de ativacao liga a lista
        // de requisitos pelo CODIGO (o link de recuperacao de admin/gerente
        // tambem cai aqui, e ali a tela nao tem como saber o cargo sozinha).
        // A recusa acontece ANTES de consumir o token — senha fraca nao pode
        // queimar o convite e deixar o dono sem caminho de volta.
        if (verdict) {
          throw new BadRequestException({
            statusCode: 400,
            code: verdict.code,
            message: verdict.message,
            requirements: verdict.requirements,
          });
        }
      }

      const consumed = await tx.accountActionToken.updateMany({
        where: {
          id: action.id,
          consumedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) throw invalidLink();

      const passwordHash = await argon2.hash(password);
      await tx.user.update({
        where: {
          tenantId_id: {
            tenantId: action.user.tenantId,
            id: action.userId,
          },
        },
        data: {
          passwordHash,
          passwordConfiguredAt: now,
          authVersion: { increment: 1 },
          failedLoginAttempts: 0,
          loginLockedUntil: null,
        },
      });
      await tx.refreshToken.deleteMany({ where: { userId: action.userId } });
      await tx.accountActionToken.updateMany({
        where: {
          userId: action.userId,
          id: { not: action.id },
          consumedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await this.audit.createWithin(tx, {
        tenantId: action.user.tenantId,
        branchId: action.user.branchId,
        userId: action.userId,
        action:
          action.type === AccountActionTokenType.OWNER_INVITE
            ? 'auth.owner_invite_completed'
            : 'auth.password_reset_completed',
        entity: 'User',
        entityId: action.userId,
        metadata: { actionTokenId: action.id },
      });

      return { success: true as const };
    });
  }

  private ttlMs(type: AccountActionTokenType) {
    const fallback =
      type === AccountActionTokenType.OWNER_INVITE ? 24 * 60 : 60;
    const minutes = this.config.get<number>(
      type === AccountActionTokenType.OWNER_INVITE
        ? 'AUTH_OWNER_INVITE_TTL_MINUTES'
        : 'AUTH_PASSWORD_RESET_TTL_MINUTES',
      fallback,
    );
    return minutes * 60_000;
  }

  private identityRef(value: string) {
    return pseudonymousOperationalRef(
      value,
      this.config.get<string>('LOG_PSEUDONYM_KEY'),
    );
  }
}

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function invalidLink() {
  return new BadRequestException('Link invalido, expirado ou ja utilizado.');
}
