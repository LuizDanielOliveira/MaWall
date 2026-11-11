import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CashRegisterStatus, OrderStatus, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { ERASED_SUBJECT_NAME } from '../customers/data-subject.service';
import {
  PERSONAL_DATA_MODELS,
  RETENTION_POLICY_VERSION,
} from '../data-retention/retention-policy';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { USER_ANONYMIZATION_FIELDS } from '../tenants/tenant-lifecycle.service';
import {
  assertNotLastActiveOwnerWithin,
  lockLastActiveOwnerInvariantWithin,
} from './last-active-owner';
import { UserAuthorizationService } from './user-authorization.service';
import type {
  AnonymizeUserDto,
  CorrectOwnPersonalDataDto,
} from './dto/user-data-subject.dto';

/**
 * OS DIREITOS DO TITULAR DE QUEM TRABALHA AQUI — 30/08/2026.
 *
 * ================================================================
 * O ESTADO ATE ONTEM, medido e nao suposto
 * ================================================================
 *
 * Em 29/08 nasceram as tres primeiras rotas de direito do titular deste
 * sistema, e as tres sao de `Customer`: acesso e portabilidade
 * (`GET /customers/:id/personal-data`), correcao (`PATCH /customers/:id`) e
 * eliminacao (`DELETE /customers/:id`). O consumidor final ganhou porta.
 *
 * O FUNCIONARIO nao tinha nenhuma. `User` guarda nome e e-mail de uma pessoa —
 * o inventario de dado pessoal (`retention-policy.ts`) o declara com
 * `subject: 'EMPLOYEE'` — e nao havia caminho para ele pedir copia, corrigir o
 * proprio nome ou pedir que a identidade dele saisse do sistema. A unica
 * escrita possivel sobre o nome dele era `PATCH /users/:id`, que exige
 * `user.manage`: o garcom dependia do gerente ate para corrigir a grafia do
 * proprio nome.
 *
 * ================================================================
 * POR QUE ANONIMIZAR, E NUNCA APAGAR — a decisao ja medida
 * ================================================================
 *
 * `AuditLog.userId` aponta para esta linha. Apagar o usuario apagaria a AUTORIA
 * de todo movimento de dinheiro que essa pessoa registrou: sangria, fechamento
 * de caixa, cancelamento de pedido. A trilha continuaria existindo e nao
 * responderia mais a unica pergunta que ela existe para responder.
 *
 * E declarar `User` como recurso do motor de retencao seria PIOR: `archiveResource`
 * (data-retention/retention-archive.ts) arquiva com `row_to_json(t)`, entao a
 * linha INTEIRA — `passwordHash` incluso — entraria no arquivo cifrado. Trocar
 * credencial por uma contagem de linhas nao e um negocio que se faca.
 *
 * A operacao certa ja existe e NAO foi reescrita aqui: a fronteira coluna a
 * coluna mora em `data-retention/tenant-offboarding-plan.ts` e e executada pelo
 * encerramento de conta em `tenants/tenant-lifecycle.service.ts`. Este servico
 * IMPORTA `USER_ANONYMIZATION_FIELDS` de la e confere, no boot, que o que ele
 * escreve e exatamente o que aquele plano declara para `User` — declaracao e
 * execucao nao podem divergir em silencio, nem entre dois arquivos.
 *
 * ================================================================
 * O QUE ESTA ANONIMIZACAO FAZ ALEM DO PLANO DE CONTA, e por que
 * ================================================================
 *
 * O plano de conta trata o encerramento do CLIENTE INTEIRO: depois dele nao ha
 * mais ninguem para entrar, e sessao viva e aparelho cadastrado morrem junto
 * com o produto. Aqui o restaurante CONTINUA operando, com todo mundo dentro —
 * e uma identidade anonimizada que mantivesse sessao aberta, segundo fator
 * cadastrado e aparelho recebendo notificacao seria uma anonimizacao no papel.
 * Por isso este caminho acrescenta a lista declarada em
 * `EXTRA_SUBJECT_CLEANUP`, com a razao de cada tabela escrita ao lado.
 */

/** Marcador do e-mail. O sufixo `.invalid` e reservado (RFC 2606). */
const ANONYMIZED_EMAIL_DOMAIN = '@invalido.invalid';

/**
 * O QUE A ANONIMIZACAO DE UM FUNCIONARIO APAGA ALEM DAS COLUNAS DO PLANO.
 *
 * Declarado como lista, e nao espalhado dentro da transacao, pelo mesmo motivo
 * pelo qual `tenant-offboarding-plan.ts` existe separado do servico que o
 * executa: uma fronteira que so mora dentro de um `await` no meio de um bloco
 * nao pode ser lida por quem precisa aprova-la.
 */
export const EXTRA_SUBJECT_CLEANUP: ReadonlyArray<{
  model: string;
  reason: string;
}> = [
  // Ajustes do pedido (11/11/2026): o NOME de quem aprovou e copiado na linha
  // (comanda, conta, relatorio). Troca-se pelo marcador, por id; a linha fica.
  {
    model: 'ApprovalGrant',
    reason:
      'approverName: o nome copiado do gerente no comprovante da aprovacao. A linha e evidencia de quem autorizou dinheiro e fica; o nome sai.',
  },
  {
    model: 'Bill',
    reason:
      'discountApprovedByName e serviceApprovedByName: o nome copiado de quem aprovou o desconto ou o servico da conta. A conta e documento financeiro e fica.',
  },
  {
    model: 'Order',
    reason:
      'discountApprovedByName: o nome copiado de quem aprovou o desconto na criacao do pedido. O pedido e base da nota e fica.',
  },
  {
    model: 'DeliveryOrder',
    reason:
      'feeApprovedByName: o nome copiado de quem aprovou a taxa de entrega trocada. A entrega e evidencia do repasse e fica.',
  },
  {
    model: 'RefreshToken',
    reason:
      'A sessao viva. Sem apagar, a pessoa anonimizada continua renovando a sessao ate o refresh token expirar — o produto seguiria aberto na mao de uma identidade que o sistema jura ter anonimizado.',
  },
  {
    model: 'AccountActionToken',
    reason:
      'Convite e link de redefinicao de senha ainda validos. Um link vivo transforma a anonimizacao em algo reversivel por quem tiver a URL no e-mail antigo.',
  },
  {
    model: 'PushSubscription',
    reason:
      'O endpoint de push e um identificador UNICO do aparelho da pessoa, e `deviceLabel` costuma trazer o nome dela. NAO esta no inventario de dado pessoal (lacuna reportada, nao corrigida aqui): a linha e apagada porque um aparelho que continua recebendo alerta operacional depois da anonimizacao e o oposto do pedido.',
  },
  {
    model: 'MultiFactorCredential',
    reason:
      'Segundo fator ativo. Credencial de uma pessoa que pediu para sair do sistema nao tem por que sobreviver a ela — e o segredo e vinculado ao userId como AAD, entao nao serve para mais nada.',
  },
  {
    model: 'MfaEnrollment',
    reason: 'Cadastro de segundo fator em andamento. Mesmo argumento.',
  },
  {
    model: 'MfaRecoveryCode',
    reason:
      'Codigos de recuperacao. Sao exatamente o material que permite voltar a entrar sem a senha — deixa-los seria manter a porta dos fundos aberta.',
  },
  {
    model: 'MfaLoginChallenge',
    reason: 'Desafios de login em aberto. Mesma porta, com prazo.',
  },
];

/**
 * COBRANCA NO BOOT, como `validateRetentionPolicy` e
 * `validateTenantOffboardingPlan`: uma fronteira conferida so quando alguem
 * lembra de rodar o teste certo nao e uma fronteira.
 *
 * Ela liga TRES declaracoes que hoje moram em arquivos diferentes e que
 * precisam continuar dizendo a mesma coisa: o inventario de dado pessoal
 * (quais colunas de `User` identificam a pessoa), o plano de anonimizacao de
 * conta (o que se faz com elas) e a execucao deste servico.
 */
export function validateUserAnonymizationBoundary(): void {
  const declared = PERSONAL_DATA_MODELS.find((entry) => entry.model === 'User');
  if (!declared) {
    throw new Error(
      'Inventario de dado pessoal nao declara `User`: a anonimizacao de funcionario perdeu a referencia.',
    );
  }
  if (declared.subject !== 'EMPLOYEE') {
    throw new Error(
      `Inventario declara \`User\` como ${declared.subject}; esta rota atende o titular FUNCIONARIO.`,
    );
  }
  const planned = [...USER_ANONYMIZATION_FIELDS].sort();
  const inventoried = [...declared.fields].sort();
  if (planned.join(',') !== inventoried.join(',')) {
    throw new Error(
      `Anonimizacao de \`User\` trata [${planned.join(', ')}] e o inventario declara [${inventoried.join(', ')}]: coluna pessoal nova sem decisao.`,
    );
  }
}

validateUserAnonymizationBoundary();

/** O que sobra depois da anonimizacao, com a razao — para a tela e o recibo. */
export type UserAnonymizationRemainder = {
  resource: string;
  count: number;
  basis: 'AUDIT_AUTHORSHIP' | 'FISCAL_OBLIGATION' | 'OPERATIONAL_HISTORY';
  explanation: string;
};

export type UserAnonymizationReport = {
  userId: string;
  anonymizedAt: string;
  policyVersion: string;
  redactedRows: Record<string, number>;
  deletedRows: Record<string, number>;
  revokedRows: Record<string, number>;
  remainders: UserAnonymizationRemainder[];
};

/**
 * Marcador de senha inutilizavel, com formato argon2 VALIDO.
 *
 * A receita e a mesma de `tenant-lifecycle.service.ts` e a razao tambem:
 * `AuthService.login` chama `argon2.verify(user.passwordHash, senha)` SEM
 * `.catch`, entao um hash malformado transformaria a tentativa de login de uma
 * conta anonimizada em erro 500 em vez de credencial invalida — um canal
 * lateral que denuncia a anonimizacao para quem so chutou a senha.
 *
 * Copiada e nao importada porque a funcao de la e local ao modulo e
 * `tenants/**` pertence a outra frente. O que NAO foi copiado, e e o que
 * importa, e a fronteira: essa vem de `USER_ANONYMIZATION_FIELDS`.
 */
let neutralHashPromise: Promise<string> | null = null;
function neutralizedPasswordHash(): Promise<string> {
  neutralHashPromise ??= argon2.hash(randomBytes(32).toString('hex'));
  return neutralHashPromise;
}

/**
 * Classes de retencao cujo bloqueio legal congela um pedido de titular.
 *
 * Mesma lista de `customers/data-subject.service.ts` (onde ela e local ao
 * modulo) e pela mesma razao: um hold sobre `AUDIT` preserva a TRILHA, que este
 * pedido nao toca. Sem o filtro, qualquer bloqueio aberto na conta, por
 * qualquer motivo, congelaria o direito do titular para sempre.
 */
const PERSONAL_HOLD_CLASSES = ['PERSONAL_REGISTRY', 'PERSONAL_INTAKE'];

@Injectable()
export class UserDataSubjectService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly authorization: UserAuthorizationService,
  ) {}

  /**
   * ACESSO E PORTABILIDADE (LGPD art. 18, II e V) para quem trabalha aqui.
   *
   * QUEM PODE PEDIR, e a evidencia por tras da porta. Duas rotas chamam este
   * metodo e a diferenca entre elas nao e cosmetica:
   *
   *   - `GET /users/me/personal-data` — a propria pessoa, sob `system.access`,
   *     que e o piso que TODO cargo tem (`RolesService.withBaseAccess` devolve
   *     `system.access` a qualquer cargo salvo sem ele). O alvo e sempre
   *     `user.sub`: nao ha id na URL para trocar.
   *   - `GET /users/:id/personal-data` — o encarregado, sob `user.manage` e
   *     nao `user.view`. Mesmo argumento escrito em `customers.controller.ts`:
   *     `view` e a permissao de quem opera a lista na tela; a exportacao produz
   *     um DOCUMENTO que sai do sistema e passa a viver no computador de
   *     alguem. O teto de privilegio (`assertCanManageUser`, aplicado no
   *     controller) impede que um gerente exporte o dono.
   *
   * A LEITURA E AUDITADA, e essa e a parte incomum. Ate 29/08 havia UMA leitura
   * auditada no servidor inteiro (`customer.personal_data.exported`); a segunda
   * chegou com o console de plataforma. Esta e da mesma familia e pelo mesmo
   * motivo: o que protege quem e exportado nao e limitar quem exporta, e poder
   * dizer depois o que saiu, quando e por ordem de quem.
   */
  async exportPersonalData(actor: JwtPayload, targetUserId: string) {
    const target = await this.getUser(actor.tenantId, targetUserId);
    const self = actor.sub === target.id;
    /*
     * O TETO DE PRIVILEGIO, e a razao de ele nao valer para si mesmo.
     *
     * `assertCanManageUser` recusa quando o ALVO tem permissao que o ator nao
     * tem — e por isso um gerente nao exporta o dono. Aplicado sobre o proprio
     * titular, ele recusaria sempre que a pessoa tivesse qualquer permissao,
     * ou seja: recusaria toda gente. O direito de acesso do titular sobre os
     * proprios dados nao passa por teto nenhum, porque nao ha privilegio sendo
     * exercido — ha uma pessoa lendo a si.
     */
    if (!self) {
      await this.authorization.assertCanManageUser(actor, target.id);
    }

    const [
      roles,
      sessions,
      devices,
      notifications,
      mfa,
      ordersCreated,
      registersOpened,
      registersClosed,
      auditFirst,
      auditLast,
      auditRows,
    ] = await Promise.all([
      this.prisma.userRole.findMany({
        where: { tenantId: actor.tenantId, userId: target.id },
        select: {
          role: {
            select: {
              key: true,
              name: true,
              permissions: {
                select: { permission: { select: { key: true } } },
              },
            },
          },
        },
      }),
      this.prisma.refreshToken.count({
        where: { userId: target.id, revokedAt: null },
      }),
      this.prisma.pushSubscription.findMany({
        where: { tenantId: actor.tenantId, userId: target.id },
        select: {
          deviceLabel: true,
          createdAt: true,
          lastSuccessAt: true,
          failureCount: true,
        },
      }),
      this.prisma.notification.count({
        where: { tenantId: actor.tenantId, userId: target.id },
      }),
      this.prisma.multiFactorCredential.count({
        where: { userId: target.id },
      }),
      this.prisma.order.count({
        where: { tenantId: actor.tenantId, createdBy: target.id },
      }),
      this.prisma.cashRegister.count({
        where: { tenantId: actor.tenantId, openedBy: target.id },
      }),
      this.prisma.cashRegister.count({
        where: { tenantId: actor.tenantId, closedBy: target.id },
      }),
      this.prisma.auditLog.findFirst({
        where: { tenantId: actor.tenantId, userId: target.id },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      this.prisma.auditLog.findFirst({
        where: { tenantId: actor.tenantId, userId: target.id },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      this.prisma.auditLog.count({
        where: { tenantId: actor.tenantId, userId: target.id },
      }),
    ]);

    await this.auditLogService.create({
      tenantId: actor.tenantId,
      branchId: actor.branchId ?? null,
      userId: actor.sub,
      action: 'user.personal_data.exported',
      entity: 'User',
      entityId: target.id,
      /*
       * SO CONTAGENS, e cada nome escolhido para atravessar a rede de redacao
       * pelo que ele E. `audit-personal-data-redaction.ts` casa por nome de
       * campo, e `roles`/`devices` sozinhos nao casam com nada — mas o sufixo
       * `Count` e excecao DECLARADA la ("contagem nao identifica pessoa"), e e
       * ele que garante que o recibo do direito de acesso nunca vire
       * `<redigido>`. Foi exatamente esse o defeito que `notesCount` corrigiu
       * no irmao deste registro.
       */
      metadata: {
        policyVersion: RETENTION_POLICY_VERSION,
        self,
        rolesCount: roles.length,
        activeSessionsCount: sessions,
        pushDevicesCount: devices.length,
        notificationsCount: notifications,
        ordersCreatedCount: ordersCreated,
        cashRegistersOpenedCount: registersOpened,
        auditTrailCount: auditRows,
      },
    });

    const permissions = Array.from(
      new Set(
        roles.flatMap(({ role }) =>
          role.permissions.map(({ permission }) => permission.key),
        ),
      ),
    ).sort();

    return {
      geradoEm: new Date().toISOString(),
      politicaDeRetencao: RETENTION_POLICY_VERSION,
      pedidoPeloProprioTitular: self,
      titular: {
        id: target.id,
        nome: target.name,
        email: target.email,
        situacao: target.status,
        visaoOperacional: target.operationalView,
        filialId: target.branchId,
        ultimoLoginEm: target.lastLoginAt,
        cadastradoEm: target.createdAt,
        atualizadoEm: target.updatedAt,
      },
      cargos: roles.map(({ role }) => ({ chave: role.key, nome: role.name })),
      permissoes: permissions,
      acesso: {
        sessoesAtivas: sessions,
        segundoFatorAtivo: mfa > 0,
        /*
         * O ROTULO DO APARELHO SAI; o `endpoint` e as chaves `p256dh`/`auth`
         * NAO. Os tres identificam o aparelho, mas os dois ultimos sao a
         * CREDENCIAL do canal de push: quem os tiver consegue entregar
         * notificacao naquele navegador. Um relatorio de acesso que os
         * imprimisse transformaria o exercicio de um direito na entrega de uma
         * chave — e num arquivo que passa a viver fora do sistema.
         */
        aparelhos: devices.map((device) => ({
          rotulo: device.deviceLabel,
          cadastradoEm: device.createdAt,
          ultimoEnvioEm: device.lastSuccessAt,
          falhasSeguidas: device.failureCount,
        })),
      },
      /*
       * TRABALHO REGISTRADO — em NUMERO, e a fronteira esta escrita abaixo.
       *
       * Cada pedido que este funcionario lancou carrega o nome e o telefone do
       * CLIENTE. Despejar os pedidos aqui atenderia o direito de acesso de uma
       * pessoa entregando o dado pessoal de centenas de outras, num arquivo que
       * sai do sistema. A contagem responde a pergunta que o titular tem
       * ("o que voces guardam sobre o meu trabalho?") sem virar a exportacao da
       * base de clientes.
       */
      trabalhoRegistrado: {
        aviso:
          'Os numeros abaixo contam registros em que este funcionario aparece como AUTOR. O conteudo deles nao e exportado aqui porque carrega dado pessoal de clientes e de colegas: um pedido de acesso de uma pessoa nao pode devolver a base de outra.',
        pedidosCriados: ordersCreated,
        caixasAbertos: registersOpened,
        caixasFechados: registersClosed,
        avisosRecebidos: notifications,
      },
      trilhaDeAuditoria: {
        aviso:
          'A trilha registra QUE esta pessoa praticou cada ato, e nao o dado que o ato tocou (audit-personal-data-redaction.ts redige na escrita). Ela e a razao pela qual a eliminacao aqui e ANONIMIZACAO e nao exclusao: apagar a linha do usuario apagaria a autoria de todo movimento de dinheiro registrado por ele.',
        linhasComEstaAutoria: auditRows,
        primeiraEm: auditFirst?.createdAt ?? null,
        ultimaEm: auditLast?.createdAt ?? null,
      },
    };
  }

  /**
   * CORRECAO (art. 18, III) — a metade que faltava, e so ela.
   *
   * O QUE JA EXISTIA: `PATCH /users/:id`, sob `user.manage` e com step-up.
   * Serve ao encarregado e nao ao titular — o garcom dependia do gerente para
   * corrigir a grafia do proprio nome.
   *
   * O QUE ESTA ROTA CORRIGE, e por que so isto. `nome`, e nao `email`. O
   * inventario declara os dois como dado pessoal de `User`, mas `email` nao e
   * so identificacao: e o IDENTIFICADOR DE LOGIN (`AuthService` procura por
   * ele), e unico globalmente, e troca-lo invalida sessao e revoga link de
   * conta. Auto-servico sobre ele nao seria correcao de dado, seria uma
   * primitiva de tomada de conta: quem roubasse uma sessao aberta no salao
   * moveria a conta para um e-mail proprio sem passar por segundo fator. Por
   * isso a correcao de e-mail continua onde esta — com `user.manage` e
   * `StepUpGuard` — e este caminho a recusa por construcao: o DTO nao tem o
   * campo.
   *
   * NAO ATENDE SESSAO DE SUPORTE (`requireDirectAccountSession`, no
   * controller): numa impersonacao, `sub` e o funcionario e quem digita e o
   * operador da plataforma. Corrigir "o proprio nome" ali seria um terceiro
   * escrevendo o nome de alguem sob a identidade da propria pessoa.
   */
  async correctOwnPersonalData(
    actor: JwtPayload,
    dto: CorrectOwnPersonalDataDto,
  ) {
    const target = await this.getUser(actor.tenantId, actor.sub);
    const name = dto.name.trim();
    if (name.length === 0) {
      throw new BadRequestException('O nome nao pode ficar vazio.');
    }

    const updated = await this.prisma.user.updateMany({
      where: { id: target.id, tenantId: actor.tenantId },
      data: { name },
    });
    if (updated.count !== 1) {
      throw new NotFoundException('Usuário não encontrado nesta conta.');
    }

    await this.auditLogService.create({
      tenantId: actor.tenantId,
      branchId: actor.branchId ?? null,
      userId: actor.sub,
      action: 'user.personal_data.corrected',
      entity: 'User',
      entityId: target.id,
      /*
       * `before`/`after` levam o campo `name`, que a rede de redacao substitui
       * por `<redigido>` na escrita. E o comportamento certo e nao uma perda: a
       * trilha precisa responder QUE o nome mudou, por ordem de quem e quando —
       * o valor anterior seria uma copia do dado pessoal com outro nome, numa
       * tabela ARCHIVE_ONLY por 1.825 dias.
       */
      before: { name: target.name },
      after: { name },
      metadata: {
        policyVersion: RETENTION_POLICY_VERSION,
        self: true,
        correctedFields: ['name'],
      },
    });

    return { id: target.id, nome: name, corrigidoEm: new Date().toISOString() };
  }

  /**
   * ELIMINACAO (art. 18, VI) — que aqui e ANONIMIZACAO, e o relatorio diz isso.
   *
   * A ORDEM DAS RECUSAS, e por que cada uma esta onde esta:
   *
   *  1. CONFIRMACAO — validacao da entrada, antes de tocar em qualquer estado.
   *  2. O PROPRIO ATOR — a unica recusa que nao depende do estado de NADA. Quem
   *     executa a anonimizacao e o autor da linha de auditoria que a registra;
   *     anonimizar a si mesmo seria destruir a identidade a que o registro do
   *     ato acabou de ser atribuido. E, na pratica, e o clique que tranca a
   *     pessoa para fora sem ninguem do outro lado para desfazer.
   *  3. BLOQUEIO LEGAL — a unica que vem de FORA do sistema. Um juiz determinou
   *     a preservacao e nenhuma confirmacao digitada revoga isso. Como no irmao
   *     deste servico, a recusa e AUDITADA: bloqueio que barra sem deixar
   *     rastro vira, meses depois, "pedimos e nada aconteceu".
   *  4. ULTIMO DONO ATIVO — autoridade. Anonimizar o unico dono tranca o
   *     restaurante para fora do proprio sistema, sem volta.
   *  5 e 6. TRABALHO EM CURSO — operacional. Caixa aberto por esta pessoa e
   *     pedido em aberto lancado por ela sao dinheiro e comida no meio do
   *     caminho. Derrubar alguem no meio do expediente nao e um direito
   *     exercido, e um estrago; recusar com o motivo escrito e resposta
   *     legitima, porque o pedido continua valendo depois do fechamento.
   */
  async anonymize(
    actor: JwtPayload,
    targetUserId: string,
    dto: AnonymizeUserDto,
  ): Promise<UserAnonymizationReport> {
    const target = await this.getUser(actor.tenantId, targetUserId);
    await this.authorization.assertCanManageUser(actor, target.id);

    if (dto.confirmation.trim() !== target.name.trim()) {
      throw new BadRequestException({
        code: 'USER_ANONYMIZATION_CONFIRMATION_MISMATCH',
        message:
          'A confirmacao precisa repetir exatamente o nome do usuario que sera anonimizado.',
      });
    }

    if (target.id === actor.sub) {
      throw new ForbiddenException({
        code: 'USER_ANONYMIZATION_SELF',
        message:
          'Ninguem anonimiza a propria identidade: o registro do ato ficaria atribuido a uma identidade que o proprio ato acabou de apagar. Peca a outro administrador.',
      });
    }

    const holds = await this.activePersonalHolds(actor);
    if (holds.length > 0) {
      await this.auditLogService.create({
        tenantId: actor.tenantId,
        branchId: actor.branchId ?? null,
        userId: actor.sub,
        action: 'user.personal_data.anonymization_blocked_by_legal_hold',
        entity: 'User',
        entityId: target.id,
        metadata: {
          policyVersion: RETENTION_POLICY_VERSION,
          reason: dto.reason.trim(),
          holdIds: holds.map((hold) => hold.id),
        },
      });
      throw new ConflictException({
        code: 'USER_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD',
        message:
          'Existe uma retencao legal ativa nesta conta. A anonimizacao so pode ocorrer depois que ela for liberada.',
        holds,
      });
    }

    const [openRegisters, openOrders] = await Promise.all([
      this.prisma.cashRegister.count({
        where: {
          tenantId: actor.tenantId,
          openedBy: target.id,
          status: CashRegisterStatus.OPEN,
        },
      }),
      this.prisma.order.count({
        where: {
          tenantId: actor.tenantId,
          createdBy: target.id,
          status: {
            in: [
              OrderStatus.DRAFT,
              OrderStatus.SENT,
              OrderStatus.IN_PREPARATION,
              OrderStatus.PARTIALLY_READY,
              OrderStatus.READY,
            ],
          },
        },
      }),
    ]);

    if (openRegisters > 0) {
      throw new ConflictException({
        code: 'USER_ANONYMIZATION_OPEN_CASH_REGISTER',
        message:
          'Este usuario tem caixa aberto. Feche o caixa antes de anonimizar: a conferencia de fechamento precisa do autor da abertura.',
        openCashRegisters: openRegisters,
      });
    }
    if (openOrders > 0) {
      throw new ConflictException({
        code: 'USER_ANONYMIZATION_OPEN_ORDERS',
        message:
          'Este usuario tem pedidos em aberto lancados por ele. Encerre ou transfira o atendimento antes de anonimizar.',
        openOrders,
      });
    }

    const now = new Date();
    const neutralHash = await neutralizedPasswordHash();
    const anonymizedEmail = `anonimizado+${target.id}${ANONYMIZED_EMAIL_DOMAIN}`;

    const [auditRows, ordersAuthored, registersTouched] = await Promise.all([
      this.prisma.auditLog.count({
        where: { tenantId: actor.tenantId, userId: target.id },
      }),
      this.prisma.order.count({
        where: { tenantId: actor.tenantId, createdBy: target.id },
      }),
      this.prisma.cashRegister.count({
        where: { tenantId: actor.tenantId, openedBy: target.id },
      }),
    ]);

    const written = await this.prisma.$transaction(async (tx) => {
      /*
       * A TRAVA DE AUTORIDADE ANTES DA LEITURA, no mesmo lugar em que
       * `UsersService.setStatus` a toma: sem ela, duas anonimizacoes
       * concorrentes sobre os dois ultimos donos leem "existe outro dono ativo"
       * ao mesmo tempo, as duas passam, e a conta acaba sem nenhum.
       */
      await lockLastActiveOwnerInvariantWithin(tx, actor.tenantId);
      await assertNotLastActiveOwnerWithin(tx, actor.tenantId, target.id);

      /*
       * A TRILHA VAI NA MESMA TRANSACAO, como na eliminacao do cliente: se a
       * auditoria falhar, a anonimizacao desfaz. O contrario — anonimizar e nao
       * registrar — e exatamente o estado que nao tem como ser explicado
       * depois, e sobre o unico modelo cuja razao de nao ser apagado E a
       * auditoria.
       *
       * `metadata` NAO carrega nome nem e-mail: a rede de redacao os
       * substituiria de qualquer forma, e gravar dado pessoal na trilha de uma
       * ANONIMIZACAO seria a contradicao mais direta possivel.
       */
      await this.auditLogService.createWithin(tx, {
        tenantId: actor.tenantId,
        branchId: actor.branchId ?? null,
        userId: actor.sub,
        action: 'user.personal_data.anonymized',
        entity: 'User',
        entityId: target.id,
        before: { status: target.status },
        after: { status: UserStatus.INACTIVE },
        metadata: {
          policyVersion: RETENTION_POLICY_VERSION,
          reason: dto.reason.trim(),
          redactedFields: [...USER_ANONYMIZATION_FIELDS],
          clearedModels: EXTRA_SUBJECT_CLEANUP.map((entry) => entry.model),
          remainingAuditTrailCount: auditRows,
        },
      });

      const redacted = await tx.user.updateMany({
        where: { id: target.id, tenantId: actor.tenantId },
        data: {
          name: ERASED_SUBJECT_NAME,
          /*
           * E-MAIL UNICO POR LINHA, e nao um marcador repetido: a coluna e
           * unique GLOBAL e um marcador comum colidiria no segundo usuario
           * anonimizado da mesma conta. Mesma forma do encerramento de conta,
           * que resolve o mesmo problema em SQL cru porque la a escrita e em
           * lote; aqui o id do alvo e conhecido e o Prisma basta.
           */
          email: anonymizedEmail,
          passwordHash: neutralHash,
          status: UserStatus.INACTIVE,
          /*
           * `authVersion` e o que mata o access token JA EMITIDO: o
           * `JwtAuthGuard` compara a versao do token contra o banco a cada
           * requisicao. Sem ele, a pessoa continuaria lancando pedido ate o
           * token expirar — "anonimizei mas ele segue operando" e pior do que
           * nao anonimizar, porque o dono acredita que resolveu.
           *
           * `platformSuspendedAt` NAO e tocado, de proposito e ao contrario do
           * encerramento de conta: aquele carimbo e a marca de quem a
           * PLATAFORMA trancou, e o `resume` dela destranca exatamente quem ele
           * marcou. Carimbar aqui faria uma reativacao de conta futura devolver
           * o acesso de uma identidade anonimizada.
           */
          authVersion: { increment: 1 },
          passwordConfiguredAt: null,
          provisionalPasswordAt: null,
          failedLoginAttempts: 0,
          loginLockedUntil: null,
        },
      });
      if (redacted.count !== 1) {
        throw new ConflictException({
          code: 'USER_ANONYMIZATION_LOST_RACE',
          message: 'O usuario mudou durante a anonimizacao. Tente novamente.',
        });
      }

      /*
       * OS NOMES COPIADOS DELE (ajustes do pedido, 11/11/2026): a comanda e o
       * relatorio leem o nome de quem aprovou gravado na linha. A pessoa
       * anonimizada nao pode continuar nomeada ali. Os ids ficam, como
       * `AuditLog.userId`: a linha User ja nao identifica ninguem.
       */
      const tenantId = actor.tenantId;
      const erased = ERASED_SUBJECT_NAME;
      await tx.approvalGrant.updateMany({
        where: { tenantId, approverUserId: target.id },
        data: { approverName: erased },
      });
      await tx.bill.updateMany({
        where: { tenantId, discountApprovedById: target.id },
        data: { discountApprovedByName: erased },
      });
      await tx.bill.updateMany({
        where: { tenantId, serviceApprovedById: target.id },
        data: { serviceApprovedByName: erased },
      });
      await tx.order.updateMany({
        where: { tenantId, discountApprovedById: target.id },
        data: { discountApprovedByName: erased },
      });
      await tx.deliveryOrder.updateMany({
        where: { tenantId, feeApprovedById: target.id },
        data: { feeApprovedByName: erased },
      });

      const sessions = await tx.refreshToken.deleteMany({
        where: { userId: target.id },
      });
      const links = await tx.accountActionToken.updateMany({
        where: { userId: target.id, consumedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      const devices = await tx.pushSubscription.deleteMany({
        where: { tenantId: actor.tenantId, userId: target.id },
      });
      const mfaCredential = await tx.multiFactorCredential.deleteMany({
        where: { userId: target.id },
      });
      const mfaEnrollment = await tx.mfaEnrollment.deleteMany({
        where: { userId: target.id },
      });
      const mfaRecovery = await tx.mfaRecoveryCode.deleteMany({
        where: { userId: target.id },
      });
      const mfaChallenges = await tx.mfaLoginChallenge.deleteMany({
        where: { userId: target.id },
      });

      return {
        RefreshToken: sessions.count,
        AccountActionToken: links.count,
        PushSubscription: devices.count,
        MultiFactorCredential: mfaCredential.count,
        MfaEnrollment: mfaEnrollment.count,
        MfaRecoveryCode: mfaRecovery.count,
        MfaLoginChallenge: mfaChallenges.count,
      };
    });

    /*
     * O SOCKET CAI JUNTO. Sem isto, a tela do aparelho continuaria recebendo
     * evento de mesa e comanda ate a proxima requisicao HTTP falhar — a pessoa
     * veria o salao ao vivo de uma identidade que nao existe mais.
     */
    this.realtimeService.disconnectUser(target.id, 'identity_changed');
    if (actor.branchId) {
      this.realtimeService.emitToBranch(
        actor.tenantId,
        actor.branchId,
        'user.updated',
        { userId: target.id },
      );
    }

    return {
      userId: target.id,
      anonymizedAt: now.toISOString(),
      policyVersion: RETENTION_POLICY_VERSION,
      redactedRows: { User: 1 },
      deletedRows: {
        RefreshToken: written.RefreshToken,
        PushSubscription: written.PushSubscription,
        MultiFactorCredential: written.MultiFactorCredential,
        MfaEnrollment: written.MfaEnrollment,
        MfaRecoveryCode: written.MfaRecoveryCode,
        MfaLoginChallenge: written.MfaLoginChallenge,
      },
      revokedRows: { AccountActionToken: written.AccountActionToken },
      remainders: buildRemainders(auditRows, ordersAuthored, registersTouched),
    };
  }

  private async activePersonalHolds(actor: JwtPayload) {
    const now = new Date();
    return this.prisma.dataRetentionHold.findMany({
      where: {
        tenantId: actor.tenantId,
        releasedAt: null,
        startsAt: { lte: now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          { OR: [{ branchId: null }, { branchId: actor.branchId }] },
          {
            OR: [
              { dataClass: null },
              { dataClass: { in: PERSONAL_HOLD_CLASSES } },
            ],
          },
        ],
      },
      select: {
        id: true,
        reason: true,
        legalReference: true,
        expiresAt: true,
      },
    });
  }

  private async getUser(tenantId: string, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        operationalView: true,
        branchId: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!user) throw new NotFoundException('Usuário não encontrado.');
    return user;
  }
}

/**
 * O QUE SOBRA, e por que — a parte do recibo que nao pode ser omitida.
 *
 * Um relatorio de anonimizacao que so lista o que sumiu deixa quem atende o
 * titular sem resposta para a unica pergunta seguinte: "entao nao sobrou nada?".
 * Sobra, e cada linha aqui diz o que e por que.
 */
function buildRemainders(
  auditRows: number,
  orders: number,
  registers: number,
): UserAnonymizationRemainder[] {
  const remainders: UserAnonymizationRemainder[] = [];
  if (auditRows > 0) {
    remainders.push({
      resource: 'AuditLog',
      count: auditRows,
      basis: 'AUDIT_AUTHORSHIP',
      explanation:
        'A trilha continua apontando para o identificador desta linha, que e a razao de ela nao ter sido apagada. O que ela guarda e QUE esta autoria praticou cada ato — nome e e-mail sairam do cadastro, e a trilha nunca os guardou (a redacao acontece na escrita).',
    });
  }
  if (orders > 0) {
    remainders.push({
      resource: 'Order',
      count: orders,
      basis: 'FISCAL_OBLIGATION',
      explanation:
        'Pedidos lancados por esta pessoa sustentam nota e fechamento de caixa (art. 16, I). Eles apontam para o identificador, e nao para o nome: o pedido permanece, o autor deixa de ser identificavel.',
    });
  }
  if (registers > 0) {
    remainders.push({
      resource: 'CashRegister',
      count: registers,
      basis: 'FISCAL_OBLIGATION',
      explanation:
        'Aberturas de caixa carregam o identificador de quem abriu, e a conferencia de sobra e falta depende dele. Mesma regra do pedido: fica o identificador, sai a pessoa.',
    });
  }
  return remainders;
}
