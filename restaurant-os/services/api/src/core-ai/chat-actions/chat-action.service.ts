import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { Prisma, type AiChatAction, type UnitOfMeasure } from '@prisma/client';
import type { Regionalization } from '@restaurant-os/money-core';
import type { JwtPayload } from '../../auth/auth.types';
import { AuditLogService } from '../../audit/audit.service';
import { CategoriesService } from '../../categories/categories.service';
import {
  AI_MODES_WITH_CONFIRMED_ACTIONS,
  resolveReleaseCapabilitiesFrom,
} from '../../config/release-capabilities';
import { PrismaService } from '../../database/prisma.service';
import { missingPermissionSentence } from '../common/permission-label';
import { RecipesService } from '../../inventory/recipes.service';
import { IngredientsService } from '../../inventory/ingredients.service';
import { ProductsService } from '../../products/products.service';
import { lockFiscalConfiguration } from '../../fiscal/fiscal-configuration';
import { SettingsService } from '../../settings/settings.service';
import {
  draftCreateDish,
  draftSettingsChange,
  draftUpdateDish,
  loadDishDraftSnapshot,
  readCreateDishInput,
  type ChatActionDetail,
  type ChatActionKey,
  type ChatActionPreview,
  type CreateDishPayload,
  type DraftResult,
  type SettingsPayload,
  type UpdateDishInput,
  type UpdateDishPayload,
} from './chat-action-drafts';
import { AI_EDITABLE_SETTINGS, displaySettingValue } from './settings-catalog';
import {
  COMPARISON_TTL_MS,
  COMPARISON_READ_PERMISSIONS,
  COMPARISON_WRITE_PERMISSIONS,
  CONTRIBUTION_NOTICE,
  comparisonPermissions,
  dishSnapshotHash,
  readComparisonVariants,
  signComparison,
  verifyComparison,
  type ComparisonSource,
  type DishComparison,
} from './dish-comparison';

/** Tempo para a pessoa ler, responder a Sinapse e confirmar. */
const ACTION_TTL_MS = 60 * 60 * 1000;

/**
 * O que a Sinapse ouve quando pede para preparar uma acao com as acoes
 * desligadas (AI_MODE sem confirmacao). Diz que e o modo da instalacao, nao
 * falta de permissao, e qual e a parte util que continua cabendo a ela.
 */
export const CHAT_ACTIONS_OFF_MESSAGE =
  'As ações da ALI estão desligadas nesta instalação (modo só leitura): ela não prepara nem faz mudanças. Isso não é falta de permissão de ninguém. Entregue o plano completo e o caminho exato na tela para a pessoa fazer a mudança.';

/**
 * `PREVIEW` e o cartao de previa (`plan_dish`): nada foi gravado, nao tem
 * linha em AiChatAction e nunca e confirmavel (o id nao e um UUID, entao a
 * rota de confirmacao recusa antes de tudo).
 */
export type ChatActionStatus =
  | 'PROPOSED'
  | 'EXECUTING'
  | 'EXECUTED'
  | 'CANCELLED'
  | 'FAILED'
  | 'EXPIRED'
  | 'PREVIEW';

/** Prefixo do id do cartao de previa: nao e UUID, nunca vai ao banco. */
export const PREVIEW_CARD_PREFIX = 'preview:';

/** O cartao que a tela mostra embaixo da resposta. */
export type ChatActionCard = Readonly<{
  id: string;
  actionKey: string;
  status: ChatActionStatus;
  titulo: string;
  linhas: readonly string[];
  avisos: readonly string[];
  expiresAt: string;
  resultado: string | null;
  link: string | null;
  /** Campos para o cartao desenhar; rascunho antigo nao tem. */
  detalhe: ChatActionDetail | null;
  comparacao?: DishComparison;
}>;

export type PlanContext = Readonly<{
  tenantId: string;
  branchId: string;
  regionalization: Regionalization;
}>;

export type PrepareContext = Readonly<{
  tenantId: string;
  branchId: string;
  subjectId: string;
  conversationId: string;
  permissions: readonly string[];
  regionalization: Regionalization;
}>;

/**
 * A marca ativa do painel, honrada SO por `prepare`: a categoria nova nasce
 * nela, e o casamento por nome so ve as categorias dela. A comparacao e a
 * confirmacao leem o cardapio inteiro de proposito — o hash do retrato
 * (`dishSnapshotHash`) precisa bater entre as duas, e um recorte de um lado so
 * o quebraria.
 */
type BrandScope = Readonly<{ brandId?: string | null }>;

type ActionResult = Readonly<{
  mensagem: string;
  link: string;
  ids: Readonly<Record<string, string | null>>;
}>;

/**
 * ACOES QUE A SINAPSE PREPARA E UMA PESSOA CONFIRMA (AI_MODE=confirm).
 *
 * `prepare` so grava o rascunho validado; `confirm` executa pelos MESMOS
 * servicos das telas (Cardapio, Ficha tecnica, Configuracoes) com o usuario
 * que clicou, depois de conferir de novo a permissao dele. A rota de
 * confirmacao roda na transacao idempotente da API: categoria, prato e ficha
 * tecnica entram juntos ou nada entra, e um segundo clique devolve o mesmo
 * resultado em vez de criar outro prato.
 */
@Injectable()
export class ChatActionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    private readonly products: ProductsService,
    private readonly categories: CategoriesService,
    private readonly recipes: RecipesService,
    private readonly ingredients: IngredientsService,
    private readonly settings: SettingsService,
  ) {}

  /** As acoes so existem com `AI_MODE=confirm` (ou `autonomous`). */
  enabled(): boolean {
    return AI_MODES_WITH_CONFIRMED_ACTIONS.includes(
      resolveReleaseCapabilitiesFrom((key) => this.config.get(key)).AI_MODE,
    );
  }

  async prepare(
    ctx: PrepareContext & BrandScope,
    tool: string,
    input: Readonly<Record<string, unknown>>,
  ) {
    const draftRef = `action:${randomUUID()}`;
    if (!this.enabled()) {
      // Modo da instalacao, nao permissao de ninguem: a resposta certa e o
      // plano e o caminho na tela, nunca "procure um administrador".
      return {
        ref: draftRef,
        status: 'indisponivel',
        mensagem: CHAT_ACTIONS_OFF_MESSAGE,
      };
    }
    const draft = await this.draft(ctx, tool, input);
    if (!draft.ok) {
      return {
        ref: draftRef,
        status: 'faltam_dados',
        problemas: draft.problemas,
        ...(draft.opcoes ? { opcoes: draft.opcoes } : {}),
      };
    }
    const missing = draft.permissions.filter(
      (permission) => !ctx.permissions.includes(permission),
    );
    if (missing.length > 0) {
      return {
        ref: draftRef,
        status: 'sem_permissao',
        mensagem: `Esta pessoa não pode confirmar esta ação: ${missingPermissionSentence(missing)} Até lá, entregue o plano e o caminho na tela para quem tem a permissão fazer.`,
      };
    }
    const action = await this.prisma.aiChatAction.create({
      data: {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        conversationId: ctx.conversationId,
        createdByUserId: ctx.subjectId,
        actionKey: draft.actionKey,
        payload: {
          ...draft.payload,
          ...(draft.previousValues
            ? { previousValues: draft.previousValues }
            : {}),
        },
        preview: draft.preview,
        expiresAt: new Date(Date.now() + ACTION_TTL_MS),
      },
    });
    return {
      ref: `action:${action.id}`,
      status: 'pronto_para_confirmar',
      titulo: draft.preview.titulo,
      linhas: draft.preview.linhas,
      avisos: draft.preview.avisos,
      instrucao:
        'Nada mudou ainda: a pessoa confere e confirma no cartão abaixo da resposta.',
    };
  }

  /**
   * PREVIA DE PRATO NOVO, SEM GRAVAR NADA.
   *
   * Com as acoes desligadas (so leitura) ou sem a permissao de confirmar, a
   * Sinapse ainda monta o prato inteiro: a MESMA validacao do rascunho
   * (nomes do estoque, unidades, custo, CMV, porcoes, regras de venda sem
   * estoque) devolve as perguntas que faltam ou um cartao de previa. Nada vai
   * ao banco: o cartao nao tem linha em AiChatAction e nao se confirma.
   */
  async planDish(
    ctx: PlanContext,
    input: Readonly<Record<string, unknown>>,
  ): Promise<{
    output: Readonly<Record<string, unknown>>;
    card: ChatActionCard | null;
  }> {
    const id = randomUUID();
    const ref = `plan:${id}`;
    const draft = await draftCreateDish(
      {
        prisma: this.prisma,
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        regionalization: ctx.regionalization,
      },
      readCreateDishInput(input),
    );
    if (!draft.ok) {
      return {
        output: {
          ref,
          status: 'faltam_dados',
          problemas: draft.problemas,
          ...(draft.opcoes ? { opcoes: draft.opcoes } : {}),
        },
        card: null,
      };
    }
    const nome =
      draft.preview.detalhe?.tipo === 'prato'
        ? draft.preview.detalhe.nome
        : typeof input.name === 'string'
          ? input.name.trim()
          : '';
    const titulo = `Prévia do prato "${nome}"`;
    const card: ChatActionCard = {
      id: `${PREVIEW_CARD_PREFIX}${id}`,
      actionKey: draft.actionKey,
      status: 'PREVIEW',
      titulo,
      linhas: draft.preview.linhas,
      avisos: draft.preview.avisos,
      // Previa nao expira nem espera clique; o campo existe pelo contrato.
      expiresAt: new Date().toISOString(),
      resultado: null,
      link: '/app/menu',
      detalhe: draft.preview.detalhe ?? null,
    };
    return {
      output: {
        ref,
        status: 'previa_pronta',
        titulo,
        linhas: draft.preview.linhas,
        avisos: draft.preview.avisos,
        instrucao:
          'É só uma prévia: nada foi criado. A pessoa vê o cartão abaixo da resposta; destaque os avisos e diga o caminho na tela para ela cadastrar.',
      },
      card,
    };
  }

  /** All variants use one repeatable-read snapshot and the normal dish validator. */
  async compareDishes(
    ctx: PrepareContext,
    input: Readonly<Record<string, unknown>>,
  ): Promise<{
    output: Readonly<Record<string, unknown>>;
    card: ChatActionCard;
  }> {
    this.requireComparisonPermissions(
      ctx.permissions,
      COMPARISON_READ_PERMISSIONS,
    );
    const variants = readComparisonVariants(input);
    const snapshot = await this.prisma.$transaction(
      (tx) => loadDishDraftSnapshot({ ...ctx, prisma: tx }),
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 15_000,
      },
    );
    const drafts = await Promise.all(
      variants.map((variant) =>
        draftCreateDish({ ...ctx, prisma: this.prisma }, variant, snapshot),
      ),
    );
    const observedAt = new Date();
    const expiresAt = new Date(observedAt.getTime() + COMPARISON_TTL_MS);
    const ingredientIds = [
      ...new Set(
        drafts.flatMap((draft) =>
          draft.ok
            ? (draft.payload as CreateDishPayload).recipe.flatMap((item) =>
                item.ingredientId ? [item.ingredientId] : [],
              )
            : [],
        ),
      ),
    ].sort();
    const comparison: DishComparison = {
      observedAt: observedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      currency: ctx.regionalization.currency,
      snapshotToken: signComparison(
        {
          version: 1,
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          subjectId: ctx.subjectId,
          conversationId: ctx.conversationId,
          variantes: variants,
          expiresAt: expiresAt.getTime(),
          snapshotHash: dishSnapshotHash(snapshot),
          permissionsHash: comparisonPermissions(ctx.permissions),
          regionalization: ctx.regionalization,
          ingredientIds,
        },
        this.config.get<string>('JWT_ACCESS_SECRET') ?? '',
      ),
      variantes: drafts.map((draft, indice) => {
        const economics = draft.ok ? draft.economics : undefined;
        const missing = draft.ok
          ? (economics?.missingCosts ?? []).map(
              (name) => `Custo não informado: ${name}`,
            )
          : draft.problemas;
        return {
          indice,
          nome: variants[indice].name,
          status: draft.ok && missing.length === 0 ? 'pronta' : 'faltam_dados',
          precoCents: economics?.priceCents ?? null,
          custoInsumosCents: economics?.costCents ?? null,
          contribuicaoParcialCents: economics?.contributionCents ?? null,
          cmvPercent: economics?.cmvPercent ?? null,
          porcoes: economics?.portions ?? null,
          dadosFaltantes: missing,
          avisos: draft.ok ? draft.preview.avisos : [],
          fontes: draft.ok
            ? (draft.payload as CreateDishPayload).recipe.map((item) =>
                item.ingredientId
                  ? `ingredient:${item.ingredientId}`
                  : `declarado:${(draft.payload as CreateDishPayload).newIngredients[item.newIngredientIndex!].name}`,
              )
            : [],
        };
      }),
    };
    const id = randomUUID();
    const card: ChatActionCard = {
      id: `${PREVIEW_CARD_PREFIX}${id}`,
      actionKey: 'menu.compare_dishes',
      status: 'PREVIEW',
      titulo: 'Comparação de pratos',
      linhas: [
        'As variantes usam os mesmos dados de insumos e estoque. Escolher prepara um rascunho; cadastrar exige outra confirmação.',
      ],
      avisos: [CONTRIBUTION_NOTICE],
      expiresAt: comparison.expiresAt,
      resultado: null,
      link: '/app/menu',
      detalhe: null,
      comparacao: comparison,
    };
    // The bearer token belongs to the UI. Never send it to the model/provider.
    return {
      card,
      output: {
        ref: `plan:${id}`,
        status: 'comparacao_pronta',
        variantes: comparison.variantes,
        observedAt: comparison.observedAt,
        expiresAt: comparison.expiresAt,
        aviso: CONTRIBUTION_NOTICE,
        instrucao: card.linhas[0],
      },
    };
  }

  async selectDishComparison(
    user: JwtPayload,
    permissions: readonly string[],
    token: string,
    indice: number,
  ): Promise<ChatActionCard> {
    if (!this.enabled()) throw new ForbiddenException(CHAT_ACTIONS_OFF_MESSAGE);
    this.requireComparisonPermissions(
      permissions,
      COMPARISON_WRITE_PERMISSIONS,
    );
    const branchId = requireBranch(user);
    const value = verifyComparison(
      token,
      this.config.get<string>('JWT_ACCESS_SECRET') ?? '',
    );
    if (
      value.tenantId !== user.tenantId ||
      value.branchId !== branchId ||
      value.subjectId !== user.sub
    )
      throw new ForbiddenException(
        'Esta comparação pertence a outra pessoa ou filial.',
      );
    if (
      !Number.isInteger(indice) ||
      indice < 0 ||
      indice >= value.variantes.length
    )
      throw new BadRequestException('Escolha uma das variantes da comparação.');
    const conversation = await this.prisma.aiChatConversation.findFirst({
      where: {
        id: value.conversationId,
        tenantId: user.tenantId,
        branchId,
        createdByUserId: user.sub,
      },
      select: { id: true, requiredPermissions: true },
    });
    if (!conversation) throw new NotFoundException('Conversa não encontrada.');
    this.requireComparisonPermissions(
      permissions,
      conversation.requiredPermissions,
    );
    return this.prisma.$transaction(
      async (tx) => {
        await this.lockComparisonIngredients(
          tx,
          user.tenantId,
          branchId,
          value.ingredientIds,
        );
        const ctx = {
          prisma: tx,
          tenantId: user.tenantId,
          branchId,
          regionalization: value.regionalization,
        };
        const snapshot = await loadDishDraftSnapshot(ctx);
        this.assertComparisonCurrent(
          value,
          permissions,
          dishSnapshotHash(snapshot),
        );
        const draft = await draftCreateDish(
          ctx,
          readCreateDishInput(value.variantes[indice]),
          snapshot,
        );
        if (
          !draft.ok ||
          !draft.economics ||
          draft.economics.missingCosts.length
        )
          throw new ConflictException(
            'A variante tem dados faltantes. Complete os dados e compare novamente.',
          );
        const source: ComparisonSource = {
          snapshotHash: value.snapshotHash,
          permissionsHash: value.permissionsHash,
          regionalization: value.regionalization,
          ingredientIds: value.ingredientIds,
        };
        const action = await tx.aiChatAction.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            conversationId: conversation.id,
            createdByUserId: user.sub,
            actionKey: draft.actionKey,
            payload: {
              ...draft.payload,
              comparisonSource: {
                ...source,
                regionalization: { ...source.regionalization },
              },
            },
            preview: draft.preview,
            expiresAt: new Date(Date.now() + ACTION_TTL_MS),
          },
        });
        return toCard(action);
      },
      { timeout: 15_000 },
    );
  }

  private requireComparisonPermissions(
    permissions: readonly string[],
    required: readonly string[],
  ) {
    if (required.some((permission) => !permissions.includes(permission)))
      throw new ForbiddenException(
        'Você não tem as permissões atuais para esta comparação.',
      );
  }

  private assertComparisonCurrent(
    source: ComparisonSource,
    permissions: readonly string[],
    snapshotHash: string,
  ) {
    if (
      source.permissionsHash !== comparisonPermissions(permissions) ||
      source.snapshotHash !== snapshotHash
    )
      throw new ConflictException(
        'Os custos, estoque, cadastro ou permissões mudaram. Compare novamente antes de preparar ou confirmar.',
      );
  }

  /** Lock only the at-most-120 referenced ingredients, so cost/stock writers wait until the draft/confirmation commits. */
  private async lockComparisonIngredients(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    ids: readonly string[],
  ) {
    if (ids.length > 120)
      throw new BadRequestException('Comparação excede o limite de insumos.');
    if (ids.length)
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "Ingredient" WHERE "tenantId" = ${tenantId} AND "branchId" = ${branchId} AND "id" IN (${Prisma.join([...ids].sort())}) ORDER BY "id" FOR SHARE`,
      );
  }

  private async draft(
    ctx: PrepareContext & BrandScope,
    tool: string,
    input: Readonly<Record<string, unknown>>,
  ): Promise<DraftResult> {
    const draftContext = {
      prisma: this.prisma,
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      regionalization: ctx.regionalization,
      brandId: ctx.brandId ?? null,
      // "Em quais lojas" a categoria nova aparece e de quem gerencia a filial
      // — a mesma regra da tela de categorias (`CategoriesService.create`).
      canChooseStores: ctx.permissions.includes('branch.manage'),
    };
    switch (tool) {
      case 'prepare_create_dish':
        return draftCreateDish(draftContext, readCreateDishInput(input));
      case 'prepare_update_dish':
        return draftUpdateDish(draftContext, input as UpdateDishInput);
      case 'prepare_settings_change': {
        const current = await this.prisma.branchSettings.findFirst({
          where: { tenantId: ctx.tenantId, branchId: ctx.branchId },
        });
        if (!current)
          return {
            ok: false,
            problemas: [
              'As configurações desta filial ainda não foram inicializadas. Conclua a configuração na tela antes de preparar uma alteração.',
            ],
          };
        const changes = Array.isArray(input.changes)
          ? (input.changes as Array<{ setting: string; value: string }>)
          : [];
        return draftSettingsChange(current, changes);
      }
      default:
        return { ok: false, problemas: ['Ação desconhecida.'] };
    }
  }

  /** As configuracoes que a Sinapse pode ler e preparar, com o valor atual. */
  async readSettings(tenantId: string, branchId: string) {
    const current = await this.prisma.branchSettings.findFirst({
      where: { tenantId, branchId },
    });
    if (!current)
      return {
        ref: `settings:${branchId}`,
        configuracoes: [],
        mensagem:
          'As configurações desta filial ainda não foram inicializadas.',
      };
    return {
      ref: `settings:${branchId}`,
      configuracoes: Object.entries(AI_EDITABLE_SETTINGS).map(
        ([chave, field]) => ({
          chave,
          nome: field.label,
          valor: displaySettingValue(
            chave,
            current[chave as keyof typeof current],
          ),
        }),
      ),
    };
  }

  async assertActionAccess(
    user: JwtPayload,
    permissions: readonly string[],
    id: string,
  ): Promise<void> {
    const action = await this.load(
      user.tenantId,
      requireBranch(user),
      user.sub,
      id,
    );
    const missing = requiredPermissions(action).filter(
      (permission) => !permissions.includes(permission),
    );
    if (missing.length)
      throw new ForbiddenException(
        `Você precisa da permissão ${missing.join(' e ')} para acessar esta ação.`,
      );
    if ((action.payload as Record<string, unknown>).comparisonSource)
      this.requireComparisonPermissions(
        permissions,
        COMPARISON_WRITE_PERMISSIONS,
      );
  }

  async confirm(
    user: JwtPayload,
    permissions: readonly string[],
    id: string,
  ): Promise<ChatActionCard> {
    const branchId = requireBranch(user);
    // Read status only after waiting for any earlier confirmation transaction.
    // Otherwise a fresh source check can mistake our own completed write for drift.
    await this.prisma.$queryRaw(
      Prisma.sql`SELECT "id" FROM "AiChatAction" WHERE "id" = ${id} AND "tenantId" = ${user.tenantId} AND "branchId" = ${branchId} AND "createdByUserId" = ${user.sub} FOR UPDATE`,
    );
    const action = await this.load(user.tenantId, branchId, user.sub, id);
    const required = requiredPermissions(action);
    const missing = required.filter(
      (permission) => !permissions.includes(permission),
    );
    if (missing.length > 0) {
      throw new ForbiddenException(
        `Você precisa da permissão ${missing.join(' e ')} para confirmar esta ação.`,
      );
    }

    const replaySource = (action.payload as Record<string, unknown>)
      .comparisonSource;
    if (replaySource)
      this.requireComparisonPermissions(
        permissions,
        COMPARISON_WRITE_PERMISSIONS,
      );
    if (action.status === 'EXECUTED') return toCard(action);
    if (action.status !== 'PROPOSED') {
      throw new ConflictException(
        action.status === 'CANCELLED'
          ? 'Esta ação foi cancelada; peça de novo à ALI.'
          : 'Esta ação não pode mais ser confirmada; peça de novo à ALI.',
      );
    }
    if (action.expiresAt.getTime() <= Date.now()) {
      throw new ConflictException(
        'Esta ação expirou. Peça de novo à ALI para conferir os dados atuais.',
      );
    }
    if (
      action.actionKey === 'menu.create_dish' ||
      action.actionKey === 'menu.update_dish'
    ) {
      // The confirmed action already owns its HTTP transaction. Acquire this
      // before Product/Ingredient locks; ProductsService reuses the same lock.
      // This preserves the normal confirmation and permission boundary.
      await lockFiscalConfiguration(this.prisma, {
        tenantId: user.tenantId,
        branchId,
      });
    }
    const previousValues = (action.payload as Record<string, unknown>)
      .previousValues as Record<string, unknown> | undefined;
    if (previousValues) {
      let current: Record<string, unknown> | null;
      if (action.actionKey === 'menu.update_dish') {
        const productId = (action.payload as unknown as UpdateDishPayload)
          .productId;
        await this.prisma.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Product" WHERE "tenantId" = ${user.tenantId} AND "branchId" = ${branchId} AND "id" = ${productId} FOR UPDATE`,
        );
        current = await this.prisma.product.findFirst({
          where: {
            id: productId,
            tenantId: user.tenantId,
            branchId,
            isActive: true,
          },
        });
      } else {
        await this.prisma.$queryRaw(
          Prisma.sql`SELECT "id" FROM "BranchSettings" WHERE "tenantId" = ${user.tenantId} AND "branchId" = ${branchId} FOR UPDATE`,
        );
        current = await this.prisma.branchSettings.findFirst({
          where: { tenantId: user.tenantId, branchId },
        });
      }
      if (
        !current ||
        Object.entries(previousValues).some(
          ([key, expected]) =>
            JSON.stringify(current[key] ?? null) !== JSON.stringify(expected),
        )
      )
        throw new ConflictException(
          'Os valores da origem mudaram desde o rascunho. Peça uma nova proposta antes de confirmar.',
        );
    }
    const source = (action.payload as Record<string, unknown>)
      .comparisonSource as ComparisonSource | undefined;
    if (source) {
      this.requireComparisonPermissions(
        permissions,
        COMPARISON_WRITE_PERMISSIONS,
      );
      await this.lockComparisonIngredients(
        this.prisma,
        user.tenantId,
        branchId,
        source.ingredientIds,
      );
      const snapshot = await loadDishDraftSnapshot({
        prisma: this.prisma,
        tenantId: user.tenantId,
        branchId,
        regionalization: source.regionalization,
      });
      this.assertComparisonCurrent(
        source,
        permissions,
        dishSnapshotHash(snapshot),
      );
    }

    // Reserva: um segundo clique espera este terminar e encontra EXECUTED.
    const claimed = await this.prisma.aiChatAction.updateMany({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
        createdByUserId: user.sub,
        status: 'PROPOSED',
      },
      data: { status: 'EXECUTING' },
    });
    if (claimed.count !== 1) {
      const current = await this.load(user.tenantId, branchId, user.sub, id);
      if (current.status === 'EXECUTED') return toCard(current);
      throw new ConflictException('Esta ação já está sendo confirmada.');
    }

    const result = await this.execute(user, action, permissions);
    await this.prisma.aiChatAction.updateMany({
      where: { id, tenantId: user.tenantId, branchId },
      data: {
        status: 'EXECUTED',
        confirmedAt: new Date(),
        result,
      },
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'ai.chat_action.executed',
      entity: 'AiChatAction',
      entityId: id,
      after: result.ids,
      metadata: {
        actionKey: action.actionKey,
        conversationId: action.conversationId,
        viaSinapse: true,
      },
    });
    return toCard(await this.load(user.tenantId, branchId, user.sub, id));
  }

  async cancel(user: JwtPayload, id: string): Promise<ChatActionCard> {
    const branchId = requireBranch(user);
    await this.load(user.tenantId, branchId, user.sub, id);
    await this.prisma.aiChatAction.updateMany({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
        createdByUserId: user.sub,
        status: 'PROPOSED',
      },
      data: { status: 'CANCELLED' },
    });
    return toCard(await this.load(user.tenantId, branchId, user.sub, id));
  }

  /** Cartoes vivos de uma conversa (o historico mostra o estado de agora). */
  async cardsForConversation(input: {
    tenantId: string;
    branchId: string;
    conversationId: string;
  }): Promise<ChatActionCard[]> {
    const rows = await this.prisma.aiChatAction.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        conversationId: input.conversationId,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    return rows.map(toCard);
  }

  async cards(
    tenantId: string,
    branchId: string,
    ids: readonly string[],
  ): Promise<ChatActionCard[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.aiChatAction.findMany({
      where: { tenantId, branchId, id: { in: [...ids] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toCard);
  }

  private async load(
    tenantId: string,
    branchId: string,
    subjectId: string,
    id: string,
  ): Promise<AiChatAction> {
    const action = await this.prisma.aiChatAction.findFirst({
      where: { id, tenantId, branchId, createdByUserId: subjectId },
    });
    if (!action) throw new NotFoundException('Ação não encontrada.');
    return action;
  }

  private async execute(
    user: JwtPayload,
    action: AiChatAction,
    permissions: readonly string[],
  ): Promise<ActionResult> {
    switch (action.actionKey as ChatActionKey) {
      case 'menu.create_dish': {
        const payload = action.payload as unknown as CreateDishPayload;
        // Insumos novos primeiro: a ficha tecnica precisa dos ids deles. O
        // cadastro do Estoque ja registra a entrada inicial com custo.
        const createdIngredientIds: string[] = [];
        for (const plan of payload.newIngredients ?? []) {
          const ingredient = await this.ingredients.create(user, {
            ...(payload.stockBrandId ? { brandId: payload.stockBrandId } : {}),
            name: plan.name,
            unit: plan.unit as UnitOfMeasure,
            averageCostCents: plan.averageCostCents,
            currentStock: plan.currentStock,
            minimumStock: plan.minimumStock,
          });
          createdIngredientIds.push(ingredient.id);
        }
        let categoryId = payload.categoryId;
        if (payload.createCategoryName) {
          // Com marca, a categoria nasce so nela e fora da loja principal; a
          // escolha de lojas e de quem CLICA, como toda permissao daqui. Sem
          // marca, a chamada e a mesma de sempre.
          const category = payload.brandId
            ? await this.categories.create(
                user,
                {
                  name: payload.createCategoryName,
                  brandIds: [payload.brandId],
                  mainStoreHidden: true,
                },
                { canChooseStores: permissions.includes('branch.manage') },
              )
            : await this.categories.create(user, {
                name: payload.createCategoryName,
              });
          categoryId = category.id;
        }
        const product = await this.products.create(user, {
          name: payload.name,
          priceCents: payload.priceCents,
          kitchenStationId: payload.kitchenStationId,
          ...(categoryId ? { categoryId } : {}),
          ...(payload.description ? { description: payload.description } : {}),
          ...(payload.preparationTimeMinutes
            ? { preparationTimeMinutes: payload.preparationTimeMinutes }
            : {}),
        });
        if (payload.recipe.length > 0) {
          await this.recipes.update(user, product.id, {
            items: payload.recipe.map((item) => {
              const ingredientId =
                item.ingredientId ??
                createdIngredientIds[item.newIngredientIndex ?? -1];
              if (!ingredientId) {
                throw new BadRequestException(
                  'A ficha técnica aponta para um insumo que não foi preparado.',
                );
              }
              return { ingredientId, quantity: item.quantity };
            }),
          });
        }
        const created = createdIngredientIds.length;
        return {
          mensagem:
            `Prato "${payload.name}" criado no cardápio` +
            (payload.recipe.length > 0 ? ', com a ficha técnica' : '') +
            (created > 0
              ? ` e ${created} ${created === 1 ? 'insumo novo' : 'insumos novos'} no estoque`
              : '') +
            '.',
          link: '/app/menu',
          ids: {
            productId: product.id,
            categoryId,
            ingredientIds: createdIngredientIds.join(',') || null,
          },
        };
      }
      case 'menu.update_dish': {
        const payload = action.payload as unknown as UpdateDishPayload;
        const product = await this.products.update(
          user,
          payload.productId,
          payload.changes,
        );
        return {
          mensagem: `Prato "${product.name}" atualizado.`,
          link: '/app/menu',
          ids: { productId: payload.productId },
        };
      }
      case 'settings.update': {
        const payload = action.payload as unknown as SettingsPayload;
        await this.settings.updateBranchSettings(user, payload.changes);
        return {
          mensagem: 'Configurações atualizadas.',
          link: '/app/settings',
          ids: {},
        };
      }
      default:
        throw new BadRequestException('Ação desconhecida.');
    }
  }
}

function requireBranch(user: JwtPayload): string {
  if (!user.branchId) {
    throw new BadRequestException('Usuário sem filial ativa.');
  }
  return user.branchId;
}

export function requiredPermissions(
  action: Pick<AiChatAction, 'actionKey' | 'payload'>,
): string[] {
  switch (action.actionKey as ChatActionKey) {
    case 'menu.create_dish': {
      const payload = action.payload as unknown as CreateDishPayload;
      return [
        'product.manage',
        ...(payload.recipe.length > 0 ? ['inventory.manage'] : []),
        // Categoria nova dentro de uma marca e "em quais lojas": de quem
        // gerencia a filial. Sem isto o clique daria 403 la no cadastro.
        ...(payload.createCategoryName && payload.brandId
          ? ['branch.manage']
          : []),
      ];
    }
    case 'menu.update_dish':
      return ['product.manage'];
    case 'settings.update':
      return ['settings.manage'];
    default:
      return ['settings.manage'];
  }
}

export function toCard(action: AiChatAction): ChatActionCard {
  const preview = action.preview as unknown as ChatActionPreview;
  const result = action.result as unknown as ActionResult | null;
  const expired =
    action.status === 'PROPOSED' && action.expiresAt.getTime() <= Date.now();
  return {
    id: action.id,
    actionKey: action.actionKey,
    status: expired ? 'EXPIRED' : action.status,
    titulo: preview.titulo,
    linhas: preview.linhas,
    avisos: preview.avisos,
    expiresAt: action.expiresAt.toISOString(),
    resultado: result?.mensagem ?? null,
    link: result?.link ?? null,
    detalhe: preview.detalhe ?? null,
  };
}
