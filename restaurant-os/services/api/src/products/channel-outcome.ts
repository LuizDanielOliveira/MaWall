import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { ChannelAvailabilityDecision } from '../integrations/channel-availability.service';

/**
 * PARA ONDE FOI A TROCA (app do dono, onda S3, 20/11/2026).
 *
 * A propagacao (`ChannelAvailabilityService`) ja decide, conexao por conexao,
 * o que acontece com uma troca de preco ou uma pausa, e grava isso na
 * auditoria. A tela nao recebia nada: o dono trocava o preco e nao sabia se o
 * iFood da marca ia mostrar o preco novo. Este arquivo traduz os desfechos que
 * ja estao EM MEMORIA no metodo que gravou para o que a tela pode dizer.
 *
 * O QUE `SENT` QUER DIZER. "Comando ENFILEIRADO para o canal", e nao
 * "aplicado no canal". O comando nasce no diario dentro da mesma transacao e
 * o escoador o entrega depois do commit (na hora ou na varredura de 5 s); o
 * parceiro pode recusar depois disso, e esta resposta nao sabe. A tela deve
 * dizer "enviado ao iFood", nunca "o iFood ja mostra".
 *
 * NUNCA O ID INTERNO DA CONEXAO. A tela nomeia o canal pelo nome de exibicao
 * que o dono deu a loja (`displayName`), o provedor e a marca — o mesmo trio
 * que `channel-reviews.service.ts` ja publica.
 */
export type ChannelOutcomeDecision =
  /** Comando enfileirado para o canal (nao quer dizer aplicado la). */
  | 'SENT'
  /** O provedor nao recebe este comando (a 99Food nao recebe preco nem pausa de item). */
  | 'NOT_SUPPORTED'
  | Exclude<ChannelAvailabilityDecision, 'ENQUEUED'>;

/** Qual troca o desfecho descreve: o mesmo PATCH pode mudar as duas. */
export type ChannelOutcomeChange = 'PRICE' | 'AVAILABILITY';

export type ChannelOutcomeView = {
  /** Valor cru da conexao: `ifood`, `ninetynine-food`, ... */
  provider: string;
  displayName: string;
  brandId: string | null;
  change: ChannelOutcomeChange;
  decision: ChannelOutcomeDecision;
};

/**
 * Comandos de CATALOGO que cada provedor aceita, copiados de
 * `supportedCommands` dos adapters (`ifood.adapter.ts`,
 * `ninetynine-food.adapter.ts`). Copia, e nao leitura do adapter, porque o
 * adapter e uma instancia do modulo de integracoes e este modulo nao pode
 * importa-lo (o mesmo ciclo explicado em `channel-availability.service.ts`).
 * O spec `channel-outcome.spec.ts` constroi os adapters de verdade e compara:
 * se um provedor ganhar ou perder um comando de catalogo, o spec quebra.
 *
 * Provedor fora da tabela nao recebe nenhum comando de catalogo: a 99Food so
 * aceita comandos de PEDIDO, e o comando dela ficaria parado no diario.
 */
export const CATALOG_COMMANDS_BY_PROVIDER: Readonly<
  Record<string, readonly string[]>
> = {
  ifood: [
    'PAUSE_CATALOG_ITEM',
    'RESUME_CATALOG_ITEM',
    'UPDATE_CATALOG_ITEM_PRICE',
    'PAUSE_CATALOG_OPTION',
    'RESUME_CATALOG_OPTION',
    'UPDATE_CATALOG_OPTION_PRICE',
  ],
};

/** Os comandos de catalogo que a casa emite (para o spec cruzar com os adapters). */
export const CATALOG_COMMAND_TYPES = [
  'PAUSE_CATALOG_ITEM',
  'RESUME_CATALOG_ITEM',
  'UPDATE_CATALOG_ITEM_PRICE',
  'PAUSE_CATALOG_OPTION',
  'RESUME_CATALOG_OPTION',
  'UPDATE_CATALOG_OPTION_PRICE',
] as const;

/** O minimo de um desfecho de item OU de complemento que a traducao le. */
export type RawChannelOutcome = {
  connectionId: string;
  decision: ChannelAvailabilityDecision;
  type: string;
};

/** Os desfechos de UMA troca (preco ou disponibilidade) de uma chamada. */
export type ChannelOutcomeInput = {
  change: ChannelOutcomeChange;
  outcomes: ReadonlyArray<RawChannelOutcome>;
};

export function channelOutcomeDecision(
  provider: string,
  outcome: Pick<RawChannelOutcome, 'decision' | 'type'>,
): ChannelOutcomeDecision {
  // Antes de qualquer outro motivo: "falta liberar producao" numa conexao da
  // 99Food mandaria o dono atras de uma liberacao que nunca resolveria nada.
  if (!(CATALOG_COMMANDS_BY_PROVIDER[provider] ?? []).includes(outcome.type))
    return 'NOT_SUPPORTED';
  return outcome.decision === 'ENQUEUED' ? 'SENT' : outcome.decision;
}

/**
 * Um item por CONEXAO e por troca, na ordem em que a propagacao decidiu.
 *
 * Sem desfecho nenhum (escritas de catalogo desligadas, filial sem conexao,
 * produto sem vinculo, nada mudou) devolve `[]` SEM consultar o banco: o
 * garcom e o painel, que chamam as mesmas rotas, nao pagam leitura nova. Com
 * desfecho, uma leitura so por `id in (...)`, no escopo da filial — as linhas
 * ja estao travadas pela propagacao na mesma transacao.
 */
export async function describeChannelOutcomes(
  db: Pick<Prisma.TransactionClient, 'integrationConnection'>,
  scope: { tenantId: string; branchId: string },
  changes: ReadonlyArray<ChannelOutcomeInput>,
): Promise<ChannelOutcomeView[]> {
  const seen = new Set<string>();
  const ordered: Array<{
    change: ChannelOutcomeChange;
    outcome: RawChannelOutcome;
  }> = [];
  for (const { change, outcomes } of changes)
    for (const outcome of outcomes) {
      // Dois vinculos do mesmo produto na mesma conexao sao a mesma loja para
      // quem le a tela: o primeiro desfecho fala pelos dois.
      const key = `${change}:${outcome.connectionId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ordered.push({ change, outcome });
    }
  if (ordered.length === 0) return [];

  const connections = await db.integrationConnection.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      id: {
        in: [...new Set(ordered.map(({ outcome }) => outcome.connectionId))],
      },
    },
    select: { id: true, provider: true, displayName: true, brandId: true },
  });
  const byId = new Map(connections.map((row) => [row.id, row]));

  const views: ChannelOutcomeView[] = [];
  for (const { change, outcome } of ordered) {
    const connection = byId.get(outcome.connectionId);
    // Conexao fora do escopo nao vira item: sem nome para mostrar, o unico
    // dado restante seria o id interno, que a tela nunca recebe.
    if (!connection) continue;
    views.push({
      provider: connection.provider,
      displayName: connection.displayName,
      brandId: connection.brandId ?? null,
      change,
      decision: channelOutcomeDecision(connection.provider, outcome),
    });
  }
  return views;
}

/**
 * O DESFAZER CHEGOU TARDE: o preco atual ja nao e o que a tela trocou.
 *
 * 409 com codigo estavel e o preco de agora, para a tela dizer "o preco ja foi
 * mudado para R$ X" em vez de desfazer por cima de outra pessoa. Mesmo formato
 * `{ code, message }` de `orders/order-amend.service.ts`. Mora aqui porque o
 * produto e o complemento (`modifier-groups.service.ts`) devolvem o MESMO
 * codigo, e a tela trata os dois do mesmo jeito.
 */
export const PRICE_CHANGED = 'PRICE_CHANGED';

export function priceChangedConflict(currentPriceCents: number) {
  return new ConflictException({
    code: PRICE_CHANGED,
    message:
      'O preço já foi alterado por outra pessoa. Confira antes de desfazer.',
    currentPriceCents,
  });
}

/**
 * `expectedPriceCents` sem `priceCents`: o "Desfazer" so faz sentido trocando
 * o preco. Aceitar em silencio esconderia um erro da tela.
 */
export function assertExpectedPriceHasPrice(dto: {
  expectedPriceCents?: number;
  priceCents?: number;
}) {
  if (dto.expectedPriceCents !== undefined && dto.priceCents === undefined)
    throw new BadRequestException({
      code: 'EXPECTED_PRICE_WITHOUT_PRICE',
      message: 'Informe o preço novo junto com o preço esperado.',
    });
}
