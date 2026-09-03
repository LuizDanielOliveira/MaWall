import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountActionTokenType, Prisma, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { MailService } from '../mail/mail.service';
import type { MailRenderRequest } from '../mail/templates/mail-templates';
import { persistedIpPseudonym } from '../observability/persisted-pseudonym';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import {
  isPrivilegedProfile,
  privilegedPasswordVerdict,
} from './password-policy';
import { isPlatformAccountEmail } from './super-admin';

type TokenIssue = {
  token: string;
  expiresAt: Date;
};

/** Desfecho do aviso ao titular, como a tela precisa le-lo. */
export type CredentialNotice = {
  status: string;
  recipient: string;
};

/** Corpo aceito por `setPlatformPassword`, ja validado pelo DTO da rota. */
export type PlatformPasswordInput = {
  password: string;
  reason: string;
  confirmation: string;
  /**
   * "Exigir troca no primeiro acesso". AUSENTE significa LIGADO — o caminho
   * seguro e o default, e desliga-lo e um ato explicito do operador.
   */
  requireChange?: boolean;
};

const MIN_REASON_LENGTH = 12;
const MAX_REASON_LENGTH = 500;

/**
 * O que a politica de senha precisa ler de cada cargo: a CHAVE e as
 * PERMISSOES. Desde 02/09/2026 (AUTH-03) a decisao "conta privilegiada?" e por
 * permissao efetiva, com a chave como piso — cargo criado pelo cliente carrega
 * `user.manage` ou `role.manage` sem se chamar owner/admin/manager.
 */
const PRIVILEGE_ROLE_SHAPE = {
  key: true,
  permissions: { select: { permission: { select: { key: true } } } },
} as const;

function privilegedByRoles(
  roles: Array<{
    role: { key: string; permissions: Array<{ permission: { key: string } }> };
  }>,
): boolean {
  return isPrivilegedProfile({
    roleKeys: roles.map(({ role }) => role.key),
    permissionKeys: roles.flatMap(({ role }) =>
      role.permissions.map((rp) => rp.permission.key),
    ),
  });
}

/** Regionalizacao de ultimo recurso: filial apagada entre o read e o envio. */
const FALLBACK_REGIONALIZATION = {
  locale: 'pt-BR',
  timeZone: 'America/Sao_Paulo',
} as const;

const GENERIC_ACCEPTED = {
  accepted: true as const,
  message:
    'Se a conta estiver ativa, as instrucoes de recuperacao serao enviadas.',
};

/**
 * JANELA DE REEMISSAO PUBLICA por CONTA (AUTH-05, auditoria de 02/09/2026).
 *
 * `issueWithin` revoga todo link vivo do mesmo usuario e tipo antes de criar
 * o novo — correto para "so o link mais recente vale". O problema era a PORTA:
 * `POST /auth/password-reset/request` e publica, tem teto so por IP (3/min) e
 * chegava aqui sem nenhuma restricao por conta. Qualquer anonimo que soubesse
 * o e-mail revogava, quantas vezes quisesse, o link que o super-admin acabara
 * de entregar em maos — e bombardeava a caixa de entrada no caminho.
 *
 * Duas restricoes, ambas com a MESMA resposta generica (a rota nao pode virar
 * oraculo de "ha link pendente?"):
 *
 *   1. LINK DE OPERADOR VIVO (`createdBy` preenchido — plataforma ou troca de
 *      senha administrativa) NUNCA e revogado pela emissao publica. Quem tem o
 *      link em maos e o titular; quem pede de fora espera ele vencer.
 *   2. REEMISSAO PUBLICA so depois desta janela. O titular que pediu duas
 *      vezes seguidas recebe UM e-mail, com o link que continua valido; o
 *      anonimo que insiste nao consegue mais que um e-mail a cada cinco
 *      minutos contra a vitima, e nunca invalida o que ela acabou de receber.
 *
 * Cinco minutos, e nao o TTL inteiro (60): a janela existe para conter abuso,
 * nao para trancar por uma hora quem errou o e-mail na primeira tentativa.
 */
export const PUBLIC_RESET_REISSUE_COOLDOWN_MINUTES = 5;

export type PublicResetSuppression =
  'OPERATOR_LINK_ACTIVE' | 'REISSUE_COOLDOWN';

/**
 * Pura: decide, a partir do link vivo mais recente do tipo PASSWORD_RESET (ou
 * nenhum), se a emissao publica deve ser suprimida — e por que.
 */
export function publicResetReissueSuppression(
  active: { createdBy: string | null; createdAt: Date } | null,
  now: Date,
): PublicResetSuppression | null {
  if (!active) return null;
  if (active.createdBy) return 'OPERATOR_LINK_ACTIVE';
  const age = now.getTime() - active.createdAt.getTime();
  if (age < PUBLIC_RESET_REISSUE_COOLDOWN_MINUTES * 60_000) {
    return 'REISSUE_COOLDOWN';
  }
  return null;
}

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
  private readonly logger = new Logger(IdentityActionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
    /*
     * OPCIONAL no construtor, OBRIGATORIO no grafo.
     *
     * `@Optional()` existe aqui para que os specs unitarios e o harness de
     * jornada continuem construindo este servico com tres argumentos — e nao
     * para tolerar um modulo mal costurado. A costura e cobrada diretamente em
     * `credential-mail-wiring.spec.ts`, que reprova se `AuthModule` ou
     * `TenantsModule` perderem o import do `MailModule`.
     */
    @Optional() private readonly mail: MailService | null = null,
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
    await this.lockIssuance(tx, input.userId, input.type);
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

  /**
   * Serializa a sequencia revoke+create por usuario/tipo. Sem este lock, duas
   * emissoes concorrentes poderiam revogar o mesmo snapshot e criar dois
   * segredos simultaneamente validos. REENTRANTE na mesma transacao
   * (`pg_advisory_xact_lock` empilha): a recuperacao publica o toma antes de
   * ler o link vigente, e `issueWithin` o toma de novo sem bloquear.
   */
  private async lockIssuance(
    tx: Prisma.TransactionClient,
    userId: string,
    type: AccountActionTokenType,
  ) {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`identity-action-issue:${userId}:${type}`}, 0)) IS NULL AS "locked"`,
    );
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

  /**
   * ENTREGA do segredo de uso unico pelo correio transacional (MAIL-001).
   *
   * Fica DEPOIS do commit de proposito: avisar sobre uma troca que a transacao
   * ainda pode reverter e avisar sobre um fato que nunca aconteceu. O envio e
   * best-effort e o desfecho volta na resposta — o link continua sendo
   * devolvido ao operador, que e a saida quando o e-mail nao chega (endereco
   * errado, dominio do cliente recusando, provedor fora do ar).
   *
   * O `referenceId` carrega o vencimento do token: cada REEMISSAO gera chave
   * nova de envio, enquanto o retry do MESMO link continua deduplicado pelo
   * journal de e-mail. O `actionUrl` nunca entra em journal nenhum.
   */
  private async deliverIdentityMail(input: {
    tenantId: string;
    branchId: string | null;
    recipient: string;
    /**
     * Carrega o instante do token/da troca: cada REEMISSAO gera chave nova de
     * envio, enquanto o retry do MESMO evento continua deduplicado pelo journal
     * de e-mail. O `actionUrl` nunca entra em journal nenhum.
     */
    referenceId: string;
    render: MailRenderRequest;
  }): Promise<CredentialNotice> {
    const notice = (status: string): CredentialNotice => ({
      status,
      recipient: input.recipient,
    });
    if (!this.mail?.isEnabled()) return notice('SKIPPED_DISABLED');

    try {
      const regionalization = await this.resolveRegionalization(
        input.tenantId,
        input.branchId,
      );
      const outcome = await this.tenantContext.runWithTenant(
        input.tenantId,
        () =>
          this.mail!.send({
            tenantId: input.tenantId,
            recipient: input.recipient,
            referenceId: input.referenceId,
            regionalization,
            ...input.render,
          }),
      );
      return notice(outcome.status);
    } catch (error) {
      // O correio nunca derruba a operacao de identidade: a senha ja mudou e o
      // link ja existe. O que a falha muda e a RESPOSTA — a tela precisa saber
      // que o titular nao foi avisado, para repassar o link a mao.
      this.logger.warn(
        JSON.stringify({
          event: 'identity.mail_failed',
          template: input.render.template,
          error: error instanceof Error ? error.message : 'unknown',
        }),
      );
      return notice('FAILED');
    }
  }

  /**
   * MONEY-01: locale/fuso saem da filial do TITULAR, nunca de constante. O
   * fallback so existe para a corrida em que a filial some entre a leitura e o
   * envio — e nesse caso um e-mail com data em pt-BR e melhor que nenhum.
   */
  private async resolveRegionalization(
    tenantId: string,
    branchId: string | null,
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId, ...(branchId ? { id: branchId } : {}) },
      orderBy: { createdAt: 'asc' },
      select: { locale: true, timezone: true },
    });
    return branch
      ? { locale: branch.locale, timeZone: branch.timezone }
      : { ...FALLBACK_REGIONALIZATION };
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
          name: true,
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

    const actionUrl = this.actionUrl(
      result.issue,
      AccountActionTokenType.PASSWORD_RESET,
    );
    const notice = await this.deliverIdentityMail({
      tenantId: result.user.tenantId,
      branchId: result.user.branchId,
      recipient: result.user.email,
      referenceId: `platform-reset:${result.user.id}:${result.issue.expiresAt.getTime()}`,
      render: {
        template: 'password-recovery',
        data: {
          recipientName: result.user.name,
          actionUrl,
          expiresAt: result.issue.expiresAt,
        },
      },
    });

    return {
      success: true as const,
      email: result.user.email,
      expiresAt: result.issue.expiresAt,
      actionUrl,
      notice,
    };
  }

  /**
   * A PLATAFORMA DEFINE A SENHA DE UM USUARIO DE OUTRO TENANT.
   *
   * POR QUE ESTA ROTA EXISTE. A versao por tenant e antiga
   * (`users.service.ts`, `PATCH /users/:id/password`): um dono redefine a senha
   * de um funcionario dele com step-up. Ela e presa ao tenant do ator na
   * primeira linha, e o super-admin da plataforma nao pertence ao tenant do
   * cliente — entao, para as contas que ele mesmo provisiona, nao havia
   * caminho nenhum: so emitir um link e carrega-lo ate um navegador.
   *
   * O QUE ESTA ROTA E, SEM EUFEMISMO. E o poder de TOMAR A CONTA de um
   * cliente. Nada aqui finge o contrario; o que existe sao as quatro amarras
   * que separam isso de um sequestro:
   *
   *   1. FINALIDADE ESCRITA. `reason` e obrigatoria e nao aceita duas
   *      palavras. Sem ela, meses depois, a linha de auditoria responde "quem"
   *      e "quando" e nao responde "por que" — que e a unica pergunta que a
   *      LGPD faz ao operador sobre dado de terceiro.
   *   2. REGISTRO ANTES DA MUTACAO, na MESMA transacao. Uma falha entre o
   *      update e a auditoria deixaria a senha trocada sem rastro nenhum. Na
   *      ordem inversa, ou as duas acontecem ou nenhuma acontece.
   *   3. ESCRITA CONDICIONAL que reafirma o estado LIDO. O `where` repete o
   *      `passwordConfiguredAt` exato que a leitura viu: se o titular ativou a
   *      conta entre as duas, a escrita atinge zero linhas e a operacao e
   *      recusada, em vez de passar por cima de uma senha que acabou de nascer.
   *   4. AVISO AO TITULAR, sempre, com caminho de volta. E a UNICA peca que a
   *      pessoa afetada enxerga: sem ela, "o suporte me ajudou" e "alguem tomou
   *      minha conta" sao o mesmo evento do lado de quem perdeu o acesso. O
   *      aviso carrega um link de uso unico novo, para que retomar a conta nao
   *      dependa de pedir nada a plataforma.
   *
   * O QUE NAO ESTA AQUI: a senha nao volta na resposta. Quem a escolheu ja a
   * tem, e devolve-la a colocaria em log de proxy, em recibo de idempotencia e
   * na tela de quem passar atras do operador.
   */
  async setPlatformPassword(
    actorEmail: string,
    userId: string,
    input: PlatformPasswordInput,
  ) {
    const reason = input.reason?.trim() ?? '';
    if (
      reason.length < MIN_REASON_LENGTH ||
      reason.length > MAX_REASON_LENGTH
    ) {
      throw new BadRequestException({
        code: 'PLATFORM_PASSWORD_REASON_REQUIRED',
        message:
          'Descreva a finalidade desta troca em pelo menos 12 caracteres; ela fica registrada na trilha do cliente.',
      });
    }

    const confirmation = input.confirmation?.trim().toLowerCase() ?? '';
    const password = input.password ?? '';
    if (password.length < 8 || password.length > 128) {
      throw new BadRequestException(
        'A senha deve ter entre 8 e 128 caracteres.',
      );
    }

    // O hash fica FORA da transacao: argon2 custa centenas de milissegundos e
    // segurar uma conexao do pool durante o KDF e o jeito mais barato de
    // transformar uma rota administrativa rara num incidente de banco.
    const result = await this.prisma.$transaction(async (tx) => {
      // Cross-tenant deliberado, com a mesma receita do link de plataforma:
      // resolve primeiro a raiz global e depois le o usuario pela chave
      // COMPOSTA, para que a consulta escopada nunca dependa so do id.
      const tenant = await tx.tenant.findFirst({
        where: { users: { some: { id: userId } } },
        select: { id: true },
      });
      if (!tenant) throw new NotFoundException('Usuario nao encontrado.');
      const user = await tx.user.findUnique({
        where: { tenantId_id: { tenantId: tenant.id, id: userId } },
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          email: true,
          name: true,
          status: true,
          passwordConfiguredAt: true,
          roles: { include: { role: { select: PRIVILEGE_ROLE_SHAPE } } },
        },
      });
      if (!user) throw new NotFoundException('Usuario nao encontrado.');
      if (user.status !== UserStatus.ACTIVE) {
        throw new BadRequestException(
          'Ative o usuario antes de definir uma senha para ele.',
        );
      }

      /*
       * NENHUM SUPER-ADMIN MIRA OUTRO. Mesmo espirito da recusa em
       * `AuthService.impersonate`: o poder de plataforma nao pode ser usado
       * para tomar a conta de quem tem poder de plataforma. Sem esta linha,
       * uma unica conta de super-admin comprometida escalaria para TODAS as
       * outras — e o step-up da vitima nao a protegeria, porque a troca de
       * senha acontece do lado de ca.
       *
       * O predicado e `isPlatformAccountEmail` (CEGO ao prazo) desde
       * 30/08/2026, e nao `isSuperAdminEmail`. Concessao que vence tira o
       * poder de AGIR; ela nao pode transformar a conta de quem acabou de
       * perder o poder num alvo. Ver o cabecalho de `super-admin.ts`.
       */
      if (
        isPlatformAccountEmail(
          user.email,
          this.config.get<string>('SUPER_ADMIN_EMAILS'),
        )
      ) {
        throw new ForbiddenException({
          code: 'PLATFORM_PASSWORD_TARGET_IS_PLATFORM_ACCOUNT',
          message:
            'Contas da plataforma nao podem ter a senha definida por outra conta da plataforma.',
        });
      }

      // CONFIRMACAO DERIVADA do proprio alvo, e nao uma palavra fixa: o
      // operador tem catorze clientes e a tela ao lado mostra o e-mail. Digitar
      // OUTRO e-mail e exatamente o erro que esta rota nao pode perdoar — a
      // conta trocada seria a de um cliente que nao pediu nada.
      if (confirmation !== user.email.toLowerCase()) {
        throw new BadRequestException({
          code: 'PLATFORM_PASSWORD_CONFIRMATION_MISMATCH',
          message:
            'A confirmacao precisa repetir exatamente o e-mail do usuario cuja senha sera definida.',
        });
      }

      if (privilegedByRoles(user.roles)) {
        const verdict = privilegedPasswordVerdict(password, [
          user.email,
          user.name,
        ]);
        if (verdict) {
          throw new BadRequestException({
            statusCode: 400,
            code: verdict.code,
            message: verdict.message,
            requirements: verdict.requirements,
          });
        }
      }

      const now = new Date();
      const hadOwnCredential = user.passwordConfiguredAt !== null;
      // Default LIGADO: so `false` explicito entrega uma credencial definitiva.
      const requireChange = input.requireChange !== false;

      // (2) O REGISTRO VEM PRIMEIRO. `hadOwnCredential` e o campo que separa
      // "entreguei a primeira credencial de uma conta que ninguem usou" de
      // "tomei a conta de alguem que ja estava dentro". Sao dois atos com o
      // mesmo verbo e riscos opostos, e quem auditar precisa distinguir os dois
      // sem reconstruir a historia.
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.id,
        action: 'platform.user_password_set',
        entity: 'User',
        entityId: user.id,
        metadata: {
          reason,
          hadOwnCredential,
          requireChange,
          actorEmailRef: this.identityRef(actorEmail),
          targetEmailRef: this.identityRef(user.email),
          occurredAt: now.toISOString(),
        },
      });

      // (3) A ESCRITA CONDICIONAL. `updateMany` — e nao `update` — porque so o
      // plural aceita um `where` que nao seja a chave primaria, e e justamente
      // o resto do `where` que faz o trabalho aqui.
      const passwordHash = await argon2.hash(password);
      const changed = await tx.user.updateMany({
        where: {
          id: user.id,
          tenantId: user.tenantId,
          status: UserStatus.ACTIVE,
          passwordConfiguredAt: user.passwordConfiguredAt,
        },
        data: {
          passwordHash,
          /*
           * AS DUAS COLUNAS SAO EXCLUDENTES, e e isso que a caixa "exigir troca
           * no primeiro acesso" controla.
           *
           * LIGADA (default): a senha e PROVISORIA. `passwordConfiguredAt`
           * continua nulo — porque o titular continua sem ter escolhido nada —
           * e `provisionalPasswordAt` marca a entrega. O login abre pela porta
           * provisoria, a sessao nasce com `mustChangePassword` e a credencial
           * vence sozinha depois da janela.
           *
           * DESLIGADA: o operador assume que aquela senha e a definitiva do
           * cliente. `passwordConfiguredAt` recebe agora e a marca cai — e daqui
           * em diante o sistema nao tem como distinguir essa senha de uma que o
           * proprio titular tivesse escolhido. E exatamente esse o poder que a
           * caixa desmarcada concede, e por isso ela nao e o default.
           */
          passwordConfiguredAt: requireChange ? null : now,
          provisionalPasswordAt: requireChange ? now : null,
          authVersion: { increment: 1 },
          failedLoginAttempts: 0,
          loginLockedUntil: null,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException({
          code: 'PLATFORM_PASSWORD_STATE_CHANGED',
          message:
            'O estado da conta mudou durante a operacao; recarregue e tente de novo.',
        });
      }

      // Sessao viva do titular morre junto com a senha antiga. Sem isto, quem
      // ja estava dentro continuaria dentro ate o access token vencer.
      await tx.refreshToken.deleteMany({ where: { userId: user.id } });

      // TODO link pendente morre, e nao so os do mesmo tipo. `issueWithin`
      // revoga apenas os irmaos de tipo; um OWNER_INVITE emitido no
      // provisionamento sobreviveria a esta troca e continuaria valendo como
      // segunda chave para a mesma conta.
      await tx.accountActionToken.updateMany({
        where: { userId: user.id, consumedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });

      // O caminho de volta: um link novo de uso unico, emitido DENTRO da mesma
      // transacao, para viajar no aviso que o titular recebe.
      const issue = await this.issueWithin(tx, {
        userId: user.id,
        type: AccountActionTokenType.PASSWORD_RESET,
        createdBy: actorEmail,
      });

      return { user, issue, hadOwnCredential, requireChange, now };
    });

    // (4) O AVISO, depois do commit.
    const notice = await this.deliverIdentityMail({
      tenantId: result.user.tenantId,
      branchId: result.user.branchId,
      recipient: result.user.email,
      referenceId: `platform-password-set:${result.user.id}:${result.now.getTime()}`,
      render: {
        template: 'platform-password-changed',
        data: {
          recipientName: result.user.name,
          changedAt: result.now,
          actionUrl: this.actionUrl(
            result.issue,
            AccountActionTokenType.PASSWORD_RESET,
          ),
          expiresAt: result.issue.expiresAt,
          requiresChange: result.requireChange,
        },
      },
    });

    return {
      success: true as const,
      userId: result.user.id,
      email: result.user.email,
      tenantId: result.user.tenantId,
      hadOwnCredential: result.hadOwnCredential,
      requireChange: result.requireChange,
      changedAt: result.now,
      notice,
    };
  }

  async requestPasswordReset(email: string, requestedIp?: string) {
    // A CONDICAO QUE MUDOU EM 29/08/2026: existe transportador.
    //
    // Enquanto nao existia, emitir um token oculto era pior que nao emitir —
    // qualquer terceiro poderia revogar repetidamente o link administrativo
    // legitimo de outra pessoa sem que ninguem recebesse nada. O comentario
    // desta funcao dizia, por escrito, que a recusa cairia "quando o provedor
    // de e-mail chegar". Ele chegou na campanha MAIL-001, ficou pronto e
    // ligado, e continuou sem nenhum chamador de producao.
    //
    // A porta agora abre pelo correio; quem rodar com o correio desligado
    // continua recebendo a recusa HONESTA (`RECOVERY_UNAVAILABLE`), que nomeia
    // o caminho que funciona, em vez de prometer um envio que nao acontece.
    const mailEnabled = this.mail?.isEnabled() === true;
    const exposePreview =
      this.config.get<string>('NODE_ENV') !== 'production' &&
      this.config.get<string>('AUTH_ACTION_LINK_DEV_EXPOSE') === 'true';
    // O `email` e ignorado de proposito daqui para tras; ler o parametro seria
    // a unica forma de a resposta variar, e e justamente o que nao pode.
    if (!mailEnabled && !exposePreview) return RECOVERY_UNAVAILABLE;

    return this.tenantContext.runWithSystemScope(
      {
        name: 'identity-action',
        owner: 'IdentityActionService.requestPasswordReset',
        reason: 'Resolver identidade global para recuperação pública de senha',
      },
      () =>
        this.requestPasswordResetWithinSystemScope(
          email,
          requestedIp,
          exposePreview,
        ),
    );
  }

  private async requestPasswordResetWithinSystemScope(
    email: string,
    requestedIp: string | undefined,
    exposePreview: boolean,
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
            email: true,
            name: true,
            status: true,
          },
        })
      : null;

    if (!user || user.status !== UserStatus.ACTIVE) return GENERIC_ACCEPTED;

    const requestedIpRef = requestedIp ? this.identityRef(requestedIp) : null;
    const issue = await this.prisma.$transaction(async (tx) => {
      // O MESMO lock de `issueWithin`, tomado ANTES de ler o link vigente: a
      // leitura, a decisao de nao reemitir e a emissao ficam sob a mesma
      // serializacao, entao o link do operador nao nasce "entre" a leitura e
      // a revogacao. Ver `publicResetReissueSuppression`.
      await this.lockIssuance(
        tx,
        user.id,
        AccountActionTokenType.PASSWORD_RESET,
      );
      const now = new Date();
      const active = await tx.accountActionToken.findFirst({
        where: {
          userId: user.id,
          type: AccountActionTokenType.PASSWORD_RESET,
          consumedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, createdBy: true, createdAt: true },
      });
      const suppression = publicResetReissueSuppression(active, now);
      if (suppression) {
        await this.audit.createWithin(tx, {
          tenantId: user.tenantId,
          branchId: user.branchId,
          userId: user.id,
          action: 'auth.password_reset_request_suppressed',
          entity: 'User',
          entityId: user.id,
          metadata: {
            reason: suppression,
            activeTokenId: active?.id ?? null,
            requestedIpRef,
          },
        });
        return null;
      }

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
          requestedIpRef,
        },
      });
      return issued;
    });

    // Suprimido: mesmo corpo, mesmo codigo. O link que ja existe continua
    // valendo nas maos de quem o tem; ninguem de fora fica sabendo que existe.
    if (!issue) return GENERIC_ACCEPTED;

    const actionUrl = this.actionUrl(
      issue,
      AccountActionTokenType.PASSWORD_RESET,
    );
    await this.deliverIdentityMail({
      tenantId: user.tenantId,
      branchId: user.branchId,
      recipient: user.email,
      referenceId: `self-reset:${user.id}:${issue.expiresAt.getTime()}`,
      render: {
        template: 'password-recovery',
        data: {
          recipientName: user.name,
          actionUrl,
          expiresAt: issue.expiresAt,
        },
      },
    });

    /*
     * A RESPOSTA CONTINUA UNIFORME, e o desfecho do envio NAO entra nela.
     *
     * Contar "enviado" para um endereco e "nada a enviar" para outro seria um
     * oraculo de existencia de conta na propria rota que existe para nao ter
     * um. O que o titular recebe (ou nao) e assunto do journal de e-mail, que
     * o operador consulta autenticado.
     *
     * A `previewUrl` so aparece com `AUTH_ACTION_LINK_DEV_EXPOSE=true` fora de
     * producao — ela e o que permite provar o fluxo sem caixa de entrada.
     */
    return exposePreview
      ? {
          ...GENERIC_ACCEPTED,
          previewUrl: actionUrl,
          expiresAt: issue.expiresAt,
        }
      : GENERIC_ACCEPTED;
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
              roles: { include: { role: { select: PRIVILEGE_ROLE_SHAPE } } },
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
      if (privilegedByRoles(action.user.roles)) {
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
          // O TITULAR ASSUMIU. A marca da plataforma cai aqui e nao em lugar
          // nenhum: deixa-la de pe faria a tela do super-admin continuar
          // acusando "esta senha foi entregue por nos" sobre uma senha que o
          // dono acabou de escolher — e ninguem teria como limpar.
          provisionalPasswordAt: null,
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
