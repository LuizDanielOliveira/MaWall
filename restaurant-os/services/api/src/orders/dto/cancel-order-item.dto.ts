import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CancelOrderItemDto {
  @IsOptional()
  @IsString()
  // Mesmo teto de `CancelOrderDto`: o motivo vai para o item, o evento da
  // sessao e o evento de dominio.
  @MaxLength(500)
  reason?: string;
}
