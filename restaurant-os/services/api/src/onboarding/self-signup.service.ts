import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, SignupAttemptStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { commercialOperationFingerprint } from '../commercial/commercial-idempotency';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { MailService } from '../mail/mail.service';
import { persistedIpPseudonym } from '../observability/persisted-pseudonym';
import { ConfigService } from '@nestjs/config';
import {
  PROVISION_CONCURRENT_RETRY,
  TenantsService,
} from '../tenants/tenants.service';

/**
 * ONB-SELF-001 — funil publico de signup self-service (DEFAULT-OFF).
 *
 * O funil NAO provisiona nada sozinho: ele registra a tentativa num journal
 * proprio (`SignupAttempt`, chaveado pela idempotency key DO CLIENTE) e faz
 * handoff para o provisionamento assistido existente
 * (`TenantsService.provision`), que ja e idempotente por run, transacional e
 * journalizado. Nenhuma logica de tenant/trial/cargo e duplicada aqui.
 *
 * Idempotencia em duas camadas, ambas decididas NO BANCO:
 *   1. `SignupAttempt.clientRequestId` (unique) — duas requisicoes com a mesma
 *      chave convergem para UMA linha; a perdedora le a linha do vencedor e
 *      retoma o MESMO run.
 *   2. `ProvisionAttempt.onboardingRunId` (unique) — o run derivado da linha e
 *      unico, entao replay/resume devolve o tenant original, nunca um segundo.
 *
 * Verificacao de e-mail = o PROPRIO convite de titular: o link de ativacao
 * (token de uso unico) viaja apenas para o e-mail informado, e a conta so vira
 * utilizavel quando o dono desse e-mail consome o token e define a senha — ate
 * la o tenant e inerte (senha sentinela aleatoria). O envio passa pelo
 * MailService (MAIL-001): com provider fake o convite e capturado em memoria;
 * com o default (noop, MAIL_ENABLED=false) o journal de e-mail registra
 * SKIPPED_DISABLED e o caminho assistido continua sendo a unica entrega.
 *
 * Antiabuso: alem do rate limit por IP no controller, o campo-isca do DTO
 * responde sucesso indistinguivel sem gravar NADA. Desfechos internos que
 * revelariam estado de terceiros (e-mail ja em uso) tambem respondem o MESMO
 * recibo de sucesso: o journal guarda a verdade, a resposta publica nao vira
 * oraculo de enumeracao.
 */

/** Ator sintetico dos journals/audit do funil publico (nao e e-mail real). */
export const SELF_SIGNUP_ACTOR = 'self-signup@funil-publico';

/**
 * Tentativas de provisionamento por solicitacao, contando a primeira. Limitado
 * de proposito: `provision` tem conflitos PERMANENTES, e um laco sem teto
 * trocaria "preso em silencio" por "retentado em silencio".
 */
export const SIGNUP_PROVISION_ATTEMPTS = 3;

/** Motivo terminal quando o laco acima nao resolve. */
export const SIGNUP_RETRY_EXHAUSTED = 'PROVISION_RETRY_EXHAUSTED';

export type SelfSignupInput = {
  clientRequestId: string;
  restaurantName: string;
  ownerName: string;
  email: string;
  /**
   * Campo-isca do formulario; preenchido = robo. `unknown` porque o DTO usa
   * `@Allow()` de proposito (validar a isca geraria um 400 que a nomeia) e o
   * valor chega cru do JSON — o unico uso e o teste de verdade abaixo.
   */
  website?: unknown;
};

/** Recibo unico do funil: identico em sucesso, isca, replay e rejeicao. */
export type SelfSignupReceipt = {
  status: 'RECEIVED';
  clientRequestId: string;
  message: string;
};

type SignupJournalEntry = {
  step: string;
  at: string;
  actor: string;
  details?: Prisma.InputJsonObject;
};

const SIGNUP_ATTEMPT_SELECT = {
  id: true,
  clientRequestId: true,
  operationFingerprint: true,
  status: true,
  email: true,
  restaurantName: true,
  ownerName: true,
  onboardingRunId: true,
  journal: true,
  provisionedAt: true,
} satisfies Prisma.SignupAttemptSelect;

type SignupAttemptRecord = Prisma.SignupAttemptGetPayload<{
  select: typeof SIGNUP_ATTEMPT_SELECT;
}>;

function journalEntry(
  step: string,
  details?: Prisma.InputJsonObject,
): SignupJournalEntry {
  return {
    step,
    at: new Date().toISOString(),
    actor: SELF_SIGNUP_ACTOR,
    ...(details ? { details } : {}),
  };
}

function appendJournal(
  existing: Prisma.JsonValue,
  entries: SignupJournalEntry[],
): Prisma.InputJsonValue {
  const base = Array.isArray(existing) ? existing : [];
  return [...base, ...entries];
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function conflictCode(error: ConflictException): string | undefined {
  const response = error.getResponse();
  if (typeof response === 'object' && response !== null) {
    const code = (response as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function receipt(clientRequestId: string): SelfSignupReceipt {
  return {
    status: 'RECEIVED',
    clientRequestId,
    message:
      'Recebido. Se os dados estiverem corretos, o convite de ativacao chega no e-mail informado.',
  };
}

@Injectable()
export class SelfSignupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenants: TenantsService,
    private readonly mail: MailService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
    /*
     * Entra com default pelo mesmo motivo de `tenantContext` logo acima: o Nest
     * resolve `ConfigService` (o ConfigModule e global), e os tres specs que
     * constroem este servico a mao continuam valendo sem argumento novo.
     *
     * Um `ConfigService` vazio devolve `undefined` para `LOG_PSEUDONYM_KEY`, e
     * `persistedIpPseudonym` responde `null` a isso — a coluna diz "nao
     * registrado" em vez de guardar um pseudonimo que nao duraria.
     */
    private readonly config: ConfigService = new ConfigService(),
  ) {}

  async signup(
    input: SelfSignupInput,
    requestIp?: string,
  ): Promise<SelfSignupReceipt> {
    const clientRequestId = input.clientRequestId.trim();
    const email = input.email.trim().toLowerCase();
    const restaurantName = input.restaurantName.trim();
    const ownerName = input.ownerName.trim();

    // Isca: resposta indistinguivel de sucesso e NADA persistido — nem journal.
    // Registrar a tentativa criaria um canal para o robo poluir o banco.
    if (input.website) {
      return receipt(clientRequestId);
    }

    const fingerprint = commercialOperationFingerprint({
      operation: 'self-signup',
      clientRequestId,
      email,
      restaurantName,
      ownerName,
    });

    return this.tenantContext.runWithSystemScope(
      {
        name: 'tenant-provisioning',
        owner: 'SelfSignupService.signup',
        reason: 'Registrar e concluir solicitação pública de nova conta',
        subject: clientRequestId,
      },
      async () => {
        const { row, created } = await this.claimAttempt({
          clientRequestId,
          fingerprint,
          email,
          restaurantName,
          ownerName,
          requestIp,
        });

        if (!created) {
          if (row.operationFingerprint !== fingerprint) {
            // Chave do PROPRIO cliente reutilizada com payload divergente: bug do
            // integrador, nao enumeracao — 409 explicito, espelhando o codigo do
            // ProvisionAttempt.
            throw new ConflictException({
              code: 'SIGNUP_IDEMPOTENCY_KEY_REUSED',
              message: 'A chave de signup ja foi usada com outro payload.',
            });
          }
          if (row.status === SignupAttemptStatus.REJECTED) {
            // Desfecho terminal ja registrado; replay devolve o mesmo recibo.
            return receipt(clientRequestId);
          }
        }

        // RECEIVED (fresh ou resume apos falha no meio) e PROVISIONED (replay)
        // seguem o MESMO caminho: o handoff e idempotente por onboardingRunId.
        return this.handoff(row);
      },
    );
  }

  /**
   * Reserva a linha do journal para esta chave. E o indice unico de
   * `clientRequestId` quem decide a corrida: a perdedora recebe P2002, le a
   * linha do vencedor e retoma o mesmo run em vez de abrir outro.
   */
  /**
   * Pseudonimo do endereco de quem se cadastrou. Dominio proprio: o mesmo IP
   * vira referencias diferentes aqui e em `auth.account-action`, para que uma
   * tabela vazada nao permita cruzar as duas superficies.
   */
  private ipRef(ip: string | undefined): string | null {
    return persistedIpPseudonym(
      ip,
      'onboarding.signup',
      this.config.get<string>('LOG_PSEUDONYM_KEY'),
    );
  }

  private async claimAttempt(input: {
    clientRequestId: string;
    fingerprint: string;
    email: string;
    restaurantName: string;
    ownerName: string;
    requestIp?: string;
  }): Promise<{ row: SignupAttemptRecord; created: boolean }> {
    try {
      const row = await this.prisma.signupAttempt.create({
        data: {
          clientRequestId: input.clientRequestId,
          operationFingerprint: input.fingerprint,
          status: SignupAttemptStatus.RECEIVED,
          email: input.email,
          restaurantName: input.restaurantName,
          ownerName: input.ownerName,
          // Run unico derivado AQUI (nao do cliente): o cliente controla a
          // idempotencia do signup, nunca a chave interna do provisionamento.
          onboardingRunId: `self-signup-${randomUUID()}`,
          /*
           * PSEUDONIMO, e nao o endereco — nos DOIS lugares.
           *
           * O `journal` e um `Json` que fica na linha para sempre, e ele
           * carregava a mesma copia do IP que a coluna. Consertar so a coluna
           * teria a aparencia exata de conserto e deixaria o dado pessoal
           * intacto do lado, num campo que nenhuma varredura de schema
           * enxerga — a forma mais silenciosa de continuar guardando.
           *
           * `null` significa NAO REGISTRADO. Ver `persisted-pseudonym.ts`.
           */
          requestIpRef: this.ipRef(input.requestIp),
          journal: [
            journalEntry('signup.received', {
              requestIpRef: this.ipRef(input.requestIp),
            }),
          ],
        },
        select: SIGNUP_ATTEMPT_SELECT,
      });
      return { row, created: true };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    const row = await this.prisma.signupAttempt.findUnique({
      where: { clientRequestId: input.clientRequestId },
      select: SIGNUP_ATTEMPT_SELECT,
    });
    if (!row) {
      // P2002 sem linha visivel: janela minuscula de corrida com rollback.
      throw new ConflictException({
        code: 'SIGNUP_RACE_DETECTED',
        message: 'Signup concorrente detectado; tente novamente.',
      });
    }
    return { row, created: false };
  }

  /**
   * Handoff para o provisionamento assistido + convite de verificacao.
   *
   * Sempre provisiona a partir DA LINHA (valores canonicos), nunca do corpo da
   * requisicao: o fingerprint ja provou que sao equivalentes, e e a linha que
   * garante que replay e resume produzem exatamente o mesmo run.
   */
  private async handoff(row: SignupAttemptRecord): Promise<SelfSignupReceipt> {
    let provisioned: Awaited<ReturnType<TenantsService['provision']>>;
    try {
      provisioned = await this.provisionWithBoundedRetry(row);
    } catch (error) {
      if (error instanceof ConflictException) {
        const code = conflictCode(error);
        // FAIL-CLOSED POR PADRAO. Antes, so dois codigos eram terminais e
        // QUALQUER outro 409 — inclusive um 409 novo que ninguem previu — caia
        // no ramo "transitorio": recibo de sucesso, linha presa em RECEIVED
        // para sempre, e um candidato esperando um e-mail que nunca sai.
        // Agora o unico conflito que sobrevive ao laco de retentativa e
        // terminal, e o journal registra QUAL foi.
        await this.reject(row, code ?? 'PROVISION_CONFLICT_UNCLASSIFIED');
        return receipt(row.clientRequestId);
      }
      // Falha crua (banco fora, bug): a linha continua RECEIVED e o repost do
      // cliente retoma o run. O journal e best-effort e o erro ORIGINAL segue
      // — se a escrita do journal tambem estourar, ela nao pode substituir a
      // causa real.
      await this.journalOnly(row, [
        journalEntry('provision.failed', {
          error: error instanceof Error ? error.name : 'UnknownError',
        }),
      ]).catch(() => undefined);
      throw error;
    }

    const entries: SignupJournalEntry[] = [
      journalEntry('provision.completed', {
        tenantId: provisioned.id,
        replayed: provisioned.replayed,
      }),
    ];

    if (provisioned.activation) {
      const activation = provisioned.activation;
      // Verificacao de e-mail: o convite de titular via MailService. O
      // referenceId inclui o vencimento do token para que cada REEMISSAO de
      // convite gere uma chave nova de envio, enquanto retry do mesmo convite
      // continua deduplicado pelo journal de e-mail. O actionUrl NAO entra em
      // journal nenhum (segredo de uso unico).
      const mailOutcome = await this.tenantContext.runWithTenant(
        provisioned.id,
        async () => {
          // MONEY-01: o vencimento do convite e formatado no locale/fuso da
          // primeira filial do tenant recem-provisionado (o provision cria a
          // filial no mesmo run). Filial ausente e violacao de invariante e
          // falha fechado — nunca um default de processo.
          const mainBranch = await this.prisma.branch.findFirst({
            where: { tenantId: provisioned.id },
            orderBy: { createdAt: 'asc' },
            select: { locale: true, timezone: true },
          });
          if (!mainBranch) {
            throw new ConflictException(
              'PROVISION_BRANCH_MISSING: tenant provisionado sem filial.',
            );
          }
          return this.mail.send({
            tenantId: provisioned.id,
            recipient: row.email,
            referenceId: `self-signup:${row.clientRequestId}:${activation.expiresAt.getTime()}`,
            template: 'owner-invite',
            data: {
              tenantName: provisioned.name,
              recipientName: row.ownerName,
              actionUrl: activation.actionUrl,
              expiresAt: activation.expiresAt,
            },
            regionalization: {
              locale: mainBranch.locale,
              timeZone: mainBranch.timezone,
            },
          });
        },
      );
      entries.push(
        journalEntry('verification_mail.recorded', {
          outcome: mailOutcome.status,
          mailAttemptId: mailOutcome.attemptId,
        }),
      );
    } else {
      // Replay de conta ja ativada: nao ha convite a reenviar.
      entries.push(journalEntry('verification_mail.not_needed'));
    }

    // Journal e desfecho. Escritas concorrentes do MESMO run so disputam o
    // append de journal (last-write-wins, benigno): o que garante UM tenant e
    // o ProvisionAttempt, nao esta linha.
    await this.prisma.signupAttempt.update({
      where: { id: row.id },
      data: {
        status: SignupAttemptStatus.PROVISIONED,
        provisionedAt: row.provisionedAt ?? new Date(),
        rejectionReason: null,
        journal: appendJournal(row.journal, entries),
      },
    });

    return receipt(row.clientRequestId);
  }

  /**
   * O CONFLITO TRANSITORIO PRECISA TERMINAR EM ALGUM LUGAR.
   *
   * O 409 `PROVISION_CONCURRENT_RETRY` nasce quando duas conexoes colidem num
   * indice unico (tipicamente o slug: dois restaurantes com o mesmo nome
   * cadastrando quase ao mesmo tempo) sem que ESTE run tenha materializado
   * nada. Ate aqui a resposta era o recibo de sucesso e a linha ficava
   * RECEIVED — e nada reprocessava: o resume so acontece se o proprio cliente
   * repostar com o mesmo `clientRequestId`, o que uma pessoa real nunca faz.
   * O candidato esperava um e-mail que nunca saia e nao existia conta nenhuma.
   *
   * A segunda tentativa resolve o caso real: o slug do vencedor ja esta gravado,
   * entao `provision` gera um sufixo e passa. O laco e LIMITADO de proposito —
   * `provision` tem falhas permanentes que tambem sao Conflict, e retentar
   * eternamente seria trocar "preso em silencio" por "retentado em silencio".
   * Esgotado o laco, o erro sobe e vira desfecho terminal em `handoff`.
   *
   * Cada tentativa fica no journal: quem auditar a linha depois le quantas
   * houve e por que, em vez de encontrar uma linha muda.
   */
  private async provisionWithBoundedRetry(row: SignupAttemptRecord) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= SIGNUP_PROVISION_ATTEMPTS; attempt += 1) {
      try {
        return await this.tenants.provision(
          {
            name: row.restaurantName,
            ownerName: row.ownerName,
            ownerEmail: row.email,
            onboardingRunId: row.onboardingRunId,
          },
          SELF_SIGNUP_ACTOR,
        );
      } catch (error) {
        lastError = error;
        const transient =
          error instanceof ConflictException &&
          conflictCode(error) === PROVISION_CONCURRENT_RETRY;
        if (!transient) throw error;
        await this.journalOnly(row, [
          journalEntry('provision.retry', {
            attempt,
            of: SIGNUP_PROVISION_ATTEMPTS,
            code: PROVISION_CONCURRENT_RETRY,
          }),
        ]).catch(() => undefined);
      }
    }
    // Esgotado: `handoff` transforma isto em REJECTED com motivo, que e o
    // desfecho terminal que o CHECK do schema ja aceita sem migracao.
    throw lastError instanceof ConflictException
      ? new ConflictException({
          code: SIGNUP_RETRY_EXHAUSTED,
          message:
            'Provisionamento concorrente nao resolveu apos retentativas.',
        })
      : lastError;
  }

  /** Append de journal sem mexer no status — usado nos ramos de falha. */
  private async journalOnly(
    row: SignupAttemptRecord,
    entries: SignupJournalEntry[],
  ): Promise<void> {
    const current = await this.prisma.signupAttempt.findUnique({
      where: { id: row.id },
      select: { journal: true },
    });
    await this.prisma.signupAttempt.update({
      where: { id: row.id },
      data: {
        journal: appendJournal(current?.journal ?? row.journal, entries),
      },
    });
  }

  private async reject(row: SignupAttemptRecord, code: string): Promise<void> {
    await this.prisma.signupAttempt.update({
      where: { id: row.id },
      data: {
        status: SignupAttemptStatus.REJECTED,
        rejectionReason: code,
        provisionedAt: null,
        journal: appendJournal(row.journal, [
          journalEntry('signup.rejected', { code }),
        ]),
      },
    });
  }
}
