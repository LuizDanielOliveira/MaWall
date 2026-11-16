import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationEntityType,
  Prisma,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  AUTHORITY_EFFECT_FLAGS,
  authorityEffectsWithoutOrderOwnership,
  DEFAULT_AUTHORITY_POLICY,
  resolveAuthority,
  type AuthorityEffectFlag,
  type AuthorityPolicyInput,
} from './integration-authority';
import { IntegrationConnectionsService } from './integration-connections.service';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { NINETYNINE_FOOD_PROVIDER } from './adapters/ninetynine-food.protocol';
import { ninetyNineFoodProductionOpenFor } from './ninetynine-food-production';

/**
 * A matriz de autoridade so governa o PEDIDO.
 *
 * `IntegrationEntityType` tem seis valores, mas os TRES pontos de decisao que
 * existem no sistema (integration-sync.service.ts, duas vezes, e
 * channel-scheduled-orders.service.ts) consultam `entityType: 'ORDER'` — e
 * nenhum outro. Oferecer um seletor de entidade na tela seria vender ao dono
 * um interruptor que nao esta ligado em nada: ele configuraria PRODUCT,
 * salvaria com sucesso e continuaria sem entender por que o comportamento nao
 * mudou. Quando um segundo ponto de decisao aparecer, a rota ganha o parametro
 * — nao antes.
 */
export const AUTHORITY_POLICY_ENTITY_TYPE = IntegrationEntityType.ORDER;

/** Motivo: e a justificativa auditavel da decisao, nao um rotulo. */
const REASON_MIN_LENGTH = 8;
const REASON_MAX_LENGTH = 500;

export const AUTHORITY_MODES = [
  IntegrationAuthorityMode.CONTROL_PLANE_READ,
  IntegrationAuthorityMode.ASSISTED_WRITE,
  IntegrationAuthorityMode.RESTAURANT_OS_SOR,
] as const;

/**
 * Campos que o PUT pode mexer. `ownsOrderLifecycle` fica FORA de
 * `AUTHORITY_EFFECT_FLAGS` de proposito: ele nao e um efeito, e a condicao de
 * existencia dos outros quatro.
 */
export const AUTHORITY_CAPABILITY_FIELDS = [
  'ownsOrderLifecycle',
  ...AUTHORITY_EFFECT_FLAGS,
] as const;

export type AuthorityCapabilityField =
  (typeof AUTHORITY_CAPABILITY_FIELDS)[number];

/**
 * Corpo do PUT. TUDO opcional menos o motivo — ver `omitted` abaixo.
 */
export type SaveAuthorityPolicyInput = {
  authorityMode?: IntegrationAuthorityMode;
  ownsOrderLifecycle?: boolean;
  ownsStockEffects?: boolean;
  ownsKitchenTickets?: boolean;
  ownsBilling?: boolean;
  ownsFiscal?: boolean;
  /** Obrigatorio em TODA gravacao: sem ele a auditoria nao explica nada. */
  reason: string;
  /**
   * O que fazer com campo AUSENTE do corpo.
   *
   * `keep` (padrao) mantem o valor atual. `reset` devolve o campo ausente ao
   * default do sistema — e a unica forma de "apagar" por omissao, e ela e
   * EXPLICITA. Sem essa distincao, um cliente antigo (ou um PUT montado a mao
   * com dois campos) revogaria em silencio a posse do estoque que outra pessoa
   * acabou de conceder: PUT semanticamente puro substitui o recurso inteiro, e
   * aqui "substituir" significa desligar a materializacao de pedido de uma
   * loja que esta vendendo.
   */
  omitted?: 'keep' | 'reset';
  /**
   * `updatedAt` que a TELA leu antes de editar. Quando vem e nao bate com o
   * que esta gravado agora, a gravacao e recusada (409): duas abas abertas no
   * mesmo painel, cada uma com metade da decisao, sobrescrevem uma a outra sem
   * deixar rastro de que houve conflito. `null`/ausente = sem checagem.
   */
  expectedUpdatedAt?: string | null;
};

export type AuthorityEffectsView = {
  /** Espelhar e sempre permitido: e leitura, nao efeito. */
  mayMirror: true;
  mayMaterializeOrder: boolean;
  mayApplyStockEffects: boolean;
  mayCreateKitchenTickets: boolean;
  mayCreateBilling: boolean;
  mayIssueFiscal: boolean;
  mayCommandProvider: boolean;
  /** Codigo de `AUTHORITY_REASONS` — vai para a auditoria e para a tela. */
  decisionReason: string;
};

export type AuthorityPolicyView = {
  entityType: IntegrationEntityType;
  /**
   * `true` = NAO existe linha gravada; os campos abaixo sao o padrao do
   * sistema, nao a escolha de ninguem. A tela precisa dizer isso com todas as
   * letras: um painel que mostra "modo espelho" sem essa marca faz o dono
   * acreditar que alguem decidiu espelhar — quando o que houve foi omissao.
   */
  isDefault: boolean;
  authorityMode: IntegrationAuthorityMode;
  ownsOrderLifecycle: boolean;
  ownsStockEffects: boolean;
  ownsKitchenTickets: boolean;
  ownsBilling: boolean;
  ownsFiscal: boolean;
  /** Null enquanto for o default: ninguem justificou coisa nenhuma ainda. */
  reason: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  /** Token de versao para o `expectedUpdatedAt` do PUT. */
  updatedAt: string | null;
  /** O que esta politica PRODUZ, pela mesma `resolveAuthority` do runtime. */
  effects: AuthorityEffectsView;
};

/**
 * Matriz de autoridade configuravel: quem manda em que, por conexao.
 *
 * Ate aqui a matriz existia so como leitura — tres `findUnique` e nenhum
 * `create`/`update`/`upsert` em lugar nenhum do codigo. Na pratica isso
 * significava que instalacao nova espelhava para sempre e a unica forma de
 * mudar era SQL a mao no banco de producao. Este servico e a porta de escrita,
 * e ela e estreita de proposito:
 *
 * - combinacao incoerente e RECUSADA na gravacao, com os campos culpados na
 *   mensagem. Aceita-la produziria uma linha que a tela mostra ligada e que o
 *   processamento nega em silencio — o pior dos dois mundos;
 * - campo ausente do corpo NAO e apagado sem intencao explicita (`omitted`);
 * - toda mudanca vira `AuditLog` com o antes e o depois, incluindo o "antes"
 *   sintetico quando a linha nao existia (senao a trilha comeca do nada e
 *   ninguem descobre que o default estava valendo).
 */
@Injectable()
export class IntegrationAuthorityPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly audit: AuditLogService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  /**
   * Politica atual da conexao — ou o default EXPLICITAMENTE marcado como
   * default quando ninguem decidiu.
   */
  async find(user: JwtPayload, publicId: string): Promise<AuthorityPolicyView> {
    const { tenantId, connection } = await this.scope(user, publicId);
    const row = await this.prisma.integrationAuthorityPolicy.findUnique({
      where: {
        connectionId_entityType: {
          connectionId: connection.id,
          entityType: AUTHORITY_POLICY_ENTITY_TYPE,
        },
        tenantId,
      },
    });
    return this.toView(row, await this.decidedByName(tenantId, row?.decidedBy));
  }

  async save(
    user: JwtPayload,
    publicId: string,
    input: SaveAuthorityPolicyInput,
  ): Promise<AuthorityPolicyView> {
    const reason = String(input.reason ?? '').trim();
    if (
      reason.length < REASON_MIN_LENGTH ||
      reason.length > REASON_MAX_LENGTH
    ) {
      throw new BadRequestException({
        code: 'INTEGRATION_AUTHORITY_REASON_REQUIRED',
        message: `Explique a decisao em ${REASON_MIN_LENGTH} a ${REASON_MAX_LENGTH} caracteres: a matriz de autoridade decide se o pedido do canal baixa estoque e emite nota, e uma mudanca sem motivo e inauditavel.`,
      });
    }

    const { tenantId, branchId, connection } = await this.scope(user, publicId);
    const expectedUpdatedAt = parseExpectedUpdatedAt(input.expectedUpdatedAt);

    const { before, after } = await this.prisma.$transaction(async (tx) => {
      // Serializa gravacoes concorrentes NESTA politica. Sem o lock, duas
      // abas salvando juntas fazem leitura-modificacao-escrita sobre o mesmo
      // estado e a segunda mescla sobre um "atual" que ja e passado — o
      // classico lost update, aqui aplicado a baixa de estoque.
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-authority:${connection.id}:${AUTHORITY_POLICY_ENTITY_TYPE}`}, 0)) IS NULL AS "locked"`,
      );

      const current = await tx.integrationAuthorityPolicy.findUnique({
        where: {
          connectionId_entityType: {
            connectionId: connection.id,
            entityType: AUTHORITY_POLICY_ENTITY_TYPE,
          },
          tenantId,
        },
      });

      if (expectedUpdatedAt !== null) {
        const currentStamp = current?.updatedAt?.toISOString() ?? null;
        // `null` esperado significa "eu li o DEFAULT": se ja existe linha,
        // alguem decidiu entre a leitura e o clique.
        if (currentStamp !== expectedUpdatedAt.value) {
          throw new ConflictException({
            code: 'INTEGRATION_AUTHORITY_STALE',
            message:
              'A matriz de autoridade mudou depois que esta tela a leu. Recarregue para nao desfazer, sem querer, a decisao de outra pessoa.',
          });
        }
      }

      // Base da mesclagem: o que esta gravado, ou o default do sistema quando
      // nao ha linha. Com `omitted: 'reset'` a base e SEMPRE o default — a
      // unica forma de apagar por omissao, e ela e pedida em voz alta.
      const base: AuthorityPolicyInput =
        input.omitted === 'reset' || !current
          ? { ...DEFAULT_AUTHORITY_POLICY }
          : {
              authorityMode: current.authorityMode,
              ownsOrderLifecycle: current.ownsOrderLifecycle,
              ownsStockEffects: current.ownsStockEffects,
              ownsKitchenTickets: current.ownsKitchenTickets,
              ownsBilling: current.ownsBilling,
              ownsFiscal: current.ownsFiscal,
            };

      const next: AuthorityPolicyInput = {
        authorityMode: input.authorityMode ?? base.authorityMode,
        ownsOrderLifecycle: input.ownsOrderLifecycle ?? base.ownsOrderLifecycle,
        ownsStockEffects: input.ownsStockEffects ?? base.ownsStockEffects,
        ownsKitchenTickets: input.ownsKitchenTickets ?? base.ownsKitchenTickets,
        ownsBilling: input.ownsBilling ?? base.ownsBilling,
        ownsFiscal: input.ownsFiscal ?? base.ownsFiscal,
      };

      assertAuthorityCoherent(next);
      assertProviderMaySellOrders(connection.provider, next, {
        production:
          (this.config?.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
          'production',
        ninetyNineFoodSaleEnabled:
          (this.config?.get<string>('NINETYNINE_FOOD_ORDER_SALE_ENABLED') ??
            process.env.NINETYNINE_FOOD_ORDER_SALE_ENABLED) === 'true',
        ninetyNineFoodProductionEnabled:
          (this.config?.get<string>('NINETYNINE_FOOD_PRODUCTION_ENABLED') ??
            process.env.NINETYNINE_FOOD_PRODUCTION_ENABLED) === 'true',
      });

      const decidedAt = new Date();
      const saved = current
        ? await tx.integrationAuthorityPolicy.update({
            where: { id: current.id, tenantId },
            data: { ...next, reason, decidedBy: user.sub, decidedAt },
          })
        : await tx.integrationAuthorityPolicy.create({
            data: {
              tenantId,
              branchId,
              connectionId: connection.id,
              entityType: AUTHORITY_POLICY_ENTITY_TYPE,
              ...next,
              reason,
              decidedBy: user.sub,
              decidedAt,
            },
          });

      return { before: current, after: saved };
    });

    // Auditoria FORA da transacao de proposito: a decisao ja esta gravada, e
    // um AuditLog que falha nao pode desfazer a configuracao que o dono
    // acabou de tomar. O `before` sintetico (default marcado) existe para a
    // trilha nao comecar do nada — sem ele, a primeira mudanca de todas
    // parece ter surgido de um estado desconhecido.
    await this.audit.create({
      tenantId,
      branchId,
      userId: user.sub,
      action: 'integration_authority.updated',
      entity: 'IntegrationAuthorityPolicy',
      entityId: after.id,
      before: auditSnapshot(before),
      after: auditSnapshot(after),
      metadata: {
        publicId,
        provider: connection.provider,
        connectionId: connection.id,
        entityType: AUTHORITY_POLICY_ENTITY_TYPE,
        omitted: input.omitted === 'reset' ? 'reset' : 'keep',
        wasDefault: before === null,
        // O efeito RESULTANTE, pela mesma funcao do runtime: a auditoria
        // registra o que a decisao PASSOU A PERMITIR, nao so os flags.
        decisionReason: resolveAuthority(after).reason,
      },
    });

    return this.toView(
      after,
      await this.decidedByName(tenantId, after.decidedBy),
    );
  }

  /** Conexao escopada ao tenant/filial do token — 400 quando nao existe. */
  private async scope(user: JwtPayload, publicId: string) {
    const branchId = user.branchId;
    if (!branchId) throw new BadRequestException('Usuario sem filial ativa.');
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    // The scoped iFood release opens this shared route, never another
    // provider's authority matrix. Broad integration writes remain separate.
    //
    // A 99Food entra pela chave de producao PROPRIA (H-3, 16/11/2026): sem ela
    // a conexao da 99Food nunca chegava a "A venda e nossa" em producao e so
    // espelhava o cardapio. A chave abre a ROTA; a venda continua pedindo
    // `NINETYNINE_FOOD_ORDER_SALE_ENABLED` e a nota continua recusada, as duas
    // em `assertProviderMaySellOrders`.
    const env = (key: string) =>
      this.config?.get<string>(key) ?? process.env[key];
    const release = resolveReleaseCapabilitiesFrom(
      (key) => this.config?.get(key) ?? process.env[key],
    );
    if (
      env('NODE_ENV') === 'production' &&
      !release.INTEGRATION_WRITES_ENABLED &&
      connection.provider !== 'ifood' &&
      !ninetyNineFoodProductionOpenFor(connection.provider, env)
    ) {
      throw new NotFoundException('Recurso indisponivel');
    }
    return { tenantId: user.tenantId, branchId, connection };
  }

  /**
   * Nome de quem decidiu, para a tela nao mostrar um uuid.
   *
   * Usuario removido devolve `null` — e a decisao continua valendo: apagar o
   * autor nunca pode apagar a decisao.
   */
  private async decidedByName(
    tenantId: string,
    userId: string | null | undefined,
  ) {
    if (!userId) return null;
    const found = await this.prisma.user.findFirst({
      where: { id: userId, tenantId },
      select: { name: true },
    });
    return found?.name ?? null;
  }

  private toView(
    row: {
      entityType: IntegrationEntityType;
      authorityMode: IntegrationAuthorityMode;
      ownsOrderLifecycle: boolean;
      ownsStockEffects: boolean;
      ownsKitchenTickets: boolean;
      ownsBilling: boolean;
      ownsFiscal: boolean;
      reason: string;
      decidedBy: string | null;
      decidedAt: Date;
      updatedAt: Date;
    } | null,
    decidedByName: string | null,
  ): AuthorityPolicyView {
    // A decisao vem de `resolveAuthority(row)` — com `row` NULO quando nao ha
    // linha. E o mesmo argumento que o processamento passa, entao a tela nao
    // pode discordar do que o pedido vai encontrar.
    const decision = resolveAuthority(row);
    const values: AuthorityPolicyInput = row ?? DEFAULT_AUTHORITY_POLICY;
    return {
      entityType: row?.entityType ?? AUTHORITY_POLICY_ENTITY_TYPE,
      isDefault: row === null,
      authorityMode: values.authorityMode,
      ownsOrderLifecycle: values.ownsOrderLifecycle,
      ownsStockEffects: values.ownsStockEffects,
      ownsKitchenTickets: values.ownsKitchenTickets,
      ownsBilling: values.ownsBilling,
      ownsFiscal: values.ownsFiscal,
      reason: row?.reason ?? null,
      decidedBy: row?.decidedBy ?? null,
      decidedByName: row ? decidedByName : null,
      decidedAt: row?.decidedAt?.toISOString() ?? null,
      updatedAt: row?.updatedAt?.toISOString() ?? null,
      effects: {
        mayMirror: true,
        mayMaterializeOrder: decision.mayMaterializeOrder,
        mayApplyStockEffects: decision.mayApplyStockEffects,
        mayCreateKitchenTickets: decision.mayCreateKitchenTickets,
        mayCreateBilling: decision.mayCreateBilling,
        mayIssueFiscal: decision.mayIssueFiscal,
        mayCommandProvider: decision.mayCommandProvider,
        decisionReason: decision.reason,
      },
    };
  }
}

/**
 * Recusa a combinacao incoerente ANTES de gravar, citando os campos.
 *
 * Exportada porque e o coracao do requisito: a mesma invariante que
 * `resolveAuthority` aplica em runtime tem que barrar a ESCRITA. Guardar a
 * linha e negar o efeito depois seria o comportamento mais caro possivel — o
 * dono ligaria "baixar estoque", leria "salvo", e descobriria meses depois,
 * num inventario, que nenhuma venda do iFood nunca baixou nada.
 *
 * O modo nao entra na conta: `resolveAuthority` so examina os flags sob
 * RESTAURANT_OS_SOR, entao uma linha incoerente gravada em modo espelho fica
 * dormente ate alguem promover o modo — e ai a negativa aparece sem que
 * ninguem tenha tocado nos flags.
 */
export function assertAuthorityCoherent(policy: AuthorityPolicyInput): void {
  const orphans = authorityEffectsWithoutOrderOwnership(policy);
  if (orphans.length === 0) return;
  throw new BadRequestException({
    code: 'INTEGRATION_AUTHORITY_INCOHERENT',
    fields: orphans,
    message: `${describeOrphans(orphans)} ${
      orphans.length === 1 ? 'e efeito' : 'sao efeitos'
    } de um pedido: sem "abrir o pedido aqui" ligado nao existe pedido a que ${
      orphans.length === 1 ? 'atribui-lo' : 'atribui-los'
    }. Ligue "abrir o pedido aqui" ou desligue ${
      orphans.length === 1 ? 'esse item' : 'esses itens'
    }.`,
  });
}

/** Nome de dono de restaurante para cada flag, usado na mensagem de recusa. */
const ORPHAN_LABELS: Record<AuthorityEffectFlag, string> = {
  ownsStockEffects: 'Baixar estoque',
  ownsKitchenTickets: 'Abrir comanda na cozinha',
  ownsBilling: 'Lancar a conta no caixa',
  ownsFiscal: 'Emitir a nota fiscal',
};

function describeOrphans(orphans: AuthorityEffectFlag[]): string {
  const labels = orphans.map((flag) => ORPHAN_LABELS[flag]);
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(', ')} e ${labels[labels.length - 1]}`;
}

function parseExpectedUpdatedAt(
  value: string | null | undefined,
): { value: string | null } | null {
  if (value === undefined) return null;
  // `null` explicito e uma afirmacao: "li o default, nao existia linha".
  if (value === null) return { value: null };
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new BadRequestException({
      code: 'INTEGRATION_AUTHORITY_BASELINE_INVALID',
      message: 'A versao lida pela tela nao e uma data valida.',
    });
  }
  return { value: parsed.toISOString() };
}

/**
 * Fotografia auditavel. `null` vira o default MARCADO como default: sem isso,
 * a primeira gravacao registra um "antes" vazio e a trilha nao consegue provar
 * que a conexao estava em modo espelho por omissao.
 */
function auditSnapshot(
  row: {
    authorityMode: IntegrationAuthorityMode;
    ownsOrderLifecycle: boolean;
    ownsStockEffects: boolean;
    ownsKitchenTickets: boolean;
    ownsBilling: boolean;
    ownsFiscal: boolean;
    reason: string;
    decidedBy: string | null;
  } | null,
): Prisma.InputJsonValue {
  if (!row) {
    return {
      isDefault: true,
      ...DEFAULT_AUTHORITY_POLICY,
      reason: null,
      decidedBy: null,
    };
  }
  return {
    isDefault: false,
    authorityMode: row.authorityMode,
    ownsOrderLifecycle: row.ownsOrderLifecycle,
    ownsStockEffects: row.ownsStockEffects,
    ownsKitchenTickets: row.ownsKitchenTickets,
    ownsBilling: row.ownsBilling,
    ownsFiscal: row.ownsFiscal,
    reason: row.reason,
    decidedBy: row.decidedBy,
  };
}

/**
 * A venda do pedido da 99Food nasce DESLIGADA e nunca emite nota.
 *
 * `RESTAURANT_OS_SOR` manda o kernel materializar o pedido do canal — comanda,
 * estoque, conta. Para a 99Food isso so e aceito quando o ambiente liga
 * `NINETYNINE_FOOD_ORDER_SALE_ENABLED` e NAO e producao (ou a producao foi aberta para ela com
 * `NINETYNINE_FOOD_PRODUCTION_ENABLED`, depois de provada na homologacao): o caminho foi escrito
 * contra a documentacao e precisa ser provado no sandbox antes de receber
 * pedido de cliente de verdade. Sem a chave a conexao 99Food fica em espelho
 * (`CONTROL_PLANE_READ`) ou em comando sem efeito local (`ASSISTED_WRITE`).
 *
 * `ownsFiscal` e recusado SEMPRE para a 99Food: o fiscal de marketplace e
 * intermediado pelo CNPJ do parceiro e so o do iFood esta implementado.
 *
 * A recusa mora aqui, na UNICA escrita da matriz, em vez de virar um pedido
 * torto na cozinha. So olha o provider da 99Food: para qualquer outro (iFood
 * incluido) esta funcao retorna sem fazer nada.
 */
export function assertProviderMaySellOrders(
  provider: string,
  next: AuthorityPolicyInput,
  environment: {
    production: boolean;
    ninetyNineFoodSaleEnabled: boolean;
    /** `NINETYNINE_FOOD_PRODUCTION_ENABLED`: a producao aberta para ela. */
    ninetyNineFoodProductionEnabled?: boolean;
  },
) {
  if (provider !== NINETYNINE_FOOD_PROVIDER) return;
  if (next.ownsFiscal) {
    throw new ConflictException({
      code: 'NINETYNINE_FOOD_FISCAL_UNAVAILABLE',
      message:
        'A nota fiscal do pedido da 99Food ainda nao e emitida pelo MaWall. Deixe "Fiscal" desligado nesta conexao.',
    });
  }
  if (next.authorityMode !== IntegrationAuthorityMode.RESTAURANT_OS_SOR) return;
  if (
    environment.ninetyNineFoodSaleEnabled &&
    (!environment.production ||
      environment.ninetyNineFoodProductionEnabled === true)
  )
    return;
  throw new ConflictException({
    code: 'NINETYNINE_FOOD_ORDER_SALE_UNAVAILABLE',
    message:
      'O pedido da 99Food ainda nao vira venda neste ambiente. A conexao aceita espelho ou comando assistido.',
  });
}
