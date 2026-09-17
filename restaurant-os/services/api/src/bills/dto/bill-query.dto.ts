import { BillStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export enum BillSortMode {
  RECENT = 'recent',
  OLDEST = 'oldest',
  HIGHEST = 'highest',
  LOWEST = 'lowest',
  REMAINING = 'remaining',
  TABLE = 'table',
  STATUS = 'status',
}

/*
 * O RECORTE E POR CONCEITO, NAO POR LISTA DE STATUS NA URL.
 *
 * `live` e a FILA: o que ainda espera dinheiro ou fechamento. `closed` e o
 * HISTORICO. Um enum nomeado diz o conceito de produto; uma lista de status na
 * query vazaria o banco para a barra de endereco e envelheceria a cada estado
 * novo.
 *
 * `status` explicito continua vencendo `scope`, para nenhum chamador de hoje
 * mudar de comportamento.
 */
export enum BillScope {
  LIVE = 'live',
  CLOSED = 'closed',
}

export class BillQueryDto {
  @IsOptional()
  @IsEnum(BillStatus)
  status?: BillStatus;

  @IsOptional()
  @IsString()
  tableId?: string;

  @IsOptional()
  @IsString()
  tableSessionId?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  /*
   * A JANELA DE QUEM JA FECHOU E OUTRA COLUNA, E POR ISSO E OUTRO PARAMETRO.
   *
   * `from`/`to` filtram `createdAt`, entao "fechadas no periodo" contava as
   * ABERTAS no periodo: uma conta aberta ontem e fechada hoje sumia, e uma
   * aberta hoje e fechada amanha ja contava hoje. Trocar o significado de
   * `from`/`to` nao resolve e destroi: `closedAt` e anulavel, e `gte` sobre
   * coluna nula exclui toda conta viva — a fila inteira desapareceria.
   *
   * Aditivo de proposito: quem nao manda `closedFrom` ve exatamente o que via.
   * O indice `[tenantId, branchId, closedAt]` ja existe no schema, entao nao ha
   * migracao. (Curiosidade util: nao existe indice para `createdAt` — o filtro
   * de hoje e o que NAO tem indice.)
   */
  @IsOptional()
  @IsDateString()
  closedFrom?: string;

  @IsOptional()
  @IsDateString()
  closedTo?: string;

  @IsOptional()
  @IsEnum(BillScope)
  scope?: BillScope;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 50;

  @IsOptional()
  @IsEnum(BillSortMode)
  sort: BillSortMode = BillSortMode.RECENT;
}
