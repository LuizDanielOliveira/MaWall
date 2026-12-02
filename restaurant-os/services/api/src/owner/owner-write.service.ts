import {
  BadRequestException,
  HttpException,
  Injectable,
  Optional,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { IdempotencyService } from '../domain-events/idempotency.service';
import {
  ChannelMerchantService,
  isMawallPauseDescription,
  type MerchantInterruption,
} from '../integrations/channel-merchant.service';
import { BRAND_PAUSE_INTERRUPTION_DESCRIPTION } from '../public-store/storefront-brands.service';
import {
  OWNER_PAUSE_MAX_MINUTES,
  type OwnerPauseDto,
  type OwnerReopenDto,
} from './dto/owner.dto';
import { OwnerPublicStorePort } from './owner-public-store.port';
import { OwnerReadService } from './owner-read.service';
import {
  PARTNER_PAUSE_ACTIONS,
  auditCreated,
  connectionView,
  connectionsOf,
  livePauses,
  onlinePauseOf,
  storeFrames,
  type StoreConnection,
  type StoreFrame,
  type StoresInput,
} from './owner-stores.model';
import { OwnerStoresReader } from './owner-stores.reader';
import { UNTIL_CLOSE_WITHOUT_HOURS, WRITE_ERROR } from './owner-text';
import { clockOf } from './owner-time';
import {
  CHANNEL_KEYS,
  type ChannelKey,
  type ChannelState,
  type OwnerCan,
  type OwnerStoreWriteResult,
  type OwnerStores,
  type OwnerWriteResultRow,
} from './owner.types';

export const OWNER_PAUSE_SCOPE = 'owner.stores-pause';
export const OWNER_REOPEN_SCOPE = 'owner.stores-reopen';

/**
 * Pausa do parceiro que acaba ate 1 min antes da nova ordem ja cobre o
 * pedido: nada a escrever (o relogio do parceiro e o nosso nunca batem no
 * segundo, e recriar gastaria o limite dele).
 */
const COVER_SLACK_MS = 60_000;
/**
 * A lista de pausas do parceiro demora ~5-6 s para mostrar a pausa nova (nota
 * do adapter do iFood): no reabrir logo depois de pausar, a pausa criada por
 * nos ha menos que isto e removida pelo id gravado na auditoria.
 */
const FRESH_CREATION_MS = 120_000;

type Row = OwnerWriteResultRow;
type Partner = Exclude<ChannelKey, 'online'>;
type Context = {
  user: JwtPayload;
  can: OwnerCan;
  input: StoresInput;
  frames: StoreFrame[];
  now: Date;
  timeZone: string;
  /** A pausa de todas as lojas online ja saiu neste pedido (uma escrita so). */
  branchReopened: boolean;
};

/**
 * PAUSAR E REABRIR PELO APP DO DONO: O PLANO RODA NO SERVIDOR.
 *
 * Canal a canal, loja a loja, sem desfazer o que ja deu certo. As regras que
 * esta classe existe para cumprir (diagnostico de 23-24/11, D1/D3/D4):
 *
 *  - Os canais escolhidos sao respeitados EXATAMENTE (D1). A loja online vai
 *    pelas escritas da loja publica sempre com `partner: false`; o iFood e a
 *    99Food vao conexao a conexao pelo `ChannelMerchantService` (o mesmo das
 *    rotas de Integracoes: escopo, kill switch, auditoria, cache limpo).
 *  - Reabrir nunca apaga pausa do parceiro feita FORA do MaWall (D3): so sai a
 *    pausa com a descricao-base do MaWall ou que a auditoria prova ter sido
 *    criada por aqui. A de fora fica, e a linha diz ate quando.
 *  - Prolongar cria a pausa nova ANTES de apagar a curta (D4). Se o parceiro
 *    recusar a sobreposicao, a curta fica e a linha diz que o prazo nao mudou:
 *    a loja nunca fica aberta no meio.
 *  - O que o parceiro FECHOU sozinho nao e tocado: a linha diz para abrir no
 *    app dele.
 *
 * Idempotencia de dominio (`IdempotencyService.run`): a mesma
 * `Idempotency-Key` devolve as MESMAS linhas, com o estado das lojas relido.
 */
@Injectable()
export class OwnerWriteService {
  constructor(
    private readonly reader: OwnerStoresReader,
    private readonly read: OwnerReadService,
    private readonly publicStore: OwnerPublicStorePort,
    private readonly idempotency: IdempotencyService,
    @Optional() private readonly merchant?: ChannelMerchantService,
  ) {}

  async pause(
    user: JwtPayload,
    permissions: readonly string[],
    dto: OwnerPauseDto,
    key: string,
  ): Promise<OwnerStoreWriteResult> {
    const now = new Date();
    const minutes = await this.minutesOf(user, dto, now);
    return this.run(user, permissions, OWNER_PAUSE_SCOPE, key, dto, (ctx) =>
      this.executePause(ctx, dto, minutes),
    );
  }

  async reopen(
    user: JwtPayload,
    permissions: readonly string[],
    dto: OwnerReopenDto,
    key: string,
  ): Promise<OwnerStoreWriteResult> {
    return this.run(user, permissions, OWNER_REOPEN_SCOPE, key, dto, (ctx) =>
      this.executeReopen(ctx, dto),
    );
  }

  /** `minutes` ou `untilClose`, conferidos antes de qualquer escrita. */
  private async minutesOf(user: JwtPayload, dto: OwnerPauseDto, now: Date) {
    const hasMinutes = typeof dto.minutes === 'number';
    const untilClose = dto.untilClose === true;
    if (hasMinutes === untilClose) {
      throw new BadRequestException({
        code: 'OWNER_PAUSE_DURATION_REQUIRED',
        message: 'Escolha um prazo para a pausa.',
      });
    }
    if (hasMinutes) return dto.minutes as number;
    const schedule = await this.reader.schedule(user, now);
    if (schedule.state !== 'open' || !schedule.closesAt) {
      throw new BadRequestException({
        code: 'OWNER_PAUSE_NO_CLOSING_TIME',
        message: UNTIL_CLOSE_WITHOUT_HOURS,
      });
    }
    return Math.min(
      OWNER_PAUSE_MAX_MINUTES,
      Math.max(
        1,
        Math.ceil((schedule.closesAt.getTime() - now.getTime()) / 60_000),
      ),
    );
  }

  private async run(
    user: JwtPayload,
    permissions: readonly string[],
    scope: string,
    key: string,
    dto: OwnerReopenDto,
    execute: (ctx: Context) => Promise<Row[]>,
  ): Promise<OwnerStoreWriteResult> {
    const { tenantId, branchId } = this.reader.scope(user);
    // As LEITURAS saem antes do recibo: uma falha de banco aqui nao pode
    // prender a chave em "resultado desconhecido". Dentro do kernel so ficam
    // as escritas, que nunca lancam (cada canal devolve a propria linha).
    const now = new Date();
    const can = this.read.canOf(permissions);
    const schedule = await this.reader.schedule(user, now);
    const input = await this.reader.read(user, can, now, {
      onlineEnabled: this.read.release().PUBLIC_STOREFRONT,
      schedule,
    });
    const timeZone = await this.reader.timeZone(user);
    const results = await this.idempotency.run<Row[]>({
      tenantId,
      branchId,
      scope,
      key,
      request: dto,
      resourceType: 'OwnerStores',
      resourceId: branchId,
      handler: async () => {
        try {
          return await execute({
            user,
            can,
            input,
            frames: storeFrames(input),
            now,
            timeZone,
            branchReopened: false,
          });
        } finally {
          this.read.forgetHome(tenantId, branchId);
        }
      },
    });
    const stores = await this.read.storesView(user, permissions);
    return { results, stores: overlay(stores, results) };
  }

  /* ----------------------------------------------------------- pausar */

  private async executePause(
    ctx: Context,
    dto: OwnerPauseDto,
    minutes: number,
  ): Promise<Row[]> {
    const endMs = ctx.now.getTime() + minutes * 60_000;
    const rows: Row[] = [];
    for (const storeId of dto.storeIds) {
      const frame = ctx.frames.find((item) => item.id === storeId) ?? null;
      for (const channel of orderedChannels(dto.channels)) {
        const refused = this.refusal(ctx, frame, storeId, channel);
        if (refused === 'skip') continue;
        if (refused) {
          rows.push(refused);
          continue;
        }
        const target = frame as StoreFrame;
        rows.push(
          channel === 'online'
            ? await this.pauseOnline(ctx, target, minutes, endMs)
            : await this.pausePartner(ctx, target, channel, minutes, endMs),
        );
      }
    }
    return rows;
  }

  private async pauseOnline(
    ctx: Context,
    frame: StoreFrame,
    minutes: number,
    endMs: number,
  ): Promise<Row> {
    const pause = onlinePauseOf(frame, ctx.input);
    // Ja pausada ate depois do pedido: nada a encurtar, nada a escrever.
    if (pause.until && pause.until.getTime() >= endMs - COVER_SLACK_MS) {
      return ok(frame.id, 'online', 'paused', pause.until.toISOString());
    }
    try {
      const outcome = frame.brandId
        ? await this.publicStore.pauseBrandOnline(
            ctx.user,
            frame.brandId,
            minutes,
          )
        : await this.publicStore.pauseMainOnline(ctx.user, minutes);
      const until = laterIso(
        outcome.pausedUntil,
        pause.branch?.toISOString() ?? null,
      );
      return ok(frame.id, 'online', 'paused', until);
    } catch (error) {
      return fail(
        frame.id,
        'online',
        pause.until ? 'paused' : 'open',
        pause.until?.toISOString() ?? null,
        {
          code: errorCode(error) ?? 'ONLINE_WRITE_FAILED',
          message:
            errorCode(error) === 'BRAND_OFFLINE'
              ? WRITE_ERROR.storeOff
              : WRITE_ERROR.onlineFailed,
        },
      );
    }
  }

  private async pausePartner(
    ctx: Context,
    frame: StoreFrame,
    channel: Partner,
    minutes: number,
    endMs: number,
  ): Promise<Row> {
    const connections = connectionsOf(ctx.input, frame, channel);
    const rows: Row[] = [];
    for (const connection of connections) {
      rows.push(
        await this.pauseConnection(
          ctx,
          frame,
          channel,
          connection,
          minutes,
          endMs,
        ),
      );
    }
    return merge(rows);
  }

  private async pauseConnection(
    ctx: Context,
    frame: StoreFrame,
    channel: Partner,
    connection: StoreConnection,
    minutes: number,
    endMs: number,
  ): Promise<Row> {
    const view = connectionView(connection, ctx.input);
    if (view.state === 'offline') {
      return fail(frame.id, channel, 'offline', null, {
        code: 'PARTNER_OFF',
        message: WRITE_ERROR.blocked(channel),
      });
    }
    // Fechada pelo proprio parceiro: nao se mexe. Pausar por cima esconderia
    // do dono que a loja ja estava fora do ar por outro motivo.
    if (view.state === 'closed') {
      return fail(frame.id, channel, 'closed', null, {
        code: 'PARTNER_CLOSED',
        message: WRITE_ERROR.partnerClosed(channel),
      });
    }
    const live = await this.freshLive(ctx, connection);
    const covering = live.filter(
      (pause) => !pause.end || Date.parse(pause.end) >= endMs - COVER_SLACK_MS,
    );
    if (covering.length > 0) {
      return ok(frame.id, channel, 'paused', latestEnd(covering));
    }
    const merchant = this.merchant;
    if (!merchant) {
      return fail(frame.id, channel, view.state, view.until, {
        code: 'INTEGRATIONS_UNAVAILABLE',
        message: WRITE_ERROR.unsupported(channel),
      });
    }
    // PROLONGAR = CRIAR ANTES DE APAGAR (D4). A pausa curta so sai depois que
    // a nova existe; se o parceiro recusar a nova, a curta continua valendo.
    try {
      await merchant.createInterruption(ctx.user, connection.publicId, {
        description: BRAND_PAUSE_INTERRUPTION_DESCRIPTION,
        minutes,
      });
    } catch (error) {
      if (live.length > 0) {
        const until = latestEnd(live);
        return fail(frame.id, channel, 'paused', until, {
          code: errorCode(error) ?? 'PARTNER_WRITE_FAILED',
          message:
            errorCode(error) === 'IFOOD_INTERRUPTION_OVERLAP'
              ? WRITE_ERROR.overlapKept(
                  channel,
                  until ? clockOf(new Date(until), ctx.timeZone) : null,
                )
              : partnerMessage(error, channel),
        });
      }
      return fail(frame.id, channel, view.state, null, {
        code: errorCode(error) ?? 'PARTNER_WRITE_FAILED',
        message: partnerMessage(error, channel),
      });
    }
    // A nova cobre: as curtas NOSSAS saem; a de fora nunca e tocada.
    for (const pause of live) {
      if (!this.isOurs(ctx, connection, pause)) continue;
      await merchant
        .deleteInterruption(ctx.user, connection.publicId, pause.id)
        .catch(() => undefined);
    }
    // A 99Food fecha "ate reabrir": o prazo nao vale la.
    return ok(
      frame.id,
      channel,
      'paused',
      channel === 'ninetynine' ? null : new Date(endMs).toISOString(),
    );
  }

  /* ----------------------------------------------------------- reabrir */

  private async executeReopen(
    ctx: Context,
    dto: OwnerReopenDto,
  ): Promise<Row[]> {
    const rows: Row[] = [];
    for (const storeId of dto.storeIds) {
      const frame = ctx.frames.find((item) => item.id === storeId) ?? null;
      for (const channel of orderedChannels(dto.channels)) {
        const refused = this.refusal(ctx, frame, storeId, channel);
        if (refused === 'skip') continue;
        if (refused) {
          rows.push(refused);
          continue;
        }
        const target = frame as StoreFrame;
        rows.push(
          channel === 'online'
            ? await this.reopenOnline(ctx, target, dto)
            : await this.reopenPartner(ctx, target, channel),
        );
      }
    }
    return rows;
  }

  private async reopenOnline(
    ctx: Context,
    frame: StoreFrame,
    dto: OwnerReopenDto,
  ): Promise<Row> {
    const pause = onlinePauseOf(frame, ctx.input);
    const openState: ChannelState =
      ctx.input.schedule === 'closed' ? 'closed' : 'open';
    try {
      if (pause.own) {
        if (frame.brandId) {
          await this.publicStore.pauseBrandOnline(ctx.user, frame.brandId, 0);
        } else {
          await this.publicStore.pauseMainOnline(ctx.user, 0);
        }
      }
      if (pause.branch) {
        // A pausa de TODAS as lojas online juntas so sai quando o pedido
        // cobre todas: reabrir uma loja nao pode reabrir as outras.
        if (!coversAllOnline(dto, ctx.frames)) {
          return fail(
            frame.id,
            'online',
            'paused',
            pause.branch.toISOString(),
            {
              code: 'BRANCH_PAUSE',
              message: WRITE_ERROR.branchPause,
            },
          );
        }
        if (!ctx.branchReopened) {
          await this.publicStore.reopenAllOnline(ctx.user);
          ctx.branchReopened = true;
        }
      }
      return ok(frame.id, 'online', openState, null);
    } catch (error) {
      return fail(
        frame.id,
        'online',
        'paused',
        pause.until?.toISOString() ?? null,
        {
          code: errorCode(error) ?? 'ONLINE_WRITE_FAILED',
          message:
            errorCode(error) === 'BRAND_OFFLINE'
              ? WRITE_ERROR.storeOff
              : WRITE_ERROR.onlineFailed,
        },
      );
    }
  }

  private async reopenPartner(
    ctx: Context,
    frame: StoreFrame,
    channel: Partner,
  ): Promise<Row> {
    const rows: Row[] = [];
    for (const connection of connectionsOf(ctx.input, frame, channel)) {
      rows.push(await this.reopenConnection(ctx, frame, channel, connection));
    }
    return merge(rows);
  }

  private async reopenConnection(
    ctx: Context,
    frame: StoreFrame,
    channel: Partner,
    connection: StoreConnection,
  ): Promise<Row> {
    const view = connectionView(connection, ctx.input);
    if (view.state === 'offline') {
      return fail(frame.id, channel, 'offline', null, {
        code: 'PARTNER_OFF',
        message: WRITE_ERROR.blocked(channel),
      });
    }
    if (view.state === 'closed') {
      return fail(frame.id, channel, 'closed', null, {
        code: 'PARTNER_CLOSED',
        message: WRITE_ERROR.partnerClosed(channel),
      });
    }
    const live = await this.freshLive(ctx, connection);
    const ours = live.filter((pause) => this.isOurs(ctx, connection, pause));
    const others = live.filter((pause) => !this.isOurs(ctx, connection, pause));
    // A pausa que acabamos de criar pode ainda nao estar na lista do
    // parceiro: sai pelo id que a auditoria gravou.
    const listed = new Set(live.map((pause) => pause.id));
    const fresh = this.freshCreated(ctx, connection).filter(
      (id) => !listed.has(id),
    );
    const merchant = this.merchant;
    if (!merchant && (ours.length > 0 || fresh.length > 0)) {
      return fail(frame.id, channel, 'paused', latestEnd(live), {
        code: 'INTEGRATIONS_UNAVAILABLE',
        message: WRITE_ERROR.unsupported(channel),
      });
    }
    let failure: unknown = null;
    for (const id of [...ours.map((pause) => pause.id), ...fresh]) {
      try {
        await merchant?.deleteInterruption(ctx.user, connection.publicId, id);
      } catch (error) {
        failure = failure ?? error;
      }
    }
    if (failure) {
      return fail(frame.id, channel, 'paused', latestEnd(live), {
        code: errorCode(failure) ?? 'PARTNER_WRITE_FAILED',
        message: partnerMessage(failure, channel),
      });
    }
    // A pausa de fora fica (D3): a linha diz que segue pausada e ate quando.
    if (others.length > 0) {
      return fail(frame.id, channel, 'paused', latestEnd(others), {
        code: 'PAUSED_OUTSIDE',
        message: WRITE_ERROR.pausedOutside(channel),
      });
    }
    return ok(frame.id, channel, 'open', null);
  }

  /* ----------------------------------------------------------- comum */

  /** Linha de recusa, `skip` (canal nao ligado nesta loja) ou `null` (segue). */
  private refusal(
    ctx: Context,
    frame: StoreFrame | null,
    storeId: string,
    channel: ChannelKey,
  ): Row | 'skip' | null {
    if (!frame) {
      return fail(storeId, channel, 'unknown', null, {
        code: 'STORE_NOT_FOUND',
        message: WRITE_ERROR.storeNotFound,
      });
    }
    // Canal que a loja nao tem nao vira linha: "pausar todas" manda os tres
    // canais para todas as lojas, e cada loja responde pelos que tem.
    if (channel === 'online' && !ctx.input.onlineEnabled) return 'skip';
    if (
      channel !== 'online' &&
      connectionsOf(ctx.input, frame, channel).length === 0
    ) {
      return 'skip';
    }
    if (!frame.active) {
      return fail(frame.id, channel, 'offline', null, {
        code: 'STORE_OFF',
        message: WRITE_ERROR.storeOff,
      });
    }
    const allowed =
      channel === 'online' ? ctx.can.storesPause : ctx.can.partnerPause;
    if (!allowed) {
      return fail(frame.id, channel, 'unknown', null, {
        code: 'FORBIDDEN',
        message: WRITE_ERROR.notAllowed(channel),
      });
    }
    return null;
  }

  /** As pausas vivas desta conexao, lidas de novo (sem o cache de 15 s). */
  private async freshLive(
    ctx: Context,
    connection: StoreConnection,
  ): Promise<MerchantInterruption[]> {
    if (!this.merchant) return [];
    this.merchant.forget(ctx.user.tenantId, connection.id);
    const list = await this.merchant
      .listInterruptions(ctx.user, connection.publicId)
      .catch(() => null);
    if (Array.isArray(list)) return livePauses(list, ctx.now.getTime());
    // Sem a lista nova, a da leitura (o que se sabia ha segundos).
    return livePauses(connection.interruptions ?? [], ctx.now.getTime());
  }

  private isOurs(
    ctx: Context,
    connection: StoreConnection,
    pause: MerchantInterruption,
  ): boolean {
    if (pause.reopenable === false) return false;
    return (
      isMawallPauseDescription(pause.description) ||
      ctx.input.audit.some((row) => auditCreated(row, connection, pause.id))
    );
  }

  /** Ids de pausas criadas por nos ha pouco, com fim ainda no futuro. */
  private freshCreated(ctx: Context, connection: StoreConnection): string[] {
    const nowMs = ctx.now.getTime();
    return ctx.input.audit.flatMap((row) => {
      if (
        row.action !== PARTNER_PAUSE_ACTIONS.connection ||
        row.entityId !== connection.id ||
        nowMs - row.createdAt.getTime() > FRESH_CREATION_MS
      ) {
        return [];
      }
      const after =
        row.after && typeof row.after === 'object' && !Array.isArray(row.after)
          ? (row.after as Record<string, unknown>)
          : {};
      const id = after.interruptionId;
      const end = typeof after.end === 'string' ? Date.parse(after.end) : NaN;
      return typeof id === 'string' &&
        id &&
        (!Number.isFinite(end) || end > nowMs)
        ? [id]
        : [];
    });
  }
}

function orderedChannels(channels: readonly ChannelKey[]): ChannelKey[] {
  return CHANNEL_KEYS.filter((key) => channels.includes(key));
}

/** O pedido cobre a loja online de TODAS as lojas ligadas? */
function coversAllOnline(dto: OwnerReopenDto, frames: readonly StoreFrame[]) {
  if (!dto.channels.includes('online')) return false;
  return frames
    .filter((frame) => frame.active)
    .every((frame) => dto.storeIds.includes(frame.id));
}

function ok(
  storeId: string,
  channel: ChannelKey,
  state: ChannelState,
  until: string | null,
): Row {
  return { storeId, channel, ok: true, state, until, error: null };
}

function fail(
  storeId: string,
  channel: ChannelKey,
  state: ChannelState,
  until: string | null,
  error: { code: string; message: string },
): Row {
  return { storeId, channel, ok: false, state, until, error };
}

/** Varias conexoes do mesmo canal numa loja viram UMA linha. */
function merge(rows: Row[]): Row {
  const failed = rows.find((row) => !row.ok);
  if (failed) return failed;
  const untils = rows.map((row) => row.until);
  return {
    ...rows[0],
    until: untils.some((until) => until === null)
      ? null
      : untils.reduce((a, b) =>
          Date.parse(b as string) > Date.parse(a as string) ? b : a,
        ),
  };
}

function latestEnd(pauses: readonly MerchantInterruption[]): string | null {
  if (pauses.length === 0 || pauses.some((pause) => !pause.end)) return null;
  return pauses
    .map((pause) => pause.end as string)
    .reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

function laterIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/** O `code` tipado do erro (do corpo da HttpException ou do proprio erro). */
export function errorCode(error: unknown): string | null {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (body && typeof body === 'object' && 'code' in body) {
      const code = (body as { code?: unknown }).code;
      if (typeof code === 'string' && code) return code.slice(0, 120);
    }
    return `HTTP_${error.getStatus()}`;
  }
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code?: unknown }).code);
    return code ? code.slice(0, 120) : null;
  }
  return null;
}

function partnerMessage(error: unknown, channel: Partner): string {
  switch (errorCode(error)) {
    case 'NINETYNINE_FOOD_RATE_LIMIT':
      return WRITE_ERROR.rateLimited(channel);
    case 'CHANNEL_MERCHANT_PAUSE_UNCONFIRMED':
      return WRITE_ERROR.unconfirmed(channel);
    case 'INTEGRATION_EFFECT_BLOCKED':
      return WRITE_ERROR.blocked(channel);
    case 'CHANNEL_MERCHANT_UNAVAILABLE':
      return WRITE_ERROR.unsupported(channel);
    default:
      return WRITE_ERROR.partnerFailed(channel);
  }
}

/**
 * O que acabou de dar certo vale mais que a releitura: a lista de pausas do
 * parceiro demora segundos para mostrar a pausa nova, e a tela nao pode dizer
 * "aberta" logo depois de o dono pausar (D6).
 */
export function overlay(
  stores: OwnerStores,
  results: readonly Row[],
): OwnerStores {
  return {
    ...stores,
    stores: stores.stores.map((store) => ({
      ...store,
      channels: store.channels.map((channel) => {
        const result = results.find(
          (row) =>
            row.ok && row.storeId === store.id && row.channel === channel.key,
        );
        return result
          ? { ...channel, state: result.state, until: result.until }
          : channel;
      }),
    })),
  };
}
