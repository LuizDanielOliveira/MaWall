import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AlertSeverity, AlertStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { QuoteQuotaStore } from '../common/quota-window.store';
import { QUOTE_QUOTA_STORE } from './quote-quota.service';
import { safeErrorDescriptor } from '../observability/safe-log';

/**
 * O MAPA DO ACOMPANHAMENTO — uma imagem estatica com LOJA + ENTREGADOR, e so.
 *
 * D14 / S-04 (4), 29/09/2026. O link de acompanhamento e uma credencial que
 * circula em grupo de familia, e a URL de uma imagem e copiada para qualquer
 * lugar. Por isso:
 *
 *   1. O DESTINO NUNCA ENTRA NA URL. A casa do cliente e desenhada pela tela
 *      a partir da coordenada que so o aparelho que pediu tem (o `quoteToken`
 *      congelado no snapshot). Quem reabre o link em outro aparelho ve loja e
 *      moto — e e isso que ele deve ver.
 *   2. A URL leva o `pk.*` (MAPBOX_PUBLIC_TOKEN) — o token de NAVEGADOR,
 *      restrito por URL no painel da Mapbox (passo do runbook, `env.schema.ts`).
 *      Nunca o `MAPBOX_TOKEN` server-side: uma imagem por poll de cada
 *      visualizador de cada link encaminhado e custo que o atacante controla,
 *      e um token secreto na URL de uma imagem deixaria de custar o mapa para
 *      custar a conta.
 *   3. CACHE POR TICKET de pelo menos 60 s: a tela recarrega a cada 25 s, e
 *      tres pessoas com o mesmo link nao podem virar tres URLs (e tres
 *      cobrancas) por minuto. A URL so muda quando a posicao muda o bastante
 *      para justificar — por isso a chave do cache e o ticket, nao a posicao.
 *   4. TETO MENSAL POR FILIAL (`publicTrackingMapMonthlyCap`, 0 = desligado)
 *      com KILL SWITCH: estourou, `publicTrackingShowsMap` vira `false` na
 *      filial e um alerta operacional acende na Central. O dono religa quando
 *      quiser; a API nunca religa sozinha.
 *   5. SO NA RUA e SO COM A FILIAL LIGADA: quem decide isso e o
 *      enriquecimento (`tracking-v5-enrichment.service.ts`), que so chama este
 *      servico nesse estado. Este arquivo nao le o pedido; ele constroi a URL.
 *
 * O CONTADOR do teto e o MESMO `QuoteQuotaStore` da cotacao de entrega (Redis
 * com fallback em memoria): um segundo contador atomico seria repetir o script
 * Lua, o modo degradado e a memoizacao de conexao. A janela e o resto do mes
 * corrente (UTC), e a chave leva o mes por escrito para que um Redis que
 * sobrevive a virada nao carregue a contagem de um mes para o outro.
 */

/** Estilo fixo: o mapa do cliente nao e configuravel nesta onda. */
const STATIC_STYLE = 'mapbox/streets-v12';
/** Tamanho fixo (largura x altura, @2x). Muda aqui, muda em todo link. */
const STATIC_SIZE = '600x300@2x';
/** A URL de um ticket vale por pelo menos isto (item 3 acima). */
export const TRACKING_MAP_CACHE_TTL_MS = 60_000;
/** Teto de entradas do cache em memoria antes de varrer as vencidas. */
const CACHE_SWEEP_ABOVE = 4_096;

/**
 * Tipo do alerta que acende quando a filial estoura o teto do mes. Nao esta em
 * `alert.constants.ts` de proposito: `moduleOfType` cai em `SYSTEM` para tipo
 * desconhecido, que e o modulo certo para um interruptor de custo.
 */
export const PUBLIC_TRACKING_MAP_CAP_REACHED = 'PUBLIC_TRACKING_MAP_CAP_REACHED';

export type MapPoint = { latitude: number; longitude: number };

/**
 * A URL da Static Images API com DOIS marcadores: a loja e o entregador.
 *
 * Pura: quem chama ja decidiu que pode. Coordenadas arredondadas a 4 casas
 * (~11 m) — a mesma regua da `courierPosition` publicada — para que a URL nao
 * carregue a posicao do entregador com precisao de porta.
 */
export function buildTrackingMapUrl(input: {
  store: MapPoint;
  courier: MapPoint;
  token: string;
}): string {
  const loja = `pin-s-shop+e55e5e(${coord(input.store.longitude)},${coord(input.store.latitude)})`;
  const moto = `pin-s-bicycle+3bb2d0(${coord(input.courier.longitude)},${coord(input.courier.latitude)})`;
  const overlay = encodeURIComponent(`${loja},${moto}`);
  const params = new URLSearchParams({
    access_token: input.token,
    padding: '60',
  });
  return `https://api.mapbox.com/styles/v1/${STATIC_STYLE}/static/${overlay}/auto/${STATIC_SIZE}?${params.toString()}`;
}

function coord(value: number): string {
  return (Math.round(value * 10_000) / 10_000).toFixed(4);
}

/** Inicio do proximo mes (UTC) — o fim da janela do teto. */
export function nextMonthStartUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** `AAAA-MM` do mes corrente (UTC), a parte escrita da chave do contador. */
export function monthKeyUtc(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export type TrackingMapRequest = {
  tenantId: string;
  branchId: string;
  ticketId: string;
  store: MapPoint;
  courier: MapPoint;
  /** O teto do mes lido de `BranchSettings.publicTrackingMapMonthlyCap`. */
  monthlyCap: number;
  now: Date;
};

export type TrackingMapOutcome =
  | { url: string; source: 'cache' | 'fresh' }
  | {
      url: null;
      reason: 'no-token' | 'cap-off' | 'cap-reached' | 'store-error';
    };

@Injectable()
export class TrackingMapService {
  private readonly logger = new Logger(TrackingMapService.name);
  private readonly cache = new Map<
    string,
    { url: string; expiresAtMs: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional()
    @Inject(QUOTE_QUOTA_STORE)
    private readonly quota?: QuoteQuotaStore,
  ) {}

  /** O `pk.*` do navegador, ou vazio (mapa desligado por falta de token). */
  publicToken(): string {
    const token = this.config.get<string>('MAPBOX_PUBLIC_TOKEN', '') ?? '';
    return token.startsWith('pk.') ? token : '';
  }

  /**
   * A URL para ESTE ticket agora — do cache quando ainda vale, nova (e
   * contada no teto) quando nao. `null` com o motivo quando nao pode haver
   * mapa; o enriquecimento publica `mapImageUrl: null` e a tela mostra a
   * jornada sem ele.
   */
  async imageUrlFor(request: TrackingMapRequest): Promise<TrackingMapOutcome> {
    const token = this.publicToken();
    if (!token) return { url: null, reason: 'no-token' };
    if (!Number.isInteger(request.monthlyCap) || request.monthlyCap <= 0) {
      return { url: null, reason: 'cap-off' };
    }

    const cacheKey = `${request.tenantId}:${request.branchId}:${request.ticketId}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAtMs > request.now.getTime()) {
      return { url: cached.url, source: 'cache' };
    }

    // Sem o contador nao ha como honrar o teto — e sem teto honrado nao ha
    // mapa. Fail-closed, como toda decisao de custo desta fronteira.
    if (!this.quota) return { url: null, reason: 'store-error' };

    const windowMs = Math.max(
      1_000,
      nextMonthStartUtc(request.now).getTime() - request.now.getTime(),
    );
    let allowed = false;
    let used = 0;
    try {
      const reservation = await this.quota.reserve(
        `tracking-map:${request.tenantId}:${request.branchId}:${monthKeyUtc(request.now)}`,
        request.monthlyCap,
        windowMs,
      );
      allowed = reservation.allowed;
      used = reservation.used;
    } catch (error) {
      this.logger.warn({
        event: 'tracking_map.quota_unavailable',
        ...safeErrorDescriptor(error),
      });
      return { url: null, reason: 'store-error' };
    }

    if (!allowed) {
      await this.killSwitch(request, used);
      return { url: null, reason: 'cap-reached' };
    }

    const url = buildTrackingMapUrl({
      store: request.store,
      courier: request.courier,
      token,
    });
    this.remember(cacheKey, url, request.now);
    return { url, source: 'fresh' };
  }

  /** Quantas entradas o cache guarda agora (para o teste, nao para a tela). */
  cacheSize(): number {
    return this.cache.size;
  }

  private remember(key: string, url: string, now: Date) {
    if (this.cache.size >= CACHE_SWEEP_ABOVE) {
      const agora = now.getTime();
      for (const [k, entry] of this.cache) {
        if (entry.expiresAtMs <= agora) this.cache.delete(k);
      }
      // Ainda cheio depois da varredura: o mais antigo sai. Nao e LRU
      // perfeito, e nao precisa ser — a chave e o ticket em rua, e o conjunto
      // de tickets em rua ao mesmo tempo e pequeno por natureza.
      if (this.cache.size >= CACHE_SWEEP_ABOVE) {
        const primeiro = this.cache.keys().next().value;
        if (primeiro !== undefined) this.cache.delete(primeiro);
      }
    }
    this.cache.set(key, {
      url,
      expiresAtMs: now.getTime() + TRACKING_MAP_CACHE_TTL_MS,
    });
  }

  /**
   * O TETO ESTOUROU: desliga o mapa da filial e avisa a Central.
   *
   * `updateMany` com `publicTrackingShowsMap: true` no `where`: e um CAS —
   * duas requisicoes que estouram juntas desligam uma vez e alertam uma vez
   * (a segunda ve `count: 0` e para). O alerta segue o padrao de
   * `OperationalAlertsService.createOrUpdate` (anti-duplicidade por tipo +
   * entidade ativa), escrito aqui com Prisma e escopo literal porque o modulo
   * de alertas arrasta metade do sistema para dentro do grafo do storefront.
   */
  private async killSwitch(request: TrackingMapRequest, used: number) {
    try {
      const desligou = await this.prisma.branchSettings.updateMany({
        where: {
          tenantId: request.tenantId,
          branchId: request.branchId,
          publicTrackingShowsMap: true,
        },
        data: { publicTrackingShowsMap: false },
      });
      if (desligou.count === 0) return;

      const aberto = await this.prisma.operationalAlert.findFirst({
        where: {
          tenantId: request.tenantId,
          branchId: request.branchId,
          type: PUBLIC_TRACKING_MAP_CAP_REACHED,
          entity: 'BranchSettings',
          entityId: request.branchId,
          status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
        },
        select: { id: true },
      });
      if (aberto) return;

      await this.prisma.operationalAlert.create({
        data: {
          tenantId: request.tenantId,
          branchId: request.branchId,
          type: PUBLIC_TRACKING_MAP_CAP_REACHED,
          severity: AlertSeverity.WARNING,
          title: 'Mapa do acompanhamento desligado: teto do mes atingido',
          message:
            `A filial gerou ${used} imagens de mapa neste mes e atingiu o teto de ` +
            `${request.monthlyCap} (Loja publica > Acompanhamento). O mapa foi ` +
            'desligado para nao gerar custo; religue quando quiser ou aumente o teto.',
          entity: 'BranchSettings',
          entityId: request.branchId,
          metadata: {
            module: 'SYSTEM',
            monthlyCap: request.monthlyCap,
            used,
            month: monthKeyUtc(request.now),
          },
        },
      });
      this.logger.warn({
        event: 'tracking_map.cap_reached',
        monthlyCap: request.monthlyCap,
        used,
      });
    } catch (error) {
      // O kill switch falhar nao pode derrubar o acompanhamento: a resposta
      // ja vai sem mapa; a proxima requisicao que estourar tenta de novo.
      this.logger.error({
        event: 'tracking_map.kill_switch_failed',
        ...safeErrorDescriptor(error),
      });
    }
  }
}
